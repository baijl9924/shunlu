import {
  computeSlaStatus,
  DYNAMIC_STALE_MS,
  formatDateInputCST,
  formatMonthDayCST,
  getValidVerifiedProfiles,
  hasExpiredWalkthrough,
  isAiOnlyStructuralUnverified,
  isDynamicObstacle,
  isPassabilityFresh,
  isStaleDynamicIssue,
  isStructuralHazard,
  isTrustedPassableForSafety,
  isWalkthroughCurrentlyValid,
  ONSITE_VERIFY_RADIUS_M,
  PASSABILITY_FRESH_MS,
  PASSABILITY_ROUTE_MS,
  REPORT_CHANNELS,
  VERIFIER_PROFILES,
  verifierProfileLabel,
  walkthroughValidMs,
  type SlaStatus,
  type VerifiedProfileRecord,
  type VerifierProfile,
} from '../../../shared/passability';
import { DEFAULT_PILOT_ZONE, getPilotZone, PILOT_ZONES, type PilotZoneConfig } from '../../../shared/pilot';

export {
  computeSlaStatus,
  DEFAULT_PILOT_ZONE,
  DYNAMIC_STALE_MS,
  formatDateInputCST,
  formatMonthDayCST,
  getPilotZone,
  getValidVerifiedProfiles,
  hasExpiredWalkthrough,
  isAiOnlyStructuralUnverified,
  isDynamicObstacle,
  isStaleDynamicIssue,
  isStructuralHazard,
  isTrustedPassableForSafety,
  isWalkthroughCurrentlyValid,
  ONSITE_VERIFY_RADIUS_M,
  PASSABILITY_FRESH_MS,
  PASSABILITY_ROUTE_MS,
  PILOT_ZONES,
  REPORT_CHANNELS,
  VERIFIER_PROFILES,
  verifierProfileLabel,
  walkthroughValidMs,
};
export type { PilotZoneConfig, SlaStatus, VerifiedProfileRecord, VerifierProfile };

export type IssueStatus = 'pending' | 'reported' | 'processing' | 'fixed';
export type PassStatus = '' | 'passable' | 'blocked';

export const PUBLIC_HANDLER_ROLES = ['热心路人', '高校志愿者'] as const;
export const OFFICIAL_HANDLER_ROLES = ['校园后勤·物业', '社区网格员', '市政/城管联动'] as const;
export const HANDLER_ROLES = [...PUBLIC_HANDLER_ROLES, ...OFFICIAL_HANDLER_ROLES] as const;
export type HandlerRole = (typeof HANDLER_ROLES)[number];

export function isPassFresh(passAt?: number | null, windowMs = PASSABILITY_FRESH_MS): boolean {
  return isPassabilityFresh(passAt, Date.now(), windowMs);
}

/** 是否应在列表/卡片上展示实时通行胶囊（仅展示可信的可通行反馈；已整改点位仅展示复发挡道告警） */
export function shouldShowPassPill(
  issue: Pick<Issue, 'status' | 'passStatus' | 'passAt' | 'passNearby' | 'passIsGuest' | 'category' | 'severity'>,
  windowMs = PASSABILITY_FRESH_MS,
): boolean {
  if (issue.passStatus === 'blocked') return isPassFresh(issue.passAt, windowMs);
  return issue.status !== 'fixed' && isTrustedPassableForSafety(issue, windowMs);
}

export type Issue = {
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
  department: string;
  channel: '12345' | '12315';
  reportText: string;
  photo: string;
  status: IssueStatus;
  hidden: boolean;
  confirmCount: number;
  recurrenceCount?: number;
  nickname: string;
  isGuestAuthor?: boolean;
  aiVerifiedFixed?: boolean;
  aiVerifyNote?: string;
  aiVerifiedAt?: number | null;
  userVerifiedAt?: number | null;
  userVerifiedBy?: string;
  userVerifiedProfile?: string;
  verifiedProfiles?: VerifiedProfileRecord[];
  userVerifiedChecks?: string[];
  userVerifiedNote?: string;
  userVerifiedNearby?: boolean;
  handlerName?: string;
  handlerRole?: string;
  handlerOrg?: string;
  handlerNote?: string;
  handledAt?: number | null;
  expectedFixAt?: number | null;
  isAdminResolved?: boolean;
  reportedAt?: number | null;
  reportChannelUsed?: string;
  reportTicketNo?: string;
  reportReceiptPhoto?: string | null;
  reportSubmittedBy?: string;
  resolvedAt?: number | null;
  pilotZone?: string;
  slaStatus?: SlaStatus;
  overdueDays?: number;
  passStatus?: PassStatus;
  passAt?: number | null;
  passBy?: string;
  passNearby?: boolean;
  passIsGuest?: boolean;
  passDistance?: number | null;
  passNote?: string;
  createdAt: number;
};

