import {
  getValidVerifiedProfiles,
  type VerifiedProfileRecord,
} from '../../../shared/passability.js';
import {
  buildRouteSummary, classifyObstacleForProfile, compareAlongRoute, hasVerifiedClearOnCorridor,
  isCorridorRelevantIssue, isFreshRoutePass, isTrustedPassableForRoute, shouldIncludeFixedOnRoute,
  type LatLng, type MobilityProfile, type RouteAccessibilityReport, type RouteCandidateIssue,
  type RouteObstacle, type WalkingRoute,
} from '../../../shared/route.js';

export { buildRouteSummary, classifyObstacleForProfile, formatMetersZh, normalizeMobilityProfile } from '../../../shared/route.js';
export type {
  LatLng, MobilityProfile, RouteAccessibilityReport, RouteCandidateIssue, RouteObstacle, WalkingRoute,
} from '../../../shared/route.js';

const PI = Math.PI;
const EARTH_A = 6378245.0;
const EARTH_EE = 0.00669342162296594323;
const EARTH_R = 6371000;

function tLat(x: number, y: number): number {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  r += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return r;
}

function tLng(x: number, y: number): number {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  r += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return r;
}

function gcjOffset(lat: number, lng: number): { dLat: number; dLng: number } | null {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return null;
  let dLat = tLat(lng - 105, lat - 35);
  let dLng = tLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EARTH_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((EARTH_A * (1 - EARTH_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((EARTH_A / sqrtMagic) * Math.cos(radLat) * PI);
  return { dLat, dLng };
}

export function gcj02ToWgs84(lat: number, lng: number): LatLng {
  const off = gcjOffset(lat, lng);
  return off ? { lat: lat - off.dLat, lng: lng - off.dLng } : { lat, lng };
}

export function wgs84ToGcj02(lat: number, lng: number): LatLng {
  const off = gcjOffset(lat, lng);
  return off ? { lat: lat + off.dLat, lng: lng + off.dLng } : { lat, lng };
}

/** 两点球面距离（米） */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(Math.max(0, 1 - s)));
}

/** 以某点为圆心的经纬度外包框，用于 SQLite 范围索引预过滤 */
export function boundingBox(lat: number, lng: number, radiusMeters: number) {
  // 使用与 distanceMeters 一致的地球半径，避免漏掉恰在 50 米以内的点。
  const latDelta = (radiusMeters / EARTH_R) * (180 / PI);
  const edgeLat = Math.min(90, Math.abs(lat) + latDelta);
  const lngDelta = Math.min(180, latDelta / Math.cos((edgeLat * PI) / 180));
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  };
}

/** 折线外扩缓冲区后的经纬度外包框 */
export function polylineBounds(points: LatLng[], padMeters: number) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const midLat = (minLat + maxLat) / 2;
  const latPad = padMeters / 111_320;
  const lngPad = padMeters / (111_320 * Math.max(0.15, Math.cos((midLat * PI) / 180)));
  return {
    minLat: minLat - latPad,
    maxLat: maxLat + latPad,
    minLng: minLng - lngPad,
    maxLng: maxLng + lngPad,
  };
}

/** 解码腾讯位置服务步行规划返回的前向差分压缩 polyline */
export function decodeTencentPolyline(raw: number[]): LatLng[] {
  if (!Array.isArray(raw) || raw.length < 2) return [];
  const coors = raw.map(Number);
  for (let i = 2; i < coors.length; i++) {
    coors[i] = coors[i - 2] + coors[i] / 1_000_000;
  }
  const points: LatLng[] = [];
  for (let i = 0; i + 1 < coors.length; i += 2) {
    const lat = coors[i];
    const lng = coors[i + 1];
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      points.push({ lat, lng });
    }
  }
  return points;
}

/** 构造直线插值折线（仅当外部路线服务全部不可用时的平滑兜底） */
export function interpolateStraightRoute(from: LatLng, to: LatLng, steps = 16): WalkingRoute {
  const n = Math.max(2, steps);
  const polyline: LatLng[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    polyline.push({
      lat: from.lat + (to.lat - from.lat) * t,
      lng: from.lng + (to.lng - from.lng) * t,
    });
  }
  const straight = distanceMeters(from, to);
  const distance = Math.max(10, Math.round(straight * 1.15));
  return {
    distanceMeters: distance,
    durationMinutes: Math.max(1, Math.round(distance / 75)),
    polyline,
    source: 'straight',
    estimated: true,
  };
}

/**
 * 将点投影到步行折线上，返回：
 * - offsetMeters：点到路线最近线段的垂直距离（米）
 * - alongMeters：从起点沿路线行走到该投影点的累计步行距离（米）
 */
