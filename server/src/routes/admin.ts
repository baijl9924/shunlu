import { Hono, type Context } from 'hono';
import { parseDateEndOfDayCST } from '../../../shared/passability.js';
import { normalizePilotZone } from '../../../shared/pilot.js';
import { hashPassword, hashToken, newToken, safeEqual } from '../auth.js';
import { db, type IssueRow, type IssueStatus } from '../db.js';
import { clientIp, now, rateLimit, readImage, uid } from '../lib/http.js';
import { ISSUE_SELECT, publicIssue } from '../lib/issues.js';
import { moderateAndBlurUpdatePhoto, runTxWithPhotoCleanup } from '../lib/media.js';
import { ADMIN_PASSWORD, ADMIN_PASSWORD_VALID, createAdminSession, getUser, isAdmin } from '../lib/session.js';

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
  expectedFixAt?: number | null;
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
    expectedFixAt = null,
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

    // 只要管理员将已整改点位回退到任一未整改状态，必须写入一条 'reopened' 轮次边界事件，防止下一轮复查错误复用旧轮次的 AI/市民结案记录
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
                ? 'reopened'
                : 'processing';
      const defaultNote =
        nextStatus === 'fixed'
          ? `已由「${handlerRole}」核实处理完成并确认可通行`
          : nextStatus === 'processing'
            ? `已由「${handlerRole}」受理，正在跟进处理`
            : nextStatus === 'reported'
              ? '已标记为向责任部门反映'
              : resettingToPending
                ? '管理员已将问题状态重置为「待反映」'
                : '管理员更新了问题处置记录';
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
      expectedFixAt,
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
      db.prepare(
        `UPDATE issues
         SET status = 'fixed',
             handler_user_id = @sysId,
             handler_name = @handlerName,
             handler_role = @handlerRole,
             handler_org = CASE WHEN @handlerOrg <> '' THEN @handlerOrg ELSE handler_org END,
             report_ticket_no = CASE WHEN @reportTicketNo <> '' THEN @reportTicketNo ELSE report_ticket_no END,
             report_channel_used = CASE WHEN @reportChannelUsed <> '' THEN @reportChannelUsed ELSE report_channel_used END,
             handler_note = CASE WHEN @note <> '' THEN @note WHEN @replaceEmptyNote = 1 THEN @fallbackHandlerNote ELSE handler_note END,
             handled_at = @ts,
             resolved_at = COALESCE(resolved_at, @ts),
             pass_status = 'passable',
             pass_at = @ts,
             pass_user_id = @sysId,
             pass_by = @handlerName,
             pass_nearby = 0,
             pass_distance = NULL,
             pass_note = '处理完成，现在可以走了',
             updated_at = @ts
         WHERE id = @id`,
      ).run(baseNamed);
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
             report_submitted_user_id = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_by END,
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
      // processing（若由已整改重开并进入处理中，完整清空旧轮次的 reported_*、实测验收与 pass_*）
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
             report_submitted_user_id = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN @leavingFixed = 1 THEN '' ELSE report_submitted_by END,
             resolved_at = NULL,
             handler_user_id = @sysId,
             handler_name = @handlerName,
             handler_role = @handlerRole,
             handler_org = CASE WHEN @handlerOrg <> '' THEN @handlerOrg ELSE handler_org END,
             expected_fix_at = COALESCE(@expectedFixAt, expected_fix_at),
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

  return commit();
}

adminRoutes.post('/api/admin/login', async (c) => {
  if (!ADMIN_PASSWORD_VALID) {
    return c.json({ error: '服务端尚未配置安全的管理密码（ADMIN_PASSWORD），管理后台密码登录已禁用' }, 503);
  }
  if (!rateLimit(`admin:${clientIp(c)}`, 10, 600_000)) return c.json({ error: '尝试次数过多，请 10 分钟后再试' }, 429);
  const { password } = await c.req.json().catch(() => ({}));
  if (!safeEqual(String(password || ''), ADMIN_PASSWORD)) return c.json({ error: '密码错误' }, 401);
  return c.json({ token: createAdminSession() });
});

adminRoutes.post('/api/admin/logout', (c) => {
  const token = c.req.header('x-admin-token');
  if (token) db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(hashToken(token));
  return c.json({ ok: true });
});

adminRoutes.get('/api/admin/issues', (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const rows = db.prepare(`${ISSUE_SELECT} ORDER BY i.created_at DESC LIMIT 500`).all() as IssueRow[];
  return c.json(rows.map(publicIssue));
});