export type ActionableIssue = Issue & {
  distanceMeters: number | null;
  hoursSinceActivity: number;
  daysSinceReported: number | null;
  needsRecheck: boolean;
  actionScore: number;
};

export type ActionableResponse = {
  counts: {
    pending: number;
    reported: number;
    processing: number;
    fixed: number;
    awaitingVerify?: number;
    needConfirm: number;
  };
  needConfirm: ActionableIssue[];
  items: ActionableIssue[];
  nextOffset?: number | null;
};

export type PilotOverview = {
  zone: PilotZoneConfig;
  matchedInRadius?: boolean;
  scopeNote?: string;
  funnel: {
    discovered: number;
    reported: number;
    withTicket: number;
    processing: number;
    photoFixed: number;
    userVerified: number;
    awaitingVerify: number;
    overdue: number;
  };
  items: Issue[];
  nearbyReferenceItems?: Issue[];
};

export type NearbyIssue = Issue & {
  distanceMeters: number;
  sameCategory: boolean;
  mine: boolean;
  confirmedByMe: boolean;
};

export type PlaceItem = {
  title: string;
  address: string;
  city: string;
  district: string;
  lat: number;
  lng: number;
};

export type IssueUpdateType =
  | 'reported'
  | 'claimed'
  | 'processing'
  | 'passable'
  | 'still_blocked'
  | 'fixed'
  | 'fixed_claim'
  | 'recheck'
  | 'reopened'
  | 'user_verified'
  | 'walkthrough_failed'
  | 'reset'
  | 'note';

export type IssueDetail = Issue & {
  confirmed: boolean;
  reportedByMe: boolean;
  mine: boolean;
  canManage: boolean;
  isHandler?: boolean;
  canEditReportReceipt?: boolean;
  updates: {
    id: string;
    type: IssueUpdateType;
    note: string;
    photo: string | null;
    aiVerdict?: '' | 'fixed' | 'not_fixed' | 'uncertain';
    aiConfidence?: number;
    aiReason?: string;
    roleLabel?: string;
    nearby?: boolean;
    distanceMeters?: number | null;
    verifierProfile?: string;
    verifyChecks?: string[];
    ticketNo?: string;
    channelUsed?: string;
    handlerOrg?: string;
    expectedFixAt?: number | null;
    createdAt: number;
    nickname: string;
  }[];
};

export type Config = { tmapKey: string; aiMock: boolean; categories: string[] };

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '';
export const assetUrl = (p: string) => (p.startsWith('http') ? p : API_BASE + p);

const TOKEN_KEY = 'shunlu.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const setToken = (t: string) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

/** 带用户/管理员鉴权头拉取私有图片（如草稿预览图、管理后台待复核图）并返回本地 Object URL */
export async function fetchAuthedBlobUrl(path: string): Promise<string> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers['x-user-token'] = token;
  const admin = sessionStorage.getItem('shunlu.admin');
  if (admin) headers['x-admin-token'] = admin;
  const url = path.startsWith('http') ? path : API_BASE + path;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error('图片加载失败');
  return URL.createObjectURL(await res.blob());
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  const token = getToken();
  if (token) headers['x-user-token'] = token;
  const admin = sessionStorage.getItem('shunlu.admin');
  if (admin) headers['x-admin-token'] = admin;
  let body = init.body;
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  const res = await fetch(API_BASE + path, { ...init, headers, body });
  const data = await res.json().catch((e) => {
    if (init.signal?.aborted) throw e;
    return {};
  });
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data as T;
}

