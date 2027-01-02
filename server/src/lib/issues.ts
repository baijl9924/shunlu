import {
  computeSlaStatus,
  isWalkthroughCurrentlyValid,
  STRUCTURAL_HAZARDS,
  WALKTHROUGH_ELEVATOR_VALID_MS,
  WALKTHROUGH_STRUCTURAL_VALID_MS,
} from '../../../shared/passability.js';
import { PILOT_ZONES, type PilotZoneConfig } from '../../../shared/pilot.js';
import { db, type IssueRow, type IssueStatus } from '../db.js';
import { PASSABILITY_ROUTE_MS, scoreActionableIssue } from './recheck.js';
import { boundingBox, distanceMeters, polylineBounds, type LatLng, type RouteCandidateIssue } from './spatial.js';

/** SQL 端实测走通有效期判定（与 loadVerifiedProfilesMap + isWalkthroughCurrentlyValid 严格一致：兼顾远程补充实测，无障碍电梯 7 天、结构性设施 180 天，含 60s 时钟偏移余量） */
export function walkthroughValidSql(alias = 'i'): string {
  const latestWalkthroughTs = `MAX(
    COALESCE(${alias}.user_verified_at, 0),
    COALESCE((
      SELECT MAX(up.created_at)
      FROM updates up
      WHERE up.issue_id = ${alias}.id
        AND up.type = 'user_verified'
        AND up.verifier_profile IN ('wheelchair','blind','stroller','elderly')
        AND up.created_at > COALESCE(
          (SELECT MAX(r.created_at) FROM updates r
           WHERE r.issue_id = ${alias}.id AND r.type IN ('reopened','walkthrough_failed','reset')),
          0
        )
    ), 0)
  )`;
  return `COALESCE((? - NULLIF(${latestWalkthroughTs}, 0)) BETWEEN -60000 AND (CASE WHEN ${alias}.category = '无障碍电梯故障' THEN ${WALKTHROUGH_ELEVATOR_VALID_MS} ELSE ${WALKTHROUGH_STRUCTURAL_VALID_MS} END), 0)`;
}

export const ISSUE_SELECT = `
  SELECT i.*, u.nickname, u.is_guest AS is_guest_author,
    (SELECT COUNT(*) FROM confirmations c WHERE c.issue_id = i.id) AS confirm_count,
    (SELECT pu.is_guest FROM users pu WHERE pu.id = i.pass_user_id) AS pass_is_guest,
    (SELECT COUNT(*) FROM updates ru WHERE ru.issue_id = i.id AND ru.type IN ('reopened','walkthrough_failed')) AS recurrence_count
  FROM issues i JOIN users u ON u.id = i.user_id`;

export type EnrichedIssueRow = IssueRow & {
  confirm_count?: number;
  nickname?: string;
  is_guest_author?: number;
  pass_is_guest?: number | null;
  recurrence_count?: number;
};

function parseChecksJson(raw?: string): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function detectPilotZoneForCoord(lat: number, lng: number): string {
  for (const z of PILOT_ZONES) {
    if (distanceMeters({ lat, lng }, { lat: z.lat, lng: z.lng }) <= z.radiusMeters) {
      return z.id;
    }
  }
  return '';
}

export function loadVerifiedProfilesMap(rows: Pick<EnrichedIssueRow, 'id' | 'status' | 'user_verified_at' | 'user_verified_profile'>[]) {
  const fixedIds = rows.filter((r) => r.status === 'fixed').map((r) => r.id);
  const map = new Map<string, { profile: 'wheelchair' | 'blind' | 'stroller' | 'elderly'; at: number }[]>();
  if (fixedIds.length > 0) {
    const vRows = db
      .prepare(
        `SELECT up.issue_id, up.verifier_profile, MAX(up.created_at) AS verified_at
         FROM updates up
         WHERE up.issue_id IN (SELECT value FROM json_each(?))
           AND up.type = 'user_verified'
           AND up.verifier_profile IN ('wheelchair','blind','stroller','elderly')
           AND up.created_at > COALESCE(
             (SELECT MAX(r.created_at) FROM updates r
              WHERE r.issue_id = up.issue_id AND r.type IN ('reopened','walkthrough_failed','reset')),
             0
           )
         GROUP BY up.issue_id, up.verifier_profile`,
      )
      .all(JSON.stringify(fixedIds)) as {
      issue_id: string;
      verifier_profile: 'wheelchair' | 'blind' | 'stroller' | 'elderly';
      verified_at: number;
    }[];
    for (const vr of vRows) {
      const list = map.get(vr.issue_id) || [];
      list.push({ profile: vr.verifier_profile, at: vr.verified_at });
      map.set(vr.issue_id, list);
    }
  }
  for (const row of rows) {
    if (row.status !== 'fixed') continue;
    const list = map.get(row.id) || [];
    if (
      row.user_verified_at &&
      (row.user_verified_profile === 'wheelchair' ||
        row.user_verified_profile === 'blind' ||
        row.user_verified_profile === 'stroller' ||
        row.user_verified_profile === 'elderly') &&
      !list.some((v) => v.profile === row.user_verified_profile)
    ) {
      list.push({ profile: row.user_verified_profile, at: row.user_verified_at });
      map.set(row.id, list);
    }
  }
  return map;
}

