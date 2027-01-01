import {
  isPassabilityFresh,
  isTrustedPassableForSafety,
  normalizeVerifierProfile,
  PASSABILITY_ROUTE_MS,
  VERIFIER_PROFILES,
  type VerifierProfile,
} from '../../../shared/passability.js';
export { isPassabilityFresh, PASSABILITY_FRESH_MS, PASSABILITY_ROUTE_MS } from '../../../shared/passability.js';
import type { IssueStatus, PassStatus } from '../db.js';
import type { PrivacyBox } from '../image.js';

export type AiVerdict = 'fixed' | 'not_fixed' | 'uncertain';

export const HANDLER_ROLES = [
  '热心路人',
  '高校志愿者',
  '校园后勤·物业',
  '社区网格员',
  '市政/城管联动',
] as const;
export type HandlerRole = (typeof HANDLER_ROLES)[number];

export function normalizeHandlerRole(raw: unknown): HandlerRole {
  const s = String(raw || '').trim();
  return (HANDLER_ROLES as readonly string[]).includes(s) ? (s as HandlerRole) : '热心路人';
}

export type AiCompareResult = {
  accept: boolean;
  reason: string;
  sameScene: boolean;
  verdict: AiVerdict;
  confidence: number;
  summary: string;
  privacyBoxes: PrivacyBox[];
};

export type RecheckDecisionInput = {
  type: 'reported' | 'fixed' | 'recheck';
  currentStatus: IssueStatus;
  isGuest: boolean;
  isOwnerOrAdmin: boolean;
  priorFormalClaims: number;
  priorAiVerifiedClaim?: boolean;
  priorAiVerifyNote?: string;
  isFirstRewardForIssue?: boolean;
  aiCompare?: AiCompareResult;
};

export type RecheckDecision =
  | { accepted: false; httpStatus: 400; error: string }
  | {
      accepted: true;
      storedType: 'reported' | 'fixed' | 'fixed_claim' | 'recheck';
      nextStatus: IssueStatus;
      markAiVerified: boolean;
      aiVerifyNote: string;
      message: string;
    };

/**
 * 复查与 AI 前后对比核验的核心策略模块（纯函数，无 I/O）：
 * 1. 过滤不相关图片、非同一场景、以及 AI 确认障碍仍在的刷分请求
 * 2. 正式市民 + AI 高置信度核验清理 => 立即标为「已整改」并授予「AI 核验已整改」徽章
 * 3. AI 结论不确定（如弱光/角度偏差/模拟同图）=> 平滑回退到「发布者/管理员或 2 位正式市民确认」
 * 4. 访客严禁触发自动结案，保持分层防刷安全边界
 */
