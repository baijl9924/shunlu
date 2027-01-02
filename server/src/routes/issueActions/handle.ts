import type { Context, Hono } from 'hono';
import { formatDateInputCST, isStructuralHazard } from '../../../../shared/passability.js';
import { db, type IssueRow, type User } from '../../db.js';
import {
  clientIp,
  GUEST_HANDLE_HOURLY,
  GUEST_HANDLE_IP_HOURLY,
  now,
  rateLimit,
  readImage,
  uid,
} from '../../lib/http.js';
import {
  hasPriorRecheckReward,
  latestResolutionCycleTs,
  queryPriorFormalResolution,
} from '../../lib/issues.js';
import { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto, runTxWithPhotoCleanup } from '../../lib/media.js';
import { moderatePublicText } from '../../lib/moderation.js';
import {
  decideHandleAction,
  decideRecheckOutcome,
  isOfficialHandlerRole,
  normalizeHandlerRole,
} from '../../lib/recheck.js';
import { getUser, isAdmin } from '../../lib/session.js';
import { invalidateHotStatsCaches } from '../report.js';
import {
  AI_IP_HOURLY_LIMIT,
  isFormalHandlerLocked,
  parseExpectedFixAt,
  resolveHandlerOrgForWrite,
  type IssueActionDeps,
} from './shared.js';

type HandleContext = {
  c: Context;
  user: User;
  issue: IssueRow;
  startCycleTs: number;
  adminActor: boolean;
  isVerifiedOfficial: boolean;
  roleLabelRaw: string;
  normalizedRole: string;
  effectiveHandlerOrg: string;
  effectiveExpectedFixAt: number | null;
  note: string;
  rawPhoto: Buffer | null;
};

