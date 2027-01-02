import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import {
  computeSlaStatus,
  DYNAMIC_STALE_MS,
  getValidVerifiedProfiles,
  isAiOnlyStructuralUnverified,
  isStaleDynamicIssue,
  isWalkthroughCurrentlyValid,
  parseDateEndOfDayCST,
  VERIFIER_PROFILES,
  type VerifiedProfileRecord,
} from '../../shared/passability.js';
import { classifyObstacleForProfile, recomputeRouteForProfile, type RouteCandidateIssue } from '../../shared/route.js';

process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';
process.env.ADMIN_PASSWORD ||= 'test-admin-pwd-2026';

const { db } = await import('./db.js');
assert.ok(db.memory);
const { legalCitationForCategory, sanitizeAndAttachLegalClause } = await import('./ai.js');
const { createSerialRateLimitedQueue } = await import('./geo.js');
const { computeDHash, hammingDistanceHex } = await import('./image.js');
const { rateLimit } = await import('./lib/http.js');
const { queryPriorFormalResolution } = await import('./lib/issues.js');
const { moderateAndBlurUpdatePhoto } = await import('./lib/media.js');
const { createSession } = await import('./lib/session.js');
const { decideRecheckOutcome, decideWalkthroughVerification } = await import('./lib/recheck.js');
const { analyzeRouteAccessibility } = await import('./lib/spatial.js');
const { issueRoutes } = await import('./routes/issues.js');
const { createIssueActionRoutes, issueActionRoutes } = await import('./routes/issueActions.js');
const { AI_IP_HOURLY_LIMIT, isFormalHandlerLocked } = await import('./routes/issueActions/shared.js');
const { reportRoutes, invalidateHotStatsCaches } = await import('./routes/report.js');
const { authRoutes } = await import('./routes/auth.js');
const { draftRoutes } = await import('./routes/drafts.js');

const { adminRoutes } = await import('./routes/admin.js');
const { createAdminSession } = await import('./lib/session.js');

const WHEELCHAIR_ALL_CHECKS = VERIFIER_PROFILES.find((p) => p.id === 'wheelchair')!.checks;
const BLIND_ALL_CHECKS = VERIFIER_PROFILES.find((p) => p.id === 'blind')!.checks;

// 准备 2 名正式用户（处置人与独立实测人）与 1 名游客，复用正式会话 token 走完整接口测试
db.exec(`
  INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at)
  VALUES
    ('u_formal', 'tok-f', '实测志愿者小陈', 'hash', 'user', 0, 1000),
    ('u_handler', 'tok-h', '后勤张师傅', 'hash', 'user', 0, 1000),
    ('u_guest', 'tok-g', '临时访客99', '', 'user', 1, 1000);
`);
const formalToken = createSession('u_formal');
const handlerToken = createSession('u_handler');
const guestToken = createSession('u_guest');
const adminToken = createAdminSession();

beforeEach(() => {
  db.exec('DELETE FROM updates; DELETE FROM confirmations; DELETE FROM issues; DELETE FROM report_cache;');
  invalidateHotStatsCaches();
});

const insertIssue = db.prepare(`
  INSERT INTO issues (
    id, user_id, lat, lng, address, city, district, category, severity, title, description,
    department, channel, report_text, photo, status, hidden, ai_verified_fixed, ai_verify_note, ai_verified_at,
    user_verified_at, user_verified_by, user_verified_profile, user_verified_checks, user_verified_note, user_verified_nearby,
    reported_at, report_channel_used, report_ticket_no, report_submitted_by,
    handler_user_id, handler_name, handler_role, handler_org, expected_fix_at,
    pilot_zone, resolved_at, created_at, updated_at
  ) VALUES (
    @id, @userId, @lat, @lng, @address, @city, @district, @category, @severity, @title, '现场描述',
    '市政管理部门', '12345', '反映文书', 'fixture.jpg', @status, 0, @aiFixed, @aiNote, @aiAt,
    @uvAt, @uvBy, @uvProfile, @uvChecks, @uvNote, @uvNearby,
    @reportedAt, @reportChannel, @ticketNo, @reportBy,
    @handlerUid, @handlerName, @handlerRole, @handlerOrg, @expectedFixAt,
    @pilotZone, @resolvedAt, @createdAt, @updatedAt
  )
`);

function seedIssue(id: string, overrides: Record<string, unknown> = {}) {
  const ts = Date.now() - 3600_000;
  insertIssue.run({
    id,
    userId: 'u_formal',
    lat: 43.8228,
    lng: 125.2769,
    address: '吉林大学前卫南区南门无障碍坡道',
    city: '长春市',
    district: '朝阳区',
    category: '坡道过陡',
    severity: 3,
    title: '南门东侧无障碍坡道坡度过陡',
    status: 'pending',
    aiFixed: 0,
    aiNote: '',
    aiAt: null,
    uvAt: null,
    uvBy: '',
    uvProfile: '',
    uvChecks: '',
    uvNote: '',
    uvNearby: 0,
    reportedAt: null,
    reportChannel: '',
    ticketNo: '',
    reportBy: '',
    handlerUid: '',
    handlerName: '',
    handlerRole: '',
    handlerOrg: '',
    expectedFixAt: null,
    pilotZone: 'jlu-qianwei',
    resolvedAt: null,
    createdAt: ts,
    updatedAt: ts,
    ...overrides,
  });
}

describe('Pillar 1: Information freshness, decay & route honesty', () => {
  it('flags dynamic obstacles older than 48h without fresh check as stale, while keeping structural hazards non-stale', () => {
    const nowTs = Date.now();
    const oldDynamic = {
      status: 'pending',
      category: '盲道被占用',
      createdAt: nowTs - DYNAMIC_STALE_MS - 60_000,
      passAt: null,
    };
    assert.equal(isStaleDynamicIssue(oldDynamic, nowTs), true);

    const refreshedDynamic = { ...oldDynamic, passAt: nowTs - 2 * 3600_000 };
    assert.equal(isStaleDynamicIssue(refreshedDynamic, nowTs), false);

    const oldStructural = {
      status: 'pending',
      category: '坡道过陡',
      createdAt: nowTs - 10 * 86400_000,
      passAt: null,
    };
    assert.equal(isStaleDynamicIssue(oldStructural, nowTs), false);
  });

  it('announces stale >48h dynamic obstacles and AI-only structural fixes honestly on walking routes', () => {
    const nowTs = Date.now();
    const route = {
      distanceMeters: 600,
      durationMinutes: 8,
      source: 'tencent' as const,
      estimated: false,
      polyline: [
        { lat: 43.822, lng: 125.276 },
        { lat: 43.826, lng: 125.276 },
      ],
    };

    const staleDynamicCandidate: RouteCandidateIssue = {
      id: 'dyn_old',
      lat: 43.823,
      lng: 125.276,
      address: '修正路盲道',
      city: '长春市',
      district: '朝阳区',
      category: '盲道被占用',
      severity: 2,
      title: '盲道停放共享单车',
      description: '盲道被占',
      photo: '/uploads/a.jpg',
      status: 'pending',
      confirmCount: 2,
      createdAt: nowTs - 72 * 3600_000,
    };

    const aiOnlyRampCandidate: RouteCandidateIssue = {
      id: 'ramp_ai',
      lat: 43.8245,
      lng: 125.276,
      address: '教学楼北门坡道',
      city: '长春市',
      district: '朝阳区',
      category: '坡道过陡',
      severity: 3,
      title: '北门无障碍坡道过陡',
      description: '坡度太陡',
      photo: '/uploads/b.jpg',
      status: 'fixed',
      confirmCount: 3,
      aiVerifiedFixed: true,
      userVerifiedAt: null,
      createdAt: nowTs - 24 * 3600_000,
    };

    assert.equal(isAiOnlyStructuralUnverified(aiOnlyRampCandidate), true);

    const report = analyzeRouteAccessibility(route, [staleDynamicCandidate, aiOnlyRampCandidate], 'wheelchair', 55, nowTs);
    assert.equal(report.obstacles.length, 2, 'AI-only structural fix should remain cautioned until real walkthrough');
    const aiObs = report.obstacles.find((o) => o.id === 'ramp_ai');
    assert.ok(aiObs);
    assert.match(aiObs.focusReason, /看照片已清理，但还没人走过/);
    assert.match(report.speechText, /超48小时无人复核可能已变化/);

    // 切换出行方式在前端重算结果必须与服务端完全一致
    const blindClient = recomputeRouteForProfile(report, 'blind', nowTs);
    const blindServer = analyzeRouteAccessibility(route, [staleDynamicCandidate, aiOnlyRampCandidate], 'blind', 55, nowTs);
    assert.deepEqual(blindClient, blindServer);

    // 1) 未通过 AI 照片验真（人工结案）的结构性隐患若无实测，同样不能在路线中被静默隐藏（P0-3）
    const manualOnlyRamp: RouteCandidateIssue = { ...aiOnlyRampCandidate, id: 'ramp_manual', aiVerifiedFixed: false };
    assert.equal(isAiOnlyStructuralUnverified(manualOnlyRamp), true);
    const manualReport = analyzeRouteAccessibility(route, [manualOnlyRamp], 'wheelchair', 55, nowTs);
    assert.equal(manualReport.obstacles.length, 1);
    assert.match(manualReport.obstacles[0].focusReason, /还没人走过/);

    // 2) 未实测的结构性隐患若刚收到「仍挡道」复发报告，必须升级为红色 critical「再次受阻」，绝不降级成普通提示（P0-3）
    const freshBlockedRamp: RouteCandidateIssue = {
      ...aiOnlyRampCandidate,
      passStatus: 'blocked',
      passAt: nowTs - 600_000,
      passNearby: true,
    };
    const cls = classifyObstacleForProfile(freshBlockedRamp, 'wheelchair', nowTs);
    assert.equal(cls.priority, 'critical');
    assert.match(cls.focusReason, /又有人反馈还挡着/);

    // 3) 超过 48h 的动态占道若 10 分钟前更新了处理进展（handledAt），不应被误报为超 48h 未复核（P1-3）
    const activelyHandledDynamic: RouteCandidateIssue = {
      ...staleDynamicCandidate,
      id: 'dyn_handled',
      status: 'processing',
      handledAt: nowTs - 600_000,
    };
    const handledReport = analyzeRouteAccessibility(route, [activelyHandledDynamic], 'blind', 55, nowTs);
    assert.equal(handledReport.speechText.includes('超48小时无人复核可能已变化'), false);

    // 4) 一旦轮椅用户实地走通验收，该坡道对轮椅和婴儿车放行，但对视障/通用仍保留提醒（2.2）
    const verifiedRamp: RouteCandidateIssue = { ...aiOnlyRampCandidate, userVerifiedAt: nowTs - 1000, userVerifiedProfile: 'wheelchair' };
    const afterVerify = analyzeRouteAccessibility(route, [verifiedRamp], 'wheelchair', 55, nowTs);
    assert.equal(afterVerify.obstacles.length, 0);
    assert.equal(afterVerify.rating, 'smooth');
    const afterVerifyStroller = recomputeRouteForProfile(afterVerify, 'stroller', nowTs);
    assert.equal(afterVerifyStroller.obstacles.length, 0);
    const afterVerifyBlind = recomputeRouteForProfile(afterVerify, 'blind', nowTs);
    assert.equal(afterVerifyBlind.obstacles.length, 1, '轮椅走通后不能自动对视障放行，前端切换人群也不应丢点位');

    // 婴儿车用户走通后，轮椅路线仍然保留提醒（7.5 必测项）
    const strollerOnlyRamp: RouteCandidateIssue = { ...aiOnlyRampCandidate, userVerifiedAt: nowTs - 1000, userVerifiedProfile: 'stroller' };
    const strollerBase = analyzeRouteAccessibility(route, [strollerOnlyRamp], 'stroller', 55, nowTs);
    assert.equal(strollerBase.obstacles.length, 0);
    const wheelFromStroller = recomputeRouteForProfile(strollerBase, 'wheelchair', nowTs);
    assert.equal(wheelFromStroller.obstacles.length, 1);
    assert.match(wheelFromStroller.obstacles[0].focusReason, /婴儿车用户走通.*轮椅/);

    // 5) 同位置合并重复动态占道时采用最新 createdAt，不把 1 小时前刚新拍的点位误标为超48h过期；
    //    合并已整改同处点位时，若任一近期挡道则重新分级为 critical「再次受阻」，且保留未实测标记
    const freshDupDynamic: RouteCandidateIssue = {
      ...staleDynamicCandidate,
      id: 'dyn_fresh',
      severity: 1,
      createdAt: nowTs - 3600_000,
    };
    const mergedDyn = analyzeRouteAccessibility(route, [staleDynamicCandidate, freshDupDynamic], 'blind', 55, nowTs);
    assert.equal(mergedDyn.obstacles.length, 1);
    assert.equal(mergedDyn.speechText.includes('超48小时无人复核可能已变化'), false);

    const siblingBlockedRamp: RouteCandidateIssue = {
      ...aiOnlyRampCandidate,
      id: 'ramp_blocked_sib',
      severity: 2,
      userVerifiedAt: nowTs - 7200_000,
      passStatus: 'blocked',
      passAt: nowTs - 300_000,
      passNearby: true,
    };
    const mergedFixed = analyzeRouteAccessibility(route, [aiOnlyRampCandidate, siblingBlockedRamp], 'all', 55, nowTs);
    assert.equal(mergedFixed.obstacles.length, 1);
    assert.equal(mergedFixed.obstacles[0].priority, 'critical');
    assert.match(mergedFixed.obstacles[0].focusReason, /又有人反馈还挡着/);
    assert.equal(mergedFixed.obstacles[0].userVerifiedAt, null);

    // 6) 路线同时含近期确认可通行与仅照片初审待实测点位时，摘要不得错误宣称「均有现场路人确认可走」
    const freshPassableDyn: RouteCandidateIssue = {
      ...staleDynamicCandidate,
      id: 'dyn_passable',
      passStatus: 'passable',
      passAt: nowTs - 600_000,
      passNearby: true,
    };
    const mixedReport = analyzeRouteAccessibility(route, [freshPassableDyn, aiOnlyRampCandidate], 'all', 55, nowTs);
    assert.equal(mixedReport.summary.includes('均有现场路人在近 24 小时内确认'), false);
    assert.match(mixedReport.summary, /其中 1 处近期有现场确认现在可以走了，1 处尚未经当前出行人群走通/);
  });
});