export function decideRecheckOutcome(input: RecheckDecisionInput): RecheckDecision {
  const {
    type,
    currentStatus,
    isGuest,
    isOwnerOrAdmin,
    priorFormalClaims,
    priorAiVerifiedClaim,
    priorAiVerifyNote,
    isFirstRewardForIssue = true,
    aiCompare,
  } = input;

  if (type === 'reported') {
    const ptsMsg = isFirstRewardForIssue
      ? isGuest
        ? '已记录反映进度（已累计 +5 公益分，升级正式账号后入榜并永久保存）'
        : '已记录，积分 +5'
      : '已记录反映进度';
    return {
      accepted: true,
      storedType: 'reported',
      nextStatus: currentStatus === 'pending' ? 'reported' : currentStatus,
      markAiVerified: false,
      aiVerifyNote: '',
      message: ptsMsg,
    };
  }

  if (type === 'recheck') {
    const ptsMsg = isFirstRewardForIssue
      ? isGuest
        ? '已记录现场复查（已累计 +20 公益分，升级正式账号后永久保存）'
        : '感谢复查，积分 +20'
      : '已记录现场复查';
    return {
      accepted: true,
      storedType: 'recheck',
      nextStatus: currentStatus,
      markAiVerified: false,
      aiVerifyNote: '',
      message: ptsMsg,
    };
  }

  // type === 'fixed'
  if (aiCompare) {
    if (!aiCompare.accept) {
      return {
        accepted: false,
        httpStatus: 400,
        error: aiCompare.reason || '请上传真实的现场环境照片',
      };
    }
    if (!aiCompare.sameScene && aiCompare.confidence >= 70) {
      return {
        accepted: false,
        httpStatus: 400,
        error: aiCompare.summary
          ? `AI 对比发现复查照与原场景不符（${aiCompare.summary}），请在同一位置现场重拍`
          : 'AI 对比发现复查照与原问题点场景差异较大，请在同一路段/设施现场重拍',
      };
    }
    if (aiCompare.verdict === 'not_fixed' && aiCompare.confidence >= 70) {
      return {
        accepted: false,
        httpStatus: 400,
        error: aiCompare.summary
          ? `AI 对比原图发现障碍尚未清理（${aiCompare.summary}），暂不能标为已整改；如问题仍在请点「还是老样子」`
          : 'AI 对比原图发现障碍可能尚未清理，暂不能标为已整改；如问题仍在请点「还是老样子」',
      };
    }
  }

  const aiConfirmedFixed =
    !!aiCompare && aiCompare.verdict === 'fixed' && aiCompare.sameScene && aiCompare.confidence >= 75;

  if (isGuest) {
    return {
      accepted: true,
      storedType: 'fixed_claim',
      nextStatus: currentStatus,
      markAiVerified: false,
      aiVerifyNote: '',
      message: aiConfirmedFixed
        ? 'AI 前后对比初步确认障碍已清理！但访客暂不计入自动结案权重，升级正式账号后即可生效'
        : '已记录整改复查凭证！访客暂不计入自动结案权重，升级正式账号后即可参与结案确认',
    };
  }

  if (aiConfirmedFixed) {
    return {
      accepted: true,
      storedType: 'fixed',
      nextStatus: 'fixed',
      markAiVerified: true,
      aiVerifyNote: aiCompare.summary || 'AI 照片初审确认画面障碍已移除，待轮椅/视障使用者实地走通验收',
      message: isFirstRewardForIssue
        ? 'AI 照片初审通过！已标记待实际使用者实测验收，积分 +20'
        : 'AI 照片初审通过！已标记待实际使用者实测验收',
    };
  }

  if (isOwnerOrAdmin || priorFormalClaims >= 1) {
    return {
      accepted: true,
      storedType: 'fixed',
      nextStatus: 'fixed',
      markAiVerified: !!priorAiVerifiedClaim,
      aiVerifyNote: priorAiVerifiedClaim ? priorAiVerifyNote || '经 AI 前后对比与市民复查确认已整改完成' : '',
      message: isFirstRewardForIssue ? '已核实整改完成，积分 +20' : '已核实整改完成',
    };
  }

  return {
    accepted: true,
    storedType: 'fixed_claim',
    nextStatus: currentStatus,
    markAiVerified: false,
    aiVerifyNote: '',
    message: isFirstRewardForIssue
      ? '已记录整改复查凭证（积分 +20），AI 建议人工二次复核，再有 1 位正式市民或发布者确认后将正式标为「已整改」'
      : '已记录整改复查凭证，AI 建议人工二次复核，再有 1 位正式市民或发布者确认后将正式标为「已整改」',
  };
}

export type HandleActionInput = {
  action: 'claim' | 'progress' | 'reopen';
  currentStatus: IssueStatus;
  isGuest: boolean;
  isAdmin: boolean;
  isOwner?: boolean;
  isAiVerifiedFixed?: boolean;
  isAdminResolved?: boolean;
  /** 当问题已处于 processing 且由正式市民/管理员近 72h 内认领时，非原处理人/非管理员仅追加处理进展，不劫持原处理人 */
  hasLockedHandler?: boolean;
  isFirstClaimByUser?: boolean;
  roleLabel: string;
  note: string;
  hasPhoto?: boolean;
};

