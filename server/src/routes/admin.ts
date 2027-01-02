import { Hono, type Context } from 'hono';
import { isStructuralHazard, parseDateEndOfDayCST } from '../../../shared/passability.js';
import { normalizePilotZone } from '../../../shared/pilot.js';
import { OFFICIAL_HANDLER_ROLES } from '../lib/recheck.js';
import { hashPasswordAsync, hashToken, safeEqual } from '../auth.js';
import { db, type IssueRow, type IssueStatus } from '../db.js';
import { clientIp, now, rateLimit, readImage, uid } from '../lib/http.js';
import { ISSUE_SELECT, loadVerifiedProfilesMap, publicIssue } from '../lib/issues.js';
import { moderateAndBlurUpdatePhoto, runTxWithPhotoCleanup } from '../lib/media.js';
import { createAdminSession, getAdminPassword, getUser, isAdmin, isAdminPasswordValid } from '../lib/session.js';
import { invalidateHotStatsCaches } from './report.js';

export const adminRoutes = new Hono();

const SYSTEM_ADMIN_ID = 'system_admin';
const VALID_STATUSES: readonly IssueStatus[] = ['pending', 'reported', 'processing', 'fixed'];

function resolveAdminDisplayName(c: Context): string {
  const user = getUser(c);
  if (user && user.role === 'admin' && !user.is_guest) return user.nickname;
  return '顺路管理员';
}