export function projectPointToRoute(point: LatLng, polyline: LatLng[]): { offsetMeters: number; alongMeters: number } {
  if (polyline.length === 0) return { offsetMeters: Infinity, alongMeters: 0 };
  if (polyline.length === 1) return { offsetMeters: distanceMeters(point, polyline[0]), alongMeters: 0 };

  const refLatRad = (polyline[0].lat * PI) / 180;
  const metersPerLat = 111_320;
  const metersPerLng = 111_320 * Math.max(0.15, Math.cos(refLatRad));
  const px = (point.lng - polyline[0].lng) * metersPerLng;
  const py = (point.lat - polyline[0].lat) * metersPerLat;

  let bestDistSq = Infinity;
  let bestAlong = 0;
  let cumDist = 0;

  let ax = 0;
  let ay = 0;
  for (let i = 0; i < polyline.length - 1; i++) {
    const b = polyline[i + 1];
    const bx = (b.lng - polyline[0].lng) * metersPerLng;
    const by = (b.lat - polyline[0].lat) * metersPerLat;
    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);

    let t = 0;
    if (segLenSq > 1e-6) {
      t = ((px - ax) * dx + (py - ay) * dy) / segLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    const distSq = (px - projX) ** 2 + (py - projY) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestAlong = cumDist + t * segLen;
    }

    cumDist += segLen;
    ax = bx;
    ay = by;
  }

  return { offsetMeters: Math.sqrt(bestDistSq), alongMeters: bestAlong };
}

/**
 * 将沿途同一位置且同类型的重复上报聚合成单条代表点位（保留最严重/最新记录并汇总上报次数），
 * 不同类型的独立隐患绝不互相吞并，实时通行状态按保守原则聚合（任一仍挡道则报挡道，全部近期确认可通行才报可通行）。
 */
export function mergeDuplicateRouteObstacles(
  raw: RouteObstacle[],
  nowMs = Date.now(),
  profile: MobilityProfile = 'all',
): RouteObstacle[] {
  if (raw.length === 0) return [];
  const groups: RouteObstacle[][] = [];

  for (const item of raw) {
    let matched: RouteObstacle[] | null = null;
    for (const g of groups) {
      const rep = g[0];
      if (item.category !== rep.category) continue;
      // 复发提醒到期后会移出路线，不能连带移除同处未结案的独立记录。
      if ((item.status === 'fixed') !== (rep.status === 'fixed')) continue;
      const d = distanceMeters(item, rep);
      // 60m 内同类型路障归为同一处重复上报；不同类型绝不合并，避免把「单车已移走」误盖到「盲道砖破损」上
      if (d <= 60) {
        matched = g;
        break;
      }
    }
    if (matched) matched.push(item);
    else groups.push([item]);
  }

  return groups
    .map((g) => {
      const sorted = [...g].sort(
        (a, b) =>
          (a.priority === 'critical' ? 0 : 1) - (b.priority === 'critical' ? 0 : 1) ||
          b.severity - a.severity ||
          b.confirmCount - a.confirmCount ||
          b.createdAt - a.createdAt,
      );
      const best = sorted[0];
      const earliestAlong = g.reduce((min, x) => Math.min(min, x.alongMeters), Infinity);
      const totalConfirm = g.reduce((acc, x) => acc + (x.confirmCount || 0), 0);

      // 安全保守原则聚合实时通行信号：
      // 1) 若同组内任一点位有近期「仍挡道」，按「仍挡道」提示；
      // 2) 仅当同组所有点位均在 24h 内确认「现在可以走了」，才整体提示可通行；
      // 3) 否则不传播单点可通行状态，防止遮蔽未确认隐患。
      const freshBlocked = g
        .filter((x) => isFreshRoutePass(x, nowMs) && x.passStatus === 'blocked')
        .sort((a, b) => (b.passAt || 0) - (a.passAt || 0))[0];
      const allFreshPassable = g.every((x) => isTrustedPassableForRoute(x, nowMs));
      // 整组可通行只在最早一条确认仍有效时成立。
      const earliestPassable = allFreshPassable
        ? g.reduce((a, b) => ((a.passAt || 0) <= (b.passAt || 0) ? a : b))
        : undefined;
      const pickedPass = freshBlocked || earliestPassable;
      const latestHandledAt = g.reduce((max, x) => Math.max(max, x.handledAt || 0), 0) || null;
      const latestCreatedAt = g.reduce((max, x) => Math.max(max, x.createdAt || 0), 0) || best.createdAt;
      // 若同组任一已整改点位尚未经某人群实测，保守取各点位有效实测人群的交集（并取最早实测时间），防止遮蔽待实测隐患
      const anyUnverifiedFixed = best.status === 'fixed' && g.some((x) => !x.userVerifiedAt);
      let mergedVerifiedProfiles: VerifiedProfileRecord[] | undefined;
      if (best.status === 'fixed') {
        const perItem = g.map((x) => getValidVerifiedProfiles(x, nowMs));
        if (perItem.length === 1) {
          mergedVerifiedProfiles = perItem[0];
        } else if (perItem.every((list) => list.length > 0)) {
          const common: VerifiedProfileRecord[] = [];
          for (const rec of perItem[0]) {
            const matchedAcross = perItem.map((list) => list.find((item) => item.profile === rec.profile));
            if (matchedAcross.every((m): m is VerifiedProfileRecord => !!m)) {
              const earliestAt = matchedAcross.reduce((min, m) => Math.min(min, m.at), Infinity);
              common.push({ profile: rec.profile, at: earliestAt });
            }
          }
          mergedVerifiedProfiles = common;
        } else {
          mergedVerifiedProfiles = [];
        }
      }

      const merged: RouteObstacle = {
        ...best,
        alongMeters: earliestAlong,
        confirmCount: totalConfirm,
        reportCount: g.length,
        createdAt: latestCreatedAt,
        handledAt: latestHandledAt,
        userVerifiedAt: anyUnverifiedFixed ? null : best.userVerifiedAt,
        userVerifiedProfile: anyUnverifiedFixed ? '' : best.userVerifiedProfile,
        verifiedProfiles: mergedVerifiedProfiles,
        aiVerifiedFixed: anyUnverifiedFixed ? g.every((x) => !!x.aiVerifiedFixed) : best.aiVerifiedFixed,
        passStatus: pickedPass?.passStatus ?? '',
        passAt: pickedPass?.passAt ?? null,
        passBy: pickedPass?.passBy ?? '',
        passNearby: pickedPass?.passNearby ?? false,
        passIsGuest: pickedPass?.passIsGuest ?? false,
      };
      const cls = classifyObstacleForProfile(merged, profile, nowMs);
      return { ...merged, ...cls };
    })
    .sort(compareAlongRoute);
}