export type HandleActionDecision =
  | { accepted: false; httpStatus: 400 | 403; error: string }
  | {
      accepted: true;
      storedType: 'claimed' | 'processing' | 'reopened';
      nextStatus: IssueStatus;
      updateHandler: boolean;
      nextPassStatus?: PassStatus;
      roleLabel: HandlerRole | '平台管理员';
      note: string;
      message: string;
    };

/**
 * 问题处理流转核心策略（认领处理 / 更新处理进展 / 复发重开）：
 * 1. 允许游客与正式市民顺手认领待处理问题并推进到「处理中」，降低公益参与门槛；
 * 2. 若已由正式市民/物业/管理员认领处理，其他路人提交进展时追加记录而不覆盖原处理人；
 * 3. 问题复发重新开启仅开放给正式账号或管理员，且要求提供具体说明（若原结案经 AI 核验且非发布者/管理员，还需附现场照防恶意刷回）。
 */
export function decideHandleAction(input: HandleActionInput): HandleActionDecision {
  const {
    action,
    currentStatus,
    isGuest,
    isAdmin,
    isOwner = false,
    isAiVerifiedFixed = false,
    isAdminResolved = false,
    hasLockedHandler = false,
    isFirstClaimByUser = true,
    hasPhoto = false,
  } = input;
  const note = String(input.note || '').trim().slice(0, 200);
  const roleLabel = isAdmin && input.roleLabel === '平台管理员' ? '平台管理员' : normalizeHandlerRole(input.roleLabel);

  if (action === 'claim') {
    if (currentStatus === 'fixed') {
      return { accepted: false, httpStatus: 400, error: '该问题已标为「已整改」；如现场复发请点击「问题复发·重开」' };
    }
    if (hasLockedHandler && !isAdmin) {
      if (!note && !hasPhoto) {
        return { accepted: false, httpStatus: 400, error: '该问题已有专人正在处理中，请填写补充进展说明或上传现场照片协同跟进' };
      }
      return {
        accepted: true,
        storedType: 'processing',
        nextStatus: 'processing',
        updateHandler: false,
        roleLabel,
        note: note || '补充了现场协同处理照片',
        message: '已补充协同处理进展（保留原处理人记录）',
      };
    }
    const finalNote = note || `已以「${roleLabel}」身份认领，正在推进现场清理或对接整改`;
    const ptsText = !isOwner && isFirstClaimByUser ? '（积分 +10）' : '';
    return {
      accepted: true,
      storedType: 'claimed',
      nextStatus: 'processing',
      updateHandler: true,
      roleLabel,
      note: finalNote,
      message: isGuest
        ? `已认领并标为「处理中」${!isOwner && isFirstClaimByUser ? '（累计 +10 公益分，升级正式账号后入榜）' : ''}`
        : `已认领处理，状态已更新为「处理中」${ptsText}`,
    };
  }

  if (action === 'progress') {
    if (currentStatus === 'fixed') {
      return { accepted: false, httpStatus: 400, error: '该问题已结案，无需继续提交处理中进展' };
    }
    if (note.length < 4 && !hasPhoto) {
      return { accepted: false, httpStatus: 400, error: '请填写具体的处理进展说明（至少 4 个字）或上传现场照片' };
    }
    return {
      accepted: true,
      storedType: 'processing',
      nextStatus: 'processing',
      updateHandler: !hasLockedHandler || isAdmin,
      roleLabel,
      note: note || '已上传现场处理进展照片',
      message: isGuest
        ? '已更新处理进展（升级正式账号后永久保存）'
        : '已记录最新处理进展',
    };
  }

  // action === 'reopen'
  if (currentStatus !== 'fixed') {
    return { accepted: false, httpStatus: 400, error: '当前问题尚未结案，无需重新开启' };
  }
  if (isGuest && !isAdmin) {
    return {
      accepted: false,
      httpStatus: 403,
      error: '访客暂不能直接重开已整改记录，请先点上方「目前仍挡道」提醒视障朋友，或升级正式账号后重开',
    };
  }
  if (note.length < 4 && !hasPhoto) {
    return {
      accepted: false,
      httpStatus: 400,
      error: '请简要说明复发情况（至少 4 个字）或上传现场复发照片后再重新开启',
    };
  }
  if ((isAiVerifiedFixed || isAdminResolved) && !isOwner && !isAdmin && !hasPhoto) {
    return {
      accepted: false,
      httpStatus: 400,
      error: '该点位此前已由 AI 核验或管理员办结整改，请附一张最新现场照片作为复发凭证后再重新开启',
    };
  }
  return {
    accepted: true,
    storedType: 'reopened',
    nextStatus: 'pending',
    updateHandler: false,
    nextPassStatus: 'blocked',
    roleLabel,
    note: note || '现场复查发现问题再次出现，已重新开启待处理',
    message: '已重新开启该问题，并同步提醒出行者目前仍受阻',
  };
}

