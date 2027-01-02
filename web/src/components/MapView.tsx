import { List, MapPinOff, RotateCcw } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { isPassFresh, isStaleDynamicIssue, isWalkthroughCurrentlyValid, STATUS_COLOR, UNVERIFIED_FIXED_COLOR, type Issue, type IssueStatus } from '../lib/api';
import type { RouteObstacle } from '../lib/route';
import { clusterSvg, meDotSvg, pinSvg, routeEndpointSvg, routeObstacleSvg, type PinStyleKey } from './map/mapMarkers';

declare global {
  interface Window {
    TMap: any;
  }
}

export type RouteMapOverlay = {
  id: string;
  polyline: { lat: number; lng: number }[];
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
  obstacles: RouteObstacle[];
  rating: 'smooth' | 'unknown' | 'caution' | 'warning';
};

let loader: Promise<any> | null = null;
export function loadTMap(key: string): Promise<any> {
  if (window.TMap) return Promise.resolve(window.TMap);
  if (!loader)
    loader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(key)}`;
      s.onload = () => {
        if (window.TMap) {
          resolve(window.TMap);
        } else {
          loader = null;
          s.remove();
          reject(new Error('地图引擎未能正常初始化，请重试'));
        }
      };
      s.onerror = () => {
        loader = null;
        s.remove();
        reject(new Error('地图加载失败，请检查网络连接'));
      };
      document.head.appendChild(s);
    });
  return loader;
}

function formatMapError(err: unknown): { title: string; detail: string } {
  const msg = (err instanceof Error ? err.message : String(err || '')).trim();
  if (/webgl|getcontext|iswebgl2|cannot set properties of null/i.test(msg)) {
    return {
      title: '当前设备暂不支持交互地图渲染',
      detail: '当前浏览器不支持地图图形渲染，仍可切换至列表视图正常查看附近路障与沿途排查。',
    };
  }
  if (/网络|加载失败|初始化/.test(msg)) {
    return {
      title: '地图加载受阻',
      detail: msg,
    };
  }
  return {
    title: '交互地图暂时不可用',
    detail: '你可以重试加载，或直接切换至列表视图查看所有路障记录。',
  };
}

// 标记颜色表达当前通行提醒与信息时效，工单状态仍由详情和时间线单独呈现。
function markerStatus(item: Issue): Issue['status'] {
  return item.passStatus === 'blocked' && isPassFresh(item.passAt) ? 'pending' : item.status;
}

function markerStyleKey(item: Issue): PinStyleKey {
  if (item.passStatus === 'blocked' && isPassFresh(item.passAt)) return 'pending';
  if (item.status === 'fixed') {
    if (isWalkthroughCurrentlyValid(item)) return 'fixed_verified';
    if (item.aiVerifiedFixed) return 'fixed_ai_only';
    return 'fixed';
  }
  if (isStaleDynamicIssue(item)) return 'stale';
  return item.status;
}

function clusterPriorityStyle(items: Issue[]): { key: Issue['status'] | 'stale'; color: string } {
  const nonFixed = items.filter((i) => i.status !== 'fixed' || (i.passStatus === 'blocked' && isPassFresh(i.passAt)));
  if (nonFixed.length > 0 && nonFixed.every((i) => markerStyleKey(i) === 'stale')) {
    return { key: 'stale', color: '#64748b' };
  }
  if (items.some((i) => markerStatus(i) === 'pending' && markerStyleKey(i) !== 'stale')) {
    return { key: 'pending', color: STATUS_COLOR.pending };
  }
  if (items.some((i) => i.status === 'reported' && markerStyleKey(i) !== 'stale')) {
    return { key: 'reported', color: STATUS_COLOR.reported };
  }
  if (items.some((i) => i.status === 'processing')) {
    return { key: 'processing', color: STATUS_COLOR.processing };
  }
  if (nonFixed.length > 0) {
    return { key: 'stale', color: '#64748b' };
  }
  return { key: 'fixed', color: items.every((i) => isWalkthroughCurrentlyValid(i)) ? STATUS_COLOR.fixed : UNVERIFIED_FIXED_COLOR };
}

type Props = {
  tmapKey: string;
  center: { lat: number; lng: number };
  zoom?: number;
  /** 递增序号用于触发显式居中与缩放（解决用户手动缩放后再次点击「定位」或「聚焦路障」无反应的问题） */
  cameraSeq?: number;
  issues?: Issue[];
  route?: RouteMapOverlay | null;
  onSelect?: (id: string) => void;
  /** 点击已放大到极限仍重合的聚合点时的回调，用于在底部列出该处多条路障 */
  onSelectCluster?: (issues: Issue[]) => void;
  /** 选点模式：地图中心固定一个图钉，拖动地图选择位置 */
  onCenterChange?: (c: { lat: number; lng: number }) => void;
  /** 浏览地图时更新附近记录，保留标记聚合和路线图层。 */
  onViewportChange?: (c: { lat: number; lng: number }) => void;
  /** 地图不可用时（如设备无 WebGL）一键切回列表视图 */
  onFallbackToList?: () => void;
  me?: { lat: number; lng: number } | null;
  className?: string;
};

const EMPTY_ISSUES: Issue[] = [];

function MapViewInner({
  tmapKey,
  center,
  zoom = 15,
  cameraSeq = 0,
  issues = EMPTY_ISSUES,
  route = null,
  onSelect,
  onSelectCluster,
  onCenterChange,
  onViewportChange,
  onFallbackToList,
  me,
  className,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markersRef = useRef<any>(null);
  const clusterMarkersRef = useRef<any>(null);
  const clusterRef = useRef<any>(null);
  const clusterStylesRef = useRef<Record<string, any>>({});
  const clusterItemsRef = useRef<Map<string, { items: Issue[]; center: any }>>(new Map());
  const issueMapRef = useRef<Map<string, Issue>>(new Map());
  const meRef = useRef<any>(null);
  const routeLineRef = useRef<any>(null);
  const routeEndsRef = useRef<any>(null);
  const routeObsRef = useRef<any>(null);
  const routeObsStylesRef = useRef<Record<string, any>>({});
  const fittedRouteIdRef = useRef<string>('');
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const cbRef = useRef({ onSelect, onSelectCluster, onCenterChange, onViewportChange });
  cbRef.current = { onSelect, onSelectCluster, onCenterChange, onViewportChange };
  const latestRef = useRef({ center, zoom, issues, me, route });
  latestRef.current = { center, zoom, issues, me, route };

  function syncClusters() {
    const cluster = clusterRef.current;
    const singleLayer = markersRef.current;
    const clusterLayer = clusterMarkersRef.current;
    const TMap = window.TMap;
    if (!cluster || !singleLayer || !clusterLayer || !TMap) return;

    const clusters = (cluster.getClusters?.() as any[]) || [];
    const singleGeoms: any[] = [];
    const clusterGeoms: any[] = [];
    const nextClusterItems = new Map<string, { items: Issue[]; center: any }>();
    let stylesDirty = false;

    clusters.forEach((cl, idx) => {
      const rawGeoms = (cl?.geometries as any[]) || [];
      const items: Issue[] = [];
      for (const g of rawGeoms) {
        const found = issueMapRef.current.get(g.id);
        if (found) items.push(found);
      }
      if (items.length === 0) return;

      if (items.length === 1) {
        const item = items[0];
        singleGeoms.push({
          id: item.id,
          styleId: markerStyleKey(item),
          position: new TMap.LatLng(item.lat, item.lng),
        });
        return;
      }

      const { key: statusKey, color: statusColor } = clusterPriorityStyle(items);
      const count = items.length;
      const label = count > 99 ? '99+' : String(count);
      const size = count >= 100 ? 50 : count >= 10 ? 44 : 38;
      const styleId = `c_${statusKey}_${label}`;
      if (!clusterStylesRef.current[styleId]) {
        clusterStylesRef.current[styleId] = new TMap.MarkerStyle({
          width: size,
          height: size,
          anchor: { x: size / 2, y: size / 2 },
          src: clusterSvg(label, statusColor, size),
        });
        stylesDirty = true;
      }

      const pos = cl.center || cl.centroid || new TMap.LatLng(items[0].lat, items[0].lng);
      const cid = `cluster_${idx}`;
      nextClusterItems.set(cid, { items, center: pos });
      clusterGeoms.push({ id: cid, styleId, position: pos });
    });

    clusterItemsRef.current = nextClusterItems;
    if (stylesDirty) {
      clusterLayer.setStyles({ ...clusterStylesRef.current });
    }
    singleLayer.setGeometries(singleGeoms);
    clusterLayer.setGeometries(clusterGeoms);
  }

  function handleClusterClick(clusterId: string) {
    const entry = clusterItemsRef.current.get(clusterId);
    const map = mapRef.current;
    const TMap = window.TMap;
    if (!entry || !map || !TMap) return;

    const { items, center: clCenter } = entry;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const it of items) {
      if (it.lat < minLat) minLat = it.lat;
      if (it.lat > maxLat) maxLat = it.lat;
      if (it.lng < minLng) minLng = it.lng;
      if (it.lng > maxLng) maxLng = it.lng;
    }

    const latSpan = maxLat - minLat;
    const lngSpan = maxLng - minLng;
    const curZoom = typeof map.getZoom === 'function' ? map.getZoom() : 15;

    if ((latSpan < 5e-5 && lngSpan < 5e-5) || curZoom >= 18.5) {
      if (cbRef.current.onSelectCluster) cbRef.current.onSelectCluster(items);
      else if (items[0]) cbRef.current.onSelect?.(items[0].id);
      return;
    }

    if (typeof map.fitBounds === 'function' && typeof TMap.LatLngBounds === 'function') {
      const bounds = new TMap.LatLngBounds(new TMap.LatLng(minLat, minLng), new TMap.LatLng(maxLat, maxLng));
      map.fitBounds(bounds, {
        padding: { top: 130, bottom: 110, left: 48, right: 48 },
        minZoom: Math.min(19, Math.floor(curZoom) + 1),
        maxZoom: 19,
        ease: { duration: 350 },
      });
    } else {
      map.setCenter(clCenter);
      map.setZoom(Math.min(19, curZoom + 2));
    }
  }

  function setMarkers() {
    if (!markersRef.current || !window.TMap) return;
    const list = latestRef.current.issues;
    const activeRoute = latestRef.current.route;
    const highlightedIds = activeRoute ? new Set(activeRoute.obstacles.map((o) => o.id)) : null;
    const filteredList = highlightedIds ? list.filter((i) => !highlightedIds.has(i.id)) : list;

    const nextMap = new Map<string, Issue>();
    for (const item of filteredList) nextMap.set(item.id, item);
    issueMapRef.current = nextMap;

    if (clusterRef.current) {
      if (filteredList.length === 0) {
        clusterRef.current.setGeometries([]);
        markersRef.current.setGeometries([]);
        clusterMarkersRef.current?.setGeometries([]);
        clusterItemsRef.current.clear();
        return;
      }
      clusterRef.current.setGeometries(
        filteredList.map((i) => ({ id: i.id, position: new window.TMap.LatLng(i.lat, i.lng) })),
      );
      syncClusters();
      return;
    }

    markersRef.current.setGeometries(
      filteredList.map((i) => ({ id: i.id, styleId: markerStyleKey(i), position: new window.TMap.LatLng(i.lat, i.lng) })),
    );
  }

  function setMe() {
    if (!meRef.current || !window.TMap) return;
    const curMe = latestRef.current.me;
    meRef.current.setGeometries(curMe ? [{ id: 'me', styleId: 'me', position: new window.TMap.LatLng(curMe.lat, curMe.lng) }] : []);
  }

  function syncRoute() {
    const map = mapRef.current;
    const TMap = window.TMap;
    if (!map || !TMap || !routeLineRef.current || !routeEndsRef.current || !routeObsRef.current) return;

    const r = latestRef.current.route;
    if (!r || r.polyline.length < 2) {
      routeLineRef.current.setGeometries([]);
      routeEndsRef.current.setGeometries([]);
      routeObsRef.current.setGeometries([]);
      fittedRouteIdRef.current = '';
      return;
    }

    const paths = r.polyline.map((p) => new TMap.LatLng(p.lat, p.lng));
    routeLineRef.current.setGeometries([
      {
        id: 'walk-route',
        styleId: r.rating === 'smooth' ? 'smooth' : r.rating === 'unknown' ? 'unknown' : 'alert',
        paths,
      },
    ]);

    routeEndsRef.current.setGeometries([
      { id: 'route-origin', styleId: 'origin', position: new TMap.LatLng(r.origin.lat, r.origin.lng) },
      { id: 'route-dest', styleId: 'destination', position: new TMap.LatLng(r.destination.lat, r.destination.lng) },
    ]);

    let stylesDirty = false;
    const obsGeoms = r.obstacles.map((obs, idx) => {
      const num = idx + 1;
      const isCritical = obs.priority === 'critical';
      const styleId = `ro_${isCritical ? 'c' : 'n'}_${num}`;
      if (!routeObsStylesRef.current[styleId]) {
        const size = isCritical ? 44 : 38;
        routeObsStylesRef.current[styleId] = new TMap.MarkerStyle({
          width: size,
          height: size,
          anchor: { x: size / 2, y: size / 2 },
          src: routeObstacleSvg(num, isCritical),
        });
        stylesDirty = true;
      }
      return {
        id: obs.id,
        styleId,
        position: new TMap.LatLng(obs.lat, obs.lng),
      };
    });

    if (stylesDirty) {
      routeObsRef.current.setStyles({ ...routeObsStylesRef.current });
    }
    routeObsRef.current.setGeometries(obsGeoms);

    // 仅在新路线加载时自动缩放视野，切换轮椅/视障模式不抖动地图视口
    if (fittedRouteIdRef.current !== r.id && typeof map.fitBounds === 'function' && typeof TMap.LatLngBounds === 'function') {
      fittedRouteIdRef.current = r.id;
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const p of r.polyline) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
      }
      for (const o of r.obstacles) {
        if (o.lat < minLat) minLat = o.lat;
        if (o.lat > maxLat) maxLat = o.lat;
        if (o.lng < minLng) minLng = o.lng;
        if (o.lng > maxLng) maxLng = o.lng;
      }
      const bounds = new TMap.LatLngBounds(new TMap.LatLng(minLat, minLng), new TMap.LatLng(maxLat, maxLng));
      map.fitBounds(bounds, {
        padding: { top: 132, bottom: 255, left: 46, right: 46 },
        maxZoom: 17,
        ease: { duration: 420 },
      });
    }
  }

  useEffect(() => {
    let destroyed = false;
    let centerTimer = 0;
    setError(null);
    loadTMap(tmapKey)
      .then((TMap) => {
        if (destroyed || !el.current) return;
        const init = latestRef.current;
        const map = new TMap.Map(el.current, {
          center: new TMap.LatLng(init.center.lat, init.center.lng),
          zoom: init.zoom,
          viewMode: '2D',
          showControl: false,
        });
        mapRef.current = map;

        const styles: Record<string, any> = {};
        for (const [k, c] of Object.entries(STATUS_COLOR)) {
          styles[k] = new TMap.MarkerStyle({ width: 32, height: 40, src: pinSvg(c, k as IssueStatus), anchor: { x: 16, y: 40 } });
        }
        styles.fixed = new TMap.MarkerStyle({ width: 32, height: 40, src: pinSvg(UNVERIFIED_FIXED_COLOR, 'fixed'), anchor: { x: 16, y: 40 } });
        styles.stale = new TMap.MarkerStyle({ width: 30, height: 38, src: pinSvg('#64748b', 'stale'), anchor: { x: 15, y: 38 } });
        styles.fixed_verified = new TMap.MarkerStyle({ width: 32, height: 40, src: pinSvg('#047857', 'fixed_verified'), anchor: { x: 16, y: 40 } });
        styles.fixed_ai_only = new TMap.MarkerStyle({ width: 32, height: 40, src: pinSvg(UNVERIFIED_FIXED_COLOR, 'fixed_ai_only'), anchor: { x: 16, y: 40 } });
        markersRef.current = new TMap.MultiMarker({ map, zIndex: 2, styles, geometries: [] });
        markersRef.current.on('click', (e: any) => {
          if (e?.geometry?.id) cbRef.current.onSelect?.(e.geometry.id);
        });

        if (!cbRef.current.onCenterChange && typeof TMap.MarkerCluster === 'function') {
          clusterStylesRef.current = {};
          clusterMarkersRef.current = new TMap.MultiMarker({ map, zIndex: 3, styles: {}, geometries: [] });
          clusterMarkersRef.current.on('click', (e: any) => {
            if (e?.geometry?.id) handleClusterClick(e.geometry.id);
          });
          clusterRef.current = new TMap.MarkerCluster({
            id: 'shunlu-issue-cluster',
            map,
            enableDefaultStyle: false,
            minimumClusterSize: 2,
            gridSize: 52,
            maxZoom: 20,
            zoomOnClick: false,
            geometries: [],
          });
          clusterRef.current.on('cluster_changed', syncClusters);
        }

        // 步行路线图层 + 起终点标记 + 沿途高亮路障编号图层
        if (!cbRef.current.onCenterChange && typeof TMap.MultiPolyline === 'function') {
          routeLineRef.current = new TMap.MultiPolyline({
            map,
            zIndex: 4,
            styles: {
              smooth: new TMap.PolylineStyle({ color: '#047857', width: 7, borderWidth: 2, borderColor: '#ffffff', lineCap: 'round' }),
              unknown: new TMap.PolylineStyle({ color: '#64748b', width: 7, borderWidth: 2, borderColor: '#ffffff', lineCap: 'round' }),
              alert: new TMap.PolylineStyle({ color: '#0e5fd8', width: 7, borderWidth: 2, borderColor: '#ffffff', lineCap: 'round' }),
            },
            geometries: [],
          });
          routeEndsRef.current = new TMap.MultiMarker({
            map,
            zIndex: 5,
            styles: {
              origin: new TMap.MarkerStyle({ width: 34, height: 42, anchor: { x: 17, y: 41 }, src: routeEndpointSvg('origin') }),
              destination: new TMap.MarkerStyle({ width: 34, height: 42, anchor: { x: 17, y: 41 }, src: routeEndpointSvg('destination') }),
            },
            geometries: [],
          });
          routeObsStylesRef.current = {};
          routeObsRef.current = new TMap.MultiMarker({ map, zIndex: 6, styles: {}, geometries: [] });
          routeObsRef.current.on('click', (e: any) => {
            if (e?.geometry?.id) cbRef.current.onSelect?.(e.geometry.id);
          });
        }

        meRef.current = new TMap.MultiMarker({
          map,
          zIndex: 7,
          styles: {
            me: new TMap.MarkerStyle({ width: 22, height: 22, anchor: { x: 11, y: 11 }, src: meDotSvg() }),
          },
          geometries: [],
        });

        if (cbRef.current.onCenterChange || cbRef.current.onViewportChange) {
          map.on('center_changed', () => {
            if (destroyed) return;
            const c = map.getCenter();
            const point = { lat: c.getLat(), lng: c.getLng() };
            // 记录地图自身派发的中心点，避免父组件把同一坐标回传为 center prop 时反调 setCenter 导致拖拽回弹
            lastEmittedCenterRef.current = point;
            emittedCentersRef.current.push(point);
            if (emittedCentersRef.current.length > 24) {
              emittedCentersRef.current.shift();
            }
            // 上报时立即作废旧坐标和查重结果。浏览模式只在地图停稳后请求附近记录。
            cbRef.current.onCenterChange?.(point);
            if (!cbRef.current.onViewportChange) return;
            window.clearTimeout(centerTimer);
            centerTimer = window.setTimeout(() => {
              if (!destroyed) {
                lastEmittedCenterRef.current = point;
                emittedCentersRef.current.push(point);
                if (emittedCentersRef.current.length > 24) {
                  emittedCentersRef.current.shift();
                }
                cbRef.current.onViewportChange?.(point);
              }
            }, 250);
          });
        }

        setMarkers();
        setMe();
        syncRoute();
      })
      .catch((e) => {
        if (!destroyed) setError(formatMapError(e));
      });

    return () => {
      destroyed = true;
      window.clearTimeout(centerTimer);
      lastEmittedCenterRef.current = null;
      emittedCentersRef.current = [];
      clusterRef.current?.setGeometries?.([]);
      clusterRef.current?.setMap?.(null);
      clusterRef.current = null;
      clusterMarkersRef.current?.setMap?.(null);
      clusterMarkersRef.current = null;
      clusterStylesRef.current = {};
      clusterItemsRef.current.clear();
      routeLineRef.current?.setMap?.(null);
      routeLineRef.current = null;
      routeEndsRef.current?.setMap?.(null);
      routeEndsRef.current = null;
      routeObsRef.current?.setMap?.(null);
      routeObsRef.current = null;
      routeObsStylesRef.current = {};
      markersRef.current?.setMap?.(null);
      markersRef.current = null;
      meRef.current?.setMap?.(null);
      meRef.current = null;
      try {
        mapRef.current?.destroy?.();
      } catch {
        // 忽略未完全初始化地图实例的销毁异常
      }
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tmapKey, retrySeq]);

  const lastEmittedCenterRef = useRef<{ lat: number; lng: number } | null>(null);
  const emittedCentersRef = useRef<{ lat: number; lng: number }[]>([]);
  const lastCameraSeqRef = useRef(cameraSeq);

  useEffect(() => {
    setMarkers();
    syncRoute();
  }, [issues, route]);

  useEffect(setMe, [me]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !window.TMap) return;
    const isExplicitMove = cameraSeq !== lastCameraSeqRef.current;
    lastCameraSeqRef.current = cameraSeq;
    if (isExplicitMove) {
      lastEmittedCenterRef.current = null;
      emittedCentersRef.current = [];
    } else {
      const last = lastEmittedCenterRef.current;
      const matchesRecent =
        (last && Math.abs(last.lat - center.lat) <= 1e-6 && Math.abs(last.lng - center.lng) <= 1e-6) ||
        emittedCentersRef.current.some(
          (p) => Math.abs(p.lat - center.lat) <= 1e-6 && Math.abs(p.lng - center.lng) <= 1e-6,
        );
      if (matchesRecent) return;
    }
    const c = map.getCenter();
    if (Math.abs(c.getLat() - center.lat) > 1e-6 || Math.abs(c.getLng() - center.lng) > 1e-6) {
      map.setCenter(new window.TMap.LatLng(center.lat, center.lng));
    }
  }, [center.lat, center.lng, cameraSeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !window.TMap) return;
    if (typeof map.getZoom === 'function' && Math.abs(map.getZoom() - zoom) > 0.1) {
      map.setZoom(zoom);
    }
  }, [zoom, cameraSeq]);

  return (
    <div className={`relative isolate z-0 overflow-hidden bg-surface ${className || ''}`}>
      <div ref={el} className="absolute inset-0" aria-label="无障碍问题交互地图" role="region" />
      {onCenterChange && !error && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-full" aria-hidden>
          <img src={pinSvg('#0e5fd8')} width={36} height={46} alt="" />
        </div>
      )}
      {error && (
        <div
          role="alert"
          className={`absolute inset-0 z-10 flex overflow-y-auto bg-surface/96 text-center ${
            onFallbackToList ? 'px-5 pb-20 pt-36' : 'p-3'
          }`}
        >
          <div className={`m-auto w-full max-w-xs rounded-2xl bg-white shadow-xs ${onFallbackToList ? 'p-5' : 'p-3.5'}`}>
            {onFallbackToList && (
              <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl bg-brand-soft text-brand">
                <MapPinOff className="h-5 w-5" />
              </div>
            )}
            <p className={`font-bold text-ink ${onFallbackToList ? 'text-base' : 'text-base'}`}>{error.title}</p>
            <p className={`mt-1 leading-relaxed text-slate-600 ${onFallbackToList ? 'text-sm' : 'text-sm'}`}>{error.detail}</p>
            <div className={`flex flex-col gap-2 ${onFallbackToList ? 'mt-4' : 'mt-2.5'}`}>
              {onFallbackToList && (
                <button
                  type="button"
                  onClick={onFallbackToList}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand px-4 text-base font-semibold text-white active:bg-brand-dark"
                >
                  <List className="h-4 w-4" />
                  切换到列表视图
                </button>
              )}
              <button
                type="button"
                onClick={() => setRetrySeq((n) => n + 1)}
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100"
              >
                <RotateCcw className="h-4 w-4" />
                重试加载地图
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const MapView = memo(MapViewInner);
export default MapView;