export function publicIssue(
  i: EnrichedIssueRow,
  verifiedProfiles?: { profile: 'wheelchair' | 'blind' | 'stroller' | 'elderly'; at: number }[],
) {
  const sla = computeSlaStatus({
    status: i.status,
    reportedAt: i.reported_at,
    handledAt: i.handled_at,
    expectedFixAt: i.expected_fix_at,
  });
  return {
    id: i.id,
    lat: i.lat,
    lng: i.lng,
    address: i.address,
    city: i.city,
    district: i.district,
    category: i.category,
    severity: i.severity,
    title: i.title,
    description: i.description,
    department: i.department,
    channel: i.channel,
    reportText: i.report_text,
    photo: i.photo ? `/uploads/${i.photo}` : '',
    status: i.status,
    hidden: !!i.hidden,
    confirmCount: i.confirm_count ?? 0,
    recurrenceCount: i.recurrence_count ?? 0,
    nickname: i.nickname ?? '',
    isGuestAuthor: !!i.is_guest_author,
    aiVerifiedFixed: !!i.ai_verified_fixed,
    aiVerifyNote: i.ai_verify_note || '',
    aiVerifiedAt: i.ai_verified_at || null,
    userVerifiedAt: i.user_verified_at || null,
    userVerifiedBy: i.user_verified_by || '',
    userVerifiedProfile: i.user_verified_profile || '',
    userVerifiedChecks: parseChecksJson(i.user_verified_checks),
    userVerifiedNote: i.user_verified_note || '',
    userVerifiedNearby: !!i.user_verified_nearby,
    verifiedProfiles:
      verifiedProfiles ??
      (i.user_verified_at &&
      (i.user_verified_profile === 'wheelchair' ||
        i.user_verified_profile === 'blind' ||
        i.user_verified_profile === 'stroller' ||
        i.user_verified_profile === 'elderly')
        ? [{ profile: i.user_verified_profile, at: i.user_verified_at }]
        : []),
    reportChannelUsed: i.report_channel_used || '',
    reportTicketNo: i.report_ticket_no || '',
    reportReceiptPhoto: i.report_receipt_photo ? `/uploads/${i.report_receipt_photo}` : '',
    reportSubmittedBy: i.report_submitted_by || '',
    handlerName: i.handler_name || '',
    handlerRole: i.handler_role || '',
    handlerOrg: i.handler_org || '',
    handlerNote: i.handler_note || '',
    handledAt: i.handled_at || null,
    expectedFixAt: i.expected_fix_at || null,
    isAdminResolved: i.handler_user_id === 'system_admin',
    reportedAt: i.reported_at || null,
    resolvedAt: i.resolved_at || null,
    passStatus: (i.pass_status || '') as '' | 'passable' | 'blocked',
    passAt: i.pass_at || null,
    passBy: i.pass_by || '',
    passNearby: !!i.pass_nearby,
    passIsGuest: !!i.pass_is_guest,
    passDistance: i.pass_distance ?? null,
    passNote: i.pass_note || '',
    pilotZone: i.pilot_zone || '',
    slaStatus: sla.slaStatus,
    overdueDays: sla.overdueDays,
    createdAt: i.created_at,
  };
}

