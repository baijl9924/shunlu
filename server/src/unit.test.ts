import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  generateReport,
  MAX_AI_REASON_CHARS,
  MAX_AI_REPORT_CHARS,
  MAX_AI_SUMMARY_CHARS,
  MAX_PRIVACY_BOXES,
  parseAnalyzeResponse,
  parseCompareResponse,
  parseRecheckModerationResponse,
  sanitizeAndAttachLegalClause,
  sanitizeCitySummary,
  summarizeCity,
} from './ai.js';
import { MAX_INPUT_PIXELS, normalize, parseManualRegions } from './image.js';
import { TtlLruCache } from './lib/cache.js';
import { decideHandleAction, decideRecheckOutcome, isPassabilityFresh, scoreActionableIssue } from './lib/recheck.js';
import {
  analyzeRouteAccessibility,
  boundingBox,
  decodeTencentPolyline,
  distanceMeters,
  gcj02ToWgs84,
  projectPointToRoute,
  wgs84ToGcj02,
  type RouteCandidateIssue,
  type WalkingRoute,
} from './lib/spatial.js';

describe('TtlLruCache', () => {
  it('evicts least recently used entry when full and refreshes recency on get', () => {
    const cache = new TtlLruCache<string, number>(2, 60_000);
    cache.set('a', 1);
    cache.set('b', 2);
    assert.equal(cache.get('a'), 1); // refreshes a, b becomes LRU
    cache.set('c', 3);
    assert.equal(cache.get('b'), undefined);
    assert.equal(cache.get('a'), 1);
    assert.equal(cache.get('c'), 3);
  });

  it('expires entries after TTL', () => {
    const cache = new TtlLruCache<string, string>(4, 1);
    cache.set('k', 'v', -1);
    assert.equal(cache.get('k'), undefined);
  });
});

