import {
  canPassableDowngradeObstacle,
  getValidVerifiedProfiles,
  hasExpiredWalkthrough,
  isPassabilityFresh,
  isStaleDynamicIssue,
  isStructuralHazard,
  isTrustedPassableForSafety,
  isWalkthroughValidForProfile,
  PASSABILITY_ROUTE_MS,
  verifierProfileLabel,
  walkthroughValidMs,
  type VerifiedProfileRecord,
} from './passability.js';

export type LatLng = { lat: number; lng: number };

export type MobilityProfile = 'all' | 'wheelchair' | 'blind' | 'stroller';

export type WalkingRoute = {
  distanceMeters: number;
  durationMinutes: number;
  polyline: LatLng[];
  source: 'tencent' | 'straight';
  estimated: boolean;
};

export type RouteCandidateIssue = {
  id: string;
  lat: number;
  lng: number;
  address: string;
  city: string;
  district: string;
  category: string;
  severity: number;
  title: string;
  description: string;
  photo: string;
  status: 'pending' | 'reported' | 'processing' | 'fixed';
  confirmCount: number;
  passStatus?: '' | 'passable' | 'blocked';
  passAt?: number | null;
  passBy?: string;
  passNearby?: boolean;
  passIsGuest?: boolean;
  aiVerifiedFixed?: boolean;
  userVerifiedAt?: number | null;
  userVerifiedProfile?: string;
  verifiedProfiles?: VerifiedProfileRecord[];
  recurrenceCount?: number;
  handlerName?: string;
  handledAt?: number | null;
  createdAt: number;
};

export type RouteObstacle = RouteCandidateIssue & {
  alongMeters: number;
  offsetMeters: number;
  priority: 'critical' | 'normal';
  focusReason: string;
  /** 同位置合并后的上报次数（>= 1） */
  reportCount: number;
};

export type RouteAccessibilityReport = {
  profile: MobilityProfile;
  distanceMeters: number;
  durationMinutes: number;
  source: WalkingRoute['source'];
  estimated: boolean;
  polyline: LatLng[];
  rating: 'smooth' | 'unknown' | 'caution' | 'warning';
  summary: string;
  speechText: string;
  totalCount: number;
  /** 合并去重前的原始沿途记录总数 */
  rawReportCount: number;
  criticalCount: number;
  obstacles: RouteObstacle[];
  /** 沿途走廊全量候选点（供切换出行人群时前端重算，不丢失其他人群仍需提醒的已修好结构性点位及近期现场确认信号） */
  corridorCandidates?: RouteObstacle[];
};

type ProfileConfig = {
  label: string;
  focusCategories: Set<string>;
  focusReason: string;
};

const PROFILE_CONFIG: Record<MobilityProfile, ProfileConfig> = {
  all: {
    label: '无障碍',
    focusCategories: new Set(),
    focusReason: '高危无障碍路障',
  },
  wheelchair: {
    label: '轮椅通行',
    focusCategories: new Set([
      '缺少坡道或坡道损坏',
      '坡道过陡',
      '台阶没有扶手',
      '无障碍电梯故障',
      '无障碍卫生间问题',
      '无障碍停车位被占',
    ]),
    focusReason: '轮椅重点关注：坡道/台阶或无障碍设施受阻',
  },
  blind: {
    label: '视障通行',
    focusCategories: new Set(['盲道被占用', '盲道断头或损坏', '台阶没有扶手']),
    focusReason: '视障重点关注：盲道受阻或无扶手隐患',
  },
  stroller: {
    label: '婴儿车推行',
    focusCategories: new Set([
      '缺少坡道或坡道损坏',
      '坡道过陡',
      '台阶没有扶手',
      '无障碍电梯故障',
      '盲道被占用',
    ]),
    focusReason: '婴儿车重点关注：坡道台阶或通道占压',
  },
};

export function normalizeMobilityProfile(raw: unknown): MobilityProfile {
  if (raw === 'wheelchair' || raw === 'blind' || raw === 'stroller') return raw;
  return 'all';
}

function formatVerifiedWho(issue: Pick<RouteCandidateIssue, 'category' | 'userVerifiedAt' | 'userVerifiedProfile' | 'verifiedProfiles'>, nowMs: number): string {
  const valid = getValidVerifiedProfiles(issue, nowMs);
  if (valid.length === 0) return '';
  return valid.map((v) => verifierProfileLabel(v.profile)).join('、');
}