describe('Pillar 2: Honest walkthrough verification & fail-reopen loop', () => {
  it('enforces walkthrough policy rules in pure decision function (including P0-2 fixed-only & SLA-safe fallback)', () => {
    const unfixedBlocked = decideWalkthroughVerification({
      currentStatus: 'pending',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: ['坡度平缓不卡轮'],
      note: '',
      isGuest: false,
      isAdmin: false,
      hasHandler: false,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(unfixedBlocked.accepted, false);
    assert.equal(unfixedBlocked.httpStatus, 400);

    const guestRes = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: WHEELCHAIR_ALL_CHECKS,
      note: '',
      isGuest: true,
      isAdmin: false,
      isNearby: true,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(guestRes.accepted, false);
    assert.equal(guestRes.httpStatus, 403);

    // 仅勾选部分核查项必须被拒（须全勾选）
    const partialChecks = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: ['坡度平缓不卡轮'],
      note: '还行',
      isGuest: false,
      isAdmin: false,
      isNearby: true,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(partialChecks.accepted, false);

    // 不在现场（isNearby=false）的注册用户不能提交走通确认
    const remotePass = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: WHEELCHAIR_ALL_CHECKS,
      note: '',
      isGuest: false,
      isAdmin: false,
      isNearby: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(remotePass.accepted, false);
    assert.equal(remotePass.httpStatus, 400);

    const shortFail = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'blind',
      passed: false,
      checks: BLIND_ALL_CHECKS,
      note: '不行',
      isGuest: false,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(shortFail.accepted, false, 'passing positive checks must not bypass 4-char fail reason');

    const selfCertify = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: WHEELCHAIR_ALL_CHECKS,
      note: '',
      isGuest: false,
      isAdmin: false,
      isNearby: true,
      isSelfResolver: true,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(selfCertify.accepted, false);
    assert.equal(selfCertify.httpStatus, 403);

    const remoteGriefVerified = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: true,
      profile: 'wheelchair',
      passed: false,
      checks: [],
      note: '远程乱点退回已核验记录',
      isGuest: false,
      isAdmin: false,
      isOwner: false,
      alreadyVerified: true,
      isNearby: false,
      hasPhoto: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(remoteGriefVerified.accepted, false);
    assert.equal(remoteGriefVerified.httpStatus, 400);

    const validFailWithHandler = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: true,
      profile: 'wheelchair',
      passed: false,
      checks: [],
      note: '杂物清理了但坡口落差仍有5厘米会卡轮',
      isGuest: false,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(validFailWithHandler.accepted, true);
    assert.equal(validFailWithHandler.nextStatus, 'processing');
    assert.equal(validFailWithHandler.storedType, 'walkthrough_failed');

    // 无处理人但曾提交工单（reported_at 非空）时，实测退回保留 reported 状态以维持 3 天 SLA（P0-2）
    const failPreservesReported = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: true,
      profile: 'wheelchair',
      passed: false,
      checks: [],
      note: '坡道仍太陡轮椅上不去',
      isGuest: false,
      isAdmin: false,
      hasHandler: false,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(failPreservesReported.accepted, true);
    assert.equal(failPreservesReported.nextStatus, 'reported');

    const repeatPass = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: WHEELCHAIR_ALL_CHECKS,
      note: '',
      isGuest: false,
      isAdmin: false,
      isNearby: true,
      hasHandler: true,
      isFirstWalkthroughByUser: false,
    });
    assert.equal(repeatPass.accepted, true);
    assert.equal(repeatPass.message.includes('+25'), false);
  });

  it('reopens AI-only fixed issue on walkthrough fail, preserves reportedByMe, enforces cooldown, then stamps verified + badge (without safety points) on onsite pass', async () => {
    const nowTs = Date.now();
    seedIssue('iss_walk', {
      status: 'fixed',
      reportedAt: nowTs - 3 * 86400_000,
      reportChannel: '12345 热线/小程序',
      ticketNo: 'CC-WALK-01',
      aiFixed: 1,
      aiNote: 'AI 照片初审障碍已移除',
      aiAt: nowTs - 1200_000,
      handlerUid: 'u_handler',
      handlerName: '后勤张师傅',
      handlerRole: '校园后勤·物业',
      handlerOrg: '吉林大学后勤保障处',
      resolvedAt: nowTs - 1200_000,
    });
    // 模拟正式用户此前已提交反映回执
    db.prepare("INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('up_rep_walk', 'iss_walk', 'u_formal', 'reported', '', ?)").run(
      nowTs - 3 * 86400_000,
    );

    // 0) 处置办结人不能自测验收自己办结的点位（403）
    const selfPassResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: WHEELCHAIR_ALL_CHECKS, lat: 43.8228, lng: 125.2769 }),
    });
    assert.equal(selfPassResp.status, 403);

    // 1) 访客被拦截
    const guestResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: WHEELCHAIR_ALL_CHECKS, lat: 43.8228, lng: 125.2769 }),
    });
    assert.equal(guestResp.status, 403);

    // 2) 轮椅用户实测不通过 -> 退回 processing 并清除 AI 初审状态，但保留原工单 reportedByMe（P1-5）
    const failResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: false,
        note: '杂物虽然移走，但坡道边缘仍翘起 5 厘米导致前轮卡住',
        lat: 43.8229,
        lng: 125.2769,
      }),
    });
    assert.equal(failResp.status, 200);
    const failBody = (await failResp.json()) as { status: string; passed: boolean };
    assert.equal(failBody.status, 'processing');
    assert.equal(failBody.passed, false);

    // 对非 fixed 状态（processing）再次提交实测通过必须被拒（P0-2）
    const prematurePass = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: ['坡度平缓不卡轮'] }),
    });
    assert.equal(prematurePass.status, 400);

    let detail = (await (
      await issueRoutes.request('/api/issues/iss_walk', { headers: { 'x-user-token': formalToken } })
    ).json()) as {
      status: string;
      reportedByMe: boolean;
      recurrenceCount: number;
      aiVerifiedFixed: boolean;
      userVerifiedAt: number | null;
      passStatus: string;
      updates: { type: string; verifierProfile?: string }[];
    };
    assert.equal(detail.status, 'processing');
    assert.equal(detail.reportedByMe, true, 'walkthrough_failed must not wipe reportedByMe on active ticket');
    assert.equal(detail.recurrenceCount, 1);
    assert.equal(detail.aiVerifiedFixed, false);
    assert.equal(detail.userVerifiedAt, null);
    assert.equal(detail.passStatus, 'blocked');
    assert.equal(detail.updates.at(-1)?.type, 'walkthrough_failed');
    assert.equal(detail.updates.at(-1)?.verifierProfile, 'wheelchair');

    // 3) 再次整改完成进入 fixed 后，1 小时内连刷实测退回或 reopen 均受共享冷却限流（429）
    db.prepare("UPDATE issues SET status = 'fixed', resolved_at = ? WHERE id = 'iss_walk'").run(Date.now());
    const spamFail = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: 'false', note: '连刷测试实测退回' }),
    });
    assert.equal(spamFail.status, 429);
    const spamReopen = await issueActionRoutes.request('/api/issues/iss_walk/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reopen', note: '连刷测试重开绕过冷却' }),
    });
    assert.equal(spamReopen.status, 429);

    // 4) 整改完善后，轮椅用户现场实测走通（全勾选 + 300m 内定位）-> 标记实测可通行 + 解锁「实测验收官」勋章，且不给安全确认刷积分
    const passResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: true,
        checks: WHEELCHAIR_ALL_CHECKS,
        note: '独自驾驶手动轮椅平顺上坡通过',
        lat: 43.82285,
        lng: 125.27695,
      }),
    });
    assert.equal(passResp.status, 200);
    const passBody = (await passResp.json()) as { status: string; passed: boolean };
    assert.equal(passBody.status, 'fixed');
    assert.equal(passBody.passed, true);

    // 24 小时内同一用户重复提交实测通过被 429 限流（P0-2）
    const dupPass = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: WHEELCHAIR_ALL_CHECKS, lat: 43.82285, lng: 125.27695 }),
    });
    assert.equal(dupPass.status, 429);

    const detailAfter = (await (await issueRoutes.request('/api/issues/iss_walk')).json()) as {
      status: string;
      userVerifiedAt: number | null;
      userVerifiedProfile: string;
      userVerifiedChecks: string[];
      userVerifiedNearby: boolean;
      passStatus: string;
    };
    assert.equal(detailAfter.status, 'fixed');
    assert.ok(detailAfter.userVerifiedAt);
    assert.equal(detailAfter.userVerifiedProfile, 'wheelchair');
    assert.equal(detailAfter.userVerifiedChecks.length, WHEELCHAIR_ALL_CHECKS.length);
    assert.equal(detailAfter.userVerifiedNearby, true);
    assert.equal(detailAfter.passStatus, 'passable');

    const meRes = (await (
      await authRoutes.request('/api/me', { headers: { 'x-user-token': formalToken } })
    ).json()) as {
      stats: { points: number; walkthroughs: number; helpTrips: number };
      badges: { id: string; got: boolean }[];
    };
    assert.equal(meRes.stats.walkthroughs, 1);
    assert.ok(meRes.stats.helpTrips >= 1);
    assert.equal(meRes.stats.points, 15, '上报(10)+反映(5)=15，安全走通确认不计额外积分');
    assert.equal(meRes.badges.find((b) => b.id === 'walkthrough')?.got, true);
  });
});