describe('spatial module', () => {
  it('converts GCJ-02 <-> WGS84 within 1 meter accuracy', () => {
    const orig = { lat: 43.8256, lng: 125.2764 };
    const wgs = gcj02ToWgs84(orig.lat, orig.lng);
    const back = wgs84ToGcj02(wgs.lat, wgs.lng);
    assert.ok(distanceMeters(orig, back) < 1, '往返坐标转换误差应小于 1 米');
  });

  it('decodes Tencent compressed delta polyline accurately', () => {
    const pts = decodeTencentPolyline([39.9087, 116.3975, 1000, 2000, 500, -1000]);
    assert.equal(pts.length, 3);
    assert.ok(Math.abs(pts[0].lat - 39.9087) < 1e-6);
    assert.ok(Math.abs(pts[1].lat - 39.9097) < 1e-6);
    assert.ok(Math.abs(pts[1].lng - 116.3995) < 1e-6);
    assert.ok(Math.abs(pts[2].lat - 39.9102) < 1e-6);
    assert.ok(Math.abs(pts[2].lng - 116.3985) < 1e-6);
  });

  it('projects point onto walking route and measures along/offset distances', () => {
    // 沿正北直线约 1000 米（1 度纬度 ≈ 111.32km，0.009 度 ≈ 1002 米）
    const polyline = [
      { lat: 39.9, lng: 116.4 },
      { lat: 39.9045, lng: 116.4 },
      { lat: 39.909, lng: 116.4 },
    ];
    // 在约 334 米处，偏东约 20 米
    const pt = { lat: 39.903, lng: 116.40023 };
    const proj = projectPointToRoute(pt, polyline);
    assert.ok(proj.alongMeters > 310 && proj.alongMeters < 360, `alongMeters=${proj.alongMeters}`);
    assert.ok(proj.offsetMeters > 12 && proj.offsetMeters < 28, `offsetMeters=${proj.offsetMeters}`);
  });

  it('analyzes route accessibility by mobility profile and generates concise Chinese summary + speech', () => {
    const route: WalkingRoute = {
      distanceMeters: 1100,
      durationMinutes: 15,
      source: 'tencent',
      estimated: false,
      polyline: [
        { lat: 39.9, lng: 116.4 },
        { lat: 39.905, lng: 116.4 },
        { lat: 39.91, lng: 116.4 },
      ],
    };

    const mk = (partial: Partial<RouteCandidateIssue> & { id: string; lat: number; lng: number; category: string; title: string }): RouteCandidateIssue => ({
      address: '测试路段',
      city: '北京市',
      district: '东城区',
      severity: 2,
      description: '测试描述',
      photo: '/uploads/issues/x.jpg',
      status: 'pending',
      confirmCount: 1,
      createdAt: Date.now(),
      ...partial,
    });

    const candidates: RouteCandidateIssue[] = [
      mk({ id: 'blind-1', lat: 39.9029, lng: 116.4001, category: '盲道被占用', title: '盲道被单车占压' }),
      mk({ id: 'ramp-2', lat: 39.907, lng: 116.40005, category: '缺少坡道或坡道损坏', title: '路口缘石坡道破损' }),
      mk({ id: 'fixed-3', lat: 39.904, lng: 116.4, category: '盲道被占用', title: '已修好路障', status: 'fixed' }),
      mk({ id: 'far-4', lat: 39.905, lng: 116.404, category: '坡道过陡', title: '300米外不顺路路障' }),
    ];

    const blindReport = analyzeRouteAccessibility(route, candidates, 'blind', 50);
    assert.equal(blindReport.totalCount, 2, '应排除已整改与远离路线的点位');
    assert.equal(blindReport.obstacles[0].id, 'blind-1', '应按行走先后顺序排列');
    assert.equal(blindReport.obstacles[0].priority, 'critical', '视障模式应重点高亮盲道被占用');
    assert.equal(blindReport.obstacles[1].priority, 'normal');
    assert.equal(blindReport.criticalCount, 1);
    assert.ok(blindReport.summary.includes('1.1 公里'));
    assert.ok(blindReport.summary.includes('2 处未整改路障'));
    assert.ok(blindReport.summary.includes('盲道被单车占压'));
    assert.ok(blindReport.summary.includes('建议提前绕行'));
    assert.ok(blindReport.speechText.includes('顺路出行提醒'));

    const wheelReport = analyzeRouteAccessibility(route, candidates, 'wheelchair', 50);
    assert.equal(wheelReport.obstacles[0].priority, 'normal');
    assert.equal(wheelReport.obstacles[1].priority, 'critical', '轮椅模式应重点高亮缺少坡道/坡道损坏');
    assert.ok(wheelReport.summary.includes('路口缘石坡道破损'));

    const unknownReport = analyzeRouteAccessibility(route, [], 'all', 50);
    assert.equal(unknownReport.rating, 'unknown');
    assert.equal(unknownReport.totalCount, 0);
    assert.ok(unknownReport.summary.includes('还没有人记录过'));

    const box = boundingBox(39.9, 116.4, 50);
    assert.ok(box.maxLat > 39.9 && box.minLat < 39.9);
  });

  it('merges duplicate reports at the same spot into one route obstacle with reportCount', () => {
    const route: WalkingRoute = {
      distanceMeters: 600,
      durationMinutes: 8,
      source: 'tencent',
      estimated: false,
      polyline: [
        { lat: 39.9, lng: 116.4 },
        { lat: 39.9054, lng: 116.4 },
      ],
    };
    const mk = (id: string, lat: number, lng: number, severity: number, title: string): RouteCandidateIssue => ({
      id,
      lat,
      lng,
      address: '同一校门口',
      city: '北京市',
      district: '东城区',
      category: '盲道被占用',
      severity,
      title,
      description: '测试描述',
      photo: '/uploads/issues/x.jpg',
      status: 'pending',
      confirmCount: 1,
      createdAt: Date.now(),
    });
    // 同一位置 20 米内有 3 条重复提交，远处 300 米还有 1 条独立路障
    const candidates: RouteCandidateIssue[] = [
      mk('dup-1', 39.901, 116.4, 2, '单车占盲道-轻'),
      mk('dup-2', 39.90112, 116.40005, 3, '私家车完全堵死盲道'),
      mk('dup-3', 39.90105, 116.39996, 1, '单车占盲道-旧'),
      mk('far-ok', 39.904, 116.4, 2, '另一处盲道占用'),
    ];
    const report = analyzeRouteAccessibility(route, candidates, 'all', 50);
    assert.equal(report.rawReportCount, 4, '原始沿途记录应为 4 条');
    assert.equal(report.totalCount, 2, '同位置重复提交应合并为 1 处，共 2 处不同点位');
    assert.equal(report.obstacles[0].id, 'dup-2', '应保留隐患等级最高的记录作为代表');
    assert.equal(report.obstacles[0].reportCount, 3, '同位置合并次数应为 3');
    assert.equal(report.obstacles[1].reportCount, 1);
  });
});

