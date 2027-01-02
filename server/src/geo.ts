import crypto from 'node:crypto';
import { TtlLruCache } from './lib/cache.js';
import {
  decodeTencentPolyline,
  gcj02ToWgs84,
  interpolateStraightRoute,
  type LatLng,
  type WalkingRoute,
} from './lib/spatial.js';

const TMAP_KEY = process.env.TMAP_KEY?.trim();
const TMAP_SK = process.env.TMAP_SK?.trim();

export type GeoInfo = { address: string; city: string; district: string };
export type PlaceItem = { title: string; address: string; city: string; district: string; lat: number; lng: number };

const geoCache = new TtlLruCache<string, GeoInfo>(500, 3600_000);
const geoFailCache = new TtlLruCache<string, boolean>(200, 60_000);
const placeCache = new TtlLruCache<string, PlaceItem[]>(300, 600_000);
const routeCache = new TtlLruCache<string, WalkingRoute>(200, 900_000);

function buildTencentSignedUrl(apiPath: string, params: [string, string][]): string {
  const sorted = [...params].sort((a, b) => a[0].localeCompare(b[0]));
  const rawQs = sorted.map(([k, v]) => `${k}=${v}`).join('&');
  const encQs = sorted.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const sig = TMAP_SK ? `&sig=${crypto.createHash('md5').update(`${apiPath}?${rawQs}${TMAP_SK}`).digest('hex')}` : '';
  return `https://apis.map.qq.com${apiPath}?${encQs}${sig}`;
}

async function tencentGeocode(lat: number, lng: number): Promise<GeoInfo | null> {
  if (!TMAP_KEY) return null;
  try {
    const url = buildTencentSignedUrl('/ws/geocoder/v1/', [
      ['get_poi', '0'],
      ['key', TMAP_KEY],
      ['location', `${lat},${lng}`],
    ]);
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const json: any = await res.json();
    if (json.status !== 0) throw new Error(json.message);
    const r = json.result;
    const rec = r.formatted_addresses?.recommend || r.formatted_addresses?.standard_address;
    return {
      address: rec ? `${r.address_component.city}${r.address_component.district}${rec}` : r.address,
      city: r.address_component.city || '',
      district: r.address_component.district || '',
    };
  } catch (e) {
    console.warn('[geo] tencent geocode failed, using fallback:', (e as Error).message);
    return null;
  }
}

export const MAX_NOMINATIM_PENDING = 8;
export const NOMINATIM_MIN_GAP_MS = 1050;
export const NOMINATIM_CALLER_TIMEOUT_MS = 4000;

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export type BoundedQueueOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'saturated' }
  | { status: 'timeout' };

/**
 * 有界串行限速队列（遵守 OSM Nominatim 1 次/秒政策）：
 * 1) 队列深度封顶（默认 <= 8），饱和时立即快速失败，避免未认证 /api/geocode 积压拖垮 POST /api/issues；
 * 2) 单个调用方总等待+执行时长封顶（默认 4s），超时后立刻返回并取消队列中尚未执行的任务，不浪费上游配额。
 */
