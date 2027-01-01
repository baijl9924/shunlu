/** 实时通行确认在 48 小时内视为有效展示，24 小时内直接纳入出门前路线语音播报 */
export const PASSABILITY_FRESH_MS = 48 * 3600_000;
export const PASSABILITY_ROUTE_MS = 24 * 3600_000;
export const DYNAMIC_STALE_MS = 48 * 3600_000;
export const FRESH_DISCOVERY_MS = 24 * 3600_000;
export const REPORT_OVERDUE_ACCEPT_MS = 3 * 86400_000;
export const HANDLE_OVERDUE_FIX_MS = 7 * 86400_000;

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

type PassSignal = {
  category: string;
  severity: number;
  passStatus?: '' | 'blocked' | 'passable';
  passAt?: number | null;
  passIsGuest?: boolean;
  passNearby?: boolean;
};

export function isTrustedPassableForSafety(
  issue: PassSignal,
  windowMs = PASSABILITY_FRESH_MS,
  nowMs = Date.now(),
): boolean {
  if (issue.passStatus !== 'passable' || !isPassabilityFresh(issue.passAt, nowMs, windowMs)) return false;
  const isRemoteGuest = !!issue.passIsGuest && !issue.passNearby;
  if (isRemoteGuest && (issue.severity >= 3 || STRUCTURAL_HAZARDS.has(issue.category))) return false;
  return true;
}

/** 结构性物理破损已标为整改但尚未经轮椅/视障等实际使用者走通时（无论是否经过 AI 照片初审），路线排查仍须保留谨慎提醒 */
export function isAiOnlyStructuralUnverified(issue: {
  status: string;
  category: string;
  aiVerifiedFixed?: boolean;
  userVerifiedAt?: number | null;
}): boolean {
  return issue.status === 'fixed' && !issue.userVerifiedAt && isStructuralHazard(issue.category);
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 将日期输入（YYYY-MM-DD 或时间戳）按中国标准时间当日 23:59:59.999 解析，避免选当天即触发“处理超期” */
export function parseDateEndOfDayCST(raw: unknown, nowMs = Date.now()): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > nowMs - 365 * 86400_000 && raw < nowMs + 365 * 86400_000 ? Math.round(raw) : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{12,15}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > nowMs - 365 * 86400_000 && n < nowMs + 365 * 86400_000 ? Math.round(n) : null;
  }
  const m = DATE_ONLY_RE.exec(s);
  const parsed = m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T23:59:59.999+08:00`) : Date.parse(s);
  if (Number.isFinite(parsed) && parsed > nowMs - 365 * 86400_000 && parsed < nowMs + 365 * 86400_000) {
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
    if (issue.expectedFixAt && nowMs > issue.expectedFixAt) {
      return {
        slaStatus: 'overdue_fix',
        overdueDays: Math.max(1, Math.ceil((nowMs - issue.expectedFixAt) / 86400_000)),
      };
    }
    if (issue.handledAt && nowMs - issue.handledAt >= HANDLE_OVERDUE_FIX_MS) {
      return {
        slaStatus: 'overdue_fix',
        overdueDays: Math.max(1, Math.floor((nowMs - issue.handledAt) / 86400_000)),
      };
    }
  }
  return { slaStatus: 'normal', overdueDays: 0 };
}