export function levelOf(points: number) {
  const levels = [
    { min: 0, name: '见习体检官' },
    { min: 50, name: '体检官' },
    { min: 200, name: '高级体检官' },
    { min: 500, name: '首席体检官' },
  ];
  let idx = 0;
  levels.forEach((l, i) => points >= l.min && (idx = i));
  const next = levels[idx + 1];
  return { name: levels[idx].name, index: idx, next: next ? { name: next.name, need: next.min - points } : null };
}

export function computeBadges(stats: Record<string, number>) {
  return [
    { id: 'first', name: '初次体检', desc: '完成第一次随手拍', got: stats.issues >= 1 },
    { id: 'ten', name: '火眼金睛', desc: '累计标记 10 个问题', got: stats.issues >= 10 },
    { id: 'echo', name: '一呼百应', desc: '你的标记被确认 10 次', got: stats.confirmed >= 10 },
    { id: 'helper', name: '热心路人', desc: '为他人的标记点 5 次“我也遇到”', got: stats.helped >= 5 },
    { id: 'fixer', name: '见证改变', desc: '你标记的问题有 1 个已整改', got: stats.fixed >= 1 },
    { id: 'recheck', name: '回头看', desc: '提交 1 次整改复查', got: stats.rechecks >= 1 },
    { id: 'handler', name: '顺手解困', desc: '参与处理或顺手确认通行 1 次', got: (stats.handled ?? 0) >= 1 },
    { id: 'walkthrough', name: '实测验收官', desc: '完成 1 次轮椅/视障/婴儿车实地走通验收', got: (stats.walkthroughs ?? 0) >= 1 },
    { id: 'traveler', name: '城市漫游者', desc: '在 2 个以上城市留下标记', got: stats.cities >= 2 },
  ];
}

// 先用轻量字段排序，再批量补齐入选点位的正文、反映文本和用户信息。
const detailStmt = db.prepare(`${ISSUE_SELECT} WHERE i.hidden = 0 AND i.id IN (SELECT value FROM json_each(?))`);

function issueDetails(ids: string[]) {
  const rows = ids.length ? (detailStmt.all(JSON.stringify(ids)) as EnrichedIssueRow[]) : [];
  const verifiedMap = loadVerifiedProfilesMap(rows);
  return new Map(rows.map((row) => [row.id, publicIssue(row, verifiedMap.get(row.id))]));
}

const nearbyBoxStmt = db.prepare(
  `SELECT i.id, i.lat, i.lng, i.category, i.user_id, i.created_at,
          (SELECT COUNT(*) FROM confirmations c WHERE c.issue_id = i.id) AS confirm_count
   FROM issues i
   WHERE i.hidden = 0 AND i.status <> 'fixed'
     AND i.lat BETWEEN ? AND ?
     AND i.lng BETWEEN ? AND ?`,
);

/** 返回某问题点最近一次完整「重新开启」或管理员重置时间戳（用于隔离不同工单周期的 reportedByMe 判断） */
export function latestReopenTs(issueId: string): number {
  return (
    db
      .prepare("SELECT COALESCE(MAX(created_at), 0) AS ts FROM updates WHERE issue_id = ? AND type IN ('reopened','reset')")
      .get(issueId) as { ts: number }
  ).ts;
}

/** 返回某问题点最近一次「重新开启」、「管理员重置」或「实测不通过退回」时间戳（用于隔离不同结案共识轮次） */
export function latestResolutionCycleTs(issueId: string): number {
  return (
    db
      .prepare("SELECT COALESCE(MAX(created_at), 0) AS ts FROM updates WHERE issue_id = ? AND type IN ('reopened','walkthrough_failed','reset')")
      .get(issueId) as { ts: number }
  ).ts;
}

/** 判断用户是否为该问题点当前轮次的整改处置/办结提交人（前后端共用，避免自测验收时才触发 403） */
export function isUserSelfResolver(row: Pick<IssueRow, 'id' | 'handler_user_id'>, userId?: string | null): boolean {
  if (!userId) return false;
  if (row.handler_user_id && row.handler_user_id === userId) return true;
  const cycleTs = latestResolutionCycleTs(row.id);
  return !!db
    .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','fixed_claim') AND created_at > ?")
    .get(row.id, userId, cycleTs);
}