describe('recheck AI verification policy', () => {
  it('rejects non-street photo, different scene, and not_fixed verdict', () => {
    const badPhoto = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: false, reason: '请勿上传自拍', sameScene: false, verdict: 'not_fixed', confidence: 95, summary: '', privacyBoxes: [] },
    });
    assert.equal(badPhoto.accepted, false);

    const diffScene = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: true, reason: '', sameScene: false, verdict: 'uncertain', confidence: 88, summary: '拍摄的是室内桌面', privacyBoxes: [] },
    });
    assert.equal(diffScene.accepted, false);

    const stillBlocked = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: true,
      priorFormalClaims: 2,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'not_fixed', confidence: 86, summary: '共享单车仍占压盲道', privacyBoxes: [] },
    });
    assert.equal(stillBlocked.accepted, false);
    assert.ok(stillBlocked.error.includes('尚未清理'));
  });

  it('stamps AI verified fixed when formal user uploads AI-confirmed cleared photo', () => {
    const res = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'fixed', confidence: 91, summary: '盲道单车已清空', privacyBoxes: [] },
    });
    assert.equal(res.accepted, true);
    assert.equal(res.nextStatus, 'fixed');
    assert.equal(res.markAiVerified, true);
    assert.equal(res.aiVerifyNote, '盲道单车已清空');
  });

  it('prevents guest from auto-closing even when AI confirms cleared', () => {
    const res = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: true,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'fixed', confidence: 95, summary: '盲道已清理', privacyBoxes: [] },
    });
    assert.equal(res.accepted, true);
    assert.equal(res.storedType, 'fixed_claim');
    assert.equal(res.nextStatus, 'pending');
    assert.equal(res.markAiVerified, false);
  });

  it('falls back to 2-citizen consensus when AI comparison is uncertain', () => {
    const first = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'uncertain', confidence: 50, summary: '画面相似', privacyBoxes: [] },
    });
    assert.equal(first.accepted, true);
    assert.equal(first.storedType, 'fixed_claim');
    assert.equal(first.nextStatus, 'pending');

    const second = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 1,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'uncertain', confidence: 50, summary: '画面相似', privacyBoxes: [] },
    });
    assert.equal(second.accepted, true);
    assert.equal(second.storedType, 'fixed');
    assert.equal(second.nextStatus, 'fixed');
    assert.equal(second.markAiVerified, false);
  });
});