function applyAdminDisposition(params: {
  issueId: string;
  nextStatus: IssueStatus;
  handlerName: string;
  handlerRole: string;
  handlerOrg?: string;
  clearHandlerOrg?: boolean;
  expectedFixAt?: number | null;
  clearExpectedFixAt?: boolean;
  reportTicketNo?: string;
  reportChannelUsed?: string;
  note: string;
  savedPhoto: string | null;
}): { ok: true } | { ok: false; status: 404; error: string } {
  const {
    issueId,
    nextStatus,
    handlerName,
    handlerRole,
    handlerOrg = '',
    clearHandlerOrg = false,
    expectedFixAt = null,
    clearExpectedFixAt = false,
    reportTicketNo = '',
    reportChannelUsed = '',
    note,
    savedPhoto,
  } = params;

  const commit = db.transaction(() => {
    const fresh = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId) as IssueRow | undefined;
    if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };

    const ts = now();
    const leavingFixed = fresh.status === 'fixed' && nextStatus !== 'fixed';
    const resettingToPending = !leavingFixed && nextStatus === 'pending' && fresh.status !== 'pending';

    // 仅当由已整改回退时写入 'reopened' 轮次边界事件；从未结案状态重置为待反映不计入复发重开次数
    if (leavingFixed) {
      const targetLabel = nextStatus === 'processing' ? '处理中' : nextStatus === 'reported' ? '已反映' : '待反映';
      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, role_label, actor_name, created_at)
         VALUES (@id, @issueId, @userId, 'reopened', @note, @photo, @roleLabel, @actorName, @ts)`,
      ).run({
        id: uid(),
        issueId: fresh.id,
        userId: SYSTEM_ADMIN_ID,
        note: note || `管理员已将问题重新开启并调整为「${targetLabel}」`,
        photo: nextStatus === 'pending' ? savedPhoto : null,
        roleLabel: handlerRole,
        actorName: handlerName,
        ts,
      });
    }

    const shouldInsertFollowup = leavingFixed
      ? nextStatus === 'processing' || nextStatus === 'reported'
      : nextStatus !== fresh.status || !!note || !!savedPhoto;

    if (shouldInsertFollowup) {
      const updateType =
        nextStatus === 'fixed'
          ? 'fixed'
          : nextStatus === 'processing'
            ? 'processing'
            : nextStatus === 'reported'
              ? 'reported'
              : resettingToPending
                ? 'reset'
                : 'note';
      const defaultNote =
        nextStatus === 'fixed'
          ? `已由「${handlerRole}」核实处理完成并确认可通行`
          : nextStatus === 'processing'
            ? `已由「${handlerRole}」受理，正在跟进处理`
            : nextStatus === 'reported'
              ? '已标记为向责任部门反映'
              : resettingToPending
                ? '管理员已将问题状态重置为「待反映」'
                : '管理员补充了问题处置备注';
      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, role_label, actor_name, handler_org, expected_fix_at, ticket_no, channel_used, created_at)
         VALUES (@id, @issueId, @userId, @type, @note, @photo, @roleLabel, @actorName, @handlerOrg, @expectedFixAt, @ticketNo, @channelUsed, @ts)`,
      ).run({
        id: uid(),
        issueId: fresh.id,
        userId: SYSTEM_ADMIN_ID,
        type: updateType,
        note: note || defaultNote,
        photo: savedPhoto,
        roleLabel: handlerRole,
        actorName: handlerName,
        handlerOrg,
        expectedFixAt,
        ticketNo: reportTicketNo,
        channelUsed: reportChannelUsed,
        ts: leavingFixed ? ts + 1 : ts,
      });
    }

    const baseNamed = {
      id: fresh.id,
      sysId: SYSTEM_ADMIN_ID,
      handlerName,
      handlerRole,
      handlerOrg,
      clearHandlerOrg: clearHandlerOrg ? 1 : 0,
      expectedFixAt,
      clearExpectedFixAt: clearExpectedFixAt ? 1 : 0,
      reportTicketNo,
      reportChannelUsed,
      note,
      fallbackHandlerNote:
        nextStatus === 'fixed'
          ? `已由「${handlerRole}」核实处理完成并确认可通行`
          : `已由「${handlerRole}」受理，正在跟进处理`,
      replaceEmptyNote: leavingFixed || nextStatus !== fresh.status || fresh.handler_user_id !== SYSTEM_ADMIN_ID ? 1 : 0,
      ts,
      leavingFixed: leavingFixed ? 1 : 0,
    };

    if (nextStatus === 'fixed') {
      const structuralOnlyPhoto = isStructuralHazard(fresh.category) && !fresh.user_verified_at;
      const keepVerifiedPass = fresh.status === 'fixed' && !!fresh.user_verified_at && fresh.pass_status === 'passable';
      const keepExistingHandler = fresh.status === 'fixed' && !!fresh.handler_user_id && fresh.handler_user_id !== SYSTEM_ADMIN_ID;
      db.prepare(
        `UPDATE issues
         SET status = 'fixed',
             handler_user_id = CASE WHEN @keepExistingHandler = 1 THEN handler_user_id ELSE @sysId END,
             handler_name = CASE WHEN @keepExistingHandler = 1 THEN handler_name ELSE @handlerName END,
             handler_role = CASE WHEN @keepExistingHandler = 1 THEN handler_role ELSE @handlerRole END,
             handler_org = CASE WHEN @clearHandlerOrg = 1 THEN '' WHEN @handlerOrg <> '' THEN @handlerOrg ELSE handler_org END,
             report_ticket_no = CASE WHEN @reportTicketNo <> '' THEN @reportTicketNo ELSE report_ticket_no END,
             report_channel_used = CASE WHEN @reportChannelUsed <> '' THEN @reportChannelUsed ELSE report_channel_used END,
             report_submitted_user_id = CASE WHEN @reportTicketNo <> '' THEN @sysId ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN @reportTicketNo <> '' THEN @handlerName ELSE report_submitted_by END,
             handler_note = CASE WHEN @note <> '' THEN @note WHEN @replaceEmptyNote = 1 THEN @fallbackHandlerNote ELSE handler_note END,
             handled_at = @ts,
             resolved_at = COALESCE(resolved_at, @ts),
             pass_status = CASE WHEN @keepVerifiedPass = 1 THEN pass_status ELSE @passStatus END,
             pass_at = CASE WHEN @keepVerifiedPass = 1 THEN pass_at ELSE @passAt END,
             pass_user_id = CASE WHEN @keepVerifiedPass = 1 THEN pass_user_id ELSE @passUserId END,
             pass_by = CASE WHEN @keepVerifiedPass = 1 THEN pass_by ELSE @passBy END,
             pass_nearby = CASE WHEN @keepVerifiedPass = 1 THEN pass_nearby ELSE 0 END,
             pass_distance = CASE WHEN @keepVerifiedPass = 1 THEN pass_distance ELSE NULL END,
             pass_note = CASE WHEN @keepVerifiedPass = 1 THEN pass_note ELSE @passNote END,
             updated_at = @ts
         WHERE id = @id`,
      ).run({
        ...baseNamed,
        keepVerifiedPass: keepVerifiedPass ? 1 : 0,
        keepExistingHandler: keepExistingHandler ? 1 : 0,
        passStatus: structuralOnlyPhoto ? '' : 'passable',
        passAt: structuralOnlyPhoto ? null : ts,
        passUserId: structuralOnlyPhoto ? '' : SYSTEM_ADMIN_ID,
        passBy: structuralOnlyPhoto ? '' : handlerName,
        passNote: structuralOnlyPhoto ? '管理员已标记整改完成，待轮椅/视障使用者实测确认' : '处理完成，现在可以走了',
      });
    } else if (nextStatus === 'pending') {
      // 回到「待反映」时无条件清空已反映/处理人/结案与 AI 核验/实测状态，防止列表或详情展示互相矛盾的残留字段
      db.prepare(
        `UPDATE issues
         SET status = 'pending',
             ai_verified_fixed = 0,
             ai_verify_note = '',
             ai_verified_at = NULL,
             user_verified_at = NULL,
             user_verified_user_id = '',
             user_verified_by = '',
             user_verified_profile = '',
             user_verified_checks = '',
             user_verified_note = '',
             user_verified_nearby = 0,
             reported_at = NULL,
             report_channel_used = '',
             report_ticket_no = '',
             report_receipt_photo = '',
             report_submitted_user_id = '',
             report_submitted_by = '',
             resolved_at = NULL,
             handler_user_id = '',
             handler_name = '',
             handler_role = '',
             handler_org = '',
             handler_note = '',
             handled_at = NULL,
             expected_fix_at = NULL,
             pass_status = CASE WHEN @leavingFixed = 1 THEN 'blocked' ELSE pass_status END,
             pass_at = CASE WHEN @leavingFixed = 1 THEN @ts ELSE pass_at END,
             pass_user_id = CASE WHEN @leavingFixed = 1 THEN @sysId ELSE pass_user_id END,
             pass_by = CASE WHEN @leavingFixed = 1 THEN @handlerName ELSE pass_by END,
             pass_nearby = CASE WHEN @leavingFixed = 1 THEN 0 ELSE pass_nearby END,
             pass_distance = CASE WHEN @leavingFixed = 1 THEN NULL ELSE pass_distance END,
             pass_note = CASE WHEN @leavingFixed = 1 THEN @reopenPassNote ELSE pass_note END,
             updated_at = @ts
         WHERE id = @id`,
      ).run({
        ...baseNamed,
        reopenPassNote: (note || '问题重新开启，暂不可通行').slice(0, 100),
      });
    } else if (nextStatus === 'reported') {
      const clearHandler = leavingFixed || fresh.status === 'processing' ? 1 : 0;
      db.prepare(
        `UPDATE issues
         SET status = 'reported',
             ai_verified_fixed = 0,
             ai_verify_note = '',
             ai_verified_at = NULL,
             user_verified_at = NULL,
             user_verified_user_id = '',
             user_verified_by = '',
             user_verified_profile = '',
             user_verified_checks = '',
             user_verified_note = '',
             user_verified_nearby = 0,
             resolved_at = NULL,
             reported_at = CASE WHEN @leavingFixed = 1 THEN @ts ELSE COALESCE(reported_at, @ts) END,
             report_ticket_no = CASE WHEN @reportTicketNo <> '' THEN @reportTicketNo WHEN @leavingFixed = 1 THEN '' ELSE report_ticket_no END,
             report_channel_used = CASE WHEN @reportChannelUsed <> '' THEN @reportChannelUsed WHEN @leavingFixed = 1 THEN '' ELSE report_channel_used END,
             report_receipt_photo = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_receipt_photo END,
             report_submitted_user_id = CASE WHEN @reportTicketNo <> '' THEN @sysId WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN @reportTicketNo <> '' THEN @handlerName WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_by END,
             handler_user_id = CASE WHEN @clearHandler = 1 THEN '' ELSE handler_user_id END,
             handler_name = CASE WHEN @clearHandler = 1 THEN '' ELSE handler_name END,
             handler_role = CASE WHEN @clearHandler = 1 THEN '' ELSE handler_role END,
             handler_org = CASE WHEN @clearHandler = 1 THEN '' ELSE handler_org END,
             handler_note = CASE WHEN @clearHandler = 1 THEN '' ELSE CASE WHEN @note <> '' THEN @note ELSE handler_note END END,
             handled_at = CASE WHEN @clearHandler = 1 THEN NULL ELSE handled_at END,
             expected_fix_at = CASE WHEN @clearHandler = 1 THEN NULL ELSE expected_fix_at END,
             pass_status = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_status END,
             pass_at = CASE WHEN @leavingFixed = 1 THEN NULL ELSE pass_at END,
             pass_user_id = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_user_id END,
             pass_by = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_by END,
             pass_nearby = CASE WHEN @leavingFixed = 1 THEN 0 ELSE pass_nearby END,
             pass_distance = CASE WHEN @leavingFixed = 1 THEN NULL ELSE pass_distance END,
             pass_note = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_note END,
             updated_at = @ts
         WHERE id = @id`,
      ).run({ ...baseNamed, clearHandler });
    } else {
      // processing（若由已整改重开并进入处理中，完整清空旧轮次的 reported_*、实测验收、pass_*、handler_org 与 expected_fix_at）
      db.prepare(
        `UPDATE issues
         SET status = 'processing',
             ai_verified_fixed = 0,
             ai_verify_note = '',
             ai_verified_at = NULL,
             user_verified_at = NULL,
             user_verified_user_id = '',
             user_verified_by = '',
             user_verified_profile = '',
             user_verified_checks = '',
             user_verified_note = '',
             user_verified_nearby = 0,
             reported_at = CASE WHEN @leavingFixed = 1 THEN NULL ELSE reported_at END,
             report_channel_used = CASE WHEN @reportChannelUsed <> '' THEN @reportChannelUsed WHEN @leavingFixed = 1 THEN '' ELSE report_channel_used END,
             report_ticket_no = CASE WHEN @reportTicketNo <> '' THEN @reportTicketNo WHEN @leavingFixed = 1 THEN '' ELSE report_ticket_no END,
             report_receipt_photo = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_receipt_photo END,
             report_submitted_user_id = CASE WHEN @reportTicketNo <> '' THEN @sysId WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN @reportTicketNo <> '' THEN @handlerName WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_by END,
             resolved_at = NULL,
             handler_user_id = @sysId,
             handler_name = @handlerName,
             handler_role = @handlerRole,
             handler_org = CASE WHEN @clearHandlerOrg = 1 THEN '' WHEN @handlerOrg <> '' THEN @handlerOrg WHEN @leavingFixed = 1 THEN '' ELSE handler_org END,
             expected_fix_at = CASE WHEN @clearExpectedFixAt = 1 THEN NULL WHEN @expectedFixAt IS NOT NULL THEN @expectedFixAt WHEN @leavingFixed = 1 THEN NULL ELSE expected_fix_at END,
             handler_note = CASE WHEN @note <> '' THEN @note WHEN @replaceEmptyNote = 1 THEN @fallbackHandlerNote ELSE handler_note END,
             handled_at = @ts,
             pass_status = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_status END,
             pass_at = CASE WHEN @leavingFixed = 1 THEN NULL ELSE pass_at END,
             pass_user_id = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_user_id END,
             pass_by = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_by END,
             pass_nearby = CASE WHEN @leavingFixed = 1 THEN 0 ELSE pass_nearby END,
             pass_distance = CASE WHEN @leavingFixed = 1 THEN NULL ELSE pass_distance END,
             pass_note = CASE WHEN @leavingFixed = 1 THEN '' ELSE pass_note END,
             updated_at = @ts
         WHERE id = @id`,
      ).run(baseNamed);
    }

    db.prepare('DELETE FROM report_cache').run();
    return { ok: true as const };
  });

  const out = commit();
  if (out.ok) invalidateHotStatsCaches();
  return out;
}