export function createSerialRateLimitedQueue(opts: {
  maxPending?: number;
  minGapMs?: number;
  callerTimeoutMs?: number;
} = {}) {
  const maxPending = Math.max(1, opts.maxPending ?? MAX_NOMINATIM_PENDING);
  const minGapMs = Math.max(0, opts.minGapMs ?? NOMINATIM_MIN_GAP_MS);
  const callerTimeoutMs = Math.max(50, opts.callerTimeoutMs ?? NOMINATIM_CALLER_TIMEOUT_MS);

  let tail: Promise<void> = Promise.resolve();
  let lastRunAt = 0;
  let pendingCount = 0;

  return {
    get pending() {
      return pendingCount;
    },
    enqueue<T>(fn: (signal: AbortSignal, remainingMs: number) => Promise<T>): Promise<BoundedQueueOutcome<T>> {
      if (pendingCount >= maxPending) {
        return Promise.resolve({ status: 'saturated' });
      }
      pendingCount++;
      const deadline = Date.now() + callerTimeoutMs;
      const ac = new AbortController();
      let timedOut = false;

      return new Promise<BoundedQueueOutcome<T>>((resolve) => {
        const timer = setTimeout(() => {
          timedOut = true;
          ac.abort();
          resolve({ status: 'timeout' });
        }, callerTimeoutMs);

        const task = tail.then(async (): Promise<BoundedQueueOutcome<T>> => {
          try {
            if (timedOut || ac.signal.aborted) return { status: 'timeout' };
            const waitMs = Math.max(0, minGapMs - (Date.now() - lastRunAt));
            if (waitMs > 0) {
              const remainingBeforeWait = deadline - Date.now();
              if (remainingBeforeWait <= 0) return { status: 'timeout' };
              await sleepAbortable(Math.min(waitMs, remainingBeforeWait), ac.signal);
              if (timedOut || ac.signal.aborted) return { status: 'timeout' };
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) return { status: 'timeout' };
            lastRunAt = Date.now();
            const value = await fn(ac.signal, remaining);
            return { status: 'ok', value };
          } catch {
            return { status: 'ok', value: null as T };
          } finally {
            pendingCount = Math.max(0, pendingCount - 1);
          }
        });

        tail = task.then(
          () => undefined,
          () => undefined,
        );

        task.then(
          (outcome) => {
            clearTimeout(timer);
            if (!timedOut) resolve(outcome);
          },
          () => {
            clearTimeout(timer);
            if (!timedOut) resolve({ status: 'ok', value: null as T });
          },
        );
      });
    },
  };
}

const nominatimLimiter = createSerialRateLimitedQueue();