/** 判断指定用户是否有权修改或补充该问题点的工单回执字段（保护管理员与正式市民已登记的回执不被陌生人或游客劫持） */
export function canEditIssueReportReceipt(
  row: Pick<IssueRow, 'user_id' | 'report_ticket_no' | 'report_receipt_photo' | 'report_submitted_user_id'>,
  user: { id: string; is_guest: number } | null | undefined,
  adminActor: boolean,
): boolean {
  if (adminActor) return true;
  if (!user) return false;
  if (row.report_submitted_user_id === 'system_admin') return false;
  const hasLockedReceipt = !!(row.report_ticket_no || row.report_receipt_photo);
  if (hasLockedReceipt) {
    if (row.report_submitted_user_id && row.report_submitted_user_id === user.id) return true;
    if (!user.is_guest && row.user_id === user.id) return true;
    return false;
  }
  // 即使尚未填单号，只要已有正式市民提交了反映记录，匿名访客也不得劫持填写假单号锁死原提交人
  if (user.is_guest && row.report_submitted_user_id && row.report_submitted_user_id !== user.id) {
    const prev = db.prepare('SELECT is_guest FROM users WHERE id = ?').get(row.report_submitted_user_id) as
      | { is_guest: number }
      | undefined;
    if (prev && prev.is_guest === 0) return false;
  }
  return true;
}

/** 查询当前处置轮次中其他正式市民已提交的结案凭证与 AI 核验记录 */
export function queryPriorFormalResolution(
  issueId: string,
  excludeUserId: string,
  sinceTs: number,
): { priorFormalClaims: number; priorAiVerifiedClaim: boolean; priorAiVerifyNote: string } {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT up.user_id) AS n,
              MAX(CASE WHEN up.ai_verdict = 'fixed' AND up.ai_confidence >= 75 THEN 1 ELSE 0 END) AS has_ai_ok
       FROM updates up JOIN users u ON u.id = up.user_id
       WHERE up.issue_id = ? AND up.type IN ('fixed','fixed_claim')
         AND up.user_id <> ? AND u.is_guest = 0 AND u.id NOT IN ('system_admin', 'deleted_user') AND up.created_at > ?`,
    )
    .get(issueId, excludeUserId, sinceTs) as { n: number; has_ai_ok: number };

  const aiNoteRow = row.has_ai_ok
    ? (db
        .prepare(
          `SELECT up.ai_reason FROM updates up JOIN users u ON u.id = up.user_id
           WHERE up.issue_id = ? AND up.type IN ('fixed','fixed_claim')
             AND up.ai_verdict = 'fixed' AND up.ai_confidence >= 75
             AND u.is_guest = 0 AND u.id NOT IN ('system_admin', 'deleted_user') AND up.created_at > ?
           ORDER BY up.created_at DESC LIMIT 1`,
        )
        .get(issueId, sinceTs) as { ai_reason: string } | undefined)
    : undefined;

  return {
    priorFormalClaims: row.n,
    priorAiVerifiedClaim: !!row.has_ai_ok,
    priorAiVerifyNote: aiNoteRow?.ai_reason || '',
  };
}

/** 判断用户是否曾对该问题点获得过 +20 复查/办结积分奖励 */
export function hasPriorRecheckReward(issueId: string, userId: string): boolean {
  return !!db
    .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','recheck','fixed_claim')")
    .get(issueId, userId);
}

const userConfirmedStmt = db.prepare('SELECT issue_id FROM confirmations WHERE user_id = ? AND issue_id IN (SELECT value FROM json_each(?))');

/** 查询指定坐标半径内（默认 50 米）的未整改路障，用于拍照提交前自动防重复提醒 */
export function findNearbyDuplicates(params: {
  lat: number;
  lng: number;
  radiusMeters?: number;
  category?: string;
  userId?: string | null;
  limit?: number;
}) {
  const radius = Math.max(10, Math.min(200, Math.round(params.radiusMeters ?? 50)));
  const box = boundingBox(params.lat, params.lng, radius);
  const rows = nearbyBoxStmt.all(box.minLat, box.maxLat, box.minLng, box.maxLng) as Pick<
    EnrichedIssueRow,
    'id' | 'lat' | 'lng' | 'category' | 'user_id' | 'created_at' | 'confirm_count'
  >[];

  const matches = rows
    .map((row) => ({
      row,
      distance: distanceMeters({ lat: params.lat, lng: params.lng }, { lat: row.lat, lng: row.lng }),
      sameCategory: !!params.category && row.category === params.category,
    }))
    .filter((item) => item.distance <= radius)
    .sort((a, b) => {
      if (a.sameCategory !== b.sameCategory) return a.sameCategory ? -1 : 1;
      return (
        Math.floor(a.distance / 5) - Math.floor(b.distance / 5) ||
        (b.row.confirm_count ?? 0) - (a.row.confirm_count ?? 0) ||
        a.distance - b.distance ||
        b.row.created_at - a.row.created_at
      );
    })
    .slice(0, params.limit ?? 5);

  const ids = matches.map((m) => m.row.id);
  const details = issueDetails(ids);
  const confirmedSet = new Set<string>();
  if (params.userId && matches.length > 0) {
    const idsJson = JSON.stringify(ids);
    const confirmedRows = userConfirmedStmt.all(params.userId, idsJson) as { issue_id: string }[];
    for (const r of confirmedRows) confirmedSet.add(r.issue_id);
  }

  return matches.map(({ row, distance, sameCategory }) => ({
    ...details.get(row.id)!,
    distanceMeters: Math.round(distance),
    sameCategory,
    mine: !!params.userId && row.user_id === params.userId,
    confirmedByMe: confirmedSet.has(row.id),
  }));
}

const STRUCTURAL_SQL_LIST = [...STRUCTURAL_HAZARDS].map((c) => `'${c.replace(/'/g, "''")}'`).join(',');

