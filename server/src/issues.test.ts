import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import sharp from 'sharp';
import { recomputeRouteForProfile } from '../../shared/route.js';
import { analyzeRouteAccessibility, type WalkingRoute } from './lib/spatial.js';

// 必须在加载 db 及预编译语句之前选择隔离库，绝不读写开发库。
process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';
const { db } = await import('./db.js');
assert.ok(db.memory);
const { findNearbyDuplicates, queryActionableIssues, queryRouteCandidates } = await import('./lib/issues.js');
const { createSession } = await import('./lib/session.js');
const { prepareCompareUpdatePhoto } = await import('./lib/media.js');
const { createIssueActionRoutes } = await import('./routes/issueActions.js');

const now = Date.now();
const day = 86_400_000;
const pos = { lat: 39.9, lng: 116.4 };
const route: WalkingRoute = {
  distanceMeters: 1100, durationMinutes: 15, estimated: false, source: 'tencent',
  polyline: [pos, { ...pos, lat: 39.91 }],
};

db.exec("INSERT INTO users (id, token, nickname, created_at) VALUES ('tester', 'fixture', '测试市民', 1)");
db.exec("INSERT INTO users (id, token, nickname, is_guest, created_at) VALUES ('visitor', 'guest', '测试访客', 1, 1)");
beforeEach(() => { db.exec('DELETE FROM issues'); });

const insert = db.prepare(`
  INSERT INTO issues (id, user_id, lat, lng, city, category, title, description, photo, status,
                      pass_status, pass_at, hidden, created_at, updated_at)
  VALUES (@id, 'tester', @lat, @lng, @city, @category, @id, '', 'test.jpg', @status,
          @pass, @at, @hidden, @created, @created)`);

function issue(id: string, fields: Partial<{
  lat: number; lng: number; city: string; category: string; status: string; pass: string;
  at: number; hidden: number; created: number;
}> = {}) {
  insert.run({ id, ...pos, city: '北京', category: '盲道被占用', status: 'pending', pass: '',
    at: null, hidden: 0, created: now, ...fields });
}

function checkRoute(estimated = false) {
  return analyzeRouteAccessibility(
    estimated ? { ...route, estimated, source: 'straight' } : route,
    queryRouteCandidates(route.polyline, 70), 'blind', 55,
  );
}

it('keeps a fresh recurrence visible on the route without reopening a closed ticket', () => {
  issue('单车又挡路了', { status: 'fixed', pass: 'blocked', at: now - 60_000 });
  issue('过期提醒', { status: 'fixed', pass: 'blocked', at: now - day - 1000 });
  issue('已经通行', { status: 'fixed', pass: 'passable', at: now });
  issue('已隐藏', { status: 'fixed', pass: 'blocked', at: now, hidden: 1 });
  const report = checkRoute();
  assert.equal(report.rawReportCount, 1);
  assert.equal(report.obstacles[0].status, 'fixed');
  assert.doesNotMatch(report.obstacles[0].focusReason, /未整改/);
  assert.equal(report.rating, 'warning');
  assert.match(report.summary, /还挡着/);
  assert.match(report.speechText, /还挡着/);
  assert.doesNotMatch(report.summary, /未整改路障/);
  assert.equal(queryActionableIssues({}).counts.fixed, 3);
  const afterExpiry = recomputeRouteForProfile(report, 'wheelchair', now + day);
  assert.equal(afterExpiry.totalCount, 0);
  assert.equal(afterExpiry.rawReportCount, 0);
});

it('speaks active obstacles before a priority obstacle reported clear', () => {
  issue('单车已移走', { pass: 'passable', at: now });
  db.exec("UPDATE issues SET pass_nearby = 1 WHERE id = '单车已移走'");
  issue('电梯停用', { category: '无障碍电梯故障', lat: 39.905, pass: 'blocked', at: now });
  const report = checkRoute();
  assert.match(report.summary, /电梯停用/);
  assert.match(report.speechText, /电梯停用.*还挡着/);
  assert.ok(report.speechText.indexOf('电梯停用') < report.speechText.indexOf('单车已移走'));
});

