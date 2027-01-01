import {
  isPassabilityFresh,
  isTrustedPassableForSafety,
  normalizeVerifierProfile,
  ONSITE_VERIFY_RADIUS_M,
  PASSABILITY_ROUTE_MS,
  VERIFIER_PROFILES,
  type VerifierProfile,
} from '../../../shared/passability.js';
export { isPassabilityFresh, ONSITE_VERIFY_RADIUS_M, PASSABILITY_FRESH_MS, PASSABILITY_ROUTE_MS } from '../../../shared/passability.js';
import type { IssueStatus, PassStatus } from '../db.js';
import type { PrivacyBox } from '../image.js';

export type AiVerdict = 'fixed' | 'not_fixed' | 'uncertain';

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
  /** 是否为管理员（发布者本人与普通用户一样，AI 拿不准时须等另一位正式用户确认，不能自审结案） */
  isAdmin?: boolean;
  /** @deprecated 兼容保留，不再单独用于绕过二次复核 */
  isOwnerOrAdmin?: boolean;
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
 * 2. 正式市民 + AI 高置信度核验清理 => 标为「看照片已清理」，待实际使用者实地走通
 * 3. AI 结论不确定（如弱光/角度偏差/模拟同图）=> 仅管理员或 2 位正式用户确认后结案（发布者不能自审结案）
 * 4. 访客严禁触发自动结案，保持分层防刷安全边界
 */
export function decideRecheckOutcome(input: RecheckDecisionInput): RecheckDecision {
  const {
    type,
    currentStatus,
    isGuest,
    isAdmin = false,
    priorFormalClaims,
    priorAiVerifiedClaim,
    priorAiVerifyNote,
    aiCompare,
  } = input;

  if (type === 'reported') {
    return {
      accepted: true,
      storedType: 'reported',
      nextStatus: currentStatus === 'pending' ? 'reported' : currentStatus,
      markAiVerified: false,
      aiVerifyNote: '',
      message: isGuest ? '已记录反映进度（升级正式账号后永久保存）' : '已记录反映进度',
    };
  }

  if (type === 'recheck') {
    return {
      accepted: true,
      storedType: 'recheck',
      nextStatus: currentStatus,
      markAiVerified: false,
      aiVerifyNote: '',
      message: isGuest ? '已记录现场复查（升级正式账号后永久保存）' : '已记录现场复查，感谢反馈',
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
      aiVerifyNote: aiCompare.summary || '看照片已清理，还需轮椅或视障用户实地走通确认',
      message: '看照片已清理，已标为待实际使用者走通确认',
    };
  }

  // 仅管理员或已有另一位正式市民确认时才可直接标为「已整改」；发布者不能在 AI 拿不准时单人结案
  if (isAdmin || priorFormalClaims >= 1) {
    return {
      accepted: true,
      storedType: 'fixed',
      nextStatus: 'fixed',
      markAiVerified: !!priorAiVerifiedClaim,
      aiVerifyNote: priorAiVerifiedClaim ? priorAiVerifyNote || '经前后照片核对与市民复查确认已清理' : '',
      message: '已核实整改完成',
    };
  }

  return {
    accepted: true,
    storedType: 'fixed_claim',
    nextStatus: currentStatus,
    markAiVerified: false,
    aiVerifyNote: '',
    message: '已记录复查照片，AI 建议人工二次复核，再有 1 位正式用户确认后将标为「已整改」',
  };
}

