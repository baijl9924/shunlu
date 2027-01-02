import { Hono } from 'hono';
import {
  formatDateInputCST,
  isStructuralHazard,
  isWalkthroughCurrentlyValid,
  normalizeVerifierProfile,
  ONSITE_VERIFY_RADIUS_M,
  parseDateEndOfDayCST,
  REPORT_CHANNELS,
  walkthroughValidMs,
} from '../../../shared/passability.js';
import { moderateReceiptImage } from '../ai.js';
import { db, type IssueRow } from '../db.js';
import {
  clientIp,
  GUEST_HANDLE_HOURLY,
  GUEST_HANDLE_IP_HOURLY,
  GUEST_RECHECK_HOURLY,
  GUEST_RECHECK_IP_HOURLY,
  isValidLatLng,
  now,
  parseCoordinate,
  rateLimit,
  readImage,
  uid,
} from '../lib/http.js';
import {
  canEditIssueReportReceipt,
  hasPriorRecheckReward,
  isUserSelfResolver,
  latestReopenTs,
  latestResolutionCycleTs,
  queryPriorFormalResolution,
} from '../lib/issues.js';
import { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto, runTxWithPhotoCleanup } from '../lib/media.js';
import { moderatePublicText } from '../lib/moderation.js';
import {
  decideHandleAction,
  decideRecheckOutcome,
  decideWalkthroughVerification,
  isOfficialHandlerRole,
  normalizeHandlerRole,
  type AiCompareResult,
} from '../lib/recheck.js';
import { getUser, isAdmin } from '../lib/session.js';
import { distanceMeters } from '../lib/spatial.js';
import { invalidateHotStatsCaches } from './report.js';

function normalizeReportChannel(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if ((REPORT_CHANNELS as readonly string[]).includes(s)) return s;
  return s.slice(0, 24);
}

function parseExpectedFixAt(raw: unknown, nowMs: number): number | null {
  return parseDateEndOfDayCST(raw, nowMs);
}

const AI_IP_HOURLY_LIMIT = Number(process.env.AI_IP_HOURLY_LIMIT || 120);

export const issueActionRoutes = new Hono();

const HANDLER_LOCK_MS = 72 * 3600_000;

function isFormalHandlerLocked(row: IssueRow, userId: string, tsNow: number, isCallerGuest = false): boolean {
  if (!row.handler_user_id || row.handler_user_id === userId) return false;
  if (row.handler_user_id === 'system_admin') return true;
  const curHandler = db.prepare('SELECT is_guest FROM users WHERE id = ?').get(row.handler_user_id) as
    | { is_guest: number }
    | undefined;
  const curIsFormal = !(curHandler && curHandler.is_guest === 1);
  if (!curIsFormal) return false;
  // 匿名访客不得接管正式用户已认领的处理中点位
  if (isCallerGuest) return true;
  // 若已约定预计完成日期且尚未过期，保护原处理人不被提前劫持
  if (row.expected_fix_at && tsNow <= row.expected_fix_at) return true;
  return !row.handled_at || tsNow - row.handled_at < HANDLER_LOCK_MS;
}