it('keeps structural damage in quick checks after an unlocated guest reports a clear path', () => {
  issue('坡道损坏', { category: '缺少坡道或坡道损坏', pass: 'passable', at: now });
  db.exec("UPDATE issues SET pass_user_id = 'visitor'");
  assert.equal(queryActionableIssues({ nowMs: now }).counts.needConfirm, 1);
  assert.doesNotMatch(checkRoute().speechText, /现在可以走了/);
  db.exec('UPDATE issues SET pass_nearby = 1');
  assert.equal(queryActionableIssues({ nowMs: now }).counts.needConfirm, 0);
  assert.match(checkRoute().speechText, /现在可以走了/);
});

it('warns about a straight-line estimate even with no reports', () => {
  const report = checkRoute(true);
  assert.equal(report.rating, 'unknown');
  assert.match(report.summary, /直线估算/);
  assert.match(report.speechText, /直线估算/);
  assert.doesNotMatch(report.speechText, /可以顺路出行/);
  issue('盲道受阻');
  assert.equal(checkRoute(true).rating, 'warning');
  assert.match(checkRoute(true).speechText, /直线估算/);
});

it('uses the same alerts on the server and after switching mobility profiles', () => {
  issue('坡道受阻', { category: '坡道过陡', pass: 'blocked', at: now });
  issue('盲道待复查');
  const candidates = queryRouteCandidates(route.polyline, 70, now);
  const base = analyzeRouteAccessibility(route, candidates, 'all', 55, now);
  for (const profile of ['blind', 'wheelchair', 'stroller', 'all'] as const) {
    const server = analyzeRouteAccessibility(route, candidates, profile, 55, now);
    const client = recomputeRouteForProfile(base, profile, now);
    assert.deepEqual(client, server);
  }
});

it('expires a merged passable signal with the earliest contributing confirmation', () => {
  issue('较早确认', { pass: 'passable', at: now - day + 60_000 });
  issue('刚刚确认', { pass: 'passable', at: now });
  db.exec('UPDATE issues SET pass_nearby = 1');
  const base = checkRoute();
  assert.equal(base.rating, 'smooth');
  assert.equal(base.obstacles[0].reportCount, 2);
  const later = recomputeRouteForProfile(base, 'blind', now + 120_000);
  assert.equal(later.rating, 'warning');
  assert.doesNotMatch(later.speechText, /现在可以走了/);
});

it('does not lose an active issue at the same location when a recurrence expires', () => {
  issue('再次受阻', { status: 'fixed', pass: 'blocked', at: now - 60_000 });
  issue('待处理');
  const later = recomputeRouteForProfile(checkRoute(), 'blind', now + day);
  assert.deepEqual(later.obstacles.map(o => o.id), ['待处理']);
});

it('does not lose a hazard behind 400 points inside the box but outside the corridor', () => {
  for (let i = 0; i < 410; i++) issue('outside' + i, { lng: 116.40078, created: now + i });
  issue('盲道受阻', { lat: 39.905, created: now - day });
  assert.deepEqual(checkRoute().obstacles.map(o => o.id), ['盲道受阻']);
});

it('finds an older matching duplicate among more than 60 nearby reports', () => {
  issue('同一处', { created: now - day });
  for (let i = 0; i < 61; i++) issue('other' + i, { category: '台阶没有扶手', lat: 39.9003 });
  const matches = findNearbyDuplicates({ ...pos, category: '盲道被占用', limit: 1 });
  assert.equal(matches[0].id, '同一处');
});

it('includes a duplicate 49.99 metres away while excluding a point just outside 50 metres', () => {
  const degrees = 180 / (Math.PI * 6371000);
  issue('内', { lat: pos.lat + 49.99 * degrees });
  issue('外', { lat: pos.lat + 50.01 * degrees });
  assert.deepEqual(findNearbyDuplicates(pos).map(i => i.id), ['内']);
});