export type HandleActionInput = {
  action: 'claim' | 'progress' | 'reopen';
  currentStatus: IssueStatus;
  isGuest: boolean;
  isAdmin: boolean;
  /** 是否具备经管理员核实授权的官方/物业/网格处置资格 */
  isVerifiedOfficial?: boolean;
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
 * 问题处理流转核心策略（我来跟进 / 更新进展 / 复发重开）：
 * 1. 普通用户与访客仅可使用「热心路人」「高校志愿者」跟进，记录为“有人在跟进”，不将状态改为官方“处理中”；
 * 2. 只有经管理员授权的单位身份或管理员本人，才可选用物业/网格/城管等单位身份并将状态推进为「处理中」；
 * 3. 问题复发重新开启仅开放给正式账号或管理员，且要求提供具体说明。
 */
export function decideHandleAction(input: HandleActionInput): HandleActionDecision {
  const {
    action,
    currentStatus,
    isGuest,
    isAdmin,
    isVerifiedOfficial = isAdmin,
    isOwner = false,
    isAiVerifiedFixed = false,
    isAdminResolved = false,
    hasLockedHandler = false,
    hasPhoto = false,
  } = input;
  const note = String(input.note || '').trim().slice(0, 200);
  const rawRole = String(input.roleLabel || '').trim();
  const hasOfficialAuthority = isAdmin || isVerifiedOfficial;
  if ((action === 'claim' || action === 'progress') && !hasOfficialAuthority && isOfficialHandlerRole(rawRole)) {
    return {
      accepted: false,
      httpStatus: 403,
      error: `「${rawRole}」为单位认证身份，需经管理员核实授权后使用；普通用户可选择「热心路人」或「高校志愿者」跟进`,
    };
  }
  const roleLabel = isAdmin && rawRole === '平台管理员' ? '平台管理员' : normalizeHandlerRole(rawRole);

  if (action === 'claim') {
    if (currentStatus === 'fixed') {
      return { accepted: false, httpStatus: 400, error: '该问题已标为「已整改」；如现场复发请点击「问题复发·重开」' };
    }
    const nextStatus: IssueStatus = hasOfficialAuthority ? 'processing' : currentStatus;
    if (hasLockedHandler && !isAdmin) {
      if (!note && !hasPhoto) {
        return { accepted: false, httpStatus: 400, error: '该问题已有专人正在跟进，请填写补充说明或上传现场照片协同跟进' };
      }
      return {
        accepted: true,
        storedType: 'processing',
        nextStatus,
        updateHandler: false,
        roleLabel,
        note: note || '补充了现场协同跟进照片',
        message: '已补充协同跟进记录（保留原跟进人记录）',
      };
    }
    const finalNote = note || (hasOfficialAuthority ? `已由「${roleLabel}」正式受理，正在推进整改` : `已由「${roleLabel}」标记跟进，正在协助对接或现场查看`);
    return {
      accepted: true,
      storedType: 'claimed',
      nextStatus,
      updateHandler: true,
      roleLabel,
      note: finalNote,
      message: hasOfficialAuthority
        ? '已正式受理，状态已更新为「处理中」'
        : '已登记「有人在跟进」（官方「处理中」状态由已授权责任单位更新）',
    };
  }

  if (action === 'progress') {
    if (currentStatus === 'fixed') {
      return { accepted: false, httpStatus: 400, error: '该问题已结案，无需继续提交处理进展' };
    }
    if (note.length < 4 && !hasPhoto) {
      return { accepted: false, httpStatus: 400, error: '请填写具体的跟进说明（至少 4 个字）或上传现场照片' };
    }
    const nextStatus: IssueStatus = hasOfficialAuthority ? 'processing' : currentStatus;
    return {
      accepted: true,
      storedType: 'processing',
      nextStatus,
      updateHandler: !hasLockedHandler || isAdmin,
      roleLabel,
      note: note || '已上传现场跟进照片',
      message: isGuest
        ? '已更新跟进记录（升级正式账号后永久保存）'
        : '已记录最新跟进进展',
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
  isOwner?: boolean;
  isSelfResolver?: boolean;
  alreadyVerified?: boolean;
  alreadyVerifiedSameProfile?: boolean;
  isAiVerifiedFixed?: boolean;
  isAdminResolved?: boolean;
  isNearby?: boolean;
  hasPhoto?: boolean;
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
 * - 禁止处置办结人自测验收自己办结的点位，禁止无凭证重复刷已实测点位；
 * - 实测不通过始终要求至少 4 字原因（忽略正向勾选），对已核验/已实测/管理员办结记录非发布者/非管理员退回时需附现场定位或现场照。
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
  const checks = input.passed
    ? [...new Set(rawChecks.map((x) => String(x || '').trim()).filter((x) => allowedChecks.has(x)))]
    : [];
  const note = String(input.note || '').trim().slice(0, 200);

  if (input.passed) {
    if (checks.length < spec.checks.length) {
      return {
        accepted: false,
        httpStatus: 400,
        error: `请逐项核对并勾选全部 ${spec.checks.length} 项实地通行核查项，再确认已走通`,
      };
    }
    if (input.isGuest && !input.isAdmin) {
      return {
        accepted: false,
        httpStatus: 403,
        error: '走通确认涉及出行安全，请先升级为正式账号后再提交',
      };
    }
    if (input.isSelfResolver && !input.isAdmin) {
      return {
        accepted: false,
        httpStatus: 403,
        error: '整改处置人不能自测验收自己办结的点位，请邀请其他轮椅或视障实际使用者实地走通确认',
      };
    }
    if (!input.isNearby && !input.isAdmin) {
      return {
        accepted: false,
        httpStatus: 400,
        error: `确认「已走通」需在现场 ${ONSITE_VERIFY_RADIUS_M} 米内开启定位提交，防止远程误判影响他人出行安全`,
      };
    }
    if (input.alreadyVerified && !input.isAdmin && input.alreadyVerifiedSameProfile) {
      return {
        accepted: false,
        httpStatus: 400,
        error: '该点位已由相同出行视角走通确认；如现场出现退化或复发，请切换「仍不便·退回整改」',
      };
    }
    return {
      accepted: true,
      profile,
      passed: true,
      checks,
      note: note || `${spec.shortLabel}通过：${checks.join('、')}`,
      storedType: 'user_verified',
      nextStatus: 'fixed',
      applyVerifiedStamp: true,
      message: `已完成「${spec.shortLabel}」走通确认！感谢你为后续出行者把关`,
    };
  }

  if (note.length < 4) {
    return { accepted: false, httpStatus: 400, error: '请简要说明实地通行仍遇到的困难（至少 4 个字，如坡道太陡或宽度不够）' };
  }
  if (input.isGuest && !input.isAdmin) {
    return {
      accepted: false,
      httpStatus: 403,
      error: '退回整改需要正式账号记录责任留痕，请先升级正式账号（或先点上方「目前仍挡道」立即提醒绕行）',
    };
  }
  const hasHighTrustClosure = !!(input.alreadyVerified || input.isAiVerifiedFixed || input.isAdminResolved);
  if (hasHighTrustClosure && !input.isOwner && !input.isAdmin && !input.isNearby && !input.hasPhoto) {
    return {
      accepted: false,
      httpStatus: 400,
      error: `该点位已通过核验或管理员办结，退回整改请开启现场定位（${ONSITE_VERIFY_RADIUS_M} 米内）或附一张最新现场照片作为凭证`,
    };
  }
  return {
    accepted: true,
    profile,
    passed: false,
    checks: [],
    note,
    storedType: 'walkthrough_failed',
    nextStatus: input.hasHandler ? 'processing' : input.hasReportedAt ? 'reported' : 'pending',
    applyVerifiedStamp: false,
    message: `已记录「${spec.shortLabel}未通过」，该点位已退回待继续整改并同步提醒绕行`,
  };
}
