import type { Context, Hono } from 'hono';
import { isStructuralHazard } from '../../../../shared/passability.js';
import { moderateReceiptImage } from '../../ai.js';
import { db, type IssueRow, type User } from '../../db.js';
import {
  clientIp,
  GUEST_RECHECK_HOURLY,
  GUEST_RECHECK_IP_HOURLY,
  now,
  rateLimit,
  readImage,
  uid,
} from '../../lib/http.js';
import {
  canEditIssueReportReceipt,
  hasPriorRecheckReward,
  latestReopenTs,
  latestResolutionCycleTs,
  queryPriorFormalResolution,
} from '../../lib/issues.js';
import { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto, runTxWithPhotoCleanup } from '../../lib/media.js';
import { moderatePublicText } from '../../lib/moderation.js';
import { decideRecheckOutcome, type AiCompareResult } from '../../lib/recheck.js';
import { getUser, isAdmin } from '../../lib/session.js';
import { invalidateHotStatsCaches } from '../report.js';
import { AI_IP_HOURLY_LIMIT, normalizeReportChannel, type IssueActionDeps } from './shared.js';

async function handleReportedUpdate(
  c: Context,
  user: User,
  issue: IssueRow,
  body: Record<string, any>,
  startCycleTs: number,
  moderatePhoto: typeof moderateAndBlurUpdatePhoto,
) {
  if (issue.status === 'fixed') {
    return c.json({ error: '该问题点已标为「已整改」，无需再标记已反映' }, 400);
  }
  const reopenTs = latestReopenTs(issue.id);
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
    const saved = await moderatePhoto(receiptRaw, {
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
    const freshCycleTs = latestResolutionCycleTs(fresh.id);
    if (freshCycleTs !== startCycleTs) {
      return { ok: false as const, status: 409 as const, error: '该问题点刚进入新一轮处理，请刷新后重新提交反映记录' };
    }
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

async function handleRecheckOrFixedUpdate(
  c: Context,
  user: User,
  issue: IssueRow,
  body: Record<string, any>,
  type: 'fixed' | 'recheck',
  startCycleTs: number,
  prepareCompare: typeof prepareCompareUpdatePhoto,
  moderatePhoto: typeof moderateAndBlurUpdatePhoto,
) {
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
    const prepared = await prepareCompare(raw, issue);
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
    const saved = await moderatePhoto(raw, { rejectFallback: '请上传真实的现场照片' });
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
}

// ---------- 路过复查与 AI 前后对比验真 ----------
export function registerUpdateRoutes(app: Hono, deps: IssueActionDeps = {}): void {
  const prepareCompare = deps.prepareCompareUpdatePhoto ?? prepareCompareUpdatePhoto;
  const moderatePhoto = deps.moderateAndBlurUpdatePhoto ?? moderateAndBlurUpdatePhoto;

  app.post('/api/issues/:id/updates', async (c) => {
    const user = getUser(c);
    if (!user) return c.json({ error: '请先登录' }, 401);
    const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
    if (!issue) return c.json({ error: '问题点不存在' }, 404);
    // 凭证照片的 AI 审核是长耗时 await：先记下提交开始时的处置轮次，落库事务内复核，
    // 防止上一轮的 reported/fixed/recheck 凭证在工单已被结案又复发重开后，误写新一轮工单。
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

    if (type === 'reported') {
      return handleReportedUpdate(c, user, issue, body, startCycleTs, moderatePhoto);
    }
    return handleRecheckOrFixedUpdate(c, user, issue, body, type, startCycleTs, prepareCompare, moderatePhoto);
  });
}