describe('issue handling & live passability policy', () => {
  it('allows ordinary users to follow up without faking official processing, allows authorized units to set processing, validates progress notes, and blocks guest reopen', () => {
    const claimed = decideHandleAction({
      action: 'claim',
      currentStatus: 'reported',
      isGuest: true,
      isAdmin: false,
      roleLabel: '高校志愿者',
      note: '已联系物业挪车',
    });
    assert.equal(claimed.accepted, true);
    assert.equal(claimed.storedType, 'claimed');
    assert.equal(claimed.nextStatus, 'reported', '普通/访客跟进不伪造官方处理中状态');
    assert.equal(claimed.roleLabel, '高校志愿者');

    // 未授权用户选择政府/物业官方身份必须被 403 拦截
    const spoofOfficial = decideHandleAction({
      action: 'claim',
      currentStatus: 'reported',
      isGuest: true,
      isAdmin: false,
      roleLabel: '市政/城管联动',
      note: '假装城管',
    });
    assert.equal(spoofOfficial.accepted, false);
    assert.equal(spoofOfficial.httpStatus, 403);

    // 管理员核实授权的官方单位可推进为 processing
    const verifiedOfficial = decideHandleAction({
      action: 'claim',
      currentStatus: 'reported',
      isGuest: false,
      isAdmin: false,
      isVerifiedOfficial: true,
      roleLabel: '校园后勤·物业',
      note: '已安排维修班整改',
    });
    assert.equal(verifiedOfficial.accepted, true);
    assert.equal(verifiedOfficial.nextStatus, 'processing');

    const emptyProgress = decideHandleAction({
      action: 'progress',
      currentStatus: 'processing',
      isGuest: false,
      isAdmin: false,
      roleLabel: '热心路人',
      note: '   ',
      hasPhoto: false,
    });
    assert.equal(emptyProgress.accepted, false);

    const guestReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: true,
      isAdmin: false,
      roleLabel: '热心路人',
      note: '又停满了',
    });
    assert.equal(guestReopen.accepted, false);
    assert.equal(guestReopen.httpStatus, 403);

    const formalReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: false,
      isAdmin: false,
      isOwner: true,
      isAiVerifiedFixed: true,
      roleLabel: '热心路人',
      note: '早高峰盲道又被占压',
    });
    assert.equal(formalReopen.accepted, true);
    assert.equal(formalReopen.nextStatus, 'pending');
    assert.equal(formalReopen.nextPassStatus, 'blocked');

    // 非发布者重开 AI 核验已整改的点位必须附现场照，且纯空白/过短说明被拦截
    const shortReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: false,
      isAdmin: false,
      isOwner: true,
      roleLabel: '热心路人',
      note: '坏了',
    });
    assert.equal(shortReopen.accepted, false);

    const noPhotoAiReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: false,
      isAdmin: false,
      isOwner: false,
      isAiVerifiedFixed: true,
      roleLabel: '热心路人',
      note: '今天早高峰又被单车堵死了',
      hasPhoto: false,
    });
    assert.equal(noPhotoAiReopen.accepted, false);

    // 已有正式处理人时，其他市民点击认领不劫持 handler，转为协同进展
    const lockedClaim = decideHandleAction({
      action: 'claim',
      currentStatus: 'processing',
      isGuest: false,
      isAdmin: false,
      hasLockedHandler: true,
      roleLabel: '热心路人',
      note: '现场补充摆了警示锥',
    });
    assert.equal(lockedClaim.accepted, true);
    assert.equal(lockedClaim.storedType, 'processing');
    assert.equal(lockedClaim.updateHandler, false);
  });

  it('never merges different hazard categories or masks unconfirmed hazards with sibling passable', () => {
    const nowMs = Date.now();
    const route: WalkingRoute = {
      distanceMeters: 600,
      durationMinutes: 8,
      source: 'tencent',
      estimated: false,
      polyline: [
        { lat: 39.9, lng: 116.4 },
        { lat: 39.9054, lng: 116.4 },
      ],
    };
    const brokenPath: RouteCandidateIssue = {
      id: 'broken-1',
      lat: 39.902,
      lng: 116.4,
      address: '路口A',
      city: '北京市',
      district: '东城区',
      category: '盲道断头或损坏',
      severity: 3,
      title: '盲道砖碎裂塌陷',
      description: '盲道严重塌陷',
      photo: '/uploads/issues/x.jpg',
      status: 'pending',
      confirmCount: 2,
      createdAt: nowMs - 86400_000,
    };
    const movedBikes: RouteCandidateIssue = {
      id: 'bikes-2',
      lat: 39.90212,
      lng: 116.40005,
      address: '路口A旁',
      city: '北京市',
      district: '东城区',
      category: '盲道被占用',
      severity: 2,
      title: '单车占盲道',
      description: '单车占盲道',
      photo: '/uploads/issues/x.jpg',
      status: 'reported',
      confirmCount: 1,
      passStatus: 'passable',
      passAt: nowMs - 5 * 60_000,
      passBy: '路人乙',
      passNearby: true,
      createdAt: nowMs - 86400_000,
    };
    const report = analyzeRouteAccessibility(route, [brokenPath, movedBikes], 'blind', 50);
    assert.equal(report.totalCount, 2, '不同类型的独立路障绝不可合并');
    assert.equal(report.rating, 'warning', '未确认的塌陷盲道必须保持红色高危警告');
    const brokenObs = report.obstacles.find((o) => o.id === 'broken-1')!;
    assert.equal(brokenObs.passStatus || '', '', '塌陷盲道不得继承相邻单车占道的 passable 状态');
    assert.ok(report.summary.includes('盲道砖碎裂塌陷'), '总结应优先提示尚未解决的塌陷路障而非已可通行的点位');

    // 同类别合并时，若仅 1/2 确认 passable，保守不传播 passable
    const unconfirmedBike: RouteCandidateIssue = {
      ...movedBikes,
      id: 'bikes-3',
      passStatus: '',
      passAt: null,
      passBy: '',
      passNearby: false,
    };
    const sameCatReport = analyzeRouteAccessibility(route, [movedBikes, unconfirmedBike], 'blind', 50);
    assert.equal(sameCatReport.totalCount, 1);
    assert.equal(sameCatReport.obstacles[0].passStatus, '', '同组存在未确认点位时不得向外传播 passable');
  });

  it('scores nearby stale reported issues highest for passerby quick confirmation', () => {
    const nowMs = Date.now();
    assert.equal(isPassabilityFresh(nowMs - 3600_000, nowMs), true);
    assert.equal(isPassabilityFresh(nowMs - 72 * 3600_000, nowMs), false);

    const urgent = scoreActionableIssue(
      {
        status: 'reported',
        severity: 3,
        createdAt: nowMs - 5 * 86400_000,
        reportedAt: nowMs - 4 * 86400_000,
        passAt: null,
        passStatus: '',
      },
      120,
      nowMs,
    );
    const alreadyChecked = scoreActionableIssue(
      {
        status: 'pending',
        severity: 1,
        createdAt: nowMs - 3600_000,
        passAt: nowMs - 600_000,
        passStatus: 'passable',
        passNearby: true,
      },
      3000,
      nowMs,
    );
    assert.ok(urgent.score > alreadyChecked.score, '附近且已反映多日未回看的问题应排在最前面');
    assert.equal(urgent.needsRecheck, true);
    assert.equal(urgent.daysSinceReported, 4);
    assert.equal(alreadyChecked.needsRecheck, false);

    const closed = scoreActionableIssue({ status: 'fixed', severity: 3, createdAt: nowMs }, 50, nowMs);
    assert.equal(closed.needsRecheck, false);
  });

  it('includes fresh passerby passability signal in route summary and blind voice speech', () => {
    const nowMs = Date.now();
    const route: WalkingRoute = {
      distanceMeters: 650,
      durationMinutes: 9,
      source: 'tencent',
      estimated: false,
      polyline: [
        { lat: 39.9, lng: 116.4 },
        { lat: 39.9058, lng: 116.4 },
      ],
    };
    const freshPassableCandidate: RouteCandidateIssue = {
      id: 'pass-1',
      lat: 39.902,
      lng: 116.4,
      address: '盲道口',
      city: '北京市',
      district: '东城区',
      category: '盲道被占用',
      severity: 2,
      title: '单车占压盲道',
      description: '单车占盲道',
      photo: '/uploads/issues/x.jpg',
      status: 'reported',
      confirmCount: 1,
      passStatus: 'passable',
      passAt: nowMs - 15 * 60_000,
      passBy: '路人甲',
      passNearby: true,
      createdAt: nowMs - 3 * 86400_000,
    };

    const report = analyzeRouteAccessibility(route, [freshPassableCandidate], 'blind', 50);
    assert.equal(report.rating, 'smooth', '沿途点位均有近期现场确认可通行且无阻碍时可评为绿色 smooth');
    assert.ok(report.summary.includes('现在可以走了'), `summary=${report.summary}`);
    assert.ok(report.speechText.includes('附近路人确认现在可以走了'), `speech=${report.speechText}`);

    // 超过 24 小时的旧通行确认不得软化告警
    const staleCandidate: RouteCandidateIssue = {
      ...freshPassableCandidate,
      id: 'pass-stale',
      passAt: nowMs - 30 * 3600_000,
    };
    const staleReport = analyzeRouteAccessibility(route, [staleCandidate], 'blind', 50);
    assert.equal(staleReport.rating, 'warning');
    assert.equal(staleReport.speechText.includes('确认现在可以走了'), false);

    // 远程未定位访客不得将高危(severity=3)或结构性物理破损降级为可通行
    const remoteGuestStructural: RouteCandidateIssue = {
      ...freshPassableCandidate,
      id: 'pass-remote-structural',
      category: '盲道断头或损坏',
      severity: 2,
      title: '盲道砖塌陷缺损',
      passNearby: false,
      passIsGuest: true,
    };
    const structuralReport = analyzeRouteAccessibility(route, [remoteGuestStructural], 'blind', 50);
    assert.equal(structuralReport.rating, 'warning', '远程未定位访客不得降级结构性破损告警');
    assert.equal(structuralReport.speechText.includes('确认现在可以走了'), false);
    assert.equal(structuralReport.obstacles[0].passStatus, '', '单点路线同样必须剥离不可信的远程访客 passable 标记');

    const remoteGuestSevere: RouteCandidateIssue = {
      ...freshPassableCandidate,
      id: 'pass-remote-severe',
      category: '盲道被占用',
      severity: 3,
      passNearby: false,
      passIsGuest: true,
    };
    const severeReport = analyzeRouteAccessibility(route, [remoteGuestSevere], 'blind', 50);
    assert.equal(severeReport.rating, 'warning', '远程未定位访客不得降级高危(severity=3)告警');
    assert.equal(severeReport.speechText.includes('确认现在可以走了'), false);
    assert.equal(severeReport.obstacles[0].passStatus, '', '高危单点路线必须剥离不可信的远程访客 passable 标记');
  });

  it('requires photo to reopen admin-resolved issue by non-owner, preserves priorAiVerifyNote, and avoids repeat points claims', () => {
    const noPhotoAdminReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: false,
      isAdmin: false,
      isOwner: false,
      isAiVerifiedFixed: false,
      isAdminResolved: true,
      roleLabel: '热心路人',
      note: '盲道施工围挡又重新围起来了',
      hasPhoto: false,
    });
    assert.equal(noPhotoAdminReopen.accepted, false, '非发布者无图重开管理员结案点位必须被拦截');

    const withPhotoAdminReopen = decideHandleAction({
      action: 'reopen',
      currentStatus: 'fixed',
      isGuest: false,
      isAdmin: false,
      isOwner: false,
      isAiVerifiedFixed: false,
      isAdminResolved: true,
      roleLabel: '热心路人',
      note: '盲道施工围挡又重新围起来了',
      hasPhoto: true,
    });
    assert.equal(withPhotoAdminReopen.accepted, true);

    const consensusWithPriorAi = decideRecheckOutcome({
      type: 'fixed',
      currentStatus: 'processing',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 1,
      priorAiVerifiedClaim: true,
      priorAiVerifyNote: '第一轮复查 AI 确认单车已清理',
      isFirstRewardForIssue: false,
      aiCompare: { accept: true, reason: '', sameScene: true, verdict: 'uncertain', confidence: 55, summary: '光线偏暗', privacyBoxes: [] },
    });
    assert.equal(consensusWithPriorAi.accepted, true);
    assert.equal(consensusWithPriorAi.markAiVerified, true);
    assert.equal(consensusWithPriorAi.aiVerifyNote, '第一轮复查 AI 确认单车已清理');
    assert.equal(consensusWithPriorAi.message.includes('+20'), false, '同点位非首次复查奖励不得虚报 +20 分');

    const repeatReported = decideRecheckOutcome({
      type: 'reported',
      currentStatus: 'pending',
      isGuest: false,
      isOwnerOrAdmin: false,
      priorFormalClaims: 0,
      isFirstRewardForIssue: false,
    });
    assert.equal(repeatReported.accepted, true);
    assert.equal(repeatReported.message.includes('+5'), false, '同点位重复反映不得虚报 +5 分');
  });
});


