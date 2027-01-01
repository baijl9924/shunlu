import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import {
  computeSlaStatus,
  DYNAMIC_STALE_MS,
  isAiOnlyStructuralUnverified,
  isStaleDynamicIssue,
  parseDateEndOfDayCST,
} from '../../shared/passability.js';
import { classifyObstacleForProfile, recomputeRouteForProfile, type RouteCandidateIssue } from '../../shared/route.js';

process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';

const { db } = await import('./db.js');
assert.ok(db.memory);
const { createSession } = await import('./lib/session.js');
const { decideWalkthroughVerification } = await import('./lib/recheck.js');
const { analyzeRouteAccessibility } = await import('./lib/spatial.js');
const { issueRoutes } = await import('./routes/issues.js');
const { issueActionRoutes } = await import('./routes/issueActions.js');
const { reportRoutes } = await import('./routes/report.js');
const { authRoutes } = await import('./routes/auth.js');

// 准备 1 名正式用户与 1 名游客，复用正式会话 token 走完整接口测试
db.exec(`
  INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at)
  VALUES
    ('u_formal', 'tok-f', '实测志愿者小陈', 'hash', 'user', 0, 1000),
    ('u_guest', 'tok-g', '临时访客99', '', 'user', 1, 1000);
`);
const formalToken = createSession('u_formal');
const guestToken = createSession('u_guest');

beforeEach(() => {
  db.exec('DELETE FROM updates; DELETE FROM confirmations; DELETE FROM issues; DELETE FROM report_cache;');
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
    assert.match(aiObs.focusReason, /AI 照片初审/);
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
    assert.match(manualReport.obstacles[0].focusReason, /尚未经轮椅\/视障用户实测/);

    // 2) 未实测的结构性隐患若刚收到「仍挡道」复发报告，必须升级为红色 critical「再次受阻」，绝不降级成普通提示（P0-3）
    const freshBlockedRamp: RouteCandidateIssue = {
      ...aiOnlyRampCandidate,
      passStatus: 'blocked',
      passAt: nowTs - 600_000,
      passNearby: true,
    };
    const cls = classifyObstacleForProfile(freshBlockedRamp, 'wheelchair', nowTs);
    assert.equal(cls.priority, 'critical');
    assert.match(cls.focusReason, /再次收到受阻反馈/);

    // 3) 超过 48h 的动态占道若 10 分钟前更新了处理进展（handledAt），不应被误报为超 48h 未复核（P1-3）
    const activelyHandledDynamic: RouteCandidateIssue = {
      ...staleDynamicCandidate,
      id: 'dyn_handled',
      status: 'processing',
      handledAt: nowTs - 600_000,
    };
    const handledReport = analyzeRouteAccessibility(route, [activelyHandledDynamic], 'blind', 55, nowTs);
    assert.equal(handledReport.speechText.includes('超48小时无人复核可能已变化'), false);

    // 4) 一旦轮椅用户实地走通验收，该坡道不再作为沿途障碍报警
    const verifiedRamp: RouteCandidateIssue = { ...aiOnlyRampCandidate, userVerifiedAt: nowTs - 1000, userVerifiedProfile: 'wheelchair' };
    const afterVerify = analyzeRouteAccessibility(route, [verifiedRamp], 'wheelchair', 55, nowTs);
    assert.equal(afterVerify.obstacles.length, 0);
    assert.equal(afterVerify.rating, 'smooth');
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
      checks: ['坡度平缓不卡轮'],
      note: '',
      isGuest: true,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(guestRes.accepted, false);
    assert.equal(guestRes.httpStatus, 403);

    const noChecks = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'wheelchair',
      passed: true,
      checks: [],
      note: '还行',
      isGuest: false,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(noChecks.accepted, false);

    const shortFail = decideWalkthroughVerification({
      currentStatus: 'fixed',
      hasReportedAt: false,
      profile: 'blind',
      passed: false,
      checks: [],
      note: '不行',
      isGuest: false,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: true,
    });
    assert.equal(shortFail.accepted, false);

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
      checks: ['坡度平缓不卡轮'],
      note: '',
      isGuest: false,
      isAdmin: false,
      hasHandler: true,
      isFirstWalkthroughByUser: false,
    });
    assert.equal(repeatPass.accepted, true);
    assert.equal(repeatPass.message.includes('+25'), false);
  });

  it('reopens AI-only fixed issue on walkthrough fail, preserves reportedByMe, enforces cooldown, then stamps verified + awards +25 pts & badge on pass', async () => {
    const nowTs = Date.now();
    seedIssue('iss_walk', {
      status: 'fixed',
      reportedAt: nowTs - 3 * 86400_000,
      reportChannel: '12345 热线/小程序',
      ticketNo: 'CC-WALK-01',
      aiFixed: 1,
      aiNote: 'AI 照片初审障碍已移除',
      aiAt: nowTs - 1200_000,
      handlerUid: 'u_formal',
      handlerName: '后勤张师傅',
      handlerRole: '校园后勤·物业',
      handlerOrg: '吉林大学后勤保障处',
      resolvedAt: nowTs - 1200_000,
    });
    // 模拟正式用户此前已提交反映回执
    db.prepare("INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('up_rep_walk', 'iss_walk', 'u_formal', 'reported', '', ?)").run(
      nowTs - 3 * 86400_000,
    );

    // 1) 访客被拦截
    const guestResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': guestToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: ['坡度平缓不卡轮'] }),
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

    // 3) 再次整改完成进入 fixed 后，1 小时内连刷实测退回会被 429 限流（P0-2）
    db.prepare("UPDATE issues SET status = 'fixed', resolved_at = ? WHERE id = 'iss_walk'").run(Date.now());
    const spamFail = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'wheelchair', passed: false, note: '连刷测试实测退回' }),
    });
    assert.equal(spamFail.status, 429);

    // 4) 整改完善后，轮椅用户现场实测走通 -> 标记实测可通行 + 获得 25 分与「实测验收官」勋章
    const passResp = await issueActionRoutes.request('/api/issues/iss_walk/verify-walkthrough', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'wheelchair',
        passed: true,
        checks: ['坡度平缓不卡轮', '通道净宽够轮椅通过'],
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
      body: JSON.stringify({ profile: 'wheelchair', passed: true, checks: ['坡度平缓不卡轮'] }),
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
    assert.equal(detailAfter.userVerifiedChecks.length, 2);
    assert.equal(detailAfter.userVerifiedNearby, true);
    assert.equal(detailAfter.passStatus, 'passable');

    const meRes = (await (
      await authRoutes.request('/api/me', { headers: { 'x-user-token': formalToken } })
    ).json()) as {
      stats: { points: number; walkthroughs: number };
      badges: { id: string; got: boolean }[];
    };
    assert.equal(meRes.stats.walkthroughs, 1);
    assert.ok(meRes.stats.points >= 35, `expected issue(10)+walkthrough(25) >= 35, got ${meRes.stats.points}`);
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

    const expectedTs = Date.now() + 5 * 86400_000;
    const claimRes = await issueActionRoutes.request('/api/issues/iss_ticket/handle', {
      method: 'POST',
      headers: { 'x-user-token': formalToken, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'claim',
        roleLabel: '校园后勤·物业',
        handlerOrg: '吉林大学后勤保障处',
        expectedFixAt: new Date(expectedTs).toISOString().slice(0, 10),
        note: '已安排南区维修班周五前改造坡口',
      }),
    });
    assert.equal(claimRes.status, 200);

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