adminRoutes.post('/api/admin/login', async (c) => {
  if (!isAdminPasswordValid()) {
    return c.json({ error: '服务端尚未配置安全的管理密码（ADMIN_PASSWORD），管理后台密码登录已禁用' }, 503);
  }
  if (!rateLimit(`admin:${clientIp(c)}`, 10, 600_000) || !rateLimit('admin:global', 60, 600_000)) {
    return c.json({ error: '尝试次数过多，请 10 分钟后再试' }, 429);
  }
  const { password } = await c.req.json().catch(() => ({}));
  if (!safeEqual(String(password || ''), getAdminPassword())) return c.json({ error: '密码错误' }, 401);
  return c.json({ token: createAdminSession() });
});

adminRoutes.post('/api/admin/logout', (c) => {
  const token = c.req.header('x-admin-token');
  if (token) db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(hashToken(token));
  return c.json({ ok: true });
});

adminRoutes.get('/api/admin/issues', (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const rawLimit = Number(c.req.query('limit'));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(1000, Math.round(rawLimit)) : 500;
  const q = (c.req.query('q') || '').trim().slice(0, 64);
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : '';
  const rows = db
    .prepare(
      `${ISSUE_SELECT}
       WHERE (@q = '' OR i.id LIKE @like ESCAPE '\\' OR i.title LIKE @like ESCAPE '\\' OR i.address LIKE @like ESCAPE '\\' OR i.city LIKE @like ESCAPE '\\' OR u.nickname LIKE @like ESCAPE '\\')
       ORDER BY
         (CASE WHEN i.review_status = 'pending_review' THEN 0
               WHEN EXISTS (SELECT 1 FROM content_flags cf WHERE cf.issue_id = i.id AND cf.status = 'open') THEN 1
               ELSE 2 END) ASC,
         i.created_at DESC
       LIMIT @limit`,
    )
    .all({ q, like, limit }) as IssueRow[];
  const flagMap = new Map<string, number>();
  for (const r of db
    .prepare("SELECT issue_id, COUNT(*) AS n FROM content_flags WHERE status = 'open' GROUP BY issue_id")
    .all() as { issue_id: string; n: number }[]) {
    flagMap.set(r.issue_id, r.n);
  }
  const vpMap = loadVerifiedProfilesMap(rows);
  return c.json(
    rows.map((row) => ({
      ...publicIssue(row, vpMap.get(row.id)),
      reviewStatus: row.review_status || 'approved',
      deletedAt: row.deleted_at || null,
      openFlags: flagMap.get(row.id) || 0,
    })),
  );
});