/** 计算一条未整改问题有多需要附近路人“顺手回看确认一句现在可以走了”（分值越高越靠前） */
export function scoreActionableIssue(
  issue: {
    status: IssueStatus;
    severity: number;
    createdAt: number;
    reportedAt?: number | null;
    handledAt?: number | null;
    passAt?: number | null;
    passStatus?: PassStatus;
    category?: string;
    passNearby?: boolean;
    passIsGuest?: boolean;
  },
  distanceMetersValue: number | null,
  nowMs = Date.now(),
): { score: number; hoursSinceActivity: number; daysSinceReported: number | null; needsRecheck: boolean } {
  const lastCheckTs = Math.max(issue.passAt || 0, issue.handledAt || 0, issue.reportedAt || 0, issue.createdAt || 0);
  const hoursSinceActivity = Math.max(0, Math.round((nowMs - lastCheckTs) / 3600_000));
  const daysSinceReported = issue.reportedAt ? Math.max(0, Math.floor((nowMs - issue.reportedAt) / 86400_000)) : null;

  if (issue.status === 'fixed') {
    return { score: -1, hoursSinceActivity, daysSinceReported, needsRecheck: false };
  }

  let score = 0;
  // 1. 距离越近越适合「顺手看一眼」
  if (distanceMetersValue !== null && Number.isFinite(distanceMetersValue)) {
    if (distanceMetersValue <= 300) score += 90;
    else if (distanceMetersValue <= 800) score += 65;
    else if (distanceMetersValue <= 2000) score += 40;
    else if (distanceMetersValue <= 5000) score += 20;
  }

  // 2. 已反映或处理中但久未有人回看：最符合“拍完反映上去，过几天没人回来看一眼”的公益痛点
  if (issue.status === 'reported') score += 35;
  else if (issue.status === 'processing') score += 30;
  else score += 15;

  // 3. 越久没有人确认通行状态，越急需回看
  const hasFreshPass = issue.passStatus === 'blocked'
    ? isPassabilityFresh(issue.passAt, nowMs, PASSABILITY_ROUTE_MS)
    : isTrustedPassableForSafety({ ...issue, category: issue.category ?? '' }, PASSABILITY_ROUTE_MS, nowMs);
  if (!hasFreshPass) {
    score += 28 + Math.min(48, Math.floor(hoursSinceActivity / 6) * 4);
  } else if (issue.passStatus === 'blocked') {
    score += 12;
  } else {
    score -= 18;
  }

  // 4. 严重隐患适当加权
  score += (issue.severity || 1) * 5;

  const needsRecheck = !hasFreshPass || (issue.status === 'reported' && hoursSinceActivity >= 12);
  return { score, hoursSinceActivity, daysSinceReported, needsRecheck };
}

export type WalkthroughInput = {
  currentStatus: IssueStatus;
  hasReportedAt: boolean;
  profile: unknown;
  passed: boolean;
  checks: unknown;
  note: string;
  isGuest: boolean;
  isAdmin: boolean;
  hasHandler: boolean;
  isFirstWalkthroughByUser: boolean;
};