describe('AI generated text bounds', () => {
  it('caps AI reject reasons like every other parsed AI text field', () => {
    const long = 'x'.repeat(5000);
    assert.equal(parseAnalyzeResponse({ accept: false, reject_reason: long }).reject_reason.length, MAX_AI_REASON_CHARS);
    assert.equal(parseRecheckModerationResponse({ accept: false, reason: long }).reason.length, MAX_AI_REASON_CHARS);
    assert.equal(parseCompareResponse({ accept: false, reason: long }).reason.length, MAX_AI_REASON_CHARS);
  });

  it('falls back to the template when AI report/summary text is overlong', () => {
    const input = {
      category: '盲道被占用', title: '单车占道', description: '盲道被占用。', address: '测试路1号',
      department: '城管', channel: '12345', severity: 2, time: new Date(),
    };
    const overlong = `您好，我是市民【姓名】，联系电话【电话】。${'x'.repeat(5000)}`;
    const out = sanitizeAndAttachLegalClause(overlong, input);
    assert.ok(out.length <= MAX_AI_REPORT_CHARS);
    assert.ok(!out.includes('x'.repeat(100)));
    assert.equal(sanitizeCitySummary('x'.repeat(5000), '模板城市总结。'), '模板城市总结。');
    assert.equal(sanitizeCitySummary('正常城市总结。', '模板城市总结。'), '正常城市总结。');
    assert.ok(sanitizeCitySummary(undefined, 'y'.repeat(5000)).length <= MAX_AI_SUMMARY_CHARS);
  });

  it('bounds stored report and cached city summary even with overlong inputs', async () => {
    const long = 'x'.repeat(5000);
    const report = await generateReport({
      category: '盲道被占用', title: long, description: long, address: long,
      department: '城管', channel: '12345', severity: 2, time: new Date(),
    });
    assert.ok(report.length <= MAX_AI_REPORT_CHARS);
    assert.ok(report.includes('【姓名】'));
    const summary = await summarizeCity(long, { total: { n: 1 } });
    assert.ok(summary.length <= MAX_AI_SUMMARY_CHARS);
  });
});