it('counts and ranks every eligible task before limiting details, including city and status filters', () => {
  for (let i = 0; i < 1001; i++) issue('远处' + i, { created: now - day, lat: 40.1 });
  issue('最近', { status: 'processing' });
  issue('其他城市', { city: '天津' });
  issue('已隐藏', { hidden: 1 });
  const result = queryActionableIssues({ ...pos, city: '北京', status: 'processing', limit: 1, nowMs: now });
  assert.equal(result.counts.needConfirm, 1002);
  assert.equal(result.counts.processing, 1);
  assert.equal(result.needConfirm[0].id, '最近');
  assert.deepEqual(result.items.map(i => i.id), ['最近']);
  assert.equal(result.items[0].distanceMeters, 0);
});

it('fills the requested page with resolved tickets when there are fewer active items', () => {
  for (let i = 0; i < 65; i++) issue('完成' + i, { status: 'fixed', created: now + i });
  const result = queryActionableIssues({ limit: 60 });
  assert.equal(result.items.length, 60);
  assert.equal(result.items[0].id, '完成64');
  assert.equal(result.counts.needConfirm, 0);
});

it('paginates across active and resolved tasks without skips, even with tied timestamps', () => {
  for (let i = 0; i < 4; i++) issue('待处理' + i);
  for (let i = 0; i < 6; i++) issue('完成' + i, { status: 'fixed' });
  for (const status of ['', 'pending', 'fixed', 'need_confirm'] as const) {
    const all = queryActionableIssues({ status, nowMs: now }).items;
    const ids: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = queryActionableIssues({ status, nowMs: now, offset, limit: 3 });
      assert.ok(page.items.length <= 3);
      assert.ok(page.nextOffset === null || page.nextOffset > offset);
      ids.push(...page.items.map(i => i.id));
      offset = page.nextOffset;
    }
    assert.deepEqual(ids, all.map(i => i.id));
    assert.equal(new Set(ids).size, all.length);
  }
});

it('rejects a fixed-photo submission that started before a recurrence reopened the ticket', async () => {
  db.exec('DELETE FROM updates');
  issue('复发竞态点位', { status: 'pending' });
  const token = createSession('tester');
  const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888888' } })
    .jpeg({ quality: 85 })
    .toBuffer();

  // 用显式 Promise 屏障把并发重开确定性卡在 AI 对比在途窗口内，避免依赖固定 sleep 时长导致偶发抖动。
  let enteredCompare!: () => void;
  const compareEntered = new Promise<void>((resolve) => {
    enteredCompare = resolve;
  });
  let releaseCompare!: () => void;
  const compareGate = new Promise<void>((resolve) => {
    releaseCompare = resolve;
  });
  const testRoutes = createIssueActionRoutes({
    prepareCompareUpdatePhoto: async (raw, iss, opts) => {
      enteredCompare();
      await compareGate;
      return prepareCompareUpdatePhoto(raw, iss, opts);
    },
  });

  const fd = new FormData();
  fd.append('type', 'fixed');
  fd.append('photo', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'fixed.jpg');

  const pending = testRoutes.request('/api/issues/复发竞态点位/updates', {
    method: 'POST',
    headers: { 'x-user-token': token },
    body: fd,
  });
  await compareEntered;
  // 凭证在途期间：该点位先被他人结案、又因障碍复发被重新开启，进入新一轮处置周期。
  db.prepare(
    "INSERT INTO updates (id, issue_id, user_id, type, note, created_at) VALUES ('reopen-race', '复发竞态点位', 'tester', 'reopened', '障碍复发', ?)",
  ).run(Date.now());
  db.prepare("UPDATE issues SET status = 'processing' WHERE id = '复发竞态点位'").run();
  releaseCompare();

  const res = await pending;
  assert.equal(res.status, 409, 'stale fixed evidence from the previous cycle must not close the reopened ticket');
  const row = db.prepare("SELECT status FROM issues WHERE id = '复发竞态点位'").get() as { status: string };
  assert.equal(row.status, 'processing');
  const stale = db
    .prepare("SELECT COUNT(*) AS n FROM updates WHERE issue_id = '复发竞态点位' AND type IN ('fixed', 'fixed_claim')")
    .get() as { n: number };
  assert.equal(stale.n, 0);
});