export function classifyObstacleForProfile(
  issue: Pick<RouteCandidateIssue, 'category' | 'severity'> & {
    status?: RouteCandidateIssue['status'];
    passStatus?: RouteCandidateIssue['passStatus'];
    passAt?: number | null;
    aiVerifiedFixed?: boolean;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  profile: MobilityProfile,
  nowMs = Date.now(),
): { priority: 'critical' | 'normal'; focusReason: string } {
  const cfg = PROFILE_CONFIG[profile];
  if (issue.status === 'fixed') {
    // 近期路人明确确认「仍挡道」的复发告警优先级最高
    const freshBlocked = issue.passStatus === 'blocked' && isPassabilityFresh(issue.passAt, nowMs, PASSABILITY_ROUTE_MS);
    if (freshBlocked) {
      const focus = profile === 'all' ? issue.severity >= 3 : cfg.focusCategories.has(issue.category);
      return { priority: focus ? 'critical' : 'normal', focusReason: '此前已修好，近期又有人反馈还挡着' };
    }
    if (isStructuralHazard(issue.category) && !isWalkthroughValidForProfile(issue, profile, nowMs)) {
      const who = formatVerifiedWho(issue, nowMs);
      if (who) {
        if (profile === 'all') {
          return {
            priority: 'normal',
            focusReason: `已有${who}走通，其他出行需求仍请留意现场情况`,
          };
        }
        return {
          priority: cfg.focusCategories.has(issue.category) ? 'critical' : 'normal',
          focusReason: `已有${who}走通，但还没有${PROFILE_CONFIG[profile].label}用户走过，请留意坡度与宽度`,
        };
      }
      if (hasExpiredWalkthrough(issue, nowMs)) {
        const days = Math.round(walkthroughValidMs(issue.category) / 86400_000);
        return {
          priority: 'normal',
          focusReason: `上次走通确认已超 ${days} 天，现场设施状态可能已变化，请留意`,
        };
      }
      return {
        priority: 'normal',
        focusReason: issue.aiVerifiedFixed
          ? '看照片已清理，但还没人走过，请留意坡度与宽度'
          : '已标为修好，但还没人走过，请留意坡度与宽度',
      };
    }
    return { priority: 'normal', focusReason: '已修好并经现场确认可通行' };
  }
  if (profile === 'all') {
    return issue.severity >= 3
      ? { priority: 'critical', focusReason: '高危安全隐患，建议绕行' }
      : { priority: 'normal', focusReason: '沿途未整改路障' };
  }
  if (cfg.focusCategories.has(issue.category)) {
    return { priority: 'critical', focusReason: cfg.focusReason };
  }
  return { priority: 'normal', focusReason: '沿途其他未整改路障' };
}

export function formatMetersZh(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} 米`;
  return `${(m / 1000).toFixed(1)} 公里`;
}

export function compareAlongRoute(a: RouteObstacle, b: RouteObstacle) {
  return a.alongMeters - b.alongMeters || a.priority.localeCompare(b.priority) || a.id.localeCompare(b.id);
}

export function isFreshRoutePass(o: RouteCandidateIssue, nowMs: number): boolean {
  return !!o.passStatus && isPassabilityFresh(o.passAt, nowMs, PASSABILITY_ROUTE_MS);
}

export function isTrustedPassableForRoute(o: RouteCandidateIssue, nowMs: number): boolean {
  return isTrustedPassableForSafety(o, PASSABILITY_ROUTE_MS, nowMs);
}

function formatPassAgeZh(ts: number, nowMs: number): string {
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs} 小时前`;
  return `${Math.floor(hrs / 24)} 天前`;
}

/** 走廊上是否值得保留进候选集合（供后续按任意出行人群重算，以及判断路段是否存在近期现场确认） */
export function isCorridorRelevantIssue(o: RouteCandidateIssue, nowMs: number): boolean {
  if (o.status !== 'fixed') return true;
  if (o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs)) return true;
  if (isStructuralHazard(o.category)) return true;
  if (isTrustedPassableForRoute(o, nowMs)) return true;
  if (getValidVerifiedProfiles(o, nowMs).length > 0) return true;
  return false;
}

