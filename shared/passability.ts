/** 实时通行确认在 48 小时内视为有效展示，24 小时内直接纳入出门前路线语音播报 */
export const PASSABILITY_FRESH_MS = 48 * 3600_000;
export const PASSABILITY_ROUTE_MS = 24 * 3600_000;
export const DYNAMIC_STALE_MS = 48 * 3600_000;
export const FRESH_DISCOVERY_MS = 24 * 3600_000;
export const REPORT_OVERDUE_ACCEPT_MS = 3 * 86400_000;
export const HANDLE_OVERDUE_FIX_MS = 7 * 86400_000;
/** 现场确认「现在可以走了」及实测走通的定位半径阈值（米）：兼顾校园/城市楼宇 GPS 漂移与防远程误标 */
export const ONSITE_VERIFY_RADIUS_M = 300;
/** 实测走通有效期：无障碍电梯 7 天，坡道/盲道等其余结构性设施 180 天 */
export const WALKTHROUGH_ELEVATOR_VALID_MS = 7 * 86400_000;
export const WALKTHROUGH_STRUCTURAL_VALID_MS = 180 * 86400_000;

export type IssueStatus = 'pending' | 'reported' | 'processing' | 'fixed';
export type PassStatus = '' | 'passable' | 'blocked';

/** 普通市民与志愿者可直接使用的跟进身份 */
export const PUBLIC_HANDLER_ROLES = ['热心路人', '高校志愿者'] as const;
/** 官方/物业/网格等单位认证身份，须由管理员核实授权后方可使用 */
export const OFFICIAL_HANDLER_ROLES = ['校园后勤·物业', '社区网格员', '市政/城管联动'] as const;
export const HANDLER_ROLES = [...PUBLIC_HANDLER_ROLES, ...OFFICIAL_HANDLER_ROLES] as const;
export type HandlerRole = (typeof HANDLER_ROLES)[number];

export function isOfficialHandlerRole(raw: unknown): boolean {
  const s = String(raw || '').trim();
  return (OFFICIAL_HANDLER_ROLES as readonly string[]).includes(s) || s === '平台管理员';
}

export function normalizeHandlerRole(raw: unknown): HandlerRole {
  const s = String(raw || '').trim();
  return (HANDLER_ROLES as readonly string[]).includes(s) ? (s as HandlerRole) : '热心路人';
}

export const SEVERITY_TEXT: Record<number, string> = {
  1: '轻微不便',
  2: '影响通行',
  3: '安全隐患',
};

export function walkthroughValidMs(category?: string): number {
  return category === '无障碍电梯故障' ? WALKTHROUGH_ELEVATOR_VALID_MS : WALKTHROUGH_STRUCTURAL_VALID_MS;
}

export function isPassabilityFresh(passAt?: number | null, nowMs = Date.now(), windowMs = PASSABILITY_FRESH_MS): boolean {
  if (!passAt || !Number.isFinite(passAt)) return false;
  const age = nowMs - passAt;
  return age >= -60_000 && age <= windowMs;
}

/** 结构性物理破损隐患：不会自行消失，不得被远程未定位访客或纯照片初审静默降级安全告警 */
export const STRUCTURAL_HAZARDS = new Set([
  '盲道断头或损坏',
  '缺少坡道或坡道损坏',
  '坡道过陡',
  '台阶没有扶手',
  '无障碍电梯故障',
  '无障碍卫生间问题',
]);

/** 动态临时占道类：共享单车、违停、临时围挡可能次日清理或再次复发，超过 48 小时未复核需明确标注“可能已变化” */
export const DYNAMIC_OBSTACLES = new Set([
  '盲道被占用',
  '无障碍停车位被占',
  '其他',
  '其他障碍',
]);

export function isStructuralHazard(category?: string): boolean {
  return !!category && STRUCTURAL_HAZARDS.has(category);
}

export function isDynamicObstacle(category?: string): boolean {
  if (!category) return false;
  if (DYNAMIC_OBSTACLES.has(category)) return true;
  return !STRUCTURAL_HAZARDS.has(category);
}