adminRoutes.patch('/api/admin/issues/:id', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const issueId = c.req.param('id');
  const exists = db.prepare('SELECT id, deleted_at FROM issues WHERE id = ?').get(issueId) as
    | { id: string; deleted_at: number | null }
    | undefined;
  if (!exists) return c.json({ error: '问题点不存在' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const ts = now();
  if (typeof body.hidden === 'boolean') {
    if (body.hidden) {
      db.prepare('UPDATE issues SET hidden = 1, updated_at = ? WHERE id = ?').run(ts, issueId);
    } else {
      if (exists.deleted_at) {
        return c.json({ error: '用户已主动删除该记录，不可重新公开' }, 400);
      }
      db.prepare("UPDATE issues SET hidden = 0, review_status = 'approved', deleted_at = NULL, updated_at = ? WHERE id = ?").run(ts, issueId);
    }
    db.prepare('DELETE FROM report_cache').run();
    invalidateHotStatsCaches();
  }
  if (typeof body.pilotZone === 'string') {
    db.prepare('UPDATE issues SET pilot_zone = ?, updated_at = ? WHERE id = ?').run(normalizePilotZone(body.pilotZone), ts, issueId);
    invalidateHotStatsCaches();
  }
  if (VALID_STATUSES.includes(body.status)) {
    const actorName = resolveAdminDisplayName(c);
    const handlerName = String(body.handlerName || actorName).trim().slice(0, 24) || actorName;
    const handlerRole = String(body.handlerRole || '平台管理员').trim().slice(0, 24) || '平台管理员';
    const handlerOrg = String(body.handlerOrg || '').trim().slice(0, 48);
    const hasRawExpectedFix =
      body.expectedFixAt !== undefined && body.expectedFixAt !== null && String(body.expectedFixAt).trim() !== '';
    const expectedFixAt = parseDateEndOfDayCST(body.expectedFixAt, ts, { allowPast: true });
    if (hasRawExpectedFix && expectedFixAt === null) {
      return c.json({ error: '预计完成日期格式无效' }, 400);
    }
    const reportTicketNo = String(body.reportTicketNo || '').trim().slice(0, 48);
    const reportChannelUsed = String(body.reportChannelUsed || '').trim().slice(0, 24);
    const note = String(body.note || '').trim().slice(0, 200);
    const res = applyAdminDisposition({
      issueId,
      nextStatus: body.status as IssueStatus,
      handlerName,
      handlerRole,
      handlerOrg,
      clearHandlerOrg: body.handlerOrg === '',
      expectedFixAt,
      clearExpectedFixAt: body.expectedFixAt === '',
      reportTicketNo,
      reportChannelUsed,
      note,
      savedPhoto: null,
    });
    if (!res.ok) return c.json({ error: res.error }, res.status);
  }
  return c.json({ ok: true });
});

/** 管理后台完整问题处置：支持填写责任单位/经办人、处理措施、上传整改凭证照（自动打码）并写入前台时间线 */
adminRoutes.post('/api/admin/issues/:id/handle', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const issueId = c.req.param('id');
  const exists = db.prepare('SELECT id FROM issues WHERE id = ?').get(issueId);
  if (!exists) return c.json({ error: '问题点不存在' }, 404);

  const ct = c.req.header('content-type') || '';
  let nextStatusRaw = '';
  let handlerName = '';
  let handlerRole = '';
  let handlerOrg = '';
  let clearHandlerOrg = false;
  let expectedFixAt: number | null = null;
  let clearExpectedFixAt = false;
  let hasRawExpectedFix = false;
  let reportTicketNo = '';
  let reportChannelUsed = '';
  let note = '';
  let rawPhoto: Buffer | null = null;

  const parseExpectedTs = (v: unknown): number | null => parseDateEndOfDayCST(v, now(), { allowPast: true });

  if (ct.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    nextStatusRaw = String(body.status || '');
    handlerName = String(body.handlerName || '').trim().slice(0, 24);
    handlerRole = String(body.handlerRole || '').trim().slice(0, 24);
    clearHandlerOrg = body.handlerOrg === '';
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 48);
    clearExpectedFixAt = body.expectedFixAt === '';
    hasRawExpectedFix =
      body.expectedFixAt !== undefined && body.expectedFixAt !== null && String(body.expectedFixAt).trim() !== '';
    expectedFixAt = parseExpectedTs(body.expectedFixAt);
    reportTicketNo = String(body.reportTicketNo || '').trim().slice(0, 48);
    reportChannelUsed = String(body.reportChannelUsed || '').trim().slice(0, 24);
    note = String(body.note || '').trim().slice(0, 200);
    try {
      rawPhoto = await readImage(body.photo);
    } catch (e) {
      return c.json({ error: (e as Error).message || '图片读取失败' }, 400);
    }
  } else {
    const body = await c.req.json().catch(() => ({}));
    nextStatusRaw = String(body.status || '');
    handlerName = String(body.handlerName || '').trim().slice(0, 24);
    handlerRole = String(body.handlerRole || '').trim().slice(0, 24);
    clearHandlerOrg = body.handlerOrg === '';
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 48);
    clearExpectedFixAt = body.expectedFixAt === '';
    hasRawExpectedFix =
      body.expectedFixAt !== undefined && body.expectedFixAt !== null && String(body.expectedFixAt).trim() !== '';
    expectedFixAt = parseExpectedTs(body.expectedFixAt);
    reportTicketNo = String(body.reportTicketNo || '').trim().slice(0, 48);
    reportChannelUsed = String(body.reportChannelUsed || '').trim().slice(0, 24);
    note = String(body.note || '').trim().slice(0, 200);
  }

  if (!VALID_STATUSES.includes(nextStatusRaw as IssueStatus)) {
    return c.json({ error: '处理状态无效' }, 400);
  }
  if (hasRawExpectedFix && expectedFixAt === null) {
    return c.json({ error: '预计完成日期格式无效' }, 400);
  }
  const nextStatus = nextStatusRaw as IssueStatus;
  const actorName = resolveAdminDisplayName(c);
  const finalName = handlerName || actorName;
  const finalRole = handlerRole || '平台管理员';

  let savedPhoto: string | null = null;
  if (rawPhoto) {
    const saved = await moderateAndBlurUpdatePhoto(rawPhoto, { enforceAccept: false });
    if (!saved.ok) return c.json({ error: saved.error }, saved.status);
    savedPhoto = saved.photo;
  }

  const res = await runTxWithPhotoCleanup(savedPhoto, () =>
    applyAdminDisposition({
      issueId,
      nextStatus,
      handlerName: finalName,
      handlerRole: finalRole,
      handlerOrg,
      clearHandlerOrg,
      expectedFixAt,
      clearExpectedFixAt,
      reportTicketNo,
      reportChannelUsed,
      note,
      savedPhoto,
    }),
  );
  if (!res.ok) return c.json({ error: res.error }, res.status);

  return c.json({ ok: true, status: nextStatus, photo: savedPhoto ? `/uploads/${savedPhoto}` : null });
});