describe('Pillar 3: Trackable ticket receipt, responsible org & SLA overdue', () => {
  it('computes overdue_accept (>3d) and overdue_fix (>7d or past expectedFixAt)', () => {
    const nowTs = Date.now();
    assert.equal(
      computeSlaStatus({ status: 'reported', reportedAt: nowTs - 4 * 86400_000 }, nowTs).slaStatus,
      'overdue_accept',
    );
    assert.equal(
      computeSlaStatus({ status: 'reported', reportedAt: nowTs - 2 * 86400_000 }, nowTs).slaStatus,
      'normal',
    );
    assert.equal(
      computeSlaStatus(
        { status: 'processing', handledAt: nowTs - 2 * 86400_000, expectedFixAt: nowTs - 86400_000 },
        nowTs,
      ).slaStatus,
      'overdue_fix',
    );
    assert.equal(
      computeSlaStatus({ status: 'fixed', reportedAt: nowTs - 20 * 86400_000 }, nowTs).slaStatus,
      'closed',
    );

    // P1-1: 同日 YYYY-MM-DD 按东八区 23:59:59.999 解析，下午 16 点选当天不误判超期
    const afternoonCst = Date.parse('2027-01-01T16:00:00+08:00');
    const sameDayDeadline = parseDateEndOfDayCST('2027-01-01', afternoonCst);
    assert.ok(sameDayDeadline && sameDayDeadline > afternoonCst);
    assert.equal(
      computeSlaStatus({ status: 'processing', handledAt: afternoonCst - 3600_000, expectedFixAt: sameDayDeadline }, afternoonCst).slaStatus,
      'normal',
    );

    // 未来预计完成日期（如 14 天工期）在第 8 天不应被 7 天默认兜底误判为处理超期
    assert.equal(
      computeSlaStatus(
        { status: 'processing', handledAt: nowTs - 8 * 86400_000, expectedFixAt: nowTs + 6 * 86400_000 },
        nowTs,
      ).slaStatus,
      'normal',
    );
    // 无预计日期时，刚满 8 天仅超期 1 天（相对 7 天 SLA），而非 8 天
    const noDeadlineSla = computeSlaStatus({ status: 'processing', handledAt: nowTs - 8 * 86400_000 }, nowTs);
    assert.equal(noDeadlineSla.slaStatus, 'overdue_fix');
    assert.equal(noDeadlineSla.overdueDays, 1);

    // 拒绝非法溢出日期（2 月 31 日）与默认过去日期
    assert.equal(parseDateEndOfDayCST('2027-02-31', afternoonCst), null);
    assert.equal(parseDateEndOfDayCST('2026-12-31', afternoonCst), null);
  });

  it('blocks anonymous guests from uploading receipt screenshots (P0-1) and syncs nicknames on rename (P2-5)', async () => {
    seedIssue('iss_guest_rcpt', { status: 'pending' });
    const dummyImg = await sharp({ create: { width: 120, height: 120, channels: 3, background: { r: 240, g: 240, b: 240 } } })
      .jpeg()
      .toBuffer();
    const fd = new FormData();
    fd.append('type', 'reported');
    fd.append('channelUsed', '12345 热线/小程序');
    fd.append('photo', new Blob([new Uint8Array(dummyImg)], { type: 'image/jpeg' }), 'receipt.jpg');

    const guestPhotoRes = await issueActionRoutes.request('/api/issues/iss_guest_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': guestToken },
      body: fd,
    });
    assert.equal(guestPhotoRes.status, 403);

    // 普通路人 2 次点「目前仍挡道」不应把从未整改点位计为 recurrenceCount = 2（P2-3）
    db.prepare("INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('sb1','iss_guest_rcpt','u_formal','still_blocked','',100),('sb2','iss_guest_rcpt','u_guest','still_blocked','',200)").run();
    const detailStillBlocked = (await (await issueRoutes.request('/api/issues/iss_guest_rcpt')).json()) as { recurrenceCount: number };
    assert.equal(detailStillBlocked.recurrenceCount, 0);

    // 正式用户改昵称后，已提交回执与实测验收的冗余展示名同步更新（P2-5）
    db.prepare("UPDATE issues SET report_submitted_user_id = 'u_formal', report_submitted_by = '实测志愿者小陈', user_verified_user_id = 'u_formal', user_verified_by = '实测志愿者小陈' WHERE id = 'iss_guest_rcpt'").run();
    const renameRes = await authRoutes.request('/api/me', {
      method: 'PATCH',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '实测志愿者陈同学' }),
    });
    assert.equal(renameRes.status, 200);
    const synced = (await (await issueRoutes.request('/api/issues/iss_guest_rcpt')).json()) as {
      reportSubmittedBy: string;
      userVerifiedBy: string;
    };
    assert.equal(synced.reportSubmittedBy, '实测志愿者陈同学');
    assert.equal(synced.userVerifiedBy, '实测志愿者陈同学');
    // 还原测试昵称，避免影响后续断言
    await authRoutes.request('/api/me', {
      method: 'PATCH',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '实测志愿者小陈' }),
    });
  });

  it('persists report channel, ticket number, handlerOrg and expectedFixAt onto issue and timeline', async () => {
    seedIssue('iss_ticket', { status: 'pending' });

    const repRes = await issueActionRoutes.request('/api/issues/iss_ticket/updates', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'reported',
        channelUsed: '12345 热线/小程序',
        ticketNo: 'CC202604120088',
        note: '已电话登记并转派至朝阳区市政',
      }),
    });
    assert.equal(repRes.status, 200);

    // 未经管理员授权的普通用户尝试以官方身份认领必须返回 403；经管理员授予单位身份后方可受理进入 processing 并落库 verified_org
    const expectedTs = Date.now() + 5 * 86400_000;
    const unauthClaim = await issueActionRoutes.request('/api/issues/iss_ticket/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'claim',
        roleLabel: '校园后勤·物业',
        handlerOrg: '冒充后勤处',
        note: '未经授权冒充官方身份',
      }),
    });
    assert.equal(unauthClaim.status, 403);

    const grantRes = await adminRoutes.request('/api/admin/users/u_formal', {
      method: 'PATCH',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ verifiedRole: '校园后勤·物业', verifiedOrg: '吉林大学后勤保障处' }),
    });
    assert.equal(grantRes.status, 200);

    const claimRes = await issueActionRoutes.request('/api/issues/iss_ticket/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'claim',
        roleLabel: '校园后勤·物业',
        handlerOrg: '忽略随意填的单位名',
        expectedFixAt: new Date(expectedTs).toISOString().slice(0, 10),
        note: '已安排南区维修班周五前改造坡口',
      }),
    });
    assert.equal(claimRes.status, 200);
    // 测试结束后清理授权状态，避免影响其他用例
    db.prepare("UPDATE users SET verified_role = '', verified_org = '' WHERE id = 'u_formal'").run();

    const detail = (await (await issueRoutes.request('/api/issues/iss_ticket')).json()) as {
      status: string;
      reportChannelUsed: string;
      reportTicketNo: string;
      reportSubmittedBy: string;
      handlerOrg: string;
      expectedFixAt: number | null;
      updates: { type: string; ticketNo?: string; channelUsed?: string; handlerOrg?: string }[];
    };
    assert.equal(detail.status, 'processing');
    assert.equal(detail.reportChannelUsed, '12345 热线/小程序');
    assert.equal(detail.reportTicketNo, 'CC202604120088');
    assert.equal(detail.reportSubmittedBy, '实测志愿者小陈');
    assert.equal(detail.handlerOrg, '吉林大学后勤保障处');
    assert.ok(detail.expectedFixAt && detail.expectedFixAt > 0);
    assert.equal(detail.updates[0]?.ticketNo, 'CC202604120088');
    assert.equal(detail.updates[0]?.channelUsed, '12345 热线/小程序');
    assert.equal(detail.updates[1]?.handlerOrg, '吉林大学后勤保障处');

    // 访客/无关用户不能篡改他人已登记的工单回执（403）
    const hijackTicket = await issueActionRoutes.request('/api/issues/iss_ticket/updates', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '伪造渠道', ticketNo: 'FAKE-999' }),
    });
    assert.equal(hijackTicket.status, 403);

    // 过去日期或非法日历日期在 /handle 上返回 400
    const badDateRes = await issueActionRoutes.request('/api/issues/iss_ticket/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'progress', note: '更新进度说明文字', expectedFixAt: '2027-02-31' }),
    });
    assert.equal(badDateRes.status, 400);

    // 72h 后若仍在预计完成日期前（或调用方是访客），不能劫持正式处理人，也不泄露未落库的 handlerOrg
    db.prepare("UPDATE issues SET handled_at = ? WHERE id = 'iss_ticket'").run(Date.now() - 80 * 3600_000);
    const guestTakeover = await issueActionRoutes.request('/api/issues/iss_ticket/handle', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'progress', handlerOrg: '冒充机构', note: '路过现场补充拍照说明' }),
    });
    assert.equal(guestTakeover.status, 200);
    const takeoverJson = (await guestTakeover.json()) as { handlerOrg: string };
    assert.equal(takeoverJson.handlerOrg, '吉林大学后勤保障处');
  });

  it('keeps admin resets clean (no false recurrence, clears stale deadline on reopen, respects pilotZone exclusion)', async () => {
    const nowTs = Date.now();
    seedIssue('iss_admin_clean', {
      status: 'reported',
      reportedAt: nowTs - 2 * 86400_000,
      pilotZone: 'jlu-qianwei',
    });

    // 未结案点位重置为 pending 不应计入 recurrenceCount
    const resetRes = await adminRoutes.request('/api/admin/issues/iss_admin_clean/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'pending', note: '核实后退回待反映' }),
    });
    assert.equal(resetRes.status, 200);
    let d = (await (await issueRoutes.request('/api/issues/iss_admin_clean')).json()) as {
      recurrenceCount: number;
      status: string;
      passStatus: string;
      expectedFixAt: number | null;
      handlerOrg: string;
    };
    assert.equal(d.status, 'pending');
    assert.equal(d.recurrenceCount, 0);

    // 管理员将结构性隐患标记为 fixed（无实测）不应自动宣称 pass_status = 'passable'
    const fixRes = await adminRoutes.request('/api/admin/issues/iss_admin_clean/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        status: 'fixed',
        handlerOrg: '旧施工队',
        expectedFixAt: new Date(nowTs - 86400_000).toISOString().slice(0, 10),
        note: '已完成整改待实测',
      }),
    });
    assert.equal(fixRes.status, 200);
    db.prepare("UPDATE issues SET expected_fix_at = ? WHERE id = 'iss_admin_clean'").run(nowTs - 86400_000);
    d = (await (await issueRoutes.request('/api/issues/iss_admin_clean')).json()) as typeof d;
    assert.equal(d.status, 'fixed');
    assert.equal(d.passStatus, '');

    // 由 fixed 重开为 processing 时必须清空上一轮过期的 expected_fix_at 与 handler_org
    const reopenProc = await adminRoutes.request('/api/admin/issues/iss_admin_clean/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'processing', note: '复查未达标重新施工' }),
    });
    assert.equal(reopenProc.status, 200);
    d = (await (await issueRoutes.request('/api/issues/iss_admin_clean')).json()) as typeof d;
    assert.equal(d.expectedFixAt, null);
    assert.equal(d.handlerOrg, '');
    assert.equal(d.recurrenceCount, 1);

    // 管理员移除 pilotZone 后，/api/pilots/jlu-qianwei 与 /api/issues?pilotZone 保持一致排除
    const exclRes = await adminRoutes.request('/api/admin/issues/iss_admin_clean', {
      method: 'PATCH',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ pilotZone: '' }),
    });
    assert.equal(exclRes.status, 200);
    const pilotAfterExcl = (await (await issueRoutes.request('/api/pilots/jlu-qianwei')).json()) as { items: { id: string }[] };
    assert.equal(pilotAfterExcl.items.some((i) => i.id === 'iss_admin_clean'), false);
  });

  it('Round 2 closed-loop regressions: overdue progress, admin reset cycle, receipt ownership, full-cycle profile check & fixed preservation', async () => {
    const nowTs = Date.now();
    // 准备第三名正式用户，便于验证多角色实测与权限隔离
    db.prepare(
      "INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_third', 'tok-t', '视障实测员小赵', 'hash', 'user', 0, 1000)",
    ).run();
    const thirdToken = createSession('u_third');

    // 1) 超期 processing 点位提交 progress 时：保留未改动的旧预计日期返回 200，修改成另一过去日期返回 400
    const yesterday = new Date(nowTs - 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);
    const twoDaysAgo = new Date(nowTs - 2 * 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);
    seedIssue('iss_r2_overdue', {
      status: 'processing',
      handlerUid: 'u_handler',
      handlerName: '后勤张师傅',
      handlerOrg: '吉林大学后勤保障处',
      expectedFixAt: Date.parse(`${yesterday}T23:59:59.999+08:00`),
    });
    const sameDeadlineProgress = await issueActionRoutes.request('/api/issues/iss_r2_overdue/handle', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'progress', expectedFixAt: yesterday, note: '已进场切割水泥坡口，明日浇筑' }),
    });
    assert.equal(sameDeadlineProgress.status, 200);
    const pastNewDeadline = await issueActionRoutes.request('/api/issues/iss_r2_overdue/handle', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'progress', expectedFixAt: twoDaysAgo, note: '尝试写入更早的过去日期' }),
    });
    assert.equal(pastNewDeadline.status, 400);

    // 2) 管理员将非 fixed 点位 reset 为 pending：清除 reportedByMe 允许重新反映，且隔离 reset 前的 fixed_claim 周期
    seedIssue('iss_r2_reset', { status: 'reported', reportedAt: nowTs - 86400_000, reportChannel: '12345 热线/小程序' });
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('u_rep_pre', 'iss_r2_reset', 'u_formal', 'reported', '', ?), ('u_fc_pre', 'iss_r2_reset', 'u_handler', 'fixed_claim', '误报', ?)",
    ).run(nowTs - 7200_000, nowTs - 3600_000);
    const resetRes = await adminRoutes.request('/api/admin/issues/iss_r2_reset/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'pending', note: '核实后重置回待反映' }),
    });
    assert.equal(resetRes.status, 200);
    const afterResetDetail = (await (
      await issueRoutes.request('/api/issues/iss_r2_reset', { headers: { 'x-user-token': formalToken } })
    ).json()) as { reportedByMe: boolean; updates: { type: string }[] };
    assert.equal(afterResetDetail.reportedByMe, false);
    assert.equal(afterResetDetail.updates.at(-1)?.type, 'reset');
    const reReportAfterReset = await issueActionRoutes.request('/api/issues/iss_r2_reset/updates', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '12345 热线/小程序' }),
    });
    assert.equal(reReportAfterReset.status, 200);
    // 同一用户重复发相同 channelUsed 应返回 400（不消耗限流或被当成修改）
    const dupSameChannel = await issueActionRoutes.request('/api/issues/iss_r2_reset/updates', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '12345 热线/小程序' }),
    });
    assert.equal(dupSameChannel.status, 400);

    // 3) 回执编辑权限与多人“我也已反映”兼容
    seedIssue('iss_r2_rcpt', { status: 'pending', userId: 'u_formal' });
    // 未登录访客查看尚未反映的 pending 点位：canEditReportReceipt 必须为 true（提交时自动建游客会话）
    const detailAnonFresh = (await (await issueRoutes.request('/api/issues/iss_r2_rcpt')).json()) as {
      canEditReportReceipt: boolean;
    };
    assert.equal(detailAnonFresh.canEditReportReceipt, true);
    // 正式用户仅选渠道不填单号先反映 -> 未登录访客与已建会话访客均不得劫持写入单号（canEditReportReceipt=false, POST=403）
    const formalNoTicket = await issueActionRoutes.request('/api/issues/iss_r2_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '12345 热线/小程序' }),
    });
    assert.equal(formalNoTicket.status, 200);
    const detailAnonAfterFormal = (await (await issueRoutes.request('/api/issues/iss_r2_rcpt')).json()) as {
      canEditReportReceipt: boolean;
    };
    assert.equal(detailAnonAfterFormal.canEditReportReceipt, false);
    const guestHijackEmptyTicket = await issueActionRoutes.request('/api/issues/iss_r2_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '12345 热线/小程序', ticketNo: 'GUEST-FAKE-1' }),
    });
    assert.equal(guestHijackEmptyTicket.status, 403);
    // 原提交人补登单号后：detail.canEditReportReceipt 对原提交人/管理员为 true、对无关正式用户为 false
    db.prepare("UPDATE issues SET report_ticket_no = 'CC-ORIG-88' WHERE id = 'iss_r2_rcpt'").run();
    const detailForOwner = (await (
      await issueRoutes.request('/api/issues/iss_r2_rcpt', { headers: { 'x-user-token': formalToken } })
    ).json()) as { canEditReportReceipt: boolean };
    const detailForOther = (await (
      await issueRoutes.request('/api/issues/iss_r2_rcpt', { headers: { 'x-user-token': handlerToken } })
    ).json()) as { canEditReportReceipt: boolean };
    const detailForAdmin = (await (
      await issueRoutes.request('/api/issues/iss_r2_rcpt', { headers: { 'x-admin-token': adminToken } })
    ).json()) as { canEditReportReceipt: boolean };
    assert.equal(detailForOwner.canEditReportReceipt, true);
    assert.equal(detailForOther.canEditReportReceipt, false);
    assert.equal(detailForAdmin.canEditReportReceipt, true);
    // 无关市民跟进点“我也已反映”（即便透传现有同值 ticketNo/channelUsed）应成功 200 且不覆写原单号归属
    const coReportRes = await issueActionRoutes.request('/api/issues/iss_r2_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '12345 热线/小程序', ticketNo: 'CC-ORIG-88' }),
    });
    assert.equal(coReportRes.status, 200);
    const rcptRow = db
      .prepare("SELECT report_ticket_no, report_submitted_user_id FROM issues WHERE id = 'iss_r2_rcpt'")
      .get() as { report_ticket_no: string; report_submitted_user_id: string };
    assert.equal(rcptRow.report_ticket_no, 'CC-ORIG-88');
    assert.equal(rcptRow.report_submitted_user_id, 'u_formal');

    // 管理员在访客已反映的点位补录工单号时，自动接管回执归属为 system_admin，防止访客事后篡改
    seedIssue('iss_r2_admin_rcpt', { status: 'pending', userId: 'u_formal' });
    const guestFirstRep = await issueActionRoutes.request('/api/issues/iss_r2_admin_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', channelUsed: '物业前台' }),
    });
    assert.equal(guestFirstRep.status, 200);
    const adminSetTicket = await adminRoutes.request('/api/admin/issues/iss_r2_admin_rcpt/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'reported', reportTicketNo: 'ADM-2026-09', note: '已同步正式工单号' }),
    });
    assert.equal(adminSetTicket.status, 200);
    const guestOverwriteAdminTicket = await issueActionRoutes.request('/api/issues/iss_r2_admin_rcpt/updates', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'reported', ticketNo: 'TAMPER-001' }),
    });
    assert.equal(guestOverwriteAdminTicket.status, 403);

    // 4) walkthrough_failed 清空旧 expected_fix_at 并刷新 handled_at；同周期已验角色检查覆盖全部历史实测；远程补充实测清除 blocked 矛盾
    seedIssue('iss_r2_walk', {
      status: 'fixed',
      reportedAt: nowTs - 10 * 86400_000,
      handlerUid: 'u_handler',
      handlerName: '后勤张师傅',
      handlerOrg: '吉大后勤处',
      expectedFixAt: nowTs - 3 * 86400_000,
      aiFixed: 1,
      aiAt: nowTs - 7200_000,
      resolvedAt: nowTs - 7200_000,
    });
    db.prepare("UPDATE issues SET handled_at = ? WHERE id = 'iss_r2_walk'").run(nowTs - 9 * 86400_000);
    const wfFail = await issueActionRoutes.request('/api/issues/iss_r2_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: false,
        note: '坡口台阶仍高 4 厘米导致前轮卡阻',
        lat: 43.8228,
        lng: 125.2769,
      }),
    });
    assert.equal(wfFail.status, 200);
    const afterWfFail = db
      .prepare("SELECT expected_fix_at, handled_at FROM issues WHERE id = 'iss_r2_walk'")
      .get() as { expected_fix_at: number | null; handled_at: number };
    assert.equal(afterWfFail.expected_fix_at, null);
    assert.ok(afterWfFail.handled_at >= nowTs - 1000, 'handled_at should refresh on walkthrough_failed');

    // 重新进入 fixed -> u_formal 现场轮椅实测通过 -> u_third 现场视障补充实测通过 -> 再来视障实测（同周期全历史查重）必须被拒 400
    db.prepare("UPDATE issues SET status = 'fixed', resolved_at = ? WHERE id = 'iss_r2_walk'").run(Date.now());
    const p1 = await issueActionRoutes.request('/api/issues/iss_r2_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: true,
        checks: WHEELCHAIR_ALL_CHECKS,
        lat: 43.8228,
        lng: 125.2769,
      }),
    });
    assert.equal(p1.status, 200);
    // 模拟中间被人误报过一次 pass_status='blocked'，再由 u_third 现场带照做视障补充验收（同步清除 blocked）
    db.prepare("UPDATE issues SET pass_status = 'blocked', pass_at = ? WHERE id = 'iss_r2_walk'").run(Date.now());
    const dummyImg = await sharp({ create: { width: 96, height: 96, channels: 3, background: { r: 220, g: 220, b: 220 } } })
      .jpeg()
      .toBuffer();
    const suppFd = new FormData();
    suppFd.append('profile', 'blind');
    suppFd.append('passed', 'true');
    suppFd.append('checks', JSON.stringify(BLIND_ALL_CHECKS));
    suppFd.append('lat', '43.8228');
    suppFd.append('lng', '125.2769');
    suppFd.append('photo', new Blob([new Uint8Array(dummyImg)], { type: 'image/jpeg' }), 'verify.jpg');
    const p2 = await issueActionRoutes.request('/api/issues/iss_r2_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': thirdToken },
      body: suppFd,
    });
    assert.equal(p2.status, 200);
    const afterSupp = db
      .prepare("SELECT user_verified_nearby, pass_status, user_verified_profile FROM issues WHERE id = 'iss_r2_walk'")
      .get() as { user_verified_nearby: number; pass_status: string; user_verified_profile: string };
    assert.equal(afterSupp.user_verified_nearby, 1);
    assert.equal(afterSupp.pass_status, 'passable');

    // 第 4 名用户尝试在本轮再次提交 blind（或 wheelchair）都应命中同周期已验角色查重
    db.prepare(
      "INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_fourth', 'tok-4', '热心志愿者老李', 'hash', 'user', 0, 1000)",
    ).run();
    const fourthToken = createSession('u_fourth');
    const dupProfileRes = await issueActionRoutes.request('/api/issues/iss_r2_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': fourthToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: true,
        checks: WHEELCHAIR_ALL_CHECKS,
        lat: 43.8228,
        lng: 125.2769,
      }),
    });
    assert.equal(dupProfileRes.status, 400);

    // 5) 管理员对已实测通过的 fixed 点位仅补充备注/工单号（保持 status=fixed）时，必须保留现场实测 pass_nearby 与市民处理人
    db.prepare(
      "UPDATE issues SET pass_nearby = 1, pass_distance = 20, pass_by = '实测志愿者小陈' WHERE id = 'iss_r2_walk'",
    ).run();
    const adminKeepFixed = await adminRoutes.request('/api/admin/issues/iss_r2_walk/handle', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'fixed', reportTicketNo: 'JLU-ARCH-99', note: '归档备查' }),
    });
    assert.equal(adminKeepFixed.status, 200);
    const preserved = db
      .prepare("SELECT handler_user_id, handler_name, pass_nearby, pass_distance, pass_by FROM issues WHERE id = 'iss_r2_walk'")
      .get() as { handler_user_id: string; handler_name: string; pass_nearby: number; pass_distance: number; pass_by: string };
    assert.equal(preserved.handler_user_id, 'u_handler');
    assert.equal(preserved.handler_name, '后勤张师傅');
    assert.equal(preserved.pass_nearby, 1);
    assert.equal(preserved.pass_distance, 20);
    assert.equal(preserved.pass_by, '实测志愿者小陈');
  });
});