export type VerifierProfile = 'wheelchair' | 'blind' | 'stroller' | 'elderly';

export const VERIFIER_PROFILES: {
  id: VerifierProfile;
  label: string;
  shortLabel: string;
  checks: string[];
}[] = [
  {
    id: 'wheelchair',
    label: '轮椅使用者实测',
    shortLabel: '轮椅实测',
    checks: ['坡度平缓不卡轮', '通道净宽够轮椅通过', '路口高差平顺无颠簸', '设施可独立操作'],
  },
  {
    id: 'blind',
    label: '视障出行者实测',
    shortLabel: '视障实测',
    checks: ['盲道连贯无占压断头', '地面平整无绊脚隐患', '路口提示盲道清晰', '扶手连续稳固'],
  },
  {
    id: 'stroller',
    label: '婴儿车推行实测',
    shortLabel: '婴儿车实测',
    checks: ['推行顺畅无需抬车', '通道宽度充足', '坡道平缓防滑'],
  },
  {
    id: 'elderly',
    label: '助行器/长者实测',
    shortLabel: '助行实测',
    checks: ['台阶有稳固扶手', '地面防滑无高差绊脚', '可安全缓慢通行'],
  },
];

export function normalizeVerifierProfile(raw: unknown): VerifierProfile | null {
  if (raw === 'wheelchair' || raw === 'blind' || raw === 'stroller' || raw === 'elderly') return raw;
  return null;
}

export function verifierProfileLabel(profile?: string): string {
  switch (profile) {
    case 'wheelchair':
      return '轮椅用户';
    case 'blind':
      return '视障用户';
    case 'stroller':
      return '婴儿车用户';
    case 'elderly':
      return '助行长者';
    default:
      return '实际使用者';
  }
}

export const REPORT_CHANNELS = [
  '12345 热线/小程序',
  '校园后勤·保卫处',
  '社区物业·网格员',
  '市政/城管部门',
  '12315 平台',
  '益心为公/公益诉讼',
] as const;

export type ReportChannelOption = (typeof REPORT_CHANNELS)[number];

export type VerifiedProfileRecord = {
  profile: VerifierProfile;
  at: number;
};

type PassSignal = {
  category: string;
  severity: number;
  status?: string;
  passStatus?: '' | 'blocked' | 'passable';
  passAt?: number | null;
  passIsGuest?: boolean;
  passNearby?: boolean;
};

/** 仅当在现场确认过「现在可以走了」且处于时效窗口内，才可作为安全放行信号（禁止所有非现场人员远程宣称可通行） */
export function isTrustedPassableForSafety(
  issue: PassSignal,
  windowMs = PASSABILITY_FRESH_MS,
  nowMs = Date.now(),
): boolean {
  if (issue.passStatus !== 'passable' || !isPassabilityFresh(issue.passAt, nowMs, windowMs)) return false;
  return !!issue.passNearby;
}

/**
 * 判断 1 秒「现在可以走了」轻确认是否允许把路障降级出活跃告警或评为绿色 smooth：
 * 未整改的结构性物理破损（坡道破损/过陡、盲道断头、无扶手、电梯故障等）不会因单次现场按键确认自行修复，
 * 必须走整改核验与对应人群实地走通闭环，严禁降级为绿色 smooth。
 */
export function canPassableDowngradeObstacle(
  issue: PassSignal,
  windowMs = PASSABILITY_FRESH_MS,
  nowMs = Date.now(),
): boolean {
  if (!isTrustedPassableForSafety(issue, windowMs, nowMs)) return false;
  if (issue.status !== 'fixed' && isStructuralHazard(issue.category)) return false;
  return true;
}

