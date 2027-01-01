import { Hono } from 'hono';
import { planWalkingRoute, reverseGeocode, searchPlacesWithMeta } from '../geo.js';
import { clientIp, isValidLatLng, parseCoordinate, rateLimit } from '../lib/http.js';
import { queryRouteCandidates } from '../lib/issues.js';
import { analyzeRouteAccessibility, distanceMeters, normalizeMobilityProfile } from '../lib/spatial.js';

export const geoRoutes = new Hono();

geoRoutes.get('/api/geocode', async (c) => {
  if (!rateLimit(`geo:${clientIp(c)}`, 120, 600_000)) return c.json({ error: '请求过于频繁' }, 429);
  const lat = parseCoordinate(c.req.query('lat'));
  const lng = parseCoordinate(c.req.query('lng'));
  if (!isValidLatLng(lat, lng)) return c.json({ error: '坐标无效' }, 400);
  return c.json(await reverseGeocode(lat, lng));
});

geoRoutes.get('/api/place-search', async (c) => {
  if (!rateLimit(`place:${clientIp(c)}`, 60, 600_000)) return c.json({ error: '搜索过于频繁，请稍后再试' }, 429);
  const q = String(c.req.query('q') || '').trim().slice(0, 40);
  const region = String(c.req.query('region') || '').trim().slice(0, 20);
  if (!q) return c.json({ items: [], unavailable: false });
  const { items, unavailable } = await searchPlacesWithMeta(q, region || undefined);
  return c.json({
    items,
    unavailable,
    ...(unavailable ? { message: '搜索暂时不可用，可以在地图上直接选点' } : {}),
  });
});

/** 出门前查「这一路顺不顺」：规划步行路线并筛选沿途所有未整改无障碍路障，按出行需求分层提醒与生成语音总结 */
geoRoutes.post('/api/route/check', async (c) => {
  if (!rateLimit(`route:${clientIp(c)}`, 60, 600_000)) {
    return c.json({ error: '路线查询过于频繁，请稍后再试' }, 429);
  }
  const body = await c.req.json().catch(() => ({}));
  const fromLat = parseCoordinate(body?.from?.lat);
  const fromLng = parseCoordinate(body?.from?.lng);
  const toLat = parseCoordinate(body?.to?.lat);
  const toLng = parseCoordinate(body?.to?.lng);

  if (!isValidLatLng(fromLat, fromLng) || !isValidLatLng(toLat, toLng)) {
    return c.json({ error: '请先选择有效的起点和终点位置' }, 400);
  }

  const straight = distanceMeters({ lat: fromLat, lng: fromLng }, { lat: toLat, lng: toLng });
  if (straight < 15) {
    return c.json({ error: '起点和终点距离太近，请选择更远的目的地' }, 400);
  }
  if (straight > 30_000) {
    return c.json({ error: '步行顺路查询仅支持 30 公里以内行程，请重新选择目的地' }, 400);
  }

  const profile = normalizeMobilityProfile(body?.profile);
  const bufferMeters = Math.max(25, Math.min(100, Math.round(Number(body?.bufferMeters) || 55)));

  const route = await planWalkingRoute({ lat: fromLat, lng: fromLng }, { lat: toLat, lng: toLng });
  const nowMs = Date.now();
  const candidates = queryRouteCandidates(route.polyline, bufferMeters + 15, nowMs);
  const report = analyzeRouteAccessibility(route, candidates, profile, bufferMeters, nowMs);
  return c.json(report);
});