describe('image pipeline resource limits', () => {
  it('rejects decompression-bomb images above the pixel limit before decoding', async () => {
    // 9000x9000 = 81MP > 64MP 上限，纯色 PNG 压缩后远小于 12MB 上传限制
    const bomb = await sharp({
      create: { width: 9000, height: 9000, channels: 3, background: { r: 200, g: 200, b: 200 } },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    assert.ok(bomb.length < 12 * 1024 * 1024);
    assert.ok(9000 * 9000 > MAX_INPUT_PIXELS);
    await assert.rejects(() => normalize(bomb), /pixel limit/i);
  });

  it('still normalizes ordinary phone-sized photos', async () => {
    const photo = await sharp({
      create: { width: 4000, height: 3000, channels: 3, background: { r: 120, g: 160, b: 90 } },
    })
      .jpeg()
      .toBuffer();
    const out = await normalize(photo);
    assert.equal(out.width, 1600);
    assert.equal(out.height, 1200);
  });

  it('caps AI privacy_boxes so pixelate fan-out stays bounded', () => {
    const boxes = Array.from({ length: 5000 }, () => ({ type: 'face', bbox: [0, 0, 10, 10] }));
    const parsed = parseAnalyzeResponse({ accept: true, privacy_boxes: boxes });
    assert.equal(parsed.privacy_boxes.length, MAX_PRIVACY_BOXES);
  });

  it('bounds manual mosaic regions by total area so full-frame duplicates cannot amplify pixelate', () => {
    // 数量上限 64 仍挡不住 64 个全画幅区域逐个全图解码+放大
    const full = Array.from({ length: 64 }, () => ({ x: 0, y: 0, w: 1, h: 1 }));
    assert.equal(parseManualRegions(JSON.stringify(full), 1600, 1600).length, 1);
    const nearFull = Array.from({ length: 50 }, (_, i) => ({ x: 0, y: 0, w: 1 - i * 0.001, h: 1 }));
    assert.equal(parseManualRegions(JSON.stringify(nearFull), 1600, 1600).length, 1);
    const dup = Array.from({ length: 50 }, () => ({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }));
    assert.equal(parseManualRegions(JSON.stringify(dup), 1600, 1600).length, 1);
  });

  it('keeps legitimate partitioned manual regions covering the whole frame', () => {
    const tiles = Array.from({ length: 64 }, (_, i) => ({
      x: (i % 8) / 8, y: Math.floor(i / 8) / 8, w: 0.125, h: 0.125,
    }));
    assert.equal(parseManualRegions(JSON.stringify(tiles), 1600, 1600).length, 64);
    const mixed = [
      { x: 0, y: 0, w: 0.95, h: 1 },
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { x: 0.96, y: 0, w: 0.04, h: 0.5 },
    ];
    assert.equal(parseManualRegions(JSON.stringify(mixed), 1600, 1600).length, 2);
  });
});