/** 提取某问题点当前仍处于有效期内的实测人群记录 */
export function getValidVerifiedProfiles(
  issue: {
    category?: string;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  nowMs = Date.now(),
): VerifiedProfileRecord[] {
  const ttl = walkthroughValidMs(issue.category);
  const raw: VerifiedProfileRecord[] = [];
  if (Array.isArray(issue.verifiedProfiles)) {
    raw.push(...issue.verifiedProfiles);
  } else if (issue.userVerifiedAt) {
    const p = normalizeVerifierProfile(issue.userVerifiedProfile);
    if (p) raw.push({ profile: p, at: issue.userVerifiedAt });
  }
  const latestByProfile = new Map<VerifierProfile, number>();
  for (const r of raw) {
    if (!Number.isFinite(r.at)) continue;
    const age = nowMs - r.at;
    if (age < -60_000 || age > ttl) continue;
    const prev = latestByProfile.get(r.profile) ?? 0;
    if (r.at > prev) latestByProfile.set(r.profile, r.at);
  }
  return [...latestByProfile.entries()].map(([profile, at]) => ({ profile, at }));
}

/** 判断某问题点是否拥有仍在有效期内的实测走通记录（避免过期电梯/设施仍被标为绿色可通行） */
export function isWalkthroughCurrentlyValid(
  issue: {
    status?: string;
    category?: string;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  nowMs = Date.now(),
): boolean {
  if (issue.status !== undefined && issue.status !== 'fixed') return false;
  if (getValidVerifiedProfiles(issue, nowMs).length > 0) return true;
  if (
    issue.userVerifiedAt &&
    !issue.userVerifiedProfile &&
    (!issue.verifiedProfiles || issue.verifiedProfiles.length === 0)
  ) {
    const age = nowMs - issue.userVerifiedAt;
    return age >= -60_000 && age <= walkthroughValidMs(issue.category);
  }
  return false;
}

/** 提取某问题点曾实测通过过但已超出有效期的最新记录，便于提示“实测已过期请留意” */
export function hasExpiredWalkthrough(
  issue: {
    category?: string;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  nowMs = Date.now(),
): boolean {
  const hasAny = Array.isArray(issue.verifiedProfiles)
    ? issue.verifiedProfiles.length > 0
    : !!issue.userVerifiedAt;
  return hasAny && getValidVerifiedProfiles(issue, nowMs).length === 0;
}

/**
 * 判断该结构性隐患的实测结果是否足以对指定出行人群安全放行：
 * - 轮椅：必须由轮椅用户本人实测走通
 * - 视障：必须由视障用户本人实测走通
 * - 婴儿车：婴儿车或轮椅用户走通均可算数
 * - 通用（all）：不直接静默放行，保留提醒并写明是谁走通过
 */
export function isWalkthroughValidForProfile(
  issue: {
    status?: string;
    category?: string;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  profile: 'all' | 'wheelchair' | 'blind' | 'stroller',
  nowMs = Date.now(),
): boolean {
  if (issue.status !== 'fixed') return false;
  const valid = getValidVerifiedProfiles(issue, nowMs);
  if (valid.length === 0) return false;
  if (profile === 'wheelchair') return valid.some((v) => v.profile === 'wheelchair');
  if (profile === 'blind') return valid.some((v) => v.profile === 'blind');
  if (profile === 'stroller') return valid.some((v) => v.profile === 'stroller' || v.profile === 'wheelchair');
  return false;
}

/** 结构性物理破损已标为整改，但尚未针对当前出行人群在有效期内走通（或处于通用模式需注明谁走通过） */
export function isAiOnlyStructuralUnverified(
  issue: {
    status: string;
    category: string;
    aiVerifiedFixed?: boolean;
    userVerifiedAt?: number | null;
    userVerifiedProfile?: string;
    verifiedProfiles?: VerifiedProfileRecord[];
  },
  profile: 'all' | 'wheelchair' | 'blind' | 'stroller' = 'all',
  nowMs = Date.now(),
): boolean {
  if (issue.status !== 'fixed' || !isStructuralHazard(issue.category)) return false;
  if (profile === 'all') {
    return getValidVerifiedProfiles(issue, nowMs).length === 0;
  }
  return !isWalkthroughValidForProfile(issue, profile, nowMs);
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function startOfDayCST(ts: number): number {
  const shifted = new Date(ts + 8 * 3600_000);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 8 * 3600_000;
}

/** 将日期输入（YYYY-MM-DD 或时间戳）按中国标准时间当日 23:59:59.999 解析，拒绝非法溢出日期与默认过去日期 */
export function parseDateEndOfDayCST(
  raw: unknown,
  nowMs = Date.now(),
  opts: { allowPast?: boolean } = {},
): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const minAllowed = opts.allowPast ? nowMs - 365 * 86400_000 : startOfDayCST(nowMs);
  const maxAllowed = nowMs + 365 * 86400_000;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= minAllowed && raw <= maxAllowed ? Math.round(raw) : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{12,15}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n >= minAllowed && n <= maxAllowed ? Math.round(n) : null;
  }
  const m = DATE_ONLY_RE.exec(s);
  let parsed: number;
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const day = Number(m[3]);
    if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(y, mo - 1, day));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() + 1 !== mo || probe.getUTCDate() !== day) {
      return null;
    }
    parsed = Date.parse(`${m[1]}-${m[2]}-${m[3]}T23:59:59.999+08:00`);
  } else {
    parsed = Date.parse(s);
  }
  if (Number.isFinite(parsed) && parsed >= minAllowed && parsed <= maxAllowed) {
    return parsed;
  }
  return null;
}