// 外包框还包括不沿路的点位，不能在投影到折线之前按任意顺序截断。
// 返回所有未整改路障、近期有现场确认或复发受阻的已整改点位，以及所有已整改的结构性设施（供按具体出行人群校验实测记录与有效期）。
const routeBoxStmt = db.prepare(
  `SELECT i.id, i.lat, i.lng, i.address, i.city, i.district, i.category, i.severity, i.title,
          i.description, i.photo, i.status, i.pass_status, i.pass_at, i.pass_by, i.pass_nearby,
          i.ai_verified_fixed, i.user_verified_at, i.user_verified_profile,
          i.handler_name, i.handled_at, i.created_at, pu.is_guest AS pass_is_guest,
          (SELECT COUNT(*) FROM confirmations c WHERE c.issue_id = i.id) AS confirm_count,
          (SELECT COUNT(*) FROM updates ru WHERE ru.issue_id = i.id AND ru.type IN ('reopened','walkthrough_failed')) AS recurrence_count
   FROM issues i LEFT JOIN users pu ON pu.id = i.pass_user_id
   WHERE i.hidden = 0
     AND (
       i.status <> 'fixed'
       OR (i.pass_status IN ('blocked', 'passable') AND i.pass_at >= ?)
       OR i.user_verified_at IS NOT NULL
       OR (i.status = 'fixed' AND i.category IN (${STRUCTURAL_SQL_LIST}))
     )
     AND i.lat BETWEEN ? AND ?
     AND i.lng BETWEEN ? AND ?`,
);

/** 已整改工单若收到近期受阻反馈、结构性隐患尚未经当前人群走通，或具备近期现场确认信号，均进入沿途走廊评估 */
export function queryRouteCandidates(polyline: LatLng[], padMeters: number, nowMs = Date.now()): RouteCandidateIssue[] {
  if (polyline.length === 0) return [];
  const box = polylineBounds(polyline, padMeters);
  const rows = routeBoxStmt.all(nowMs - PASSABILITY_ROUTE_MS, box.minLat, box.maxLat, box.minLng, box.maxLng) as EnrichedIssueRow[];

  // 批量汇总已整改点位在当前周期内各个出行人群的实测通过记录，支撑轮椅/视障/婴儿车隔离判断
  const verifiedMap = loadVerifiedProfilesMap(rows);

  return rows.map((row) => {
    const verifiedProfiles = verifiedMap.get(row.id) || [];
    return {
      id: row.id,
      lat: row.lat,
      lng: row.lng,
      address: row.address,
      city: row.city,
      district: row.district,
      category: row.category,
      severity: row.severity,
      title: row.title,
      description: row.description,
      photo: row.photo ? `/uploads/${row.photo}` : '',
      status: row.status,
      confirmCount: row.confirm_count ?? 0,
      recurrenceCount: row.recurrence_count ?? 0,
      passStatus: (row.pass_status || '') as '' | 'passable' | 'blocked',
      passAt: row.pass_at || null,
      passBy: row.pass_by || '',
      passNearby: !!row.pass_nearby,
      passIsGuest: !!row.pass_is_guest,
      aiVerifiedFixed: !!row.ai_verified_fixed,
      userVerifiedAt: row.user_verified_at || null,
      userVerifiedProfile: row.user_verified_profile || '',
      verifiedProfiles,
      handlerName: row.handler_name || '',
      handledAt: row.handled_at || null,
      createdAt: row.created_at,
    };
  });
}

