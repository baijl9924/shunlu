import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';

process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';
const { db } = await import('./db.js');
assert.ok(db.memory);
const { issueRoutes } = await import('./routes/issues.js');
const { reportRoutes } = await import('./routes/report.js');

db.exec("INSERT INTO users (id,token,nickname,created_at) VALUES ('u','test-one','Civic阿明',1),('v','test-two','访客',1)");
beforeEach(() => db.exec('DELETE FROM issues; DELETE FROM report_cache;'));

const insert = db.prepare(`
  INSERT INTO issues(id,user_id,lat,lng,title,city,district,category,description,photo,hidden,created_at,updated_at)
  VALUES (@id,'u',@lat,116.4,@id,@city,@district,@category,'现场描述','fixture.jpg',@hidden,@ts,@ts)`);
function add(id: string, opts: Partial<{
  lat: number; city: string; district: string; category: string; ts: number; hidden: number;
}> = {}) {
  insert.run({ id, lat: 40.2, city: '北京市', district: '朝阳区', category: '盲道被占用', ts: 20, hidden: 0, ...opts });
}

async function browse(query: string) {
  const res = await issueRoutes.request('/api/issues?paged=1&' + query);
  assert.equal(res.status, 200);
  return await res.json() as { items: { id: string }[]; nextOffset: number | null; total: number };
}

async function report(query = '') {
  const res = await reportRoutes.request('/api/report?' + query);
  assert.equal(res.status, 200);
  return await res.json() as {
    scope: string; total: Record<string, number>; summary: string;
    byDistrict: { city: string; district: string; n: number }[];
    districtOptions: { district: string; n: number }[];
  };
}

it('searches and ranks before pagination even for records older than the first thousand', async () => {
  db.transaction(() => {
    for (let i = 0; i < 1001; i++) add('其他' + i);
  })();
  add('旧记录', { lat: 39.9001, category: '坡道过陡', ts: 1 });
  add('隐藏旧记录', { hidden: 1, lat: 39.9 });
  const nearest = await browse('limit=1&sort=nearest&lat=39.9&lng=116.4');
  assert.equal(nearest.total, 1002);
  assert.deepEqual(nearest.items.map(i => i.id), ['旧记录']);
  assert.equal(nearest.nextOffset, 1);
  const match = await browse('q=旧记录&category=坡道过陡');
  assert.deepEqual(match.items.map(i => i.id), ['旧记录']);
  assert.equal(match.nextOffset, null);
});

it('counts every visible city and centers on its newest public record', async () => {
  db.transaction(() => {
    for (let i = 0; i < 1001; i++) add('北京' + i);
  })();
  add('旧记录', { city: '长春市', ts: 1 });
  add('北京新记录', { lat: 39.9, ts: 21 });
  add('不公开', { hidden: 1, ts: 22 });
  add('未定位', { city: '' });
  const res = await issueRoutes.request('/api/issues/cities');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { city: '北京市', count: 1002, lat: 39.9, lng: 116.4 },
    { city: '长春市', count: 1, lat: 40.2, lng: 116.4 },
  ]);
});

it('preserves the array response and handles literal search characters, nickname and ties', async () => {
  add('a%_');
  add('B');
  add('c');
  const legacy = await (await issueRoutes.request('/api/issues?limit=1')).json() as unknown[];
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 1);
  assert.equal((await browse('q=%25_')).total, 1);
  assert.equal((await browse('q=civic')).total, 3);
  const first = await browse('limit=2');
  const next = await browse('limit=2&offset=' + first.nextOffset);
  assert.equal(new Set([...first.items, ...next.items].map(i => i.id)).size, 3);
  assert.equal(next.nextOffset, null);
});

it('rejects invalid pagination and missing or blank coordinates for distance sorting', async () => {
  for (const q of ['limit=0', 'offset=-1', 'offset=1.5', 'sort=nearest', 'sort=nearest&lat=&lng=116.4']) {
    assert.equal((await issueRoutes.request('/api/issues?paged=1&' + q)).status, 400, q);
  }
});

it('distinguishes a missing coordinate from a real point on the equator', async () => {
  for (const lat of ['', '%20']) {
    const res = await issueRoutes.request('/api/issues/nearby?lat=' + lat + '&lng=116.4');
    assert.equal(res.status, 400);
  }
  assert.equal((await issueRoutes.request('/api/issues/nearby?lat=0&lng=116.4')).status, 200);
});

it('does not rank tasks by a fictitious location when an optional coordinate is blank', async () => {
  add('待处理');
  const res = await issueRoutes.request('/api/issues/actionable?lat=%20&lng=116.4');
  const data = await res.json() as { items: { distanceMeters: number | null }[] };
  assert.equal(data.items[0].distanceMeters, null);
});

it('keeps same-named districts from different cities separate in the national report', async () => {
  add('长春记录', { city: '长春市' });
  add('北京记录');
  add('已隐藏', { hidden: 1 });
  const data = await report();
  assert.deepEqual(data.byDistrict.map(d => [d.city, d.district, d.n]).sort(), [
    ['北京市', '朝阳区', 1], ['长春市', '朝阳区', 1],
  ]);
  assert.equal((await report('city=长春市&district=朝阳区')).total.n, 1);
});

it('keeps sibling districts selectable without changing the selected district totals', async () => {
  add('东城', { district: '东城区' });
  add('朝阳');
  add('其他城市', { city: '长春市' });
  const data = await report('city=北京市&district=东城区');
  assert.equal(data.total.n, 1);
  assert.equal(data.byDistrict.length, 1);
  assert.deepEqual(data.districtOptions.map(d => d.district).sort(), ['东城区', '朝阳区']);
});

it('returns numeric zeroes for empty report totals', async () => {
  assert.deepEqual((await report()).total, { n: 0, fixed: 0, reported: 0, processing: 0, severe: 0, users: 0 });
});

it('reuses unchanged reports but invalidates the summary when confirmations change', async () => {
  add('反馈');
  await report();
  db.exec("UPDATE report_cache SET summary = '旧摘要'");
  assert.equal((await report()).summary, '旧摘要');
  db.exec("INSERT INTO confirmations(issue_id,user_id,created_at) VALUES ('反馈','v',100)");
  assert.notEqual((await report()).summary, '旧摘要');
});

it('rate-limits formal-user confirmations so one account cannot sweep the whole board for points', async () => {
  const { createSession } = await import('./lib/session.js');
  const token = createSession('v');
  db.transaction(() => {
    for (let i = 0; i < 61; i++) add('待确认' + i);
  })();
  const confirm = (id: string) => issueRoutes.request(`/api/issues/${encodeURIComponent(id)}/confirm`, {
    method: 'POST',
    headers: { 'x-user-token': token },
  });
  for (let i = 0; i < 60; i++) assert.equal((await confirm('待确认' + i)).status, 200);
  assert.equal((await confirm('待确认60')).status, 429);
  const n = db.prepare("SELECT COUNT(*) AS n FROM confirmations WHERE user_id = 'v'").get() as { n: number };
  assert.equal(n.n, 60);
});