async function nominatimGeocode(lat: number, lng: number): Promise<{ info: GeoInfo | null; cacheFailure: boolean }> {
  const outcome = await nominatimLimiter.enqueue(async (signal, remainingMs) => {
    try {
      const w = gcj02ToWgs84(lat, lng);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${w.lat.toFixed(6)}&lon=${w.lng.toFixed(6)}&accept-language=zh-CN&zoom=18`;
      const fetchSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(200, Math.min(4000, remainingMs)))]);
      const res = await fetch(url, {
        headers: { 'User-Agent': 'ShunluAccessibilityApp/1.0 (civic accessibility tool)' },
        signal: fetchSignal,
      });
      const json: any = await res.json();
      const a = json.address || {};
      const city = a.city || a.municipality || a.prefecture || a.state || '';
      const district = a.city_district || a.district || a.county || a.suburb || a.borough || '';
      const detail = [a.road || a.pedestrian || a.neighbourhood, a.house_number, json.name && json.name !== a.road ? json.name : '']
        .filter(Boolean)
        .join('');
      const address = `${city}${district}${detail}`.trim() || json.display_name || '';
      if (!city && !address) return null;
      return { address, city, district };
    } catch (e) {
      console.warn('[geo] nominatim fallback failed:', (e as Error).message);
      return null;
    }
  });
  if (outcome.status !== 'ok') {
    return { info: null, cacheFailure: false };
  }
  return { info: outcome.value, cacheFailure: !outcome.value };
}

/** 逆地址解析：优先腾讯位置服务，配额受限时自动回退到 OpenStreetMap，并按位置 LRU 缓存 1 小时 */
export async function reverseGeocode(lat: number, lng: number): Promise<GeoInfo> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  if (geoFailCache.get(key)) return { address: '', city: '', district: '' };

  const tencent = await tencentGeocode(lat, lng);
  if (tencent && (tencent.city || tencent.address)) {
    geoCache.set(key, tencent);
    return tencent;
  }
  const nom = await nominatimGeocode(lat, lng);
  if (nom.info && (nom.info.city || nom.info.address)) {
    geoCache.set(key, nom.info);
    return nom.info;
  }
  if (nom.cacheFailure) geoFailCache.set(key, true);
  return { address: '', city: '', district: '' };
}

async function tencentPlaceSearch(keyword: string, region?: string): Promise<PlaceItem[] | null> {
  if (!TMAP_KEY) return null;
  try {
    const params: [string, string][] = [
      ['key', TMAP_KEY],
      ['keyword', keyword],
      ['page_size', '6'],
    ];
    if (region) params.push(['region', region]);
    const url = buildTencentSignedUrl('/ws/place/v1/suggestion', params);
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const json: any = await res.json();
    if (json.status !== 0) throw new Error(json.message);
    return (Array.isArray(json.data) ? json.data : [])
      .filter((d: any) => Number.isFinite(d?.location?.lat) && Number.isFinite(d?.location?.lng))
      .map((d: any) => ({
        title: String(d.title || ''),
        address: String(d.address || ''),
        city: String(d.city || ''),
        district: String(d.district || ''),
        lat: Number(d.location.lat),
        lng: Number(d.location.lng),
      }));
  } catch (e) {
    console.warn('[geo] tencent place search failed, using fallback:', (e as Error).message);
    return null;
  }
}

/** 地点/城市联想搜索：仅使用腾讯位置服务（遵守 Nominatim 禁止自动联想政策）；不可用时返回 unavailable 提示用户地图选点 */
export async function searchPlacesWithMeta(
  keyword: string,
  region?: string,
): Promise<{ items: PlaceItem[]; unavailable: boolean }> {
  const kw = keyword.trim().slice(0, 40);
  if (!kw) return { items: [], unavailable: false };
  const reg = (region || '').trim().slice(0, 20);
  const key = `${reg}:${kw.toLowerCase()}`;
  const hit = placeCache.get(key);
  if (hit) return { items: hit, unavailable: false };

  const list = await tencentPlaceSearch(kw, reg || undefined);
  if (list === null) return { items: [], unavailable: true };
  if (list.length > 0) placeCache.set(key, list);
  return { items: list, unavailable: false };
}

export async function searchPlaces(keyword: string, region?: string): Promise<PlaceItem[]> {
  return (await searchPlacesWithMeta(keyword, region)).items;
}

async function tencentWalkingRoute(from: LatLng, to: LatLng): Promise<WalkingRoute | null> {
  if (!TMAP_KEY) return null;
  try {
    const url = buildTencentSignedUrl('/ws/direction/v1/walking/', [
      ['from', `${from.lat.toFixed(6)},${from.lng.toFixed(6)}`],
      ['key', TMAP_KEY],
      ['to', `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`],
    ]);
    const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
    const json: any = await res.json();
    if (json.status !== 0) throw new Error(json.message || 'walking route error');
    const route = json.result?.routes?.[0];
    const polyline = decodeTencentPolyline(route?.polyline);
    if (!route || polyline.length < 2) throw new Error('empty polyline');
    return {
      distanceMeters: Math.max(1, Number(route.distance) || 0),
      durationMinutes: Math.max(1, Number(route.duration) || Math.round((Number(route.distance) || 75) / 75)),
      polyline,
      source: 'tencent',
      estimated: false,
    };
  } catch (e) {
    console.warn('[geo] tencent walking route failed, using straight-line fallback:', (e as Error).message);
    return null;
  }
}

/** 步行路线规划：使用腾讯步行导航，不可用时直接降级为带警示的直线估算（不使用 OSRM 公共驾车演示站）；LRU 缓存 15 分钟 */
export async function planWalkingRoute(from: LatLng, to: LatLng): Promise<WalkingRoute> {
  const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const hit = routeCache.get(key);
  if (hit) return hit;

  const route = (await tencentWalkingRoute(from, to)) || interpolateStraightRoute(from, to);

  if (!route.estimated) routeCache.set(key, route);
  return route;
}

export function pruneGeoCaches(now = Date.now()): void {
  geoCache.prune(now);
  geoFailCache.prune(now);
  placeCache.prune(now);
  routeCache.prune(now);
}