/** 按东八区格式化 YYYY-MM-DD（用于 <input type="date"> 回显） */
export function formatDateInputCST(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts + 8 * 3600_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 按东八区格式化「M月D日」 */
export function formatMonthDayCST(ts: number): string {
  const d = new Date(ts + 8 * 3600_000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

/** 判断未整改动态占道是否已超过 48 小时未复核（地图需降级提示“可能已变化”，避免旧信息误导） */
export function isStaleDynamicIssue(
  issue: {
    status: string;
    category: string;
    createdAt: number;
    passAt?: number | null;
    handledAt?: number | null;
  },
  nowMs = Date.now(),
): boolean {
  if (issue.status === 'fixed') return false;
  if (!isDynamicObstacle(issue.category)) return false;
  const lastTouch = Math.max(issue.createdAt || 0, issue.passAt || 0, issue.handledAt || 0);
  return nowMs - lastTouch > DYNAMIC_STALE_MS;
}

export type SlaStatus = 'normal' | 'overdue_accept' | 'overdue_fix' | 'closed';

/** 计算问题受理与整改 SLA 督办状态 */
export function computeSlaStatus(
  issue: {
    status: string;
    reportedAt?: number | null;
    handledAt?: number | null;
    expectedFixAt?: number | null;
  },
  nowMs = Date.now(),
): { slaStatus: SlaStatus; overdueDays: number } {
  if (issue.status === 'fixed') return { slaStatus: 'closed', overdueDays: 0 };
  if (issue.status === 'reported' && issue.reportedAt && nowMs - issue.reportedAt >= REPORT_OVERDUE_ACCEPT_MS) {
    return {
      slaStatus: 'overdue_accept',
      overdueDays: Math.max(1, Math.floor((nowMs - issue.reportedAt) / 86400_000)),
    };
  }
  if (issue.status === 'processing') {
    if (issue.expectedFixAt) {
      if (nowMs > issue.expectedFixAt) {
        return {
          slaStatus: 'overdue_fix',
          overdueDays: Math.max(1, Math.ceil((nowMs - issue.expectedFixAt) / 86400_000)),
        };
      }
      return { slaStatus: 'normal', overdueDays: 0 };
    }
    if (issue.handledAt && nowMs - issue.handledAt >= HANDLE_OVERDUE_FIX_MS) {
      return {
        slaStatus: 'overdue_fix',
        overdueDays: Math.max(1, Math.ceil((nowMs - (issue.handledAt + HANDLE_OVERDUE_FIX_MS)) / 86400_000)),
      };
    }
  }
  return { slaStatus: 'normal', overdueDays: 0 };
}