adminRoutes.patch('/api/admin/issues/:id', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const issueId = c.req.param('id');
  const exists = db.prepare('SELECT id FROM issues WHERE id = ?').get(issueId);
  if (!exists) return c.json({ error: '问题点不存在' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const ts = now();
  if (typeof body.hidden === 'boolean') {
    db.prepare('UPDATE issues SET hidden = ?, updated_at = ? WHERE id = ?').run(body.hidden ? 1 : 0, ts, issueId);
    db.prepare('DELETE FROM report_cache').run();
  }
  if (typeof body.pilotZone === 'string') {
    db.prepare('UPDATE issues SET pilot_zone = ?, updated_at = ? WHERE id = ?').run(normalizePilotZone(body.pilotZone), ts, issueId);
  }
  if (VALID_STATUSES.includes(body.status)) {
    const actorName = resolveAdminDisplayName(c);
    const handlerName = String(body.handlerName || actorName).trim().slice(0, 24) || actorName;
    const handlerRole = String(body.handlerRole || '平台管理员').trim().slice(0, 24) || '平台管理员';
    const handlerOrg = String(body.handlerOrg || '').trim().slice(0, 40);
    const expectedFixAt = parseDateEndOfDayCST(body.expectedFixAt, ts);
    const reportTicketNo = String(body.reportTicketNo || '').trim().slice(0, 48);
    const reportChannelUsed = String(body.reportChannelUsed || '').trim().slice(0, 24);
    const note = String(body.note || '').trim().slice(0, 200);
    const res = applyAdminDisposition({
      issueId,
      nextStatus: body.status as IssueStatus,
      handlerName,
      handlerRole,
      handlerOrg,
      expectedFixAt,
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
  let expectedFixAt: number | null = null;
  let reportTicketNo = '';
  let reportChannelUsed = '';
  let note = '';
  let rawPhoto: Buffer | null = null;

  const parseExpectedTs = (v: unknown): number | null => parseDateEndOfDayCST(v, now());

  if (ct.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    nextStatusRaw = String(body.status || '');
    handlerName = String(body.handlerName || '').trim().slice(0, 24);
    handlerRole = String(body.handlerRole || '').trim().slice(0, 24);
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 40);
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
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 40);
    expectedFixAt = parseExpectedTs(body.expectedFixAt);
    reportTicketNo = String(body.reportTicketNo || '').trim().slice(0, 48);
    reportChannelUsed = String(body.reportChannelUsed || '').trim().slice(0, 24);
    note = String(body.note || '').trim().slice(0, 200);
  }

  if (!VALID_STATUSES.includes(nextStatusRaw as IssueStatus)) {
    return c.json({ error: '处理状态无效' }, 400);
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
      expectedFixAt,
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
  const rows = db
    .prepare(
      `SELECT u.id, u.nickname, u.role, u.is_guest AS isGuest, (u.password_hash <> '') AS hasPassword, u.created_at AS createdAt,
        (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0) AS issues
       FROM users u WHERE u.id <> 'system_admin' ORDER BY u.created_at DESC LIMIT 200`,
    )
    .all();
  return c.json(rows);
});

adminRoutes.patch('/api/admin/users/:id', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const targetId = c.req.param('id');
  if (targetId === SYSTEM_ADMIN_ID) return c.json({ error: '系统内置账号不允许修改' }, 403);
  const target = db.prepare('SELECT is_guest FROM users WHERE id = ?').get(targetId) as { is_guest: number } | undefined;
  if (!target) return c.json({ error: '用户不存在' }, 404);
  if (target.is_guest) return c.json({ error: '临时访客账号不能设为管理员' }, 400);
  const body = await c.req.json().catch(() => ({}));
  if (body.role === 'admin' || body.role === 'user') {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(body.role, targetId);
  }
  return c.json({ ok: true });
});

adminRoutes.post('/api/admin/users/:id/reset-password', async (c) => {
  if (!isAdmin(c)) return c.json({ error: '无权限' }, 401);
  const targetId = c.req.param('id');
  if (targetId === SYSTEM_ADMIN_ID) return c.json({ error: '系统内置账号不允许重置密码' }, 403);
  const body = await c.req.json().catch(() => ({}));
  const next = String(body.newPassword || '').trim();
  if (next.length < 6 || next.length > 64) return c.json({ error: '新密码需为 6–64 位' }, 400);
  const user = db.prepare('SELECT id, is_guest FROM users WHERE id = ?').get(targetId) as { id: string; is_guest: number } | undefined;
  if (!user) return c.json({ error: '用户不存在' }, 404);
  if (user.is_guest) return c.json({ error: '临时访客账号无需重置密码' }, 400);
  const reset = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, token = ? WHERE id = ?').run(hashPassword(next), newToken(), targetId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  });
  reset();
  return c.json({ ok: true });
});