async function handleResolveAction(ctx: HandleContext, prepareCompare: typeof prepareCompareUpdatePhoto) {
  const { c, user, issue, startCycleTs, adminActor, isVerifiedOfficial, normalizedRole, effectiveHandlerOrg, note, rawPhoto } = ctx;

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

  const prepared = await prepareCompare(rawPhoto, issue);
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

    const nextHandlerOrg = resolveHandlerOrgForWrite(adminActor, isVerifiedOfficial, effectiveHandlerOrg, fresh.handler_org);

    if (decision.nextStatus === 'fixed') {
      // 结构性隐患（坡道/台阶/电梯/盲道破损）不能仅靠照片初审自动宣称「现在可以走了」，需保留给轮椅/视障用户实测验收
      const structuralOnlyPhoto = isStructuralHazard(fresh.category) && !fresh.user_verified_at;
      db.prepare(
        `UPDATE issues
         SET status = 'fixed',
             handler_user_id = ?,
             handler_name = ?,
             handler_role = ?,
             handler_org = ?,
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
        nextHandlerOrg,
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

    // 访客提交 fixed_claim 不变更主状态；非已授权单位也不把状态改为官方「处理中」，且不得劫持官方 processing 的 handler_* / handled_at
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
    const canSetHandler =
      !(fresh.status === 'processing' && !isVerifiedOfficial) &&
      !isFormalHandlerLocked(fresh, user.id, ts, !!user.is_guest);
    if (canSetHandler) {
      db.prepare(
        `UPDATE issues
         SET status = ?,
             handler_user_id = ?,
             handler_name = ?,
             handler_role = ?,
             handler_org = ?,
             handler_note = ?,
             handled_at = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(fallbackStatus, user.id, user.nickname, normalizedRole, nextHandlerOrg, finalNote, ts, ts, fresh.id);
    } else {
      db.prepare('UPDATE issues SET status = ?, updated_at = ? WHERE id = ?').run(fallbackStatus, ts, fresh.id);
    }
    if (fallbackStatus !== fresh.status || canSetHandler) {
      db.prepare('DELETE FROM report_cache').run();
    }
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

async function handleWorkflowAction(
  ctx: HandleContext,
  action: 'claim' | 'progress' | 'reopen',
  moderatePhoto: typeof moderateAndBlurUpdatePhoto,
) {
  const {
    c,
    user,
    issue,
    startCycleTs,
    adminActor,
    isVerifiedOfficial,
    roleLabelRaw,
    normalizedRole,
    effectiveHandlerOrg,
    effectiveExpectedFixAt,
    note,
    rawPhoto,
  } = ctx;

  const computeHandleDecision = (row: IssueRow, tsNow: number) => {
    const hasLockedHandler = row.status === 'processing' && isFormalHandlerLocked(row, user.id, tsNow, !!user.is_guest);
    const alreadyClaimedByMe = !!db
      .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('claimed','processing')")
      .get(row.id, user.id);

    return decideHandleAction({
      action,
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
    const saved = await moderatePhoto(rawPhoto);
    if (!saved.ok) return c.json({ error: saved.error }, saved.status);
    savedPhoto = saved.photo;
  }

  const commitAction = db.transaction(() => {
    const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
    if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
    if (latestResolutionCycleTs(fresh.id) !== startCycleTs) {
      return { ok: false as const, status: 409 as const, error: '该问题点刚进入新一轮处理，请刷新后重试' };
    }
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

    const nextHandlerOrg =
      action === 'reopen'
        ? ''
        : decision.updateHandler
          ? resolveHandlerOrgForWrite(adminActor, isVerifiedOfficial, effectiveHandlerOrg, fresh.handler_org)
          : fresh.handler_org || '';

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
             handler_org = ?,
             expected_fix_at = COALESCE(?, expected_fix_at),
             handler_note = ?,
             handled_at = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(decision.nextStatus, user.id, user.nickname, decision.roleLabel, nextHandlerOrg, effectiveExpectedFixAt, decision.note, ts, ts, fresh.id);
    } else {
      db.prepare('UPDATE issues SET status = ?, updated_at = ? WHERE id = ?').run(decision.nextStatus, ts, fresh.id);
    }

    // 仅当报告统计口径实际变化（重开、状态流转、或正式/官方接管与工期变更）时才失效 report_cache，防止访客普通跟进清缓存引发 AI 重生成
    const reportMetricsChanged =
      action === 'reopen' ||
      decision.nextStatus !== fresh.status ||
      (decision.updateHandler && !user.is_guest);
    if (reportMetricsChanged) {
      db.prepare('DELETE FROM report_cache').run();
    }

    return {
      ok: true as const,
      nextStatus: decision.nextStatus,
      message: decision.message,
      handlerName: action === 'reopen' ? '' : decision.updateHandler ? user.nickname : fresh.handler_name || '',
      handlerRole: action === 'reopen' ? '' : decision.updateHandler ? decision.roleLabel : fresh.handler_role || '',
      handlerOrg: nextHandlerOrg,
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
}

// ---------- 显性问题处理流：认领处理 / 提交处理进展 / 拍照验真办结 / 复发重开 ----------
export function registerHandleRoutes(app: Hono, deps: IssueActionDeps = {}): void {
  const prepareCompare = deps.prepareCompareUpdatePhoto ?? prepareCompareUpdatePhoto;
  const moderatePhoto = deps.moderateAndBlurUpdatePhoto ?? moderateAndBlurUpdatePhoto;

  app.post('/api/issues/:id/handle', async (c) => {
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

    const ctx: HandleContext = {
      c,
      user,
      issue,
      startCycleTs,
      adminActor,
      isVerifiedOfficial,
      roleLabelRaw,
      normalizedRole,
      effectiveHandlerOrg,
      effectiveExpectedFixAt,
      note,
      rawPhoto,
    };

    if (action === 'resolve') {
      return handleResolveAction(ctx, prepareCompare);
    }
    return handleWorkflowAction(ctx, action as 'claim' | 'progress' | 'reopen', moderatePhoto);
  });
}