export const STATUS_TEXT: Record<Issue['status'], string> = {
  pending: '待反映',
  reported: '已反映',
  processing: '处理中',
  fixed: '已整改',
};
export const STATUS_COLOR: Record<Issue['status'], string> = {
  pending: '#dc2626',
  reported: '#b45309',
  processing: '#0e5fd8',
  fixed: '#047857',
};
/** 绿色只给「在有效期内有人走通」。列表、地图、图例一律从这里取色，不再各写各的 */
export const UNVERIFIED_FIXED_COLOR = '#475569';
export function issueStatusColor(i: {
  status: Issue['status'];
  category?: string;
  userVerifiedAt?: number | null;
  userVerifiedProfile?: string;
  verifiedProfiles?: VerifiedProfileRecord[];
}): string {
  return i.status === 'fixed' && !isWalkthroughCurrentlyValid(i) ? UNVERIFIED_FIXED_COLOR : STATUS_COLOR[i.status];
}
export const SEVERITY_TEXT: Record<number, string> = { 1: '轻微不便', 2: '影响通行', 3: '安全隐患' };

export function timeAgo(ts: number) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

export function formatElapsedZh(ms: number) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins} 分钟`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} 小时`;
  return `${Math.round(hrs / 24)} 天`;
}

export type FreshnessSummary = {
  text: string;
  tone: 'verified' | 'fresh' | 'stale' | 'ai_only' | 'danger' | 'neutral';
};

/** 统一回答「什么时候发现、最近有没有人确认」的简洁中文时效描述 */
export function formatFreshnessLine(
  issue: Pick<
    Issue,
    | 'createdAt'
    | 'status'
    | 'category'
    | 'severity'
    | 'passStatus'
    | 'passAt'
    | 'passNearby'
    | 'passIsGuest'
    | 'handledAt'
    | 'aiVerifiedFixed'
    | 'userVerifiedAt'
    | 'userVerifiedProfile'
    | 'verifiedProfiles'
    | 'userVerifiedNearby'
  >,
): FreshnessSummary {
  const foundLabel = `${timeAgo(issue.createdAt)}发现`;
  if (issue.passStatus === 'blocked' && isPassFresh(issue.passAt)) {
    const loc = issue.passNearby ? '现场' : '';
    return {
      text: `${foundLabel} · ${timeAgo(issue.passAt!)}${loc}确认还挡着`,
      tone: 'danger',
    };
  }
  if (issue.status === 'fixed') {
    if (isWalkthroughCurrentlyValid(issue)) {
      const valid = getValidVerifiedProfiles(issue);
      const role =
        valid.length > 1
          ? valid.map((v) => verifierProfileLabel(v.profile)).join('、')
          : verifierProfileLabel(valid[0]?.profile || issue.userVerifiedProfile);
      const latestAt = valid.length > 0 ? Math.max(...valid.map((v) => v.at)) : issue.userVerifiedAt!;
      const loc = issue.userVerifiedNearby ? '现场' : '';
      return {
        text: `${foundLabel} · ${timeAgo(latestAt)}${role}${loc}走通确认`,
        tone: 'verified',
      };
    }
    if (hasExpiredWalkthrough(issue)) {
      const days = Math.round(walkthroughValidMs(issue.category) / 86400_000);
      return {
        text: `${foundLabel} · 上次走通确认已超 ${days} 天（请留意）`,
        tone: 'stale',
      };
    }
    if (issue.aiVerifiedFixed) {
      return {
        text: `${foundLabel} · 照片里已清理`,
        tone: 'ai_only',
      };
    }
    return {
      text: `${foundLabel} · 已标为修好`,
      tone: 'ai_only',
    };
  }
  if (isTrustedPassableForSafety(issue)) {
    return {
      text: `${foundLabel} · ${timeAgo(issue.passAt!)}现场确认现在能走`,
      tone: 'fresh',
    };
  }
  if (isStaleDynamicIssue(issue)) {
    return {
      text: `${foundLabel} · 超过48小时没人看过（可能已变化）`,
      tone: 'stale',
    };
  }
  if (issue.handledAt && (!issue.passAt || issue.handledAt >= issue.passAt)) {
    return {
      text: `${foundLabel} · ${timeAgo(issue.handledAt)}有跟进更新`,
      tone: 'neutral',
    };
  }
  if (issue.passAt) {
    return {
      text: `${foundLabel} · 最近有人看过是在 ${timeAgo(issue.passAt)}`,
      tone: 'neutral',
    };
  }
  return {
    text: `${foundLabel} · 最近没人确认`,
    tone: 'neutral',
  };
}