adminRoutes.get('/api/admin/users', (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const includeGuests = c.req.query('guests') === '1' ? 1 : 0;
  const q = (c.req.query('q') || '').trim().slice(0, 32);
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : '';
  const rows = db
    .prepare(
      `SELECT u.id, u.nickname, u.role, u.verified_role AS verifiedRole, u.verified_org AS verifiedOrg,
        u.is_guest AS isGuest, (u.password_hash <> '') AS hasPassword, u.created_at AS createdAt,
        (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0) AS issues
       FROM users u
       WHERE u.id NOT IN ('system_admin', 'deleted_user')
         AND (@includeGuests = 1 OR u.is_guest = 0)
         AND (@q = '' OR u.nickname LIKE @like ESCAPE '\\')
       ORDER BY (u.role = 'admin') DESC, (u.verified_role <> '') DESC, u.created_at DESC
       LIMIT 300`,
    )
    .all({ includeGuests, q, like });
  return c.json(rows);
});

adminRoutes.patch('/api/admin/users/:id', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const targetId = c.req.param('id');
  if (targetId === SYSTEM_ADMIN_ID || targetId === 'deleted_user') return c.json({ error: '系统内置账号不允许修改' }, 403);
  const target = db.prepare('SELECT is_guest FROM users WHERE id = ?').get(targetId) as { is_guest: number } | undefined;
  if (!target) return c.json({ error: '用户不存在' }, 404);
  if (target.is_guest) return c.json({ error: '临时访客账号不能设为管理员或认证单位' }, 400);
  const body = await c.req.json().catch(() => ({}));
  if (body.role === 'admin' || body.role === 'user') {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(body.role, targetId);
  }
  if (typeof body.verifiedRole === 'string') {
    const vr = body.verifiedRole.trim();
    if (vr !== '' && !(OFFICIAL_HANDLER_ROLES as readonly string[]).includes(vr)) {
      return c.json({ error: '认证身份无效，仅支持物业/网格/市政等官方身份或留空取消认证' }, 400);
    }
    const vo = vr ? String(body.verifiedOrg || '').trim().slice(0, 48) : '';
    db.prepare('UPDATE users SET verified_role = ?, verified_org = ? WHERE id = ?').run(vr, vo, targetId);
  }
  return c.json({ ok: true });
});