// ---------- 路过复查与 AI 前后对比验真 ----------
issueActionRoutes.post('/api/issues/:id/updates', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录' }, 401);
  const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);
  // 凭证照片的 AI 审核是长耗时 await：先记下提交开始时的处置轮次，落库事务内复核，
  // 防止上一轮的 fixed/recheck 凭证在工单已被结案又复发重开后，误关新一轮工单。
  const startCycleTs = latestResolutionCycleTs(issue.id);
  const ctHeader = c.req.header('content-type') || '';
  const body: Record<string, any> = ctHeader.includes('application/json')
    ? await c.req.json().catch(() => ({}))
    : await c.req.parseBody();
  const type = String(body.type) as 'reported' | 'fixed' | 'recheck';
  if (!['reported', 'fixed', 'recheck'].includes(type)) return c.json({ error: '类型无效' }, 400);

  // 所有分支与所有用户类型在调用图片处理 / 付费 AI 接口前均受速率限制保护
  if (user.is_guest) {
    const okUser = rateLimit(`recheck:guest:${user.id}`, GUEST_RECHECK_HOURLY, 3600_000);
    const okIp = rateLimit(`recheck:guest:ip:${clientIp(c)}`, GUEST_RECHECK_IP_HOURLY, 3600_000);
    if (!okUser || !okIp) {
      return c.json({ error: `访客每小时最多可提交 ${GUEST_RECHECK_HOURLY} 次进度/复查，升级正式账号可享更高额度` }, 429);
    }
  } else if (!rateLimit(`recheck:user:${user.id}`, 30, 3600_000)) {
    return c.json({ error: '提交复查过于频繁，请稍后再试' }, 429);
  }
  if ((type === 'fixed' || type === 'recheck' || !!body.photo) && !rateLimit(`ai:ip:${clientIp(c)}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
    return c.json({ error: '当前网络图片审核请求过多，请稍后再试' }, 429);
  }

  const reopenTs = latestReopenTs(issue.id);

  if (type === 'reported') {
    if (issue.status === 'fixed') {
      return c.json({ error: '该问题点已标为「已整改」，无需再标记已反映' }, 400);
    }
    const adminActor = user.role === 'admin' || isAdmin(c);
    const channelUsed = normalizeReportChannel(body.channelUsed);
    const ticketNo = String(body.ticketNo || '').trim().slice(0, 48);
    const reportNote = String(body.note || '').trim().slice(0, 200);
    const channelMod = moderatePublicText(channelUsed, { fieldLabel: '反映渠道' });
    if (!channelMod.ok) return c.json({ error: channelMod.error }, 400);
    const ticketMod = moderatePublicText(ticketNo, { fieldLabel: '工单编号' });
    if (!ticketMod.ok) return c.json({ error: ticketMod.error }, 400);
    const reportNoteMod = moderatePublicText(reportNote, { fieldLabel: '补充说明' });
    if (!reportNoteMod.ok) return c.json({ error: reportNoteMod.error }, 400);
    let receiptRaw: Buffer | null = null;
    if (body.photo) {
      try {
        receiptRaw = await readImage(body.photo);
      } catch (e) {
        return c.json({ error: (e as Error).message || '回执图片读取失败' }, 400);
      }
    }

    const ticketChanged = !!ticketNo && ticketNo !== (issue.report_ticket_no || '');
    const channelChanged = !!channelUsed && channelUsed !== (issue.report_channel_used || '');
    const wantsTicketMutation =
      ticketChanged ||
      !!receiptRaw ||
      (channelChanged && !!(issue.report_ticket_no || issue.report_receipt_photo || issue.report_channel_used));
    if (wantsTicketMutation && !canEditIssueReportReceipt(issue, user, adminActor)) {
      return c.json({ error: '该点位已有他人登记的工单回执，仅原提交人、发布者或管理员可修改' }, 403);
    }

    // 同一用户本轮次已标记过反映时，仅允许在补充新的工单编号/渠道或回执截图时更新记录，禁止空点或原样重复刷
    const alreadyReported = !!db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
      .get(issue.id, user.id, reopenTs);
    if (alreadyReported && !ticketChanged && !channelChanged && !receiptRaw) {
      return c.json({ error: '你已经标记过“已反映”' }, 400);
    }
    if (!adminActor) {
      const recentReported = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
        .get(issue.id, user.id, now() - 15_000);
      if (recentReported) return c.json({ error: '你刚刚已提交过反映记录，请稍后再更新' }, 429);
      const dailyReported = (
        db
          .prepare("SELECT COUNT(*) AS n FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
          .get(issue.id, user.id, now() - 86400_000) as { n: number }
      ).n;
      if (dailyReported >= 3) {
        return c.json({ error: '今天对该点位补充反映回执的次数已达上限，明天再来吧' }, 429);
      }
    }

    let savedReceipt: string | null = null;
    if (receiptRaw) {
      if (user.is_guest && !adminActor) {
        return c.json({ error: '上传工单回执截图需正式账号，访客可直接登记提交渠道与工单号' }, 403);
      }
      const saved = await moderateAndBlurUpdatePhoto(receiptRaw, {
        enforceAccept: true,
        moderateFn: moderateReceiptImage,
        rejectFallback: '请上传真实的 12345/后勤工单受理回执截图，勿上传广告或无关图片',
      });
      if (!saved.ok) return c.json({ error: saved.error }, saved.status);
      savedReceipt = saved.photo;
    }

    const commitReported = db.transaction(() => {
      const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
      if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
      if (fresh.status === 'fixed') return { ok: false as const, status: 400 as const, error: '该问题点已标为「已整改」，无需再标记已反映' };
      const txTicketChanged = !!ticketNo && ticketNo !== (fresh.report_ticket_no || '');
      const txChannelChanged = !!channelUsed && channelUsed !== (fresh.report_channel_used || '');
      const txWantsTicketMutation =
        txTicketChanged ||
        !!savedReceipt ||
        (txChannelChanged && !!(fresh.report_ticket_no || fresh.report_receipt_photo || fresh.report_channel_used));
      if (txWantsTicketMutation && !canEditIssueReportReceipt(fresh, user, adminActor)) {
        return { ok: false as const, status: 403 as const, error: '该点位已有他人登记的工单回执，仅原提交人、发布者或管理员可修改' };
      }
      const freshReopenTs = latestReopenTs(fresh.id);
      const dupReported = !!db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
        .get(fresh.id, user.id, freshReopenTs);
      if (dupReported && !txTicketChanged && !txChannelChanged && !savedReceipt) {
        return { ok: false as const, status: 400 as const, error: '你已经标记过“已反映”' };
      }
      const ts = now();
      if (!adminActor) {
        const recentReported = db
          .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
          .get(fresh.id, user.id, ts - 15_000);
        if (recentReported) return { ok: false as const, status: 429 as const, error: '你刚刚已提交过反映记录，请稍后再更新' };
        const dailyReported = (
          db
            .prepare("SELECT COUNT(*) AS n FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
            .get(fresh.id, user.id, ts - 86400_000) as { n: number }
        ).n;
        if (dailyReported >= 3) {
          return { ok: false as const, status: 429 as const, error: '今天对该点位补充反映回执的次数已达上限，明天再来吧' };
        }
      }
      const hasPriorReported = !!db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported'")
        .get(fresh.id, user.id);
      const decision = decideRecheckOutcome({
        type: 'reported',
        currentStatus: fresh.status,
        isGuest: !!user.is_guest,
        isOwnerOrAdmin: false,
        priorFormalClaims: 0,
        isFirstRewardForIssue: !hasPriorReported,
      });
      if (!decision.accepted) return { ok: false as const, status: decision.httpStatus, error: decision.error };

      const allowWriteTicket = canEditIssueReportReceipt(fresh, user, adminActor);
      const writeChannel = allowWriteTicket && txChannelChanged ? channelUsed : '';
      const writeTicket = allowWriteTicket && txTicketChanged ? ticketNo : '';
      const writeReceipt = allowWriteTicket ? savedReceipt || '' : '';
      const setsReceiptOwner = allowWriteTicket && (!!(writeTicket || writeReceipt) || !fresh.report_submitted_user_id);

      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, ticket_no, channel_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(uid(), fresh.id, user.id, decision.storedType, reportNote, writeReceipt || null, writeTicket, writeChannel, ts);

      db.prepare(
        `UPDATE issues
         SET status = ?,
             reported_at = COALESCE(reported_at, ?),
             report_channel_used = CASE WHEN ? <> '' THEN ? ELSE report_channel_used END,
             report_ticket_no = CASE WHEN ? <> '' THEN ? ELSE report_ticket_no END,
             report_receipt_photo = CASE WHEN ? <> '' THEN ? ELSE report_receipt_photo END,
             report_submitted_user_id = CASE WHEN ? = 1 THEN ? ELSE report_submitted_user_id END,
             report_submitted_by = CASE WHEN ? = 1 THEN ? ELSE report_submitted_by END,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        decision.nextStatus,
        ts,
        writeChannel,
        writeChannel,
        writeTicket,
        writeTicket,
        writeReceipt,
        writeReceipt,
        setsReceiptOwner ? 1 : 0,
        user.id,
        setsReceiptOwner ? 1 : 0,
        user.nickname,
        ts,
        fresh.id,
      );
      db.prepare('DELETE FROM report_cache').run();
      return {
        ok: true as const,
        status: decision.nextStatus,
        message: writeTicket ? `已记录提交回执（单号 ${writeTicket}）` : decision.message,
      };
    });

    const reportedOutcome = await runTxWithPhotoCleanup(savedReceipt, commitReported);
    if (!reportedOutcome.ok) return c.json({ error: reportedOutcome.error }, reportedOutcome.status);
    invalidateHotStatsCaches();
    return c.json({ ok: true, status: reportedOutcome.status, message: reportedOutcome.message });
  }

  // type === 'fixed' | 'recheck'（必须附现场照）
  if (issue.status === 'fixed') {
    return c.json(
      {
        error:
          type === 'fixed'
            ? '该问题点已标记为「已整改」，无需重复提交'
            : '该问题点已标为「已整改」；如障碍复发请使用「目前仍挡道」或「重新开启处理」',
      },
      400,
    );
  }
  const recent = db
    .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','fixed_claim','recheck') AND created_at > ?")
    .get(issue.id, user.id, now() - 86400_000);
  if (recent) return c.json({ error: '24 小时内已对该点位提交过复查，明天再来吧' }, 429);

  let raw: Buffer | null = null;
  try {
    raw = await readImage(body.photo);
  } catch (e) {
    return c.json({ error: (e as Error).message || '图片读取失败' }, 400);
  }
  if (!raw) return c.json({ error: '请上传现场照片作为凭证' }, 400);

  const updateNote = String(body.note || '').trim().slice(0, 200);
  const updateNoteMod = moderatePublicText(updateNote, { fieldLabel: '复查说明' });
  if (!updateNoteMod.ok) return c.json({ error: updateNoteMod.error }, 400);

  const adminActor = user.role === 'admin' || isAdmin(c);
  let photo: string;
  let aiCompare: AiCompareResult | undefined;

  if (type === 'fixed') {
    const prepared = await prepareCompareUpdatePhoto(raw, issue);
    if (!prepared.ok) return c.json({ error: prepared.error }, prepared.status);
    aiCompare = prepared.aiCompare;
    const preDecision = decideRecheckOutcome({
      type,
      currentStatus: issue.status,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      priorFormalClaims: 0,
      aiCompare,
    });
    if (!preDecision.accepted) {
      return c.json({ error: preDecision.error, aiVerdict: aiCompare.verdict, aiReason: aiCompare.summary }, preDecision.httpStatus);
    }
    photo = await prepared.saveBlurred();
  } else {
    const saved = await moderateAndBlurUpdatePhoto(raw, { rejectFallback: '请上传真实的现场照片' });
    if (!saved.ok) return c.json({ error: saved.error }, saved.status);
    photo = saved.photo;
    aiCompare = {
      accept: true,
      reason: '',
      sameScene: true,
      verdict: 'uncertain',
      confidence: 0,
      summary: '',
      privacyBoxes: saved.privacyBoxes,
    };
  }

  type TxOutcome =
    | { ok: false; status: 400 | 404 | 409 | 429; error: string; aiVerdict?: string; aiReason?: string }
    | { ok: true; nextStatus: IssueRow['status']; aiVerifiedFixed: boolean; message: string };

  const commitUpdate = db.transaction((): TxOutcome => {
    const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
    if (!fresh) return { ok: false, status: 404, error: '问题点不存在' };
    const freshCycleTs = latestResolutionCycleTs(fresh.id);
    if (freshCycleTs !== startCycleTs) {
      return { ok: false, status: 409, error: '该问题点刚被重新开启进入新一轮处理，请刷新后重新提交现场照片' };
    }
    const ts = now();

    if (fresh.status === 'fixed') return { ok: false, status: 400, error: '该问题点已标记为「已整改」，无需重复提交' };
    const dupRecent = db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','fixed_claim','recheck') AND created_at > ?")
      .get(fresh.id, user.id, ts - 86400_000);
    if (dupRecent) return { ok: false, status: 429, error: '24 小时内已对该点位提交过复查，明天再来吧' };

    const prior =
      type === 'fixed' && !user.is_guest
        ? queryPriorFormalResolution(fresh.id, user.id, freshCycleTs)
        : { priorFormalClaims: 0, priorAiVerifiedClaim: false, priorAiVerifyNote: '' };

    const decision = decideRecheckOutcome({
      type,
      currentStatus: fresh.status,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      priorFormalClaims: prior.priorFormalClaims,
      priorAiVerifiedClaim: prior.priorAiVerifiedClaim,
      priorAiVerifyNote: prior.priorAiVerifyNote,
      isFirstRewardForIssue: !hasPriorRecheckReward(fresh.id, user.id),
      aiCompare,
    });
    if (!decision.accepted) {
      return { ok: false, status: decision.httpStatus, error: decision.error, aiVerdict: aiCompare?.verdict, aiReason: aiCompare?.summary };
    }

    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, photo, ai_verdict, ai_confidence, ai_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uid(),
      fresh.id,
      user.id,
      decision.storedType,
      String(body.note || '').slice(0, 200),
      photo,
      type === 'fixed' ? aiCompare?.verdict || '' : '',
      type === 'fixed' ? aiCompare?.confidence || 0 : 0,
      type === 'fixed' ? aiCompare?.summary || '' : '',
      ts,
    );

    if (decision.nextStatus === 'fixed') {
      const structuralOnlyPhoto = isStructuralHazard(fresh.category) && !fresh.user_verified_at;
      db.prepare(
        `UPDATE issues
         SET status = 'fixed',
             ai_verified_fixed = CASE WHEN ? = 1 THEN 1 ELSE ai_verified_fixed END,
             ai_verify_note = CASE WHEN ? = 1 THEN ? ELSE ai_verify_note END,
             ai_verified_at = CASE WHEN ? = 1 THEN ? ELSE ai_verified_at END,
             resolved_at = ?,
             pass_status = ?,
             pass_at = ?,
             pass_user_id = ?,
             pass_by = ?,
             pass_nearby = 0,
             pass_distance = NULL,
             pass_note = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        decision.markAiVerified ? 1 : 0,
        decision.markAiVerified ? 1 : 0,
        decision.aiVerifyNote,
        decision.markAiVerified ? 1 : 0,
        ts,
        ts,
        structuralOnlyPhoto ? '' : 'passable',
        structuralOnlyPhoto ? null : ts,
        structuralOnlyPhoto ? '' : user.id,
        structuralOnlyPhoto ? '' : user.nickname,
        structuralOnlyPhoto ? 'AI 照片初审障碍已移除，待轮椅/视障使用者实测确认' : '照片初审障碍已清理，欢迎实际使用者实测确认',
        ts,
        fresh.id,
      );
      db.prepare('DELETE FROM report_cache').run();
    } else if (type === 'recheck') {
      db.prepare(
        `UPDATE issues
         SET pass_status = 'blocked',
             pass_at = ?,
             pass_user_id = ?,
             pass_by = ?,
             pass_nearby = 0,
             pass_distance = NULL,
             pass_note = '现场复查：问题仍存在',
             updated_at = ?
         WHERE id = ?`,
      ).run(ts, user.id, user.nickname, ts, fresh.id);
    } else if (decision.nextStatus !== fresh.status || decision.markAiVerified) {
      db.prepare(
        `UPDATE issues
         SET status = ?,
             ai_verified_fixed = CASE WHEN ? = 1 THEN 1 ELSE ai_verified_fixed END,
             ai_verify_note = CASE WHEN ? = 1 THEN ? ELSE ai_verify_note END,
             ai_verified_at = CASE WHEN ? = 1 THEN ? ELSE ai_verified_at END,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        decision.nextStatus,
        decision.markAiVerified ? 1 : 0,
        decision.markAiVerified ? 1 : 0,
        decision.aiVerifyNote,
        decision.markAiVerified ? 1 : 0,
        ts,
        ts,
        fresh.id,
      );
      db.prepare('DELETE FROM report_cache').run();
    }

    return {
      ok: true,
      nextStatus: decision.nextStatus,
      aiVerifiedFixed: decision.markAiVerified || !!fresh.ai_verified_fixed,
      message: decision.message,
    };
  });

  const outcome = await runTxWithPhotoCleanup(photo, commitUpdate);
  if (!outcome.ok) {
    return c.json({ error: outcome.error, aiVerdict: outcome.aiVerdict, aiReason: outcome.aiReason }, outcome.status);
  }
  invalidateHotStatsCaches();

  return c.json({
    ok: true,
    status: outcome.nextStatus,
    message: outcome.message,
    aiVerifiedFixed: outcome.aiVerifiedFixed,
    aiVerdict: type === 'fixed' ? aiCompare?.verdict || '' : '',
    aiReason: type === 'fixed' ? aiCompare?.summary || '' : '',
  });
});