/** 聚合待处理、急需顺手回看与待实际使用者实测验收清单 */
export function queryActionableIssues(params: {
  lat?: number | null;
  lng?: number | null;
  city?: string;
  pilotZone?: string;
  status?: IssueStatus | 'need_confirm' | 'awaiting_verify' | '';
  limit?: number;
  offset?: number;
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const baseWhere = ['i.hidden = 0'];
  const baseArgs: unknown[] = [];
  if (params.city) {
    baseWhere.push('i.city = ?');
    baseArgs.push(params.city);
  }
  if (params.pilotZone) {
    // 历史与新建记录均已按精准球面半径回填/写入 pilot_zone，直接走索引精确筛选，避免外包框四角越界
    baseWhere.push('i.pilot_zone = ?');
    baseArgs.push(params.pilotZone);
  }
  const baseSql = baseWhere.join(' AND ');

  // 1. 全量精确统计四态数量 + 待实测验收数量
  const counts = { pending: 0, reported: 0, processing: 0, fixed: 0, needConfirm: 0, awaitingVerify: 0 };
  const groupedCounts = db
    .prepare(`SELECT status, COUNT(*) AS n FROM issues i WHERE ${baseSql} GROUP BY status`)
    .all(...baseArgs) as { status: IssueStatus; n: number }[];
  for (const row of groupedCounts) {
    if (row.status in counts) counts[row.status] = row.n;
  }
  counts.awaitingVerify = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${baseSql} AND i.status = 'fixed' AND NOT ${walkthroughValidSql('i')}`)
      .get(...baseArgs, nowMs) as { n: number }
  ).n;

  const limit = Math.max(1, Math.min(100, Math.round(params.limit ?? 30)));
  const pos =
    typeof params.lat === 'number' && Number.isFinite(params.lat) && typeof params.lng === 'number' && Number.isFinite(params.lng)
      ? { lat: params.lat, lng: params.lng }
      : null;
  type TaskRow = Pick<
    EnrichedIssueRow,
    | 'id'
    | 'lat'
    | 'lng'
    | 'status'
    | 'created_at'
    | 'severity'
    | 'category'
    | 'reported_at'
    | 'handled_at'
    | 'pass_status'
    | 'pass_at'
    | 'pass_nearby'
    | 'pass_is_guest'
  >;
  const score = (row: TaskRow) => {
    const dist = pos ? Math.round(distanceMeters(pos, row)) : null;
    const meta = scoreActionableIssue(
      {
        status: row.status,
        severity: row.severity,
        createdAt: row.created_at,
        category: row.category,
        passNearby: !!row.pass_nearby,
        passIsGuest: !!row.pass_is_guest,
        reportedAt: row.reported_at,
        handledAt: row.handled_at,
        passAt: row.pass_at,
        passStatus: row.pass_status,
      },
      dist,
      nowMs,
    );
    return {
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      distanceMeters: dist,
      hoursSinceActivity: meta.hoursSinceActivity,
      daysSinceReported: meta.daysSinceReported,
      needsRecheck: meta.needsRecheck,
      actionScore: meta.score,
    };
  };
  type Task = ReturnType<typeof score>;
  const fields = `id, lat, lng, status, created_at, severity, category, reported_at, handled_at, pass_status, pass_at, pass_nearby,
    CASE WHEN pass_status = 'passable' AND pass_nearby = 0
      THEN (SELECT is_guest FROM users WHERE id = i.pass_user_id) END AS pass_is_guest`;
  const rows = db.prepare(`SELECT ${fields} FROM issues i WHERE ${baseSql} AND i.status <> 'fixed'`).all(...baseArgs) as TaskRow[];
  const active = rows.map(score);
  const byScore = (a: Task, b: Task) => b.actionScore - a.actionScore || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
  const overdue = active.filter((i) => i.needsRecheck).sort(byScore);
  counts.needConfirm = overdue.length;
  const quick = overdue.slice(0, Math.min(15, limit));

  const offset = params.offset ?? 0;

  // 专属分支：待实际使用者实测验收（含尚未走通及实测已超有效期的点位，如超过 7 天的无障碍电梯）
  if (params.status === 'awaiting_verify') {
    const awaitingRows = db
      .prepare(
        `SELECT ${fields} FROM issues i WHERE ${baseSql} AND i.status = 'fixed' AND NOT ${walkthroughValidSql('i')}
         ORDER BY (i.user_verified_at IS NULL) DESC, i.ai_verified_fixed DESC, COALESCE(i.resolved_at, i.updated_at) DESC, i.id LIMIT ? OFFSET ?`,
      )
      .all(...baseArgs, nowMs, limit, offset) as TaskRow[];
    const selected = awaitingRows.map(score);
    const nextOffset = offset + selected.length < counts.awaitingVerify ? offset + selected.length : null;
    const details = issueDetails([...new Set([...quick, ...selected].map((i) => i.id))]);
    const enrich = (task: Task) => ({ ...details.get(task.id)!, ...task });
    return { counts, needConfirm: quick.map(enrich), items: selected.map(enrich), nextOffset };
  }

  const includeFixed = !params.status || params.status === 'fixed';
  let ranked: Task[];
  if (params.status === 'need_confirm') {
    ranked = overdue;
  } else if (params.status === 'fixed') {
    ranked = [];
  } else if (params.status) {
    ranked = active.filter((i) => i.status === params.status);
    ranked.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0) || byScore(a, b));
  } else {
    const order: Record<IssueStatus, number> = { processing: 0, reported: 1, pending: 2, fixed: 3 };
    ranked = active.sort((a, b) => order[a.status] - order[b.status] || byScore(a, b));
  }

  const selected = ranked.slice(offset, offset + limit);
  const total = ranked.length + (includeFixed ? counts.fixed : 0);
  if (includeFixed && selected.length < limit && offset < total && counts.fixed > 0) {
    const fixed = db
      .prepare(
        `SELECT ${fields} FROM issues i WHERE ${baseSql} AND i.status = 'fixed'
         ORDER BY COALESCE(i.resolved_at, i.updated_at) DESC, i.id LIMIT ? OFFSET ?`,
      )
      .all(...baseArgs, limit - selected.length, Math.max(0, offset - ranked.length)) as TaskRow[];
    selected.push(...fixed.map(score));
  }
  const nextOffset = offset + selected.length < total ? offset + selected.length : null;
  const details = issueDetails([...new Set([...quick, ...selected].map((i) => i.id))]);
  const enrich = (task: Task) => ({ ...details.get(task.id)!, ...task });
  return { counts, needConfirm: quick.map(enrich), items: selected.map(enrich), nextOffset };
}

/** 校园/社区单点闭环试点看板查询：与 /api/issues、/api/issues/actionable 共用 pilot_zone 唯一真相源，确保管理员排除与试点半径统计严格一致 */
export function queryPilotZoneOverview(zone: PilotZoneConfig) {
  const matched = db
    .prepare(
      `${ISSUE_SELECT}
       WHERE i.hidden = 0 AND i.pilot_zone = ?
       ORDER BY i.updated_at DESC`,
    )
    .all(zone.id) as EnrichedIssueRow[];

  const sortByCompleteness = (rows: EnrichedIssueRow[]) => {
    const vpMap = loadVerifiedProfilesMap(rows);
    return rows
      .map((r) => publicIssue(r, vpMap.get(r.id)))
      .sort((a, b) => {
        const completeness = (x: ReturnType<typeof publicIssue>) =>
          (x.userVerifiedAt ? 100 : 0) +
          (x.status === 'fixed' ? 40 : 0) +
          (x.aiVerifiedFixed ? 20 : 0) +
          (x.handlerName || x.handlerOrg ? 15 : 0) +
          (x.reportTicketNo || x.reportedAt ? 10 : 0);
        return completeness(b) - completeness(a) || b.createdAt - a.createdAt;
      });
  };

  const allItems = sortByCompleteness(matched);
  const items = allItems.slice(0, 200);
  const matchedInRadius = allItems.length > 0;
  const scopeNote = `严格统计 ${zone.shortName} 半径 ${(zone.radiusMeters / 1000).toFixed(1)} 公里范围内点位`;

  // 若本试点半径内尚无记录，单独返回同区县参考点位供查看，但不计入本校区闭环漏斗
  const nearbyReferenceItems = matchedInRadius
    ? []
    : sortByCompleteness(
        db
          .prepare(`${ISSUE_SELECT} WHERE i.hidden = 0 AND i.city = ? AND i.district = ? ORDER BY i.updated_at DESC LIMIT 6`)
          .all(zone.city, zone.district) as EnrichedIssueRow[],
      );

  // 严格按真实发生的阶段计数：已反映需有反映时间/回执，处理中需进入已授权处理流程，实测走通须处于有效期内
  const nowTs = Date.now();
  const funnel = {
    discovered: allItems.length,
    reported: allItems.filter((i) => !!i.reportedAt || !!i.reportTicketNo || !!i.reportReceiptPhoto).length,
    withTicket: allItems.filter((i) => !!i.reportTicketNo || !!i.reportReceiptPhoto).length,
    processing: allItems.filter((i) => i.status === 'processing' || (i.status === 'fixed' && !!i.handlerOrg)).length,
    photoFixed: allItems.filter((i) => i.status === 'fixed').length,
    userVerified: allItems.filter((i) => i.status === 'fixed' && isWalkthroughCurrentlyValid(i, nowTs)).length,
    awaitingVerify: allItems.filter((i) => i.status === 'fixed' && !isWalkthroughCurrentlyValid(i, nowTs)).length,
    overdue: allItems.filter((i) => i.slaStatus === 'overdue_accept' || i.slaStatus === 'overdue_fix').length,
  };

  return {
    zone,
    matchedInRadius,
    scopeNote,
    funnel,
    items,
    nearbyReferenceItems,
  };
}

/** 先在可见记录中匹配和排序，最后只为当前页加载完整详情。 */
export function browseIssues(params: {
  city?: string;
  category?: string;
  status?: string;
  pilotZone?: string;
  keyword: string;
  origin?: LatLng;
  limit: number;
  offset: number;
}) {
  const clauses = ['i.hidden = 0'];
  const args: (string | number)[] = [];
  for (const field of ['city', 'category', 'status'] as const) {
    const value = params[field];
    if (value) {
      clauses.push(`i.${field} = ?`);
      args.push(value);
    }
  }
  if (params.pilotZone) {
    clauses.push('i.pilot_zone = ?');
    args.push(params.pilotZone);
  }
  // instr 将 % 和 _ 作为普通字符，与原先前端 includes 的语义一致。
  if (params.keyword) {
    const columns = ['i.title', 'i.description', 'i.address', 'i.city', 'i.district', 'i.category', 'u.nickname'];
    clauses.push('(' + columns.map((column) => `instr(lower(${column}), lower(?)) > 0`).join(' OR ') + ')');
    args.push(...columns.map(() => params.keyword));
  }
  const join = params.keyword ? 'JOIN users u ON u.id = i.user_id' : '';
  const from = `FROM issues i ${join} WHERE ${clauses.join(' AND ')}`;
  const { origin, limit, offset } = params;
  let total: number;
  let ids: string[];
  if (origin) {
    const rows = db.prepare(`SELECT i.id, i.lat, i.lng, i.created_at ${from}`).all(...args) as Pick<
      IssueRow,
      'id' | 'lat' | 'lng' | 'created_at'
    >[];
    total = rows.length;
    ids = rows
      .map((row) => ({ id: row.id, createdAt: row.created_at, distance: distanceMeters(origin, row) }))
      .sort((a, b) => a.distance - b.distance || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      .slice(offset, offset + limit)
      .map((row) => row.id);
  } else {
    total = (db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...args) as { n: number }).n;
    const rows = db.prepare(`SELECT i.id ${from} ORDER BY i.created_at DESC, i.id LIMIT ? OFFSET ?`).all(...args, limit, offset) as {
      id: string;
    }[];
    ids = rows.map((row) => row.id);
  }
  const details = issueDetails(ids);
  const items = ids.map((id) => details.get(id)!);
  return { items, total, nextOffset: offset + ids.length < total ? offset + ids.length : null };
}
