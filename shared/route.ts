import {
  isAiOnlyStructuralUnverified,
  isPassabilityFresh,
  isStaleDynamicIssue,
  isTrustedPassableForSafety,
  PASSABILITY_ROUTE_MS,
} from './passability.js';

export type LatLng = { lat: number; lng: number };

export type MobilityProfile = 'all' | 'wheelchair' | 'blind' | 'stroller';

export type WalkingRoute = {
  distanceMeters: number;
  durationMinutes: number;
  polyline: LatLng[];
  source: 'tencent' | 'osrm' | 'straight';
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
  rating: 'smooth' | 'caution' | 'warning';
  summary: string;
  speechText: string;
  totalCount: number;
  /** 合并去重前的原始沿途记录总数 */
  rawReportCount: number;
  criticalCount: number;
  obstacles: RouteObstacle[];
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

export function classifyObstacleForProfile(
  issue: Pick<RouteCandidateIssue, 'category' | 'severity'> & {
    status?: RouteCandidateIssue['status'];
    passStatus?: RouteCandidateIssue['passStatus'];
    passAt?: number | null;
    aiVerifiedFixed?: boolean;
    userVerifiedAt?: number | null;
  },
  profile: MobilityProfile,
  nowMs = Date.now(),
): { priority: 'critical' | 'normal'; focusReason: string } {
  const cfg = PROFILE_CONFIG[profile];
  if (issue.status === 'fixed') {
    // 近期路人明确确认「仍挡道」的复发告警优先级最高，绝不能被「照片初审待实测」降级
    const freshBlocked = issue.passStatus === 'blocked' && isPassabilityFresh(issue.passAt, nowMs, PASSABILITY_ROUTE_MS);
    if (freshBlocked) {
      const focus = profile === 'all' ? issue.severity >= 3 : cfg.focusCategories.has(issue.category);
      return { priority: focus ? 'critical' : 'normal', focusReason: '此前已整改，近期再次收到受阻反馈' };
    }
    if (
      isAiOnlyStructuralUnverified({
        status: issue.status,
        category: issue.category,
        aiVerifiedFixed: issue.aiVerifiedFixed,
        userVerifiedAt: issue.userVerifiedAt,
      })
    ) {
      return {
        priority: 'normal',
        focusReason: issue.aiVerifiedFixed
          ? '仅 AI 照片初审通过，尚未经轮椅/视障用户实测，请留意坡度与宽度'
          : '已标记整改，尚未经轮椅/视障用户实测，请留意坡度与宽度',
      };
    }
    const focus = profile === 'all' ? issue.severity >= 3 : cfg.focusCategories.has(issue.category);
    return { priority: focus ? 'critical' : 'normal', focusReason: '此前已整改，近期再次收到受阻反馈' };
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

export function shouldIncludeFixedOnRoute(o: RouteCandidateIssue, nowMs: number): boolean {
  if (o.status !== 'fixed') return true;
  if (o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs)) return true;
  if (isAiOnlyStructuralUnverified(o)) return true;
  return false;
}

/** 首次排查与切换出行需求共用排序。先播报仍有风险的点位，明确提示超 48 小时未复核的旧动态信息及仅照片初审待实测点位。 */
export function buildRouteSummary(
  distanceMetersValue: number,
  durationMinutes: number,
  obstacles: RouteObstacle[],
  profile: MobilityProfile,
  nowMs = Date.now(),
  estimated = false,
): Pick<RouteAccessibilityReport, 'rating' | 'summary' | 'speechText' | 'criticalCount'> {
  const distText = formatMetersZh(distanceMetersValue);
  const prefix = estimated ? '未取得步行路线，以下为直线估算，实际路况可能不同。' : '';
  if (!obstacles.length) {
    const summary = estimated
      ? `${prefix}约 ${distText}，附近暂无路障记录，无法判断实际道路能否通行。`
      : `全程 ${distText}（约步行 ${durationMinutes} 分钟），沿途暂未发现未整改路障，请留意实际路况。`;
    return { rating: estimated ? 'caution' : 'smooth', summary, speechText: summary, criticalCount: 0 };
  }

  const criticalCount = obstacles.filter((o) => o.priority === 'critical').length;
  const blocked = (o: RouteObstacle) => o.passStatus === 'blocked' && isFreshRoutePass(o, nowMs);
  const aiOnlyCaution = (o: RouteObstacle) => isAiOnlyStructuralUnverified(o) && !blocked(o);
  const urgent = (o: RouteObstacle) => o.priority === 'critical' || o.severity >= 3 || blocked(o);
  const passable: RouteObstacle[] = [];
  const active: RouteObstacle[] = [];
  for (const o of obstacles) {
    if (aiOnlyCaution(o)) {
      passable.push(o);
    } else if (isTrustedPassableForRoute(o, nowMs)) {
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
  const aiCautionCount = passable.filter(aiOnlyCaution).length;
  const recentPassCount = passable.length - aiCautionCount;
  const staleCount = active.filter((o) => isStaleDynamicIssue(o, nowMs)).length;
  const passHint = recentPassCount ? `，其中 ${recentPassCount} 处近期有路人确认现在可以走了` : '';
  const blockHint = countBlocked ? `，${countBlocked} 处近期有路人反馈仍挡道` : '';
  const aiHint = aiCautionCount ? `，${aiCautionCount} 处仅通过照片初审待实测` : '';
  const staleHint = !countBlocked && staleCount > 0 && staleCount === active.length ? '（均超过 48 小时未复核，现场可能已变化）' : '';
  const context = `${prefix}全程约 ${distText}，沿途有 ${countText}${focus}`;

  const summary = active.length
    ? `${context}${blockHint}${passHint}${aiHint}${staleHint}。${formatMetersZh(lead.alongMeters)}处${lead.title}，建议提前绕行。`
    : aiCautionCount > 0 && recentPassCount === 0
      ? `${context}，已通过照片初审但尚未经实际使用者实测，通行时请留意坡度与宽度。`
      : `${context}，均有路人在近 24 小时内确认现在可以走了${aiHint}，通行时仍请留意。`;

  const highlights = ordered
    .slice(0, 3)
    .map((o) => {
      const dup = o.reportCount > 1 ? `，共${o.reportCount}次上报` : '';
      let note = '';
      if (aiOnlyCaution(o)) {
        note = o.aiVerifiedFixed ? '，仅AI照片初审通过，尚未经实际使用者实测' : '，已标记整改，尚未经实际使用者实测';
      } else if (o.passAt && (blocked(o) || isTrustedPassableForRoute(o, nowMs))) {
        const who = o.passNearby ? '附近路人' : '路人';
        const signal = blocked(o) ? '目前仍挡道' : '现在可以走了';
        note = `，${formatPassAgeZh(o.passAt, nowMs)}${who}确认${signal}`;
      } else if (isStaleDynamicIssue(o, nowMs)) {
        note = `，${formatPassAgeZh(o.createdAt, nowMs)}发现，超48小时无人复核可能已变化`;
      }
      return `${formatMetersZh(o.alongMeters)}处，${o.title}（${o.category}${dup}${note}）`;
    })
    .join('；');
  const ending = active.length ? '建议提前规划绕行。' : '通行时仍请小心留意实际路况。';
  const speechText = `顺路出行提醒：${context}${blockHint}，预计步行 ${durationMinutes} 分钟。请注意：${highlights}。${ending}`;
  return { rating: active.some(urgent) ? 'warning' : 'caution', summary, speechText, criticalCount };
}

export function recomputeRouteForProfile(
  base: RouteAccessibilityReport,
  profile: MobilityProfile,
  nowMs = Date.now(),
): RouteAccessibilityReport {
  const obstacles = base.obstacles
    .filter((o) => shouldIncludeFixedOnRoute(o, nowMs))
    .map((o) => ({ ...o, ...classifyObstacleForProfile(o, profile, nowMs) }))
    .sort(compareAlongRoute);
  return {
    ...base,
    profile,
    obstacles,
    totalCount: obstacles.length,
    rawReportCount: obstacles.reduce((sum, o) => sum + (o.reportCount || 1), 0),
    ...buildRouteSummary(base.distanceMeters, base.durationMinutes, obstacles, profile, nowMs, base.estimated),
  };
}