/** 端到端分析沿途未整改路障、结构性整改待对应人群走通点位及近期现场确认信号，返回完整走廊候选集供前端切换人群时无损重算 */
export function analyzeRouteAccessibility(
  route: WalkingRoute,
  candidates: RouteCandidateIssue[],
  profile: MobilityProfile = 'all',
  bufferMeters = 50,
  nowMs = Date.now(),
): RouteAccessibilityReport {
  const rawCorridor: RouteObstacle[] = [];
  for (const item of candidates) {
    if (!isCorridorRelevantIssue(item, nowMs)) continue;
    const { offsetMeters, alongMeters } = projectPointToRoute(item, route.polyline);
    if (offsetMeters <= bufferMeters) {
      const { priority, focusReason } = classifyObstacleForProfile(item, 'all', nowMs);
      rawCorridor.push({
        ...item,
        alongMeters: Math.round(alongMeters),
        offsetMeters: Math.round(offsetMeters),
        priority,
        focusReason,
        reportCount: 1,
      });
    }
  }

  rawCorridor.sort(compareAlongRoute);
  const corridorCandidates = mergeDuplicateRouteObstacles(rawCorridor, nowMs, 'all');
  const obstacles = corridorCandidates
    .filter((o) => shouldIncludeFixedOnRoute(o, nowMs, profile))
    .map((o) => ({ ...o, ...classifyObstacleForProfile(o, profile, nowMs) }))
    .sort(compareAlongRoute);
  const hasRecentClear = hasVerifiedClearOnCorridor(corridorCandidates, profile, nowMs);

  const distance = Math.round(route.distanceMeters);
  const duration = Math.max(1, Math.round(route.durationMinutes));
  const { rating, summary, speechText, criticalCount } = buildRouteSummary(
    distance,
    duration,
    obstacles,
    profile,
    nowMs,
    route.estimated,
    hasRecentClear,
  );

  return {
    profile,
    distanceMeters: distance,
    durationMinutes: duration,
    source: route.source,
    estimated: route.estimated,
    polyline: route.polyline,
    rating,
    summary,
    speechText,
    totalCount: obstacles.length,
    rawReportCount: obstacles.reduce((sum, o) => sum + (o.reportCount || 1), 0),
    criticalCount,
    obstacles,
    corridorCandidates,
  };
}