describe('Pillar 4: Single-campus pilot funnel, awaiting_verify filter & report closedLoop', () => {
  it('computes accurate 5-stage funnel for jlu-qianwei pilot, awaiting_verify tasks, and report closedLoop', async () => {
    const nowTs = Date.now();
    // 1. 试点内：已走通完整 5 步
    seedIssue('p_verified', {
      status: 'fixed',
      reportedAt: nowTs - 6 * 86400_000,
      reportChannel: '校园后勤·保卫处',
      ticketNo: 'JLU-001',
      handlerOrg: '吉大后勤处',
      aiFixed: 1,
      aiAt: nowTs - 2 * 86400_000,
      uvAt: nowTs - 86400_000,
      uvBy: '实测志愿者小陈',
      uvProfile: 'wheelchair',
      uvChecks: JSON.stringify(['坡度平缓不卡轮']),
      resolvedAt: nowTs - 2 * 86400_000,
    });
    // 2. 试点内：仅 AI 照片初审通过，待实测
    seedIssue('p_awaiting', {
      status: 'fixed',
      reportedAt: nowTs - 5 * 86400_000,
      reportChannel: '12345 热线/小程序',
      ticketNo: 'JLU-002',
      aiFixed: 1,
      aiAt: nowTs - 3600_000,
      uvAt: null,
      resolvedAt: nowTs - 3600_000,
    });
    // 3. 试点内：已反映超 4 天未受理（超期）
    seedIssue('p_overdue', {
      status: 'reported',
      reportedAt: nowTs - 4 * 86400_000,
      reportChannel: '12345 热线/小程序',
    });
    // 4. 试点外（北京）：不应计入长春吉大试点，且处于处理超期态验证 /api/report overdue 同时计入 overdue_accept 与 overdue_fix（P1-5）
    seedIssue('bj_outside', {
      lat: 39.9087,
      lng: 116.3975,
      city: '北京市',
      district: '东城区',
      pilotZone: '',
      status: 'processing',
      expectedFixAt: nowTs - 86400_000,
    });

    const pilotResp = await issueRoutes.request('/api/pilots/jlu-qianwei');
    assert.equal(pilotResp.status, 200);
    const pilot = (await pilotResp.json()) as {
      zone: { id: string };
      matchedInRadius: boolean;
      funnel: {
        discovered: number;
        reported: number;
        withTicket: number;
        processing: number;
        photoFixed: number;
        userVerified: number;
        awaitingVerify: number;
        overdue: number;
      };
      items: { id: string }[];
    };
    assert.equal(pilot.zone.id, 'jlu-qianwei');
    assert.equal(pilot.matchedInRadius, true);
    assert.equal(pilot.funnel.discovered, 3);
    assert.equal(pilot.funnel.reported, 3);
    assert.equal(pilot.funnel.withTicket, 2);
    assert.equal(pilot.funnel.photoFixed, 2);
    assert.equal(pilot.funnel.userVerified, 1);
    assert.equal(pilot.funnel.awaitingVerify, 1);
    assert.equal(pilot.funnel.overdue, 1);
    assert.equal(pilot.items.some((i) => i.id === 'bj_outside'), false);

    // 待实测验收筛选器仅返回 AI 照片初审完但未实测的 p_awaiting
    const taskResp = await issueRoutes.request('/api/issues/actionable?status=awaiting_verify');
    assert.equal(taskResp.status, 200);
    const taskData = (await taskResp.json()) as {
      counts: { awaitingVerify: number };
      items: { id: string }[];
    };
    assert.equal(taskData.counts.awaitingVerify, 1);
    assert.deepEqual(taskData.items.map((i) => i.id), ['p_awaiting']);

    // /api/report 保留原 total 6 字段并附带 closedLoop（overdue 包含 overdue_accept + overdue_fix 共 2 处）
    const repResp = await reportRoutes.request('/api/report');
    assert.equal(repResp.status, 200);
    const rep = (await repResp.json()) as {
      total: Record<string, number>;
      closedLoop: { userVerified: number; awaitingVerify: number; withTicket: number; overdue: number };
    };
    assert.deepEqual(Object.keys(rep.total).sort(), ['fixed', 'n', 'processing', 'reported', 'severe', 'users']);
    assert.deepEqual(rep.closedLoop, {
      userVerified: 1,
      awaitingVerify: 1,
      withTicket: 2,
      overdue: 2,
    });
  });

  it('never inflates campus pilot funnel with off-campus Chaoyang district fallback records (P1-4)', async () => {
    seedIssue('off_campus_chaoyang', {
      lat: 43.88, // 距离吉大前卫南区约 6.4 公里，超出 2.2km 试点半径
      lng: 125.31,
      city: '长春市',
      district: '朝阳区',
      pilotZone: '',
      status: 'pending',
    });
    const res = await issueRoutes.request('/api/pilots/jlu-qianwei');
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      matchedInRadius: boolean;
      funnel: { discovered: number };
      items: { id: string }[];
      nearbyReferenceItems: { id: string }[];
    };
    assert.equal(data.matchedInRadius, false);
    assert.equal(data.funnel.discovered, 0);
    assert.equal(data.items.length, 0);
    assert.deepEqual(data.nearbyReferenceItems.map((i) => i.id), ['off_campus_chaoyang']);
  });
});