adminRoutes.get('/api/admin/flags', (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const rows = db
    .prepare(
      `SELECT f.id, f.issue_id AS issueId, f.reason, f.status, f.created_at AS createdAt,
              i.title AS issueTitle, i.hidden AS issueHidden, u.nickname AS reporterName
       FROM content_flags f
       JOIN issues i ON i.id = f.issue_id
       LEFT JOIN users u ON u.id = f.user_id
       ORDER BY f.status ASC, f.created_at DESC LIMIT 200`,
    )
    .all();
  return c.json(rows);
});

adminRoutes.post('/api/admin/flags/:id/dismiss', (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  db.prepare("UPDATE content_flags SET status = 'resolved' WHERE id = ?").run(c.req.param('id'));
  return c.json({ ok: true });
});

adminRoutes.post('/api/admin/users/:id/reset-password', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const targetId = c.req.param('id');
  if (targetId === SYSTEM_ADMIN_ID || targetId === 'deleted_user') {
    return c.json({ error: '系统内置账号不允许重置密码' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const next = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (next.length < 6 || next.length > 64) return c.json({ error: '新密码需为 6–64 位' }, 400);
  const user = db.prepare('SELECT id, is_guest FROM users WHERE id = ?').get(targetId) as { id: string; is_guest: number } | undefined;
  if (!user) return c.json({ error: '用户不存在' }, 404);
  if (user.is_guest) return c.json({ error: '临时访客账号无需重置密码' }, 400);
  const nextHash = await hashPasswordAsync(next);
  const reset = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, token = ? WHERE id = ?').run(nextHash, `__revoked__${targetId}`, targetId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  });
  reset();
  return c.json({ ok: true });
});