// ---------- 附近路人 1 秒顺手确认通行：「现在可以走了」 / 「目前仍挡道」（免拍照） ----------
issueActionRoutes.post('/api/issues/:id/passability', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录或开启游客体验' }, 401);
  if (user.is_guest && !rateLimit(`pass:guest:${clientIp(c)}`, 30, 3600_000)) {
    return c.json({ error: '操作太频繁，请稍后再试' }, 429);
  }
  if (!user.is_guest && !rateLimit(`pass:user:${user.id}`, 60, 3600_000)) {
    return c.json({ error: '操作太频繁，请稍后再试' }, 429);
  }

  const body = await c.req.json().catch(() => ({}));
  const passStatus = body.status === 'passable' ? 'passable' : body.status === 'blocked' ? 'blocked' : null;
  if (!passStatus) return c.json({ error: '请选择「现在可以走了」或「目前仍挡道」' }, 400);

  const storedType = passStatus === 'passable' ? 'passable' : 'still_blocked';
  const note = String(body.note || '').trim().slice(0, 100);
  const noteMod = moderatePublicText(note, { fieldLabel: '补充说明' });
  if (!noteMod.ok) return c.json({ error: noteMod.error }, 400);
  const rawLat = parseCoordinate(body.lat);
  const rawLng = parseCoordinate(body.lng);
  const adminActor = user.role === 'admin' || isAdmin(c);

  const commitPass = db.transaction(() => {
    const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
    if (!issue) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
    const ts = now();

    if (issue.status === 'fixed' && passStatus === 'passable' && issue.pass_status !== 'blocked') {
      return { ok: false as const, status: 400 as const, error: '该点位已标为整改恢复通行，无需重复确认「现在可以走了」' };
    }

    let nearby = 0;
    let distRounded: number | null = null;
    if (isValidLatLng(rawLat, rawLng)) {
      const d = distanceMeters({ lat: rawLat, lng: rawLng }, { lat: issue.lat, lng: issue.lng });
      if (d <= ONSITE_VERIFY_RADIUS_M) {
        nearby = 1;
        distRounded = Math.max(10, Math.round(d / 10) * 10);
      }
    }

    // 出行安全从严原则：确认「现在可以走了」必须在现场（300m 内）定位确认；报「还挡着」可远程随时反馈
    if (passStatus === 'passable' && !nearby && !adminActor) {
      return {
        ok: false as const,
        status: 400 as const,
        error: `确认「现在可以走了」需在现场 ${ONSITE_VERIFY_RADIUS_M} 米内开启定位提交；如果路障仍挡道可随时反馈`,
      };
    }

    // 防刷：同用户同点位 10 分钟内任一通行结论合并冷却（防反复切换），24 小时内最多确认 3 次
    const recentAny = db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('passable','still_blocked') AND created_at > ?")
      .get(issue.id, user.id, ts - 600_000);
    if (recentAny) {
      return { ok: false as const, status: 429 as const, error: '你刚刚已经确认过这条路况了，10 分钟后再更新吧' };
    }
    const dailyCount = (
      db
        .prepare("SELECT COUNT(*) AS n FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('passable','still_blocked') AND created_at > ?")
        .get(issue.id, user.id, ts - 86400_000) as { n: number }
    ).n;
    if (dailyCount >= 3) {
      return { ok: false as const, status: 429 as const, error: '今天对该点位提交的通行确认已达上限，明天再来吧' };
    }

    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, photo, nearby, distance_meters, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(uid(), issue.id, user.id, storedType, note, nearby, distRounded, ts);

    db.prepare(
      `UPDATE issues
       SET pass_status = ?,
           pass_at = ?,
           pass_user_id = ?,
           pass_by = ?,
           pass_nearby = ?,
           pass_distance = ?,
           pass_note = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(passStatus, ts, user.id, user.nickname, nearby, distRounded, note, ts, issue.id);

    return { ok: true as const, ts, nearby: !!nearby, distRounded };
  });

  const r = commitPass();
  if (!r.ok) return c.json({ error: r.error }, r.status);
  invalidateHotStatsCaches();

  const label = passStatus === 'passable' ? '现在可以走了' : '还挡着';
  const nearbyHint = r.nearby ? `（现场约 ${r.distRounded} 米内）` : '';
  return c.json({
    ok: true,
    passStatus,
    passAt: r.ts,
    passBy: user.nickname,
    passNearby: r.nearby,
    passIsGuest: !!user.is_guest,
    passDistance: r.distRounded,
    passNote: note,
    message: `已确认「${label}」${nearbyHint}，感谢帮助后续出行者`,
  });
});

// ---------- 显性问题处理流：认领处理 / 提交处理进展 / 拍照验真办结 / 复发重开 ----------
issueActionRoutes.post('/api/issues/:id/handle', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录或开启游客体验' }, 401);
  const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);
  // 同 updates 路由：办结照片 AI 对比在途期间若工单复发重开，旧办结凭证不得误关新一轮。
  const startCycleTs = latestResolutionCycleTs(issue.id);

  const ct = c.req.header('content-type') || '';
  let action = '';
  let roleLabelRaw = '';
  let handlerOrg = '';
  let expectedFixAtRaw: unknown = null;
  let note = '';
  let rawPhoto: Buffer | null = null;

  if (ct.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    action = String(body.action || '');
    roleLabelRaw = String(body.roleLabel || '');
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 48);
    expectedFixAtRaw = body.expectedFixAt;
    note = String(body.note || '').trim().slice(0, 200);
    try {
      rawPhoto = await readImage(body.photo);
    } catch (e) {
      return c.json({ error: (e as Error).message || '图片读取失败' }, 400);
    }
  } else {
    const body = await c.req.json().catch(() => ({}));
    action = String(body.action || '');
    roleLabelRaw = String(body.roleLabel || '');
    handlerOrg = String(body.handlerOrg || '').trim().slice(0, 48);
    expectedFixAtRaw = body.expectedFixAt;
    note = String(body.note || '').trim().slice(0, 200);
  }
  const expectedRawStr =
    expectedFixAtRaw !== undefined && expectedFixAtRaw !== null ? String(expectedFixAtRaw).trim() : '';
  const unchangedExistingDeadline =
    !!expectedRawStr &&
    !!issue.expected_fix_at &&
    (expectedRawStr === formatDateInputCST(issue.expected_fix_at) || Number(expectedRawStr) === issue.expected_fix_at);
  const callerLockedOutOfDeadline =
    (action === 'claim' || action === 'progress') &&
    issue.status === 'processing' &&
    isFormalHandlerLocked(issue, user.id, now(), !!user.is_guest) &&
    !(user.role === 'admin' || isAdmin(c));
  const shouldParseExpectedFix = !!expectedRawStr && !unchangedExistingDeadline && !callerLockedOutOfDeadline;
  const expectedFixAt = shouldParseExpectedFix ? parseExpectedFixAt(expectedFixAtRaw, now()) : null;
  if (shouldParseExpectedFix && expectedFixAt === null) {
    return c.json({ error: '预计完成日期无效或早于今天，请选择今天及以后的有效日期' }, 400);
  }

  if (!['claim', 'progress', 'resolve', 'reopen'].includes(action)) {
    return c.json({ error: '处理动作无效' }, 400);
  }

  const adminActor = user.role === 'admin' || isAdmin(c);
  const isVerifiedOfficial = adminActor || !!user.verified_role;
  const noteMod = moderatePublicText(note, { fieldLabel: '跟进说明' });
  if (!noteMod.ok) return c.json({ error: noteMod.error }, 400);
  // 只有管理员或经管理员认证的单位账号可写入 handlerOrg 和官方承诺整改日期，防止未认证用户冒充政府/物业单位
  const effectiveHandlerOrg = adminActor ? handlerOrg : user.verified_role ? user.verified_org || '' : '';
  const effectiveExpectedFixAt = isVerifiedOfficial ? expectedFixAt : null;

  if (user.is_guest) {
    const limitPerUser = action === 'claim' ? 5 : GUEST_HANDLE_HOURLY;
    const okUser = rateLimit(`handle:guest:${action}:${user.id}`, limitPerUser, 3600_000);
    const okIp = rateLimit(`handle:guest:ip:${clientIp(c)}`, GUEST_HANDLE_IP_HOURLY, 3600_000);
    if (!okUser || !okIp) {
      return c.json({ error: '访客操作次数较多，升级正式账号即可解除限制并入榜' }, 429);
    }
  } else {
    const limit = action === 'claim' ? 15 : 30;
    if (!rateLimit(`handle:user:${action}:${user.id}`, limit, 3600_000)) {
      return c.json({ error: '操作过于频繁，请稍后再试' }, 429);
    }
  }
  if (rawPhoto && !rateLimit(`ai:ip:${clientIp(c)}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
    return c.json({ error: '当前网络图片审核请求过多，请稍后再试' }, 429);
  }

  if ((action === 'claim' || action === 'progress' || action === 'resolve') && !isVerifiedOfficial && isOfficialHandlerRole(roleLabelRaw)) {
    return c.json(
      {
        error: `「${roleLabelRaw}」为单位认证身份，需经管理员核实授权后使用；普通用户可选择「热心路人」或「高校志愿者」跟进`,
      },
      403,
    );
  }
  const normalizedRole = adminActor && roleLabelRaw === '平台管理员' ? '平台管理员' : normalizeHandlerRole(roleLabelRaw);

  // 分支 1：提交处理完成（办结整改，必须带现场处理后照片，走 AI 前后对比验真 + 自动打码）
  if (action === 'resolve') {
    if (issue.status === 'fixed') {
      return c.json({ error: '该问题点已标为「已整改」，无需重复办结' }, 400);
    }
    if (!rawPhoto) {
      return c.json({ error: '请上传处理后的现场照片，供 AI 前后对比验真与公示' }, 400);
    }
    const recent = db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','fixed_claim') AND created_at > ?")
      .get(issue.id, user.id, now() - 86400_000);
    if (recent && !adminActor) {
      return c.json({ error: '24 小时内已对该点位提交过处理办结，明天再来吧' }, 429);
    }

    const prepared = await prepareCompareUpdatePhoto(rawPhoto, issue);
    if (!prepared.ok) return c.json({ error: prepared.error }, prepared.status);
    const { aiCompare } = prepared;

    const preDecision = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: issue.status,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      priorFormalClaims: 0,
      aiCompare,
    });
    if (!preDecision.accepted) {
      return c.json({ error: preDecision.error, aiVerdict: aiCompare.verdict, aiReason: aiCompare.summary }, preDecision.httpStatus);
    }

    const photo = await prepared.saveBlurred();

    const commitResolve = db.transaction(() => {
      const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
      if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
      const freshCycleTs = latestResolutionCycleTs(fresh.id);
      if (freshCycleTs !== startCycleTs) {
        return { ok: false as const, status: 409 as const, error: '该问题点刚被重新开启进入新一轮处理，请刷新后重新提交办结照片' };
      }
      const ts = now();

      if (fresh.status === 'fixed') return { ok: false as const, status: 400 as const, error: '该问题点已标为「已整改」，无需重复办结' };
      const dupRecent = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('fixed','fixed_claim') AND created_at > ?")
        .get(fresh.id, user.id, ts - 86400_000);
      if (dupRecent && !adminActor) return { ok: false as const, status: 429 as const, error: '24 小时内已对该点位提交过处理办结，明天再来吧' };

      const prior = !user.is_guest
        ? queryPriorFormalResolution(fresh.id, user.id, freshCycleTs)
        : { priorFormalClaims: 0, priorAiVerifiedClaim: false, priorAiVerifyNote: '' };

      const decision = decideRecheckOutcome({
        type: 'fixed',
        currentStatus: fresh.status,
        isGuest: !!user.is_guest,
        isAdmin: adminActor,
        priorFormalClaims: prior.priorFormalClaims,
        priorAiVerifiedClaim: prior.priorAiVerifiedClaim,
        priorAiVerifyNote: prior.priorAiVerifyNote,
        isFirstRewardForIssue: !hasPriorRecheckReward(fresh.id, user.id),
        aiCompare,
      });
      if (!decision.accepted) {
        return { ok: false as const, status: decision.httpStatus, error: decision.error };
      }

      const finalNote = note || '已现场处理完成并上传前后对比照片';
      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, ai_verdict, ai_confidence, ai_reason, role_label, handler_org, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uid(),
        fresh.id,
        user.id,
        decision.storedType,
        finalNote,
        photo,
        aiCompare.verdict || '',
        aiCompare.confidence || 0,
        aiCompare.summary || '',
        normalizedRole,
        effectiveHandlerOrg,
        ts,
      );

      if (decision.nextStatus === 'fixed') {
        // 结构性隐患（坡道/台阶/电梯/盲道破损）不能仅靠照片初审自动宣称「现在可以走了」，需保留给轮椅/视障用户实测验收
        const structuralOnlyPhoto = isStructuralHazard(fresh.category) && !fresh.user_verified_at;
        db.prepare(
          `UPDATE issues
           SET status = 'fixed',
               handler_user_id = ?,
               handler_name = ?,
               handler_role = ?,
               handler_org = CASE WHEN ? <> '' THEN ? ELSE handler_org END,
               handler_note = ?,
               handled_at = ?,
               resolved_at = ?,
               ai_verified_fixed = CASE WHEN ? = 1 THEN 1 ELSE ai_verified_fixed END,
               ai_verify_note = CASE WHEN ? = 1 THEN ? ELSE ai_verify_note END,
               ai_verified_at = CASE WHEN ? = 1 THEN ? ELSE ai_verified_at END,
               pass_status = ?,
               pass_at = ?,
               pass_user_id = ?,
               pass_by = ?,
               pass_nearby = 0,
               pass_distance = NULL,
               pass_note = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(
          user.id,
          user.nickname,
          normalizedRole,
          effectiveHandlerOrg,
          effectiveHandlerOrg,
          finalNote,
          ts,
          ts,
          decision.markAiVerified ? 1 : 0,
          decision.markAiVerified ? 1 : 0,
          decision.aiVerifyNote,
          decision.markAiVerified ? 1 : 0,
          ts,
          structuralOnlyPhoto ? '' : 'passable',
          structuralOnlyPhoto ? null : ts,
          structuralOnlyPhoto ? '' : user.id,
          structuralOnlyPhoto ? '' : user.nickname,
          structuralOnlyPhoto ? '看照片已清理，还需轮椅或视障用户走通确认' : '看照片已清理，欢迎实际使用者现场走通确认',
          ts,
          fresh.id,
        );
        db.prepare('DELETE FROM report_cache').run();
        return {
          ok: true as const,
          nextStatus: 'fixed' as const,
          aiVerifiedFixed: decision.markAiVerified || !!fresh.ai_verified_fixed,
          message: decision.message,
        };
      }

      // 访客提交 fixed_claim 不变更主状态；非已授权单位也不把状态改为官方「处理中」
      if (user.is_guest) {
        return {
          ok: true as const,
          nextStatus: fresh.status,
          aiVerifiedFixed: !!fresh.ai_verified_fixed,
          message: decision.message,
        };
      }
      const fallbackStatus =
        isVerifiedOfficial && (fresh.status === 'pending' || fresh.status === 'reported') ? 'processing' : fresh.status;
      const canSetHandler = !isFormalHandlerLocked(fresh, user.id, ts, !!user.is_guest);
      if (canSetHandler) {
        db.prepare(
          `UPDATE issues
           SET status = ?,
               handler_user_id = ?,
               handler_name = ?,
               handler_role = ?,
               handler_org = CASE WHEN ? <> '' THEN ? ELSE handler_org END,
               handler_note = ?,
               handled_at = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(fallbackStatus, user.id, user.nickname, normalizedRole, effectiveHandlerOrg, effectiveHandlerOrg, finalNote, ts, ts, fresh.id);
      } else {
        db.prepare('UPDATE issues SET status = ?, updated_at = ? WHERE id = ?').run(fallbackStatus, ts, fresh.id);
      }
      db.prepare('DELETE FROM report_cache').run();
      return {
        ok: true as const,
        nextStatus: fallbackStatus,
        aiVerifiedFixed: !!fresh.ai_verified_fixed,
        message: decision.message,
      };
    });

    const outcome = await runTxWithPhotoCleanup(photo, commitResolve);
    if (!outcome.ok) {
      return c.json({ error: outcome.error, aiVerdict: aiCompare.verdict, aiReason: aiCompare.summary }, outcome.status);
    }
    invalidateHotStatsCaches();

    return c.json({
      ok: true,
      status: outcome.nextStatus,
      message: outcome.message,
      aiVerifiedFixed: outcome.aiVerifiedFixed,
      aiVerdict: aiCompare.verdict || '',
      aiReason: aiCompare.summary || '',
    });
  }

  // 分支 2：我来跟进 / 更新进展 / 复发重开
  const computeHandleDecision = (row: IssueRow, tsNow: number) => {
    const hasLockedHandler = row.status === 'processing' && isFormalHandlerLocked(row, user.id, tsNow, !!user.is_guest);
    const alreadyClaimedByMe = !!db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('claimed','processing')")
      .get(row.id, user.id);

    return decideHandleAction({
      action: action as 'claim' | 'progress' | 'reopen',
      currentStatus: row.status,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      isVerifiedOfficial,
      isOwner: row.user_id === user.id,
      isAiVerifiedFixed: !!row.ai_verified_fixed,
      isAdminResolved: row.handler_user_id === 'system_admin',
      hasLockedHandler,
      isFirstClaimByUser: !alreadyClaimedByMe,
      roleLabel: roleLabelRaw || normalizedRole,
      note,
      hasPhoto: !!rawPhoto,
    });
  };

  // 先做快速前置校验，避免无效请求浪费图片处理与 AI 审核配额
  const preDecision = computeHandleDecision(issue, now());
  if (!preDecision.accepted) {
    return c.json({ error: preDecision.error }, preDecision.httpStatus);
  }
  if (action === 'reopen' && !adminActor) {
    const recentReopen = db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('reopened','walkthrough_failed') AND created_at > ?")
      .get(issue.id, now() - 3600_000);
    if (recentReopen) {
      return c.json({ error: '该点位 1 小时内已被重新开启或退回整改过，请稍后再试' }, 429);
    }
  } else if ((action === 'claim' || action === 'progress') && !adminActor) {
    const recentMine = db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('claimed','processing') AND created_at > ?")
      .get(issue.id, user.id, now() - 15_000);
    if (recentMine) {
      return c.json({ error: '你刚刚已提交过处理进展，请稍后再更新' }, 429);
    }
  }

  let savedPhoto: string | null = null;
  if (rawPhoto) {
    const saved = await moderateAndBlurUpdatePhoto(rawPhoto);
    if (!saved.ok) return c.json({ error: saved.error }, saved.status);
    savedPhoto = saved.photo;
  }

  const commitAction = db.transaction(() => {
    const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
    if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
    const ts = now();
    if (action === 'reopen' && !adminActor) {
      const recentReopen = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('reopened','walkthrough_failed') AND created_at > ?")
        .get(fresh.id, ts - 3600_000);
      if (recentReopen) return { ok: false as const, status: 429 as const, error: '该点位 1 小时内已被重新开启或退回整改过，请稍后再试' };
    } else if ((action === 'claim' || action === 'progress') && !adminActor) {
      const recentMine = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('claimed','processing') AND created_at > ?")
        .get(fresh.id, user.id, ts - 15_000);
      if (recentMine) return { ok: false as const, status: 429 as const, error: '你刚刚已提交过处理进展，请稍后再更新' };
    }

    const decision = computeHandleDecision(fresh, ts);
    if (!decision.accepted) {
      return { ok: false as const, status: decision.httpStatus, error: decision.error };
    }

    const persistedOrg = decision.updateHandler ? effectiveHandlerOrg : '';
    const persistedExpectedFixAt = decision.updateHandler ? effectiveExpectedFixAt : null;

    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, photo, role_label, handler_org, expected_fix_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(uid(), fresh.id, user.id, decision.storedType, decision.note, savedPhoto, decision.roleLabel, persistedOrg, persistedExpectedFixAt, ts);

    if (action === 'reopen') {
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
             pass_status = 'blocked',
             pass_at = ?,
             pass_user_id = ?,
             pass_by = ?,
             pass_nearby = 0,
             pass_distance = NULL,
             pass_note = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(ts, user.id, user.nickname, decision.note.slice(0, 100), ts, fresh.id);
    } else if (decision.updateHandler) {
      db.prepare(
        `UPDATE issues
         SET status = ?,
             handler_user_id = ?,
             handler_name = ?,
             handler_role = ?,
             handler_org = CASE WHEN ? <> '' THEN ? ELSE handler_org END,
             expected_fix_at = COALESCE(?, expected_fix_at),
             handler_note = ?,
             handled_at = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(decision.nextStatus, user.id, user.nickname, decision.roleLabel, effectiveHandlerOrg, effectiveHandlerOrg, effectiveExpectedFixAt, decision.note, ts, ts, fresh.id);
    } else {
      db.prepare('UPDATE issues SET status = ?, updated_at = ? WHERE id = ?').run(decision.nextStatus, ts, fresh.id);
    }
    db.prepare('DELETE FROM report_cache').run();
    return {
      ok: true as const,
      nextStatus: decision.nextStatus,
      message: decision.message,
      handlerName: action === 'reopen' ? '' : decision.updateHandler ? user.nickname : fresh.handler_name || '',
      handlerRole: action === 'reopen' ? '' : decision.updateHandler ? decision.roleLabel : fresh.handler_role || '',
      handlerOrg: action === 'reopen' ? '' : decision.updateHandler ? effectiveHandlerOrg || fresh.handler_org || '' : fresh.handler_org || '',
    };
  });

  const actionRes = await runTxWithPhotoCleanup(savedPhoto, commitAction);
  if (!actionRes.ok) {
    return c.json({ error: actionRes.error }, actionRes.status);
  }
  invalidateHotStatsCaches();

  return c.json({
    ok: true,
    status: actionRes.nextStatus,
    handlerName: actionRes.handlerName,
    handlerRole: actionRes.handlerRole,
    handlerOrg: actionRes.handlerOrg,
    message: actionRes.message,
  });
});

// ---------- 实际使用者实地走通验收（轮椅 / 视障 / 婴儿车 / 助行器） ----------
issueActionRoutes.post('/api/issues/:id/verify-walkthrough', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录' }, 401);
  if (user.is_guest && !isAdmin(c)) {
    return c.json({ error: '实测可通行验收涉及出行安全，请先升级为正式账号后再提交' }, 403);
  }
  if (!rateLimit(`walkthrough:${user.id}`, 20, 3600_000)) {
    return c.json({ error: '操作过于频繁，请稍后再试' }, 429);
  }
  const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);

  const ct = c.req.header('content-type') || '';
  let profileRaw: unknown = '';
  let passed = true;
  let checksRaw: unknown = [];
  let note = '';
  let rawLat: number | null = null;
  let rawLng: number | null = null;
  let rawPhoto: Buffer | null = null;

  if (ct.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    profileRaw = body.profile;
    passed = String(body.passed) !== 'false' && String(body.passed) !== '0';
    if (typeof body.checks === 'string' && body.checks.trim()) {
      try {
        checksRaw = JSON.parse(body.checks);
      } catch {
        checksRaw = body.checks.split(',').map((s) => s.trim());
      }
    }
    note = String(body.note || '').trim().slice(0, 200);
    rawLat = parseCoordinate(body.lat);
    rawLng = parseCoordinate(body.lng);
    try {
      rawPhoto = await readImage(body.photo);
    } catch (e) {
      return c.json({ error: (e as Error).message || '图片读取失败' }, 400);
    }
  } else {
    const body = await c.req.json().catch(() => ({}));
    profileRaw = body.profile;
    passed = body.passed !== false && body.passed !== 'false' && body.passed !== 0 && body.passed !== '0';
    checksRaw = body.checks;
    note = String(body.note || '').trim().slice(0, 200);
    rawLat = parseCoordinate(body.lat);
    rawLng = parseCoordinate(body.lng);
  }

  const adminActor = user.role === 'admin' || isAdmin(c);
  const walkNoteMod = moderatePublicText(note, { fieldLabel: '实测说明' });
  if (!walkNoteMod.ok) return c.json({ error: walkNoteMod.error }, 400);
  const computeProximity = (row: IssueRow) => {
    let nearby = 0;
    let distRounded: number | null = null;
    if (isValidLatLng(rawLat, rawLng)) {
      const d = distanceMeters({ lat: rawLat, lng: rawLng }, { lat: row.lat, lng: row.lng });
      if (d <= ONSITE_VERIFY_RADIUS_M) {
        nearby = 1;
        distRounded = Math.max(10, Math.round(d / 10) * 10);
      }
    }
    return { nearby, distRounded };
  };
  const isSelfResolverFor = (row: IssueRow) => isUserSelfResolver(row, user.id);
  const hasSameProfileVerifiedInCycle = (row: IssueRow, profileVal: string | null, atTs = now()) => {
    if (!row.user_verified_at || !profileVal) return false;
    const validCutoff = Math.max(latestResolutionCycleTs(row.id), atTs - walkthroughValidMs(row.category));
    if (row.user_verified_profile === profileVal && row.user_verified_at > validCutoff) return true;
    return !!db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type = 'user_verified' AND verifier_profile = ? AND created_at > ?")
      .get(row.id, profileVal, validCutoff);
  };
  const normalizedProfile = normalizeVerifierProfile(profileRaw);
  const preProx = computeProximity(issue);

  if (!adminActor && issue.status === 'fixed') {
    if (!passed) {
      const recentFail = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('walkthrough_failed','reopened') AND created_at > ?")
        .get(issue.id, now() - 3600_000);
      if (recentFail) return c.json({ error: '该点位 1 小时内已被实测退回或重开过，请稍后再试' }, 429);
    } else {
      const recentMyVerify = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified' AND created_at > ?")
        .get(issue.id, user.id, now() - 86400_000);
      if (recentMyVerify) return c.json({ error: '24 小时内你已对该点位提交过实测验收，感谢支持' }, 429);
    }
  }

  const preDecision = decideWalkthroughVerification({
    currentStatus: issue.status,
    hasReportedAt: !!issue.reported_at,
    profile: profileRaw,
    passed,
    checks: checksRaw,
    note,
    isGuest: !!user.is_guest,
    isAdmin: adminActor,
    isOwner: issue.user_id === user.id,
    isSelfResolver: isSelfResolverFor(issue),
    alreadyVerified: !!issue.user_verified_at,
    alreadyVerifiedSameProfile: hasSameProfileVerifiedInCycle(issue, normalizedProfile),
    isAiVerifiedFixed: !!issue.ai_verified_fixed,
    isAdminResolved: issue.handler_user_id === 'system_admin',
    isNearby: !!preProx.nearby,
    hasPhoto: !!rawPhoto,
    hasHandler: isOfficialHandlerRole(issue.handler_role) || !!issue.handler_org,
    isFirstWalkthroughByUser: true,
  });
  if (!preDecision.accepted) return c.json({ error: preDecision.error }, preDecision.httpStatus);

  let savedPhoto: string | null = null;
  if (rawPhoto) {
    const saved = await moderateAndBlurUpdatePhoto(rawPhoto);
    if (!saved.ok) return c.json({ error: saved.error }, saved.status);
    savedPhoto = saved.photo;
  }

  const commitWalkthrough = db.transaction(() => {
    const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
    if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
    const ts = now();
    if (!adminActor) {
      if (!passed) {
        const recentFail = db
          .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('walkthrough_failed','reopened') AND created_at > ?")
          .get(fresh.id, ts - 3600_000);
        if (recentFail) return { ok: false as const, status: 429 as const, error: '该点位 1 小时内已被实测退回或重开过，请稍后再试' };
      } else {
        const recentMyVerify = db
          .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified' AND created_at > ?")
          .get(fresh.id, user.id, ts - 86400_000);
        if (recentMyVerify) return { ok: false as const, status: 429 as const, error: '24 小时内你已对该点位提交过实测验收，感谢支持' };
      }
    }
    const alreadyVerifiedByMe = !!db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified'")
      .get(fresh.id, user.id);

    const { nearby, distRounded } = computeProximity(fresh);

    const decision = decideWalkthroughVerification({
      currentStatus: fresh.status,
      hasReportedAt: !!fresh.reported_at,
      profile: profileRaw,
      passed,
      checks: checksRaw,
      note,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      isOwner: fresh.user_id === user.id,
      isSelfResolver: isSelfResolverFor(fresh),
      alreadyVerified: !!fresh.user_verified_at,
      alreadyVerifiedSameProfile: hasSameProfileVerifiedInCycle(fresh, normalizedProfile, ts),
      isAiVerifiedFixed: !!fresh.ai_verified_fixed,
      isAdminResolved: fresh.handler_user_id === 'system_admin',
      isNearby: !!nearby,
      hasPhoto: !!savedPhoto,
      hasHandler: isOfficialHandlerRole(fresh.handler_role) || !!fresh.handler_org,
      isFirstWalkthroughByUser: !alreadyVerifiedByMe,
    });
    if (!decision.accepted) return { ok: false as const, status: decision.httpStatus, error: decision.error };

    const checksJson = JSON.stringify(decision.checks);
    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, photo, nearby, distance_meters, verifier_profile, verify_checks, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(uid(), fresh.id, user.id, decision.storedType, decision.note, savedPhoto, nearby, distRounded, decision.profile, checksJson, ts);

    if (decision.applyVerifiedStamp) {
      // 防止远程补充验收把仍在有效期内的「现场定位核验」高信用主印章降级；若已过期或此前有复发挡道，则刷新主印章/通行状态
      const existingValid = isWalkthroughCurrentlyValid(
        {
          status: fresh.status,
          category: fresh.category,
          userVerifiedAt: fresh.user_verified_at,
          userVerifiedProfile: fresh.user_verified_profile,
        },
        ts,
      );
      const keepExistingOnsiteStamp = existingValid && !!fresh.user_verified_nearby && !nearby;
      if (keepExistingOnsiteStamp) {
        if (fresh.pass_status === 'blocked') {
          db.prepare(
            `UPDATE issues
             SET pass_status = 'passable',
                 pass_at = ?,
                 pass_user_id = ?,
                 pass_by = ?,
                 pass_nearby = ?,
                 pass_distance = ?,
                 pass_note = ?,
                 updated_at = ?
             WHERE id = ?`,
          ).run(ts, user.id, user.nickname, nearby, distRounded, decision.note.slice(0, 100), ts, fresh.id);
        } else {
          db.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, fresh.id);
        }
      } else {
        db.prepare(
          `UPDATE issues
           SET status = 'fixed',
               resolved_at = COALESCE(resolved_at, ?),
               user_verified_at = ?,
               user_verified_user_id = ?,
               user_verified_by = ?,
               user_verified_profile = ?,
               user_verified_checks = ?,
               user_verified_note = ?,
               user_verified_nearby = ?,
               pass_status = 'passable',
               pass_at = ?,
               pass_user_id = ?,
               pass_by = ?,
               pass_nearby = ?,
               pass_distance = ?,
               pass_note = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(
          ts,
          ts,
          user.id,
          user.nickname,
          decision.profile,
          checksJson,
          decision.note,
          nearby,
          ts,
          user.id,
          user.nickname,
          nearby,
          distRounded,
          decision.note.slice(0, 100),
          ts,
          fresh.id,
        );
      }
    } else {
      // 实测退回继续整改时清空旧预计完成日期并刷新受理起始时间，避免陈旧工期立即触发虚假超期并阻断后续进展提交
      db.prepare(
        `UPDATE issues
         SET status = ?,
             ai_verified_fixed = 0,
             ai_verify_note = '',
             ai_verified_at = NULL,
             resolved_at = NULL,
             expected_fix_at = NULL,
             handled_at = CASE WHEN ? = 'processing' THEN ? ELSE handled_at END,
             user_verified_at = NULL,
             user_verified_user_id = '',
             user_verified_by = '',
             user_verified_profile = '',
             user_verified_checks = '',
             user_verified_note = '',
             user_verified_nearby = 0,
             pass_status = 'blocked',
             pass_at = ?,
             pass_user_id = ?,
             pass_by = ?,
             pass_nearby = ?,
             pass_distance = ?,
             pass_note = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        decision.nextStatus,
        decision.nextStatus,
        ts,
        ts,
        user.id,
        user.nickname,
        nearby,
        distRounded,
        decision.note.slice(0, 100),
        ts,
        fresh.id,
      );
    }
    db.prepare('DELETE FROM report_cache').run();
    return {
      ok: true as const,
      status: decision.nextStatus,
      passed: decision.passed,
      message: decision.message,
    };
  });

  const outcome = await runTxWithPhotoCleanup(savedPhoto, commitWalkthrough);
  if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
  invalidateHotStatsCaches();
  return c.json({ ok: true, status: outcome.status, passed: outcome.passed, message: outcome.message });
});