describe('Pillar 5: Audit 7.5 safety, legal, anti-duplicate, moderation & compliance regressions', () => {
  it('blocks remote formal user from marking passable, rejects publisher self-close on AI uncertain, and enforces elevator 7d walkthrough TTL', async () => {
    seedIssue('iss_remote_pass', { status: 'pending', lat: 43.8228, lng: 125.2769 });

    // 不在现场的注册用户不能报「现在可以走了」（400）
    const remotePassRes = await issueActionRoutes.request('/api/issues/iss_remote_pass/passability', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'passable', lat: 39.9087, lng: 116.3975 }),
    });
    assert.equal(remotePassRes.status, 400);

    // 不在现场的注册用户仍然可以报「还挡着」（200）
    const remoteBlockRes = await issueActionRoutes.request('/api/issues/iss_remote_pass/passability', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'blocked' }),
    });
    assert.equal(remoteBlockRes.status, 200);

    // 发布者不能在 AI 拿不准时单人自己结案（2.5）
    const ownerSelfClose = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'reported',
      isGuest: false,
      isAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'uncertain', confidence: 40, summary: '光线偏暗', privacyBoxes: [] },
    });
    assert.equal(ownerSelfClose.accepted, true);
    assert.equal(ownerSelfClose.storedType, 'fixed_claim');
    assert.equal(ownerSelfClose.nextStatus, 'reported');

    // 无障碍电梯实测有效期为 7 天，超过 7 天后路线重新提醒（2.3）
    const nowTs = Date.now();
    const elevator: RouteCandidateIssue = {
      id: 'elev_old',
      lat: 43.823,
      lng: 125.276,
      address: '地铁口电梯',
      city: '长春市',
      district: '朝阳区',
      category: '无障碍电梯故障',
      severity: 3,
      title: '无障碍直梯故障停运',
      description: '电梯停运',
      photo: '/uploads/e.jpg',
      status: 'fixed',
      confirmCount: 2,
      userVerifiedAt: nowTs - 8 * 86400_000,
      userVerifiedProfile: 'wheelchair',
      createdAt: nowTs - 15 * 86400_000,
    };
    const route = {
      distanceMeters: 500,
      durationMinutes: 7,
      source: 'tencent' as const,
      estimated: false,
      polyline: [
        { lat: 43.821, lng: 125.276 },
        { lat: 43.825, lng: 125.276 },
      ],
    };
    const expiredElevReport = analyzeRouteAccessibility(route, [elevator], 'wheelchair', 55, nowTs);
    assert.equal(expiredElevReport.obstacles.length, 1);
    assert.match(expiredElevReport.obstacles[0].focusReason, /已超 7 天/);
  });

  it('hardcodes verified legal citations and falls back whenever AI invents article numbers (3.1)', () => {
    const baseInput = {
      category: '盲道被占用',
      title: '共享单车占压盲道',
      description: '20 辆共享单车排满盲道',
      address: '长春市朝阳区修正路',
      department: '城管',
      channel: '12345',
      severity: 2,
      time: new Date('2027-01-01T10:00:00+08:00'),
    };
    // AI 编造「第十七条」必须被拦下并退回带准确第二十八条、第二十六条与第六十二条的固定模板
    const hallucinated = sanitizeAndAttachLegalClause(
      '您好，我是市民【姓名】，联系电话【电话】。根据第十七条禁止占用盲道，请处理。',
      baseInput,
    );
    assert.equal(hallucinated.includes('第十七条'), false);
    assert.match(hallucinated, /第二十八条/);
    assert.match(hallucinated, /第二十六条/);
    assert.match(hallucinated, /第六十二条/);

    // AI 正常撰写不含条号的事实陈述时，程序统一在文末附上对应法条
    const cleanAi = sanitizeAndAttachLegalClause(
      '您好，我是市民【姓名】，联系电话【电话】。今天上午在修正路发现共享单车占满盲道，视障出行受阻。',
      baseInput,
    );
    assert.match(cleanAi, /第二十八条/);
    assert.match(cleanAi, /第六十二条/);

    assert.match(legalCitationForCategory('盲道断头或损坏'), /第二十三条/);
    assert.match(legalCitationForCategory('无障碍停车位被占'), /第二十四条/);
    assert.match(legalCitationForCategory('缺少坡道或坡道损坏'), /第二十一条/);
    assert.equal(/第[一二三四五六七八九十\d]+条/.test(legalCitationForCategory('其他').replace('第六十二条', '')), false);
  });

  it('flags duplicate photos via dHash across different locations into pending_review, blocks spam text, and records flags (1.3 & 7.4)', async () => {
    // 生成一张具有明显梯度特征的测试图，确保 dHash 稳定且与纯色图有显著汉明距离
    const w = 128;
    const h = 128;
    const pixels = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 3;
        const v = (x * 2 + y) % 256;
        pixels[idx] = v;
        pixels[idx + 1] = (v + 40) % 256;
        pixels[idx + 2] = 255 - v;
      }
    }
    const sampleImg = await sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
    const dhash = await computeDHash(sampleImg);
    assert.equal(dhash.length, 16);
    assert.equal(hammingDistanceHex(dhash, dhash), 0);

    // 先在长春写入一条带 dHash 的公开记录
    seedIssue('iss_orig_photo', { lat: 43.8228, lng: 125.2769, status: 'pending' });
    db.prepare("UPDATE issues SET photo_dhash = ? WHERE id = 'iss_orig_photo'").run(dhash);

    // 换到北京坐标上传同一张图：/api/analyze 检出 duplicatePhoto=true，POST /api/issues 自动转人工复核（hidden=1, review_status='pending_review'）
    const fdAnalyze = new FormData();
    fdAnalyze.append('image', new Blob([new Uint8Array(sampleImg)], { type: 'image/jpeg' }), 'dup.jpg');
    const anaRes = await draftRoutes.request('/api/analyze', {
      method: 'POST',
      headers: { 'x-user-token': formalToken },
      body: fdAnalyze,
    });
    assert.equal(anaRes.status, 200);
    const anaJson = (await anaRes.json()) as { draftId: string; duplicatePhoto: boolean; duplicateOf: { id: string } | null };
    assert.equal(anaJson.duplicatePhoto, true);
    assert.equal(anaJson.duplicateOf?.id, 'iss_orig_photo');

    const fdSubmit = new FormData();
    fdSubmit.append('draftId', anaJson.draftId);
    fdSubmit.append('lat', '39.9087');
    fdSubmit.append('lng', '116.3975');
    fdSubmit.append('title', '异地重传网图测试');
    fdSubmit.append('description', '换一个城市上传同一张照片');
    const subRes = await issueRoutes.request('/api/issues', {
      method: 'POST',
      headers: { 'x-user-token': formalToken },
      body: fdSubmit,
    });
    assert.equal(subRes.status, 200);
    const subJson = (await subRes.json()) as { id: string; pendingReview: boolean };
    assert.equal(subJson.pendingReview, true);
    const row = db.prepare('SELECT hidden, review_status FROM issues WHERE id = ?').get(subJson.id) as {
      hidden: number;
      review_status: string;
    };
    assert.equal(row.hidden, 1);
    assert.equal(row.review_status, 'pending_review');

    // 文本内容审核拦截广告导流，举报入口正常落库
    const spamPatch = await issueRoutes.request('/api/issues/iss_orig_photo', {
      method: 'PATCH',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ description: '专业办假证加微信 abc12345' }),
    });
    assert.equal(spamPatch.status, 400);

    const flagRes = await issueRoutes.request('/api/issues/iss_orig_photo/flag', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: '疑似网络截图冒充现场实拍' }),
    });
    assert.equal(flagRes.status, 200);
    const adminFlags = (await (
      await adminRoutes.request('/api/admin/flags', { headers: { 'x-admin-token': adminToken } })
    ).json()) as { issueId: string; reason: string }[];
    assert.equal(adminFlags.some((f) => f.issueId === 'iss_orig_photo'), true);
  });

  it('allows same-profile renewal after walkthrough TTL expires, hydrates verifiedProfiles, and prevents false recurrence copy', async () => {
    const nowTs = Date.now();
    const expiredAt = nowTs - 9 * 86400_000;
    seedIssue('iss_elev_renew', {
      status: 'fixed',
      category: '无障碍电梯故障',
      lat: 43.8228,
      lng: 125.2769,
      userId: 'u_handler',
      handlerUid: 'u_handler',
    });
    db.prepare(
      `UPDATE issues SET user_verified_at = ?, user_verified_user_id = 'u_formal', user_verified_by = '实测志愿者小陈',
        user_verified_profile = 'wheelchair', user_verified_nearby = 1 WHERE id = 'iss_elev_renew'`,
    ).run(expiredAt);
    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, nearby, verifier_profile, verify_checks, created_at)
       VALUES ('up_elev_old', 'iss_elev_renew', 'u_formal', 'user_verified', '上次电梯正常', 1, 'wheelchair', '[]', ?)`,
    ).run(expiredAt);

    // 1) 超出 7 天有效期的电梯不再视为有效走通
    assert.equal(
      isWalkthroughCurrentlyValid(
        { status: 'fixed', category: '无障碍电梯故障', userVerifiedAt: expiredAt, userVerifiedProfile: 'wheelchair' },
        nowTs,
      ),
      false,
    );

    // 2) 同人群（wheelchair）可在过期后重新提交实地走通续期，不被 400 死锁拦截
    const renewRes = await issueActionRoutes.request('/api/issues/iss_elev_renew/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: true,
        checks: WHEELCHAIR_ALL_CHECKS,
        note: '今天重新乘梯实测运行平稳',
        lat: 43.82285,
        lng: 125.27695,
      }),
    });
    assert.equal(renewRes.status, 200);

    // 3) 详情与列表接口均下发 verifiedProfiles，且 classifyObstacleForProfile 不会误报“此前已修好，近期又有人反馈还挡着”
    const detail = (await (await issueRoutes.request('/api/issues/iss_elev_renew')).json()) as {
      status: string;
      category: string;
      userVerifiedAt: number | null;
      verifiedProfiles: VerifiedProfileRecord[];
    };
    assert.equal(detail.verifiedProfiles.some((p) => p.profile === 'wheelchair'), true);
    assert.equal(isWalkthroughCurrentlyValid(detail), true);

    const wcClass = classifyObstacleForProfile(
      {
        category: '无障碍电梯故障',
        severity: 3,
        status: 'fixed',
        userVerifiedAt: nowTs - 1000,
        userVerifiedProfile: 'wheelchair',
      },
      'wheelchair',
      nowTs,
    );
    assert.equal(wcClass.focusReason, '已修好并经现场确认可通行');
    assert.equal(wcClass.focusReason.includes('还挡着'), false);

    // 4) 缺失【电话】占位符时 sanitizeAndAttachLegalClause 同样回退到安全模板
    const missingPhone = sanitizeAndAttachLegalClause(
      '您好，我是市民【姓名】。今天在修正路发现盲道被共享单车占用，请尽快清理。',
      {
        category: '盲道被占用',
        title: '盲道被占',
        description: '共享单车占压',
        address: '修正路',
        department: '城管',
        channel: '12345',
        severity: 2,
        time: new Date('2027-01-01T10:00:00+08:00'),
      },
    );
    assert.equal(missingPhone.includes('【电话】'), true);
    assert.match(missingPhone, /第二十八条/);
  });

  it('delete_all covers pending_review hidden issues and admin cannot restore user-deleted records', async () => {
    db.prepare(
      "INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_del_test', 'tok-del', '待注销用户', '', 'user', 1, 1000)",
    ).run();
    const delToken = createSession('u_del_test');
    seedIssue('iss_del_pending', { userId: 'u_del_test', status: 'pending' });
    db.prepare("UPDATE issues SET hidden = 1, review_status = 'pending_review' WHERE id = 'iss_del_pending'").run();
    db.prepare("INSERT INTO content_flags (id, issue_id, user_id, reason, status, created_at) VALUES ('flg_del_1', 'iss_del_pending', 'u_del_test', '测试举报', 'open', 1000)").run();

    const delRes = await authRoutes.request('/api/me/delete', {
      method: 'POST',
      headers: { 'x-user-token': delToken, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'delete_all' }),
    });
    assert.equal(delRes.status, 200);

    const rowAfter = db
      .prepare("SELECT hidden, deleted_at, review_status FROM issues WHERE id = 'iss_del_pending'")
      .get() as { hidden: number; deleted_at: number | null; review_status: string };
    assert.equal(rowAfter.hidden, 1);
    assert.ok(rowAfter.deleted_at, 'pending_review hidden issue must receive deleted_at on delete_all');
    assert.equal(rowAfter.review_status, 'deleted');

    const flagAfter = db.prepare("SELECT user_id FROM content_flags WHERE id = 'flg_del_1'").get() as { user_id: string };
    assert.equal(flagAfter.user_id, 'deleted_user');

    // 管理员不得把用户主动删除的记录重新公开
    const restoreRes = await adminRoutes.request('/api/admin/issues/iss_del_pending', {
      method: 'PATCH',
      headers: { 'x-admin-token': adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ hidden: false }),
    });
    assert.equal(restoreRes.status, 400);
  });

  it('re-enters awaiting_verify across actionable, stats, report and pilot funnel when elevator 7d walkthrough expires', async () => {
    const nowTs = Date.now();
    const expiredAt = nowTs - 8 * 86400_000;
    seedIssue('iss_elev_ttl_funnel', {
      status: 'fixed',
      category: '无障碍电梯故障',
      pilotZone: 'jlu-qianwei',
      aiFixed: 1,
      aiAt: nowTs - 10 * 86400_000,
      uvAt: expiredAt,
      uvBy: '实测志愿者小陈',
      uvProfile: 'wheelchair',
      uvChecks: JSON.stringify(['电梯门宽与轿厢可进出']),
      resolvedAt: nowTs - 10 * 86400_000,
    });

    const act = (await (await issueRoutes.request('/api/issues/actionable?status=awaiting_verify')).json()) as {
      counts: { awaitingVerify: number };
      items: { id: string }[];
    };
    assert.equal(act.counts.awaitingVerify, 1);
    assert.deepEqual(act.items.map((i) => i.id), ['iss_elev_ttl_funnel']);

    const stats = (await (await reportRoutes.request('/api/stats')).json()) as {
      userVerified: number;
      awaitingVerify: number;
    };
    assert.equal(stats.userVerified, 0);
    assert.equal(stats.awaitingVerify, 1);

    const rep = (await (await reportRoutes.request('/api/report')).json()) as {
      closedLoop: { userVerified: number; awaitingVerify: number };
    };
    assert.equal(rep.closedLoop.userVerified, 0);
    assert.equal(rep.closedLoop.awaitingVerify, 1);

    const pilot = (await (await issueRoutes.request('/api/pilots/jlu-qianwei')).json()) as {
      funnel: { userVerified: number; awaitingVerify: number };
    };
    assert.equal(pilot.funnel.userVerified, 0);
    assert.equal(pilot.funnel.awaitingVerify, 1);
  });

  it('exposes isSelfResolver on detail, keeps casual volunteer walkthrough_failed out of official processing, and blocks self-recheck points', async () => {
    const nowTs = Date.now();
    // 1) 通过 /updates fixed 结案（handler_user_id 为空）时，详情页仍对提交者返回 isSelfResolver = true
    seedIssue('iss_self_res', { status: 'fixed', userId: 'u_handler', resolvedAt: nowTs - 1000 });
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('up_self_fx', 'iss_self_res', 'u_formal', 'fixed', '已拍照结案', ?)",
    ).run(nowTs - 500);
    const selfDetail = (await (
      await issueRoutes.request('/api/issues/iss_self_res', { headers: { 'x-user-token': formalToken } })
    ).json()) as { isHandler: boolean; isSelfResolver: boolean };
    assert.equal(selfDetail.isHandler, false);
    assert.equal(selfDetail.isSelfResolver, true);

    // 2) 非官方志愿者（高校志愿者，无官方单位）跟进过的 fixed 点位若实测不通过，应退回 reported 而非误入官方 processing
    seedIssue('iss_casual_wf', {
      status: 'fixed',
      userId: 'u_handler',
      reportedAt: nowTs - 3 * 86400_000,
      handlerUid: 'u_handler',
      handlerName: '热心同学',
      handlerOrg: '',
      aiFixed: 1,
      aiAt: nowTs - 3600_000,
      resolvedAt: nowTs - 3600_000,
    });
    db.prepare("UPDATE issues SET handler_role = '高校志愿者' WHERE id = 'iss_casual_wf'").run();
    const wfFail = await issueActionRoutes.request('/api/issues/iss_casual_wf/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: false,
        note: '坡口仍有高差无法独自推上',
        lat: 43.8228,
        lng: 125.2769,
      }),
    });
    assert.equal(wfFail.status, 200);
    const wfBody = (await wfFail.json()) as { status: string };
    assert.equal(wfBody.status, 'reported');

    // 3) 发布者对本人创建的点位提交 recheck（「还是老样子」）不刷积分；未知城市查询排行榜不污染缓存且返回空数组
    seedIssue('iss_self_recheck_pts', { status: 'pending', userId: 'u_formal' });
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('up_self_rc', 'iss_self_recheck_pts', 'u_formal', 'recheck', '自己复查自己', ?)",
    ).run(nowTs);
    const mePts = (await (
      await authRoutes.request('/api/me', { headers: { 'x-user-token': formalToken } })
    ).json()) as { stats: { points: number } };
    // 仅计入前序他人点位 up_self_fx 的 20 分 + 发布本人点位 iss_self_recheck_pts 的 10 分 = 30 分，不计自刷 recheck 的 +20 分
    assert.equal(mePts.stats.points, 30);

    const bogusCityLb = await reportRoutes.request('/api/leaderboard?city=' + encodeURIComponent('虚构不存在的城市XYZ'));
    assert.equal(bogusCityLb.status, 200);
    assert.deepEqual(((await bogusCityLb.json()) as { users: unknown[] }).users, []);
  });
});

describe('Pillar 6: Domain hardening regressions (structural safety, merge sync, handler isolation, TOCTOU, rate limits, geo queue & P2 sync)', () => {
  const sampleRoute = {
    distanceMeters: 600,
    durationMinutes: 8,
    source: 'tencent' as const,
    estimated: false,
    polyline: [
      { lat: 43.822, lng: 125.276 },
      { lat: 43.826, lng: 125.276 },
    ],
  };

  it('prevents 1-second passable taps on unfixed structural hazards from grading routes smooth or leaving active', () => {
    const nowTs = Date.now();
    const unfixedRamp: RouteCandidateIssue = {
      id: 'unfixed_ramp_pass',
      lat: 43.8235,
      lng: 125.276,
      address: '教学楼门口坡道',
      city: '长春市',
      district: '朝阳区',
      category: '缺少坡道或坡道损坏',
      severity: 3,
      title: '入口缺少无障碍坡道',
      description: '台阶无坡道',
      photo: '/uploads/r.jpg',
      status: 'pending',
      confirmCount: 1,
      passStatus: 'passable',
      passAt: nowTs - 60_000,
      passBy: '匿名访客',
      passNearby: true,
      passIsGuest: true,
      createdAt: nowTs - 3600_000,
    };
    const wheelReport = analyzeRouteAccessibility(sampleRoute, [unfixedRamp], 'wheelchair', 55, nowTs);
    assert.equal(wheelReport.obstacles.length, 1);
    assert.equal(wheelReport.rating, 'warning');
    assert.match(wheelReport.summary, /建议提前绕行/);
    assert.match(wheelReport.speechText, /现在可以走了/);
    assert.match(wheelReport.speechText, /设施尚未整改/);
    assert.deepEqual(recomputeRouteForProfile(wheelReport, 'wheelchair', nowTs), wheelReport);

    const mildStructural: RouteCandidateIssue = { ...unfixedRamp, id: 'unfixed_ramp_mild', severity: 2 };
    const blindReport = analyzeRouteAccessibility(sampleRoute, [mildStructural], 'blind', 55, nowTs);
    assert.equal(blindReport.rating, 'caution', 'unfixed structural hazard must never grade smooth even for non-focus profile');
  });

  it('treats explicit verifiedProfiles=[] as authoritative and never resurrects disjoint or expired profiles when merging fixed structural hazards', () => {
    const nowTs = Date.now();
    assert.deepEqual(
      getValidVerifiedProfiles(
        {
          category: '坡道过陡',
          userVerifiedAt: nowTs - 1000,
          userVerifiedProfile: 'wheelchair',
          verifiedProfiles: [],
        },
        nowTs,
      ),
      [],
    );

    const baseFixed: Omit<RouteCandidateIssue, 'id' | 'category' | 'userVerifiedAt' | 'userVerifiedProfile'> = {
      lat: 43.8235,
      lng: 125.276,
      address: '前卫南区南门',
      city: '长春市',
      district: '朝阳区',
      severity: 3,
      title: '无障碍坡道过陡',
      description: '坡道过陡',
      photo: '/uploads/r.jpg',
      status: 'fixed',
      confirmCount: 2,
      aiVerifiedFixed: true,
      createdAt: nowTs - 10 * 86400_000,
    };

    // 1) 同处两个已整改坡道分别仅由视障与轮椅走通（人群交集为空）-> 对两类人群都不得评为 smooth
    const rampBlind: RouteCandidateIssue = {
      ...baseFixed,
      id: 'ramp_pair_blind',
      category: '坡道过陡',
      userVerifiedAt: nowTs - 86400_000,
      userVerifiedProfile: 'blind',
    };
    const rampWheel: RouteCandidateIssue = {
      ...baseFixed,
      id: 'ramp_pair_wheel',
      category: '坡道过陡',
      lat: 43.82355,
      userVerifiedAt: nowTs - 86400_000,
      userVerifiedProfile: 'wheelchair',
    };
    for (const profile of ['wheelchair', 'blind'] as const) {
      const rep = analyzeRouteAccessibility(sampleRoute, [rampBlind, rampWheel], profile, 55, nowTs);
      assert.equal(rep.obstacles.length, 1);
      assert.notEqual(rep.rating, 'smooth');
      assert.deepEqual(rep.obstacles[0].verifiedProfiles, []);
      assert.equal(rep.obstacles[0].userVerifiedAt, null);
      assert.equal(rep.obstacles[0].userVerifiedProfile, '');
    }

    // 2) 同处两个已整改电梯：一个已超 7 天过期、一个 2 天前刚走通 -> 合并后按最早时间判定已过期，不得评为 smooth
    const elevExpired: RouteCandidateIssue = {
      ...baseFixed,
      id: 'elev_pair_exp',
      category: '无障碍电梯故障',
      title: 'A口无障碍电梯',
      userVerifiedAt: nowTs - 9 * 86400_000,
      userVerifiedProfile: 'wheelchair',
    };
    const elevFresh: RouteCandidateIssue = {
      ...baseFixed,
      id: 'elev_pair_fresh',
      category: '无障碍电梯故障',
      title: 'B口无障碍电梯',
      lat: 43.82355,
      userVerifiedAt: nowTs - 2 * 86400_000,
      userVerifiedProfile: 'wheelchair',
    };
    const elevRep = analyzeRouteAccessibility(sampleRoute, [elevExpired, elevFresh], 'wheelchair', 55, nowTs);
    assert.equal(elevRep.obstacles.length, 1);
    assert.notEqual(elevRep.rating, 'smooth');
    assert.match(elevRep.obstacles[0].focusReason, /已超 7 天/);
  });

  it('blocks non-officials from hijacking official processing issues, avoids org misattribution on resolve, and clears stale handler_* on non-processing walkthrough_failed', async () => {
    const nowTs = Date.now();
    const eightDaysAgo = nowTs - 8 * 86400_000;
    seedIssue('iss_off_guard', {
      status: 'processing',
      reportedAt: nowTs - 10 * 86400_000,
      handlerUid: 'u_handler',
      handlerName: '后勤张师傅',
      handlerRole: '校园后勤·物业',
      handlerOrg: '吉林大学后勤保障处',
    });
    db.prepare("UPDATE issues SET handled_at = ? WHERE id = 'iss_off_guard'").run(eightDaysAgo);

    // 1) 超过 72h 且已超 7d SLA 后，普通正式用户发起 claim/progress 只能追加协同记录，不得覆盖 handler_*、不得重置 handled_at 抹除超期
    const hijackClaim = await issueActionRoutes.request('/api/issues/iss_off_guard/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'claim', roleLabel: '热心路人', note: '现场仍未施工，帮催促一下' }),
    });
    assert.equal(hijackClaim.status, 200);
    const afterClaim = db
      .prepare("SELECT handler_user_id, handler_org, handled_at FROM issues WHERE id = 'iss_off_guard'")
      .get() as { handler_user_id: string; handler_org: string; handled_at: number };
    assert.equal(afterClaim.handler_user_id, 'u_handler');
    assert.equal(afterClaim.handler_org, '吉林大学后勤保障处');
    assert.equal(afterClaim.handled_at, eightDaysAgo);
    assert.equal(
      computeSlaStatus({ status: 'processing', handledAt: afterClaim.handled_at }, nowTs).slaStatus,
      'overdue_fix',
    );

    // 2) 普通市民拍照办结官方 processing 点位时，绝不把前任官方单位名 handler_org 挂到市民名下
    const clearPhoto = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#50aa50' } })
      .jpeg()
      .toBuffer();
    const resolveFd = new FormData();
    resolveFd.append('action', 'resolve');
    resolveFd.append('roleLabel', '热心路人');
    resolveFd.append('note', '市民路过发现已修好');
    resolveFd.append('photo', new Blob([new Uint8Array(clearPhoto)], { type: 'image/jpeg' }), 'fixed.jpg');
    const resolveRes = await issueActionRoutes.request('/api/issues/iss_off_guard/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken },
      body: resolveFd,
    });
    assert.equal(resolveRes.status, 200);
    const afterResolve = db
      .prepare("SELECT status, handler_user_id, handler_role, handler_org FROM issues WHERE id = 'iss_off_guard'")
      .get() as { status: string; handler_user_id: string; handler_role: string; handler_org: string };
    assert.equal(afterResolve.status, 'fixed');
    assert.equal(afterResolve.handler_user_id, 'u_formal');
    assert.equal(afterResolve.handler_role, '热心路人');
    assert.equal(afterResolve.handler_org, '', 'non-official resolver must never inherit prior official handler_org');

    // 3) 实测不通过退回非 processing（reported）时，必须清空 handler_* 字段与 handled_at，解除第 1 轮处理人自测锁死
    const wfFail = await issueActionRoutes.request('/api/issues/iss_off_guard/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': handlerToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: false,
        note: '坡口仍有落差轮椅无法独立通过',
        lat: 43.8228,
        lng: 125.2769,
      }),
    });
    assert.equal(wfFail.status, 200);
    const afterWf = db
      .prepare("SELECT status, handler_user_id, handler_name, handler_role, handler_org, handler_note, handled_at FROM issues WHERE id = 'iss_off_guard'")
      .get() as {
      status: string;
      handler_user_id: string;
      handler_name: string;
      handler_role: string;
      handler_org: string;
      handler_note: string;
      handled_at: number | null;
    };
    assert.equal(afterWf.status, 'reported');
    assert.equal(afterWf.handler_user_id, '');
    assert.equal(afterWf.handler_name, '');
    assert.equal(afterWf.handler_role, '');
    assert.equal(afterWf.handler_org, '');
    assert.equal(afterWf.handler_note, '');
    assert.equal(afterWf.handled_at, null);
    const detailForCycle1 = (await (
      await issueRoutes.request('/api/issues/iss_off_guard', { headers: { 'x-user-token': formalToken } })
    ).json()) as { isSelfResolver: boolean };
    assert.equal(detailForCycle1.isSelfResolver, false);
  });

  it('enforces startCycleTs TOCTOU guards on /verify-walkthrough and /updates(reported) and enforces ai:ip rate limits', async () => {
    const tinyJpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#dddddd' } }).jpeg().toBuffer();

    // 1) /verify-walkthrough TOCTOU: 实测照 AI 审核在途期间工单退回又重修进入新周期 -> 409 且不写 user_verified
    seedIssue('iss_walk_race', { status: 'fixed', userId: 'u_handler', handlerUid: 'u_handler', resolvedAt: Date.now() - 5000 });
    let wtEntered!: () => void;
    const wtEnteredP = new Promise<void>((r) => {
      wtEntered = r;
    });
    let wtRelease!: () => void;
    const wtGate = new Promise<void>((r) => {
      wtRelease = r;
    });
    const raceRoutes = createIssueActionRoutes({
      moderateAndBlurUpdatePhoto: async (raw, opts) => {
        wtEntered();
        await wtGate;
        return moderateAndBlurUpdatePhoto(raw, opts);
      },
    });
    const wtFd = new FormData();
    wtFd.append('profile', 'wheelchair');
    wtFd.append('passed', 'true');
    wtFd.append('checks', JSON.stringify(WHEELCHAIR_ALL_CHECKS));
    wtFd.append('lat', '43.8228');
    wtFd.append('lng', '125.2769');
    wtFd.append('photo', new Blob([new Uint8Array(tinyJpeg)], { type: 'image/jpeg' }), 'wt.jpg');
    const wtPending = raceRoutes.request('/api/issues/iss_walk_race/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken },
      body: wtFd,
    });
    await wtEnteredP;
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('wf_race_1', 'iss_walk_race', 'u_handler', 'walkthrough_failed', '重开周期2', ?)",
    ).run(Date.now());
    wtRelease();
    const wtRes = await wtPending;
    assert.equal(wtRes.status, 409);
    const wtRow = db.prepare("SELECT user_verified_at FROM issues WHERE id = 'iss_walk_race'").get() as {
      user_verified_at: number | null;
    };
    assert.equal(wtRow.user_verified_at, null);

    // 2) /updates(reported) TOCTOU: 回执照 AI 审核在途期间工单重置进入新周期 -> 409 且不写旧回执
    seedIssue('iss_rep_race', { status: 'pending', userId: 'u_formal' });
    let repEntered!: () => void;
    const repEnteredP = new Promise<void>((r) => {
      repEntered = r;
    });
    let repRelease!: () => void;
    const repGate = new Promise<void>((r) => {
      repRelease = r;
    });
    const repRaceRoutes = createIssueActionRoutes({
      moderateAndBlurUpdatePhoto: async (raw, opts) => {
        repEntered();
        await repGate;
        return moderateAndBlurUpdatePhoto(raw, opts);
      },
    });
    const repFd = new FormData();
    repFd.append('type', 'reported');
    repFd.append('channelUsed', '12345 热线/小程序');
    repFd.append('ticketNo', 'OLD-CYCLE-1');
    repFd.append('photo', new Blob([new Uint8Array(tinyJpeg)], { type: 'image/jpeg' }), 'rcpt.jpg');
    const repPending = repRaceRoutes.request('/api/issues/iss_rep_race/updates', {
      method: 'POST',
      headers: { 'x-user-token': formalToken },
      body: repFd,
    });
    await repEnteredP;
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('rst_race_1', 'iss_rep_race', 'system_admin', 'reset', '管理员重置', ?)",
    ).run(Date.now());
    repRelease();
    const repRes = await repPending;
    assert.equal(repRes.status, 409);
    const repRow = db.prepare("SELECT report_ticket_no FROM issues WHERE id = 'iss_rep_race'").get() as {
      report_ticket_no: string;
    };
    assert.equal(repRow.report_ticket_no, '');

    // 3) ai:ip 限流覆盖 /verify-walkthrough（带图）、PATCH /api/issues/:id（有改动）与未命中缓存的 GET /api/report
    const testIp = '198.51.100.77';
    const proxyEnv = { incoming: { socket: { remoteAddress: '127.0.0.1' } } };
    for (let i = 0; i < AI_IP_HOURLY_LIMIT; i++) {
      rateLimit(`ai:ip:${testIp}`, AI_IP_HOURLY_LIMIT, 3600_000);
    }

    const wtLimitedFd = new FormData();
    wtLimitedFd.append('profile', 'wheelchair');
    wtLimitedFd.append('passed', 'true');
    wtLimitedFd.append('checks', JSON.stringify(WHEELCHAIR_ALL_CHECKS));
    wtLimitedFd.append('lat', '43.8228');
    wtLimitedFd.append('lng', '125.2769');
    wtLimitedFd.append('photo', new Blob([new Uint8Array(tinyJpeg)], { type: 'image/jpeg' }), 'wt.jpg');
    const wtLimited = await issueActionRoutes.request(
      '/api/issues/iss_walk_race/verify-walkthrough',
      { method: 'POST', headers: { 'x-user-token': formalToken, 'x-forwarded-for': testIp }, body: wtLimitedFd },
      proxyEnv,
    );
    assert.equal(wtLimited.status, 429);

    const patchLimited = await issueRoutes.request(
      '/api/issues/iss_rep_race',
      {
        method: 'PATCH',
        headers: { 'x-user-token': formalToken, 'x-forwarded-for': testIp, 'content-type': 'application/json' },
        body: JSON.stringify({ title: '修改标题触发生成文书' }),
      },
      proxyEnv,
    );
    assert.equal(patchLimited.status, 429);

    const reportLimited = await reportRoutes.request(
      '/api/report',
      { headers: { 'x-forwarded-for': testIp } },
      proxyEnv,
    );
    assert.equal(reportLimited.status, 429);

    // 另一 IP 生成并写入 report_cache 后，被 ai:ip 限流的 IP 命中缓存仍可正常读取 200
    const reportWarm = await reportRoutes.request('/api/report');
    assert.equal(reportWarm.status, 200);
    const reportCached = await reportRoutes.request(
      '/api/report',
      { headers: { 'x-forwarded-for': testIp } },
      proxyEnv,
    );
    assert.equal(reportCached.status, 200);
  });

  it('bounds nominatim serial queue depth, enforces caller wait timeout, and excludes deleted_user from trust/locks', async () => {
    const q = createSerialRateLimitedQueue({ maxPending: 2, minGapMs: 5, callerTimeoutMs: 70 });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let firstAborted = false;
    let secondInvoked = false;

    const p1 = q.enqueue(async (signal) => {
      signal.addEventListener('abort', () => {
        firstAborted = true;
      });
      await firstGate;
      return 'one';
    });
    const p2 = q.enqueue(async () => {
      secondInvoked = true;
      return 'two';
    });
    // 第 3 个请求在队列饱和（pending === 2）时立即 fast-fail，绝不阻塞
    const p3 = await q.enqueue(async () => 'three');
    assert.equal(p3.status, 'saturated');

    // p1/p2 超时后均返回 timeout，p1 收到 abort 信号，p2 在轮到前已超时故不会白白调用上游
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.status, 'timeout');
    assert.equal(r2.status, 'timeout');
    assert.equal(firstAborted, true);
    releaseFirst();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(secondInvoked, false);
    assert.equal(q.pending, 0);

    // deleted_user 既不提供结案共识权重，也不触发 72h 处理人锁定
    const nowTs = Date.now();
    seedIssue('iss_del_guard', { status: 'processing', handlerUid: 'deleted_user' });
    db.prepare("UPDATE issues SET handled_at = ? WHERE id = 'iss_del_guard'").run(nowTs - 1000);
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, ai_verdict, ai_confidence, ai_reason, created_at) VALUES ('up_del_fc', 'iss_del_guard', 'deleted_user', 'fixed_claim', '已清理', 'fixed', 92, 'AI ok', ?)",
    ).run(nowTs - 500);
    const prior = queryPriorFormalResolution('iss_del_guard', 'u_formal', 0);
    assert.equal(prior.priorFormalClaims, 0);
    assert.equal(prior.priorAiVerifiedClaim, false);

    const row = db.prepare("SELECT * FROM issues WHERE id = 'iss_del_guard'").get() as Parameters<typeof isFormalHandlerLocked>[0];
    assert.equal(isFormalHandlerLocked(row, 'u_formal', nowTs, false), false);
    assert.equal(isFormalHandlerLocked(row, 'u_guest', nowTs, true), false);
  });

  it('syncs walkthrough TTL across endpoints after remote supplementary walkthrough, preserves 24-48h dynamic checks, catches obfuscated legal citations, scopes city leaderboard & preserves report_cache on guest handle', async () => {
    const nowTs = Date.now();

    // 1) Day 0 现场 blind 实测电梯 + Day 6 远程 wheelchair 补充实测（keepExistingOnsiteStamp 未更新 user_verified_at）-> Day 8 各接口口径必须完全一致
    seedIssue('iss_elev_supp_sync', {
      status: 'fixed',
      category: '无障碍电梯故障',
      pilotZone: 'jlu-qianwei',
      uvAt: nowTs - 8 * 86400_000,
      uvBy: '实测志愿者小陈',
      uvProfile: 'blind',
      uvNearby: 1,
      resolvedAt: nowTs - 9 * 86400_000,
    });
    db.prepare(
      `INSERT INTO updates (id, issue_id, user_id, type, note, nearby, verifier_profile, verify_checks, created_at)
       VALUES
         ('up_sync_1', 'iss_elev_supp_sync', 'u_formal', 'user_verified', 'Day0 blind', 1, 'blind', '[]', ?),
         ('up_sync_2', 'iss_elev_supp_sync', 'u_handler', 'user_verified', 'Day6 wheelchair', 0, 'wheelchair', '[]', ?)`,
    ).run(nowTs - 8 * 86400_000, nowTs - 2 * 86400_000);

    const stats = (await (await reportRoutes.request('/api/stats')).json()) as { userVerified: number; awaitingVerify: number };
    const rep = (await (await reportRoutes.request('/api/report')).json()) as { closedLoop: { userVerified: number; awaitingVerify: number } };
    const act = (await (await issueRoutes.request('/api/issues/actionable?status=awaiting_verify')).json()) as {
      counts: { awaitingVerify: number };
      items: { id: string }[];
    };
    const pilot = (await (await issueRoutes.request('/api/pilots/jlu-qianwei')).json()) as {
      funnel: { userVerified: number; awaitingVerify: number };
    };
    assert.deepEqual(stats.userVerified, 1);
    assert.deepEqual(stats.awaitingVerify, 0);
    assert.equal(rep.closedLoop.userVerified, 1);
    assert.equal(rep.closedLoop.awaitingVerify, 0);
    assert.equal(act.counts.awaitingVerify, 0);
    assert.equal(act.items.length, 0);
    assert.equal(pilot.funnel.userVerified, 1);
    assert.equal(pilot.funnel.awaitingVerify, 0);

    // 2) 5 天前的动态占道在 30 小时前（24–48h）被确认仍挡道：不误报 >48h 未复核
    const checked30hAgo: RouteCandidateIssue = {
      id: 'dyn_30h',
      lat: 43.8235,
      lng: 125.276,
      address: '修正路盲道',
      city: '长春市',
      district: '朝阳区',
      category: '盲道被占用',
      severity: 2,
      title: '单车占用盲道',
      description: '单车占用',
      photo: '/uploads/d.jpg',
      status: 'pending',
      confirmCount: 1,
      passStatus: 'blocked',
      passAt: nowTs - 30 * 3600_000,
      passNearby: true,
      createdAt: nowTs - 5 * 86400_000,
    };
    const dynReport = analyzeRouteAccessibility(sampleRoute, [checked30hAgo], 'blind', 55, nowTs);
    assert.equal(dynReport.obstacles[0].passStatus, '');
    assert.equal(dynReport.summary.includes('超过 48 小时未复核'), false);
    assert.equal(dynReport.speechText.includes('超48小时无人复核'), false);

    // 3) NFKC + 扩展法条号拦截（空格、全角数字、并列条号）
    const reportInput = {
      category: '盲道被占用',
      title: '盲道被占用',
      description: '单车占压盲道',
      address: '修正路',
      department: '城管',
      channel: '12345',
      severity: 2,
      time: new Date('2027-01-01T10:00:00+08:00'),
    };
    for (const hallucinated of [
      '您好，我是市民【姓名】，联系电话【电话】。依据第 99 条请处理。',
      '您好，我是市民【姓名】，联系电话【电话】。依据第９９条请处理。',
      '您好，我是市民【姓名】，联系电话【电话】。依据第二十六、二十八条请处理。',
      '您好，我是市民【姓名】，联系电话【电话】。依据第26-28条请处理。',
    ]) {
      const cleaned = sanitizeAndAttachLegalClause(hallucinated, reportInput);
      assert.equal(cleaned.includes('99'), false);
      assert.equal(cleaned.includes('９９'), false);
      assert.equal(cleaned.includes('第二十六、二十八条'), false);
      assert.equal(cleaned.includes('26-28'), false);
      assert.match(cleaned, /第二十八条/);
    }

    // 4) 按城市筛选排行榜时所有积分 CTE 均限定该城市（北京高分用户不会靠长春 0 分路况确认霸榜）
    db.exec('DELETE FROM updates; DELETE FROM confirmations; DELETE FROM issues; DELETE FROM report_cache;');
    invalidateHotStatsCaches();
    for (let i = 0; i < 4; i++) {
      seedIssue(`bj_pts_${i}`, { userId: 'u_formal', city: '北京市', district: '东城区', pilotZone: '' });
    }
    seedIssue('cc_local_1', { userId: 'u_handler', city: '长春市', district: '朝阳区', pilotZone: 'jlu-qianwei' });
    // u_formal 仅在长春点了一次 0 分通行确认
    db.prepare(
      "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('up_cc_pass', 'cc_local_1', 'u_formal', 'passable', '', ?)",
    ).run(nowTs);

    const ccLb = (await (
      await reportRoutes.request('/api/leaderboard?city=' + encodeURIComponent('长春市'))
    ).json()) as { users: { id: string; points: number; issues: number }[] };
    assert.deepEqual(
      ccLb.users.map((u) => ({ id: u.id, points: u.points, issues: u.issues })),
      [{ id: 'u_handler', points: 10, issues: 1 }],
    );

    // 5) 访客普通 claim/progress 不清空 report_cache
    db.prepare("INSERT INTO report_cache (key, summary, created_at) VALUES ('keep_me_key', 'cached summary', ?)").run(nowTs);
    const guestProgress = await issueActionRoutes.request('/api/issues/cc_local_1/handle', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'progress', roleLabel: '热心路人', note: '路过看了一眼目前还在' }),
    });
    assert.equal(guestProgress.status, 200);
    const cacheStillThere = db.prepare("SELECT summary FROM report_cache WHERE key = 'keep_me_key'").get() as
      | { summary: string }
      | undefined;
    assert.equal(cacheStillThere?.summary, 'cached summary');
  });
});