export function shouldIncludeFixedOnRoute(
  o: RouteCandidateIssue,
  nowMs: number,
  profile: MobilityProfile = 'all',
): boolean {
  if (o.status !== 'fixed') return true;
  if (o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs)) return true;
  if (isStructuralHazard(o.category) && !isWalkthroughValidForProfile(o, profile, nowMs)) return true;
  return false;
}

/** 判断走廊上是否存在对当前人群有效的近期现场通行确认（无障碍物且有近期现场确认才可评为绿色 smooth） */
export function hasVerifiedClearOnCorridor(
  corridor: RouteCandidateIssue[],
  profile: MobilityProfile,
  nowMs: number,
): boolean {
  return corridor.some((o) => {
    if (o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs)) return false;
    if (o.status === 'fixed') {
      if (isStructuralHazard(o.category)) {
        return isWalkthroughValidForProfile(o, profile, nowMs);
      }
      return isTrustedPassableForRoute(o, nowMs) || getValidVerifiedProfiles(o, nowMs).length > 0;
    }
    return canPassableDowngradeObstacle(o, PASSABILITY_ROUTE_MS, nowMs);
  });
}

/** 首次排查与切换出行需求共用排序。没有记录的路线返回 unknown（灰色），仅当沿途有近期现场确认且无未解决路障时才给绿色 smooth。 */
export function buildRouteSummary(
  distanceMetersValue: number,
  durationMinutes: number,
  obstacles: RouteObstacle[],
  profile: MobilityProfile,
  nowMs = Date.now(),
  estimated = false,
  hasRecentClearConfirm = false,
): Pick<RouteAccessibilityReport, 'rating' | 'summary' | 'speechText' | 'criticalCount'> {
  const distText = formatMetersZh(distanceMetersValue);
  const prefix = estimated ? '未取得步行路线，以下为直线估算，实际路况可能不同。' : '';
  if (!obstacles.length) {
    if (estimated) {
      const summary = `${prefix}约 ${distText}，这条路还没有人记录过，无法判断实际道路能否通行。`;
      return { rating: 'unknown', summary, speechText: summary, criticalCount: 0 };
    }
    if (hasRecentClearConfirm) {
      const summary = `全程 ${distText}（约步行 ${durationMinutes} 分钟），沿途点位近期已有现场确认可通行，暂未发现阻碍。`;
      return { rating: 'smooth', summary, speechText: summary, criticalCount: 0 };
    }
    const summary = `全程 ${distText}（约步行 ${durationMinutes} 分钟），这条路还没有人记录过，不代表没有障碍，请留意实际路况。`;
    return { rating: 'unknown', summary, speechText: summary, criticalCount: 0 };
  }

  const criticalCount = obstacles.filter((o) => o.priority === 'critical').length;
  const blocked = (o: RouteObstacle) => o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs);
  const structuralCaution = (o: RouteObstacle) =>
    o.status === 'fixed' &&
    isStructuralHazard(o.category) &&
    !isWalkthroughValidForProfile(o, profile, nowMs) &&
    !blocked(o);
  const urgent = (o: RouteObstacle) => o.priority === 'critical' || o.severity >= 3 || blocked(o);
  const passable: RouteObstacle[] = [];
  const active: RouteObstacle[] = [];
  for (const o of obstacles) {
    if (structuralCaution(o)) {
      passable.push(o);
    } else if (canPassableDowngradeObstacle(o, PASSABILITY_ROUTE_MS, nowMs)) {
      passable.push(o);
    } else {
      active.push(o);
    }
  }

  const blockedItems = active.filter(blocked);
  const ordered = [
    ...blockedItems,
    ...active.filter((o) => !blocked(o) && urgent(o)),
    ...active.filter((o) => !urgent(o)),
    ...passable,
  ];
  const lead = ordered[0];
  const hasRecurrenceOrCaution = obstacles.some((o) => o.status === 'fixed');
  const countText = `${obstacles.length} 处${hasRecurrenceOrCaution ? '路况提醒' : '未整改路障'}`;
  const focus = profile !== 'all' && criticalCount ? `（${criticalCount} 处与${PROFILE_CONFIG[profile].label}相关）` : '';
  const countBlocked = blockedItems.length;
  const cautionItems = passable.filter(structuralCaution);
  const cautionCount = cautionItems.length;
  const recentPassCount = passable.length - cautionCount;
  const staleCount = active.filter((o) => isStaleDynamicIssue(o, nowMs)).length;
  const passHint = recentPassCount ? `，其中 ${recentPassCount} 处近期有现场确认现在可以走了` : '';
  const blockHint = countBlocked ? `，${countBlocked} 处近期有人反馈还挡着` : '';
  const aiHint = cautionCount ? `，${cautionCount} 处尚未经当前出行人群走通` : '';
  const staleHint = !countBlocked && staleCount > 0 && staleCount === active.length ? '（均超过 48 小时未复核，现场可能已变化）' : '';
  const context = `${prefix}全程约 ${distText}，沿途有 ${countText}${focus}`;

  const summary = active.length
    ? `${context}${blockHint}${passHint}${aiHint}${staleHint}。${formatMetersZh(lead.alongMeters)}处${lead.title}，建议提前绕行。`
    : cautionCount > 0 && recentPassCount === 0
      ? `${context}，尚未经当前出行人群走通，通行时请留意坡度与宽度。`
      : cautionCount > 0
        ? `${context}，其中 ${recentPassCount} 处近期有现场确认现在可以走了，${cautionCount} 处尚未经当前出行人群走通，通行时仍请留意。`
        : `${context}，均有现场路人在近 24 小时内确认现在可以走了，通行时仍请留意。`;

  const highlights = ordered
    .slice(0, 3)
    .map((o) => {
      const dup = o.reportCount > 1 ? `，共${o.reportCount}次上报` : '';
      let note = '';
      if (structuralCaution(o)) {
        const who = formatVerifiedWho(o, nowMs);
        note = who
          ? `，已有${who}走通，其他人群请留意`
          : hasExpiredWalkthrough(o, nowMs)
            ? '，上次实测已过期，请留意现场变化'
            : o.aiVerifiedFixed
              ? '，看照片已清理，还没人走过'
              : '，已标为修好，还没人走过';
      } else if (o.passAt && (blocked(o) || isTrustedPassableForRoute(o, nowMs))) {
        const who = o.passNearby ? '附近路人' : '路人';
        if (blocked(o)) {
          note = `，${formatPassAgeZh(o.passAt, nowMs)}${who}确认目前还挡着`;
        } else if (o.status !== 'fixed' && isStructuralHazard(o.category)) {
          note = `，${formatPassAgeZh(o.passAt, nowMs)}${who}确认现在可以走了（但设施尚未整改，请谨慎留意）`;
        } else {
          note = `，${formatPassAgeZh(o.passAt, nowMs)}${who}确认现在可以走了`;
        }
      } else if (isStaleDynamicIssue(o, nowMs)) {
        note = `，${formatPassAgeZh(o.createdAt, nowMs)}发现，超48小时无人复核可能已变化`;
      }
      return `${formatMetersZh(o.alongMeters)}处，${o.title}（${o.category}${dup}${note}）`;
    })
    .join('；');
  const ending = active.length ? '建议提前规划绕行。' : '通行时仍请小心留意实际路况。';
  const speechText = `顺路出行提醒：${context}${blockHint}，预计步行 ${durationMinutes} 分钟。请注意：${highlights}。${ending}`;
  const rating: RouteAccessibilityReport['rating'] = active.some(urgent)
    ? 'warning'
    : active.length === 0 && cautionCount === 0 && recentPassCount > 0 && !estimated
      ? 'smooth'
      : 'caution';
  return { rating, summary, speechText, criticalCount };
}

export function recomputeRouteForProfile(
  base: RouteAccessibilityReport,
  profile: MobilityProfile,
  nowMs = Date.now(),
): RouteAccessibilityReport {
  const sourcePool = base.corridorCandidates ?? base.obstacles;
  const obstacles = sourcePool
    .filter((o) => shouldIncludeFixedOnRoute(o, nowMs, profile))
    .map((o) => ({ ...o, ...classifyObstacleForProfile(o, profile, nowMs) }))
    .sort(compareAlongRoute);
  const hasRecentClear = hasVerifiedClearOnCorridor(sourcePool, profile, nowMs);
  return {
    ...base,
    profile,
    obstacles,
    corridorCandidates: sourcePool,
    totalCount: obstacles.length,
    rawReportCount: obstacles.reduce((sum, o) => sum + (o.reportCount || 1), 0),
    ...buildRouteSummary(base.distanceMeters, base.durationMinutes, obstacles, profile, nowMs, base.estimated, hasRecentClear),
  };
}