export type WalkthroughDecision =
  | { accepted: false; httpStatus: 400 | 403; error: string }
  | {
      accepted: true;
      profile: VerifierProfile;
      passed: boolean;
      checks: string[];
      note: string;
      storedType: 'user_verified' | 'walkthrough_failed';
      nextStatus: IssueStatus;
      applyVerifiedStamp: boolean;
      message: string;
    };

/**
 * 实际使用者实地走通验收策略（纯函数）：
 * - 仅允许对已整改（status === 'fixed'）点位提交实测验收，防止绕过照片前后对比直接把未处理高危隐患关单；
 * - 强制声明实测视角（轮椅 / 视障 / 婴儿车 / 助行器），拒绝笼统「看起来行」；
 * - 实测通过需至少勾选 1 项对应视角的通行核查项（如坡度平缓、净宽足够、盲道连贯），正式账号/管理员可正式加盖「实测可通行」闭环印章；
 * - 实测不通过（例如东西清了但坡道仍过陡或通道仍太窄）需填写至少 4 字原因，并按处理人/已反映状态退回（不丢失原工单 SLA）。
 */
export function decideWalkthroughVerification(input: WalkthroughInput): WalkthroughDecision {
  if (input.currentStatus !== 'fixed') {
    return {
      accepted: false,
      httpStatus: 400,
      error: '该点位尚未完成整改初审，实测验收仅用于已整改点位；未整改前请使用「现在能走吗」或拍照复查',
    };
  }
  const profile = normalizeVerifierProfile(input.profile);
  if (!profile) {
    return { accepted: false, httpStatus: 400, error: '请选择本次实测视角（轮椅 / 视障 / 婴儿车 / 助行器）' };
  }
  const spec = VERIFIER_PROFILES.find((p) => p.id === profile)!;
  const allowedChecks = new Set(spec.checks);
  const rawChecks = Array.isArray(input.checks) ? input.checks : [];
  const checks = [...new Set(rawChecks.map((x) => String(x || '').trim()).filter((x) => allowedChecks.has(x)))];
  const note = String(input.note || '').trim().slice(0, 200);

  if (input.passed) {
    if (checks.length === 0) {
      return { accepted: false, httpStatus: 400, error: '请至少勾选 1 项实地通行核查项，再确认实测通过' };
    }
    if (input.isGuest && !input.isAdmin) {
      return {
        accepted: false,
        httpStatus: 403,
        error: '实测可通行验收涉及出行安全，请先升级为正式账号后再提交实测验收（可先使用上方「现在可以走了」顺手反馈）',
      };
    }
    const pts = input.isFirstWalkthroughByUser ? '，积分 +25' : '';
    return {
      accepted: true,
      profile,
      passed: true,
      checks,
      note: note || `${spec.shortLabel}通过：${checks.join('、')}`,
      storedType: 'user_verified',
      nextStatus: 'fixed',
      applyVerifiedStamp: true,
      message: `已完成「${spec.shortLabel}」闭环验收！该点位现已标注实测可通行${pts}`,
    };
  }

  if (note.length < 4 && checks.length === 0) {
    return { accepted: false, httpStatus: 400, error: '请简要说明实地通行仍遇到的困难（至少 4 个字，如坡道太陡或宽度不够）' };
  }
  if (input.isGuest && !input.isAdmin) {
    return {
      accepted: false,
      httpStatus: 403,
      error: '退回整改需要正式账号记录责任留痕，请先升级正式账号（或先点上方「目前仍挡道」立即提醒绕行）',
    };
  }
  return {
    accepted: true,
    profile,
    passed: false,
    checks,
    note: note || `${spec.shortLabel}发现现场仍不便通过，需进一步整改`,
    storedType: 'walkthrough_failed',
    nextStatus: input.hasHandler ? 'processing' : input.hasReportedAt ? 'reported' : 'pending',
    applyVerifiedStamp: false,
    message: `已记录「${spec.shortLabel}未通过」，该点位已退回待继续整改并同步提醒绕行`,
  };
}
