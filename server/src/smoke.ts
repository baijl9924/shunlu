// 安全、权限与核心流程全链路测试：npm run smoke -w server（默认连本地服务；设 SMOKE_IN_PROCESS=1 自动启动内存测试实例）
import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';

let BASE = process.env.BASE || 'http://localhost:8787';
let token = '';

async function rawCall(path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (token) headers['x-user-token'] = token;
  let body = init.body;
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  const res = await fetch(BASE + path, { ...init, headers, body });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : null;
  return { status: res.status, data };
}

async function ok(path: string, init: RequestInit & { json?: unknown } = {}) {
  const r = await rawCall(path, init);
  if (r.status >= 400) throw new Error(`${path} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

/** 生成 1200x900 具独立 64-bit 感知指纹（dHash 汉明距离 ~32 > 6）的合成场景图，避免不同测试点位误命中重复网图复核 */
async function makeSceneImg(seed: number) {
  const gw = 9;
  const gh = 8;
  const raw = Buffer.alloc(gw * gh * 3);
  let x = (BigInt(seed) * 0x9e3779b97f4a7c15n) ^ 0xbf58476d1ce4e5b9n;
  for (let i = 0; i < gw * gh; i++) {
    x ^= x >> 12n;
    x ^= x << 25n;
    x ^= x >> 27n;
    const v = Number(((x * 0x2545f4914f6cdd1dn) >> 56n) & 0xffn);
    const lum = 60 + Math.round((v / 255) * 150);
    raw[i * 3] = lum;
    raw[i * 3 + 1] = Math.max(30, lum - 15);
    raw[i * 3 + 2] = Math.max(20, lum - 30);
  }
  return sharp(raw, { raw: { width: gw, height: gh, channels: 3 } })
    .resize(1200, 900, { fit: 'fill', kernel: 'nearest' })
    .jpeg({ quality: 90 })
    .toBuffer();
}

const form = (fields: Record<string, string | Blob>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

async function runSmoke() {
  let ephemeralServer: Server | null = null;
  let ephemeralCleanup: (() => void) | null = null;
  try {
    if (process.env.SMOKE_IN_PROCESS === '1') {
      process.env.SHUNLU_TEST_IN_MEMORY = '1';
      process.env.DASHSCOPE_API_KEY = '';
      process.env.SMOKE_ADMIN_PASSWORD ||= 'smoke-strong-admin-pwd-2026';
      process.env.ADMIN_PASSWORD ||= process.env.SMOKE_ADMIN_PASSWORD;
      const { createApp, runMaintenanceCleanup } = await import('./app.js');
      const app = createApp();
      ephemeralCleanup = () => runMaintenanceCleanup(Date.now() + 9 * 86400_000);
      ephemeralServer = await new Promise<Server>((resolve) => {
        let srv: Server;
        srv = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => {
          BASE = `http://127.0.0.1:${(info as AddressInfo).port}`;
          queueMicrotask(() => resolve(srv));
        }) as unknown as Server;
      });
    }

    const img = await makeSceneImg(1);

const tag = String(Date.now()).slice(-5);
const nameA = `Alice_${tag}`;
const nameB = `Bob_${tag}`;
const nameC = `Carol_${tag}`;

// 1. 注册 + 重名拦截（含大小写不敏感与系统保留名称拦截）
const reservedReg = await rawCall('/api/auth/register', { method: 'POST', json: { nickname: '顺路管理员', password: 'pass1234' } });
assert.equal(reservedReg.status, 400, '系统保留名称不得被普通用户注册');
const uA = await ok('/api/auth/register', { method: 'POST', json: { nickname: nameA, password: 'pass1234' } });
const dup = await rawCall('/api/auth/register', { method: 'POST', json: { nickname: nameA.toLowerCase(), password: 'pass9999' } });
assert.equal(dup.status, 409, '重名注册必须返回 409');

// 2. 登录密码校验
const badLogin = await rawCall('/api/auth/login', { method: 'POST', json: { nickname: nameA, password: 'wrong' } });
assert.equal(badLogin.status, 401, '错误密码必须返回 401');
const goodLogin = await ok('/api/auth/login', { method: 'POST', json: { nickname: nameA, password: 'pass1234' } });
token = goodLogin.token;

// 3. 私有草稿隔离校验
const a = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([img], { type: 'image/jpeg' }) }) });
assert.equal(a.aiMock, (await ok('/api/config')).aiMock, '草稿必须标明是否使用模拟识别');
const ownPhoto = await rawCall(a.photo);
assert.equal(ownPhoto.status, 200, '本人可查看私有草稿图');
const uB = await ok('/api/auth/register', { method: 'POST', json: { nickname: nameB, password: 'pass1234' } });
token = uB.token;
const otherPhoto = await rawCall(a.photo);
assert.equal(otherPhoto.status, 403, '他人不得查看私有草稿图');

// 4. 改昵称重名拦截
const dupRename = await rawCall('/api/me', { method: 'PATCH', json: { nickname: nameA } });
assert.equal(dupRename.status, 409, '改名不能冒用他人昵称');

// 5. 提交问题 + 防绕过审核校验（附带伪造 image 不得替换审核原图，且 manualRegions 服务端叠加生效）+ 所有权删除校验
token = uA.token;
const missingLat = await rawCall('/api/issues', {
  method: 'POST',
  body: form({ draftId: a.draftId, lat: ' ', lng: '116.3975', city: '北京市' }),
});
assert.equal(missingLat.status, 400, '缺少坐标时不得发布或消耗草稿');
const spoofImg = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
const created = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: a.draftId,
    lat: '39.9087',
    lng: '116.3975',
    address: '北京市东城区测试路 1 号',
    city: '北京市',
    district: '东城区',
    image: new Blob([spoofImg], { type: 'image/jpeg' }),
    manualRegions: JSON.stringify([{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }]),
  }),
});
const createdDetail = await ok(`/api/issues/${created.id}`);
const savedPhotoRes = await fetch(BASE + createdDetail.photo);
assert.equal(savedPhotoRes.status, 200, '已发布照片应可访问');
const savedMeta = await sharp(Buffer.from(await savedPhotoRes.arrayBuffer())).metadata();
assert.equal(savedMeta.width, 1200, '前端附带的伪造 image 不得替换服务端审核原图');
assert.equal(savedMeta.height, 900, '服务端手动叠加马赛克后应保持原图尺寸');

// 5.1 编辑问题应同步重生成反映文本
const patched = await ok(`/api/issues/${created.id}`, {
  method: 'PATCH',
  json: { title: '编辑后盲道破损标题', description: '编辑后详细现场说明', severity: 3 },
});
assert.ok(String(patched.reportText || '').includes('编辑后盲道破损标题'), '编辑问题后必须同步更新反映文本');

token = uB.token;
const stealDel = await rawCall(`/api/issues/${created.id}`, { method: 'DELETE' });
assert.equal(stealDel.status, 403, '他人不得删除问题点');

// 6. 防恶意标已整改：第 1 位路人仅记录待二次确认，第 2 位市民确认后才变 fixed；24h 内禁止重复刷复查
const claim1 = await ok(`/api/issues/${created.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
assert.notEqual(claim1.status, 'fixed', '单名非发布者不能直接把状态置为 fixed');
const spam = await rawCall(`/api/issues/${created.id}/updates`, {
  method: 'POST',
  body: form({ type: 'recheck', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
assert.equal(spam.status, 429, '24h 内同一用户不能重复刷复查');

const uC = await ok('/api/auth/register', { method: 'POST', json: { nickname: nameC, password: 'pass1234' } });
token = uC.token;
const claim2 = await ok(`/api/issues/${created.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
assert.equal(claim2.status, 'fixed', '满 2 位市民确认后应正式变为 fixed');
const meCBeforeDel = await ok('/api/me');
assert.equal(meCBeforeDel.stats.points, 20, '复查确认应获得 20 积分');

// 7. 原发布者有权删除自己的问题点；删除后该问题上的复查积分应同步剔除
token = uA.token;
await ok(`/api/issues/${created.id}`, { method: 'DELETE' });
const gone = await rawCall(`/api/issues/${created.id}`);
assert.equal(gone.status, 404, '删除后应不可见');
token = uC.token;
const meCAfterDel = await ok('/api/me');
assert.equal(meCAfterDel.stats.points, 0, '已下架/删除问题上的复查积分不得保留');

// 7.1 弱默认密码 change-me 不得登录管理后台
const weakAdmin = await rawCall('/api/admin/login', { method: 'POST', json: { password: 'change-me' } });
assert.notEqual(weakAdmin.status, 200, '默认密码 change-me 不得允许登录管理后台');

// 8. 游客分层权限全链路测试
token = '';
const guest = await ok('/api/auth/guest', { method: 'POST' });
assert.equal(guest.isGuest, true, '游客创建必须标记 isGuest = true');
token = guest.token;
const guestAgain = await ok('/api/auth/guest', { method: 'POST' });
assert.equal(guestAgain.id, guest.id, '携带已有 token 再次请求游客登录应幂等复用');

// 8.1 示例图试玩：可识别 + 预览 12345 文本，但禁止写入公共地图
const demoRes = await ok('/api/analyze', {
  method: 'POST',
  body: form({ image: new Blob([img], { type: 'image/jpeg' }), demo: '1' }),
});
assert.equal(demoRes.isDemo, true, '示例图草稿应返回 isDemo = true');
const previewRes = await ok(`/api/drafts/${demoRes.draftId}/preview-report`, {
  method: 'POST',
  json: { title: '示例盲道被占', address: '示例路段' },
});
assert.ok(previewRes.reportText.includes('【姓名】'), '示例图应能正常预览生成 12345 反映文本');
const demoPublish = await rawCall('/api/issues', {
  method: 'POST',
  body: form({ draftId: demoRes.draftId, lat: '39.9087', lng: '116.3975', address: '示例路段', city: '北京市', district: '东城区' }),
});
assert.equal(demoPublish.status, 400, '示例图试玩草稿不得写入公共地图');

// 8.2 游客每日限发 3 条真实标记，第 4 条触发 429；且游客不计入排行榜
const guestIssueIds: string[] = [];
for (let i = 0; i < 3; i++) {
  const gImg = await makeSceneImg(10 + i);
  const ga = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([gImg], { type: 'image/jpeg' }) }) });
  const gi = await ok('/api/issues', {
    method: 'POST',
    body: form({ draftId: ga.draftId, lat: '39.9087', lng: '116.3975', address: `访客测试路 ${i + 1} 号`, city: '北京市', district: '东城区' }),
  });
  guestIssueIds.push(gi.id);
}
const gImg4 = await makeSceneImg(14);
const ga4 = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([gImg4], { type: 'image/jpeg' }) }) });
const gi4 = await rawCall('/api/issues', {
  method: 'POST',
  body: form({ draftId: ga4.draftId, lat: '39.9087', lng: '116.3975', address: '访客测试路 4 号', city: '北京市', district: '东城区' }),
});
assert.equal(gi4.status, 429, '访客每日最多只能发布 3 条真实标记');

// 8.3 访客每小时最多 5 次 AI 识别（上面已用 1 次 demo + 4 次真实 = 5 次），第 6 次必须 429
const ga6 = await rawCall('/api/analyze', { method: 'POST', body: form({ image: new Blob([img], { type: 'image/jpeg' }) }) });
assert.equal(ga6.status, 429, '访客每小时最多只能体验 5 次 AI 识别');

// 8.4 访客不计入体检官排行榜
const lbBefore = await ok('/api/leaderboard');
assert.equal(
  lbBefore.users.some((u: any) => u.id === guest.id),
  false,
  '访客不得出现在体检官排行榜中',
);

// 8.5 访客可点「我也遇到」与提交复查，但不计入「2 人自动结案」权重
token = uA.token;
const targetImg = await makeSceneImg(20);
const a2 = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([targetImg], { type: 'image/jpeg' }) }) });
const targetIssue = await ok('/api/issues', {
  method: 'POST',
  body: form({ draftId: a2.draftId, lat: '39.9087', lng: '116.3975', address: '北京市东城区复查测试路', city: '北京市', district: '东城区' }),
});
token = uB.token;
await ok(`/api/issues/${targetIssue.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([targetImg], { type: 'image/jpeg' }) }),
});
token = guest.token;
await ok(`/api/issues/${targetIssue.id}/confirm`, { method: 'POST' });
const guestFixed = await ok(`/api/issues/${targetIssue.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([targetImg], { type: 'image/jpeg' }) }),
});
assert.notEqual(guestFixed.status, 'fixed', '访客复查不得触发自动结案变为 fixed');

// 8.6 访客一键转正：继承全部积分与标记并立即上榜
const upgradedName = `GuestUp_${tag}`;
const up = await ok('/api/auth/upgrade', { method: 'POST', json: { nickname: upgradedName, password: 'pass1234' } });
assert.equal(up.isGuest, false, '转正后应为正式账号');
const lbAfter = await ok('/api/leaderboard');
assert.equal(
  lbAfter.users.some((u: any) => u.id === guest.id && u.nickname === upgradedName),
  true,
  '访客转正后应继承积分并出现在排行榜中',
);

// 清理第 8 节创建的记录
token = up.token || guest.token;
for (const gid of guestIssueIds) await ok(`/api/issues/${gid}`, { method: 'DELETE' });
token = uA.token;
await ok(`/api/issues/${targetIssue.id}`, { method: 'DELETE' });

// 9. 50 米内同位置防重复检测 + 废弃草稿清理
token = uA.token;
const dupSceneImg = await makeSceneImg(30);
const dupDraftA = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([dupSceneImg], { type: 'image/jpeg' }) }) });
const dupIssue = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: dupDraftA.draftId,
    lat: '39.9200',
    lng: '116.4100',
    address: '北京市朝阳区校门口盲道',
    city: '北京市',
    district: '朝阳区',
    category: '盲道被占用',
    title: '校门口单车占压盲道',
  }),
});
token = uB.token;
const nearbyHit = await ok('/api/issues/nearby?lat=39.92015&lng=116.4101&radius=50&category=%E7%9B%B2%E9%81%93%E8%A2%AB%E5%8D%A0%E7%94%A8');
assert.ok(nearbyHit.items.some((x: any) => x.id === dupIssue.id && x.sameCategory === true && x.distanceMeters <= 50), '50 米内必须检测到已有同类路障');
const nearbyMiss = await ok('/api/issues/nearby?lat=39.9250&lng=116.4100&radius=50');
assert.equal(nearbyMiss.items.some((x: any) => x.id === dupIssue.id), false, '超出 50 米不得误报为重复');
const unusedDraft = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([img], { type: 'image/jpeg' }) }) });
await ok(`/api/drafts/${unusedDraft.draftId}`, { method: 'DELETE' });
const goneDraft = await rawCall(unusedDraft.photo);
assert.equal(goneDraft.status, 404, '删除未使用草稿后草稿图应返回 404');

// 10. AI 前后对比验真：上传清理后的新场景图，正式市民触发「AI 核验已整改」徽章
const cleanImg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#1e3a5f' } }).jpeg().toBuffer();
const verifiedRes = await ok(`/api/issues/${dupIssue.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([cleanImg], { type: 'image/jpeg' }) }),
});
assert.equal(verifiedRes.status, 'fixed', 'AI 前后对比高置信度通过后应直接标为已整改');
assert.equal(verifiedRes.aiVerifiedFixed, true, '必须返回 aiVerifiedFixed = true');
const verifiedDetail = await ok(`/api/issues/${dupIssue.id}`);
assert.equal(verifiedDetail.aiVerifiedFixed, true, '详情接口必须返回 AI 核验已整改状态');
assert.ok(String(verifiedDetail.aiVerifyNote || '').length > 0, '详情接口应包含 AI 对比结论');
const nearbyAfterFixed = await ok('/api/issues/nearby?lat=39.92015&lng=116.4101&radius=50');
assert.equal(nearbyAfterFixed.items.some((x: any) => x.id === dupIssue.id), false, '已整改点位不得再触发防重复提醒');

// 11. 出门前查「这一路顺不顺」：先获取真实步行路线，再在沿途 30%/70% 处放置两类路障进行端到端排查验证
const baseRoute = await ok('/api/route/check', {
  method: 'POST',
  json: {
    from: { lat: 39.9300, lng: 116.4200 },
    to: { lat: 39.9390, lng: 116.4200 },
    profile: 'all',
  },
});
assert.ok(Array.isArray(baseRoute.polyline) && baseRoute.polyline.length >= 2, '应返回步行路线折线');
assert.ok(baseRoute.distanceMeters >= 500, '路线距离应合理');
const pt1 = baseRoute.polyline[Math.floor(baseRoute.polyline.length * 0.3)] || baseRoute.polyline[0];
const pt2 = baseRoute.polyline[Math.floor(baseRoute.polyline.length * 0.7)] || baseRoute.polyline[baseRoute.polyline.length - 1];

token = uA.token;
const rImg1 = await makeSceneImg(41);
const rDraft1 = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([rImg1], { type: 'image/jpeg' }) }) });
const rIssue1 = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: rDraft1.draftId,
    lat: String(pt1.lat),
    lng: String(pt1.lng),
    address: '路线测试路前段',
    city: '北京市',
    district: '朝阳区',
    category: '盲道被占用',
    title: '盲道被共享单车占压',
  }),
});
const rImg2 = await makeSceneImg(42);
const rDraft2 = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([rImg2], { type: 'image/jpeg' }) }) });
const rIssue2 = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: rDraft2.draftId,
    lat: String(pt2.lat),
    lng: String(pt2.lng),
    address: '路线测试路后段',
    city: '北京市',
    district: '朝阳区',
    category: '缺少坡道或坡道损坏',
    title: '路口缺少无障碍坡道',
  }),
});

const routeBlind = await ok('/api/route/check', {
  method: 'POST',
  json: {
    from: { lat: 39.9300, lng: 116.4200 },
    to: { lat: 39.9390, lng: 116.4200 },
    profile: 'blind',
    bufferMeters: 55,
  },
});
assert.ok(routeBlind.obstacles.some((o: any) => o.id === rIssue1.id && o.priority === 'critical'), '视障模式下盲道被占应标为重点提醒');
assert.ok(routeBlind.obstacles.some((o: any) => o.id === rIssue2.id && o.priority === 'normal'), '视障模式下坡道破损仍应保留但非首要盲道提醒');
assert.ok(String(routeBlind.summary).includes('未整改路障'), '应返回沿途总结文案');
assert.ok(String(routeBlind.speechText).includes('顺路出行提醒'), '应返回语音播报文案');

const routeWheel = await ok('/api/route/check', {
  method: 'POST',
  json: {
    from: { lat: 39.9300, lng: 116.4200 },
    to: { lat: 39.9390, lng: 116.4200 },
    profile: 'wheelchair',
    bufferMeters: 55,
  },
});
assert.ok(routeWheel.obstacles.some((o: any) => o.id === rIssue2.id && o.priority === 'critical'), '轮椅模式下缺少坡道应标为重点提醒');

const routeTooFar = await rawCall('/api/route/check', {
  method: 'POST',
  json: { from: { lat: 39.9, lng: 116.4 }, to: { lat: 31.2, lng: 121.5 }, profile: 'all' },
});
assert.equal(routeTooFar.status, 400, '超 30 公里跨城路线应返回 400 提示');

// 12. 顺手确认「现在可以走了」+ 问题处理闭环（认领→处理中→AI验真办结→复发重开）+ 待回看聚合清单
const ptMid = baseRoute.polyline[Math.floor(baseRoute.polyline.length * 0.5)] || pt1;
token = uA.token;
const hImg = await makeSceneImg(50);
const hDraft = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([hImg], { type: 'image/jpeg' }) }) });
const hIssue = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: hDraft.draftId,
    lat: String(ptMid.lat),
    lng: String(ptMid.lng),
    address: '北京市朝阳区顺手确认测试路段',
    city: '北京市',
    district: '朝阳区',
    category: '盲道被占用',
    title: '共享单车占压盲道待处理',
  }),
});

// 12.1 游客免拍照 1 秒确认「现在可以走了」（附附近坐标，自动识别现场距离 + 防重复冷却）
token = '';
const quickGuest = await ok('/api/auth/guest', { method: 'POST' });
token = quickGuest.token;
const passRes = await ok(`/api/issues/${hIssue.id}/passability`, {
  method: 'POST',
  json: { status: 'passable', note: '单车已移开，现在可以走了', lat: ptMid.lat + 0.0005, lng: ptMid.lng },
});
assert.equal(passRes.passStatus, 'passable');
assert.equal(passRes.passNearby, true, '500 米内确认必须标记 passNearby = true');
assert.equal(passRes.passIsGuest, true, 'passability 响应必须返回 passIsGuest 供前端路线安全校验');
assert.ok(passRes.passDistance > 0 && passRes.passDistance <= 120, `passDistance=${passRes.passDistance}`);

const dupPass = await rawCall(`/api/issues/${hIssue.id}/passability`, {
  method: 'POST',
  json: { status: 'passable', lat: ptMid.lat + 0.0005, lng: ptMid.lng },
});
assert.equal(dupPass.status, 429, '10 分钟内同用户重复提交相同通行结论应拦截');

const flipPass = await rawCall(`/api/issues/${hIssue.id}/passability`, {
  method: 'POST',
  json: { status: 'blocked' },
});
assert.equal(flipPass.status, 429, '10 分钟内反复切换 passable/blocked 刷分也必须拦截');

const badCoords = await rawCall('/api/issues/nearby?lat=999&lng=116.4');
assert.equal(badCoords.status, 400, '越界经纬度必须返回 400');

// 12.2 查沿途顺不顺应把路人刚确认的「现在可以走了」播报给视障朋友
const routeWithPass = await ok('/api/route/check', {
  method: 'POST',
  json: {
    from: { lat: 39.9300, lng: 116.4200 },
    to: { lat: 39.9390, lng: 116.4200 },
    profile: 'blind',
    bufferMeters: 55,
  },
});
assert.ok(String(routeWithPass.speechText).includes('现在可以走了'), '沿途语音播报应包含路人刚确认的实时通行提示');

// 12.3 游客可跟进留言（公开志愿者身份不伪造官方 processing 主状态），未授权普通用户不得冒充官方身份
const claimRes = await ok(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  json: { action: 'claim', roleLabel: '高校志愿者', note: '已联系校门口物业共同清理' },
});
assert.equal(claimRes.status, 'pending', '访客/公开志愿者跟进不应伪造官方 processing 主状态');

const actionable = await ok(`/api/issues/actionable?lat=${pt1.lat}&lng=${pt1.lng}&status=pending`);
assert.ok(actionable.counts.pending >= 1, 'actionable 统计应包含待反映计数');
assert.ok(actionable.items.some((x: any) => x.id === hIssue.id), '处理台应查到待跟进任务');

// 12.4 正式用户未授权冒充官方身份应被 403 拦截；使用公开志愿者身份上传处理后现场照办结：AI 验真通过 -> fixed 且同步 passStatus = passable
token = uB.token;
const spoofOfficialRes = await rawCall(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  body: form({
    action: 'resolve',
    roleLabel: '校园后勤·物业',
    note: '未经认证尝试冒充物业身份',
    photo: new Blob([cleanImg], { type: 'image/jpeg' }),
  }),
});
assert.equal(spoofOfficialRes.status, 403, '未经管理员认证的用户不得使用官方单位身份办结');

const resolveRes = await ok(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  body: form({
    action: 'resolve',
    roleLabel: '高校志愿者',
    note: '已将占道单车清理完毕并画线规范停放',
    photo: new Blob([cleanImg], { type: 'image/jpeg' }),
  }),
});
assert.equal(resolveRes.status, 'fixed', '正式用户处理完成并 AI 验真通过应结案为 fixed');
assert.equal(resolveRes.aiVerifiedFixed, true);
const handledDetail = await ok(`/api/issues/${hIssue.id}`);
assert.equal(handledDetail.handlerRole, '高校志愿者');
assert.equal(handledDetail.passStatus, 'passable');
assert.equal(handledDetail.passNearby, false, '非现场定位办结后不得残留上次路人的 passNearby 标记');
assert.equal(handledDetail.passDistance, null, '非现场定位办结后不得残留上次路人的 passDistance');
assert.ok(handledDetail.resolvedAt, '已整改记录必须写入 resolvedAt');
assert.ok(handledDetail.updates.some((u: any) => u.type === 'passable' && u.nearby === true), '时间线应记录附近通行确认');
assert.ok(handledDetail.updates.some((u: any) => u.type === 'claimed' && u.roleLabel === '高校志愿者'), '时间线应记录认领处理');

// 12.5 个人页应统计参与处理次数、解锁「顺手解困」勋章并返回 handledIssues（口径严格一致）
const meB = await ok('/api/me');
assert.equal(meB.stats.handled, meB.handledIssues.length, '参与处理计数必须与 handledIssues 列表长度一致');
assert.equal(meB.badges.some((b: any) => b.id === 'handler' && b.got === true), true, '应解锁顺手解困勋章');
assert.ok(meB.handledIssues.some((x: any) => x.id === hIssue.id), '我的参与处理列表应包含该问题');

// 已整改后收到新的受阻反馈，应先在路线中提示，工单仍需正式重开。
token = uC.token;
await ok(`/api/issues/${hIssue.id}/passability`, {
  method: 'POST', json: { status: 'blocked', lat: ptMid.lat, lng: ptMid.lng },
});
const recurrenceRoute = await ok('/api/route/check', {
  method: 'POST',
  json: { from: { lat: 39.9300, lng: 116.4200 }, to: { lat: 39.9390, lng: 116.4200 }, profile: 'blind' },
});
assert.ok(recurrenceRoute.obstacles.some((o: any) => o.id === hIssue.id && o.status === 'fixed' && o.passStatus === 'blocked'));
assert.match(recurrenceRoute.speechText, /还挡着|仍挡道/);
const firstPage = await ok('/api/issues/actionable?limit=1');
assert.equal(firstPage.nextOffset, 1);
const secondPage = await ok('/api/issues/actionable?limit=1&offset=1');
assert.notEqual(firstPage.items[0].id, secondPage.items[0].id);
assert.equal((await rawCall('/api/issues/actionable?offset=-1')).status, 400);

// 12.6 访客不能直接重开；非发布者无图重开 AI 核验点位被拦截；附现场照或原发布者可重开
token = quickGuest.token;
const guestReopen = await rawCall(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  json: { action: 'reopen', note: '访客尝试重开' },
});
assert.equal(guestReopen.status, 403, '访客不得直接重开已整改记录');

token = uB.token;
const noPhotoReopen = await rawCall(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  json: { action: 'reopen', note: '次日早高峰单车再次占压盲道' },
});
assert.equal(noPhotoReopen.status, 400, '非发布者无图重开 AI 核验已整改点位必须被拦截');

const formalReopen = await ok(`/api/issues/${hIssue.id}/handle`, {
  method: 'POST',
  body: form({ action: 'reopen', note: '次日早高峰单车再次占压盲道', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
assert.equal(formalReopen.status, 'pending', '附现场照重开后应回到 pending');
const reopenedDetail = await ok(`/api/issues/${hIssue.id}`);
assert.equal(reopenedDetail.passStatus, 'blocked', '重开后实时通行状态应置为 blocked');
assert.equal(reopenedDetail.aiVerifiedFixed, false, '重开后应清除旧的 AI 核验已整改标记');

// 12.6.1 回归验证 P0-2：重开后第 2 轮上传未变化的模糊同图（AI 返回 uncertain），不得复用第 1 轮历史记录自动结案或误打 AI 核验标记
token = uC.token;
const cycle2Uncertain = await ok(`/api/issues/${hIssue.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([hImg], { type: 'image/jpeg' }) }),
});
assert.notEqual(cycle2Uncertain.status, 'fixed', '重开后单人上传 AI 不确定图不得复用旧轮次记录直接结案');
assert.equal(cycle2Uncertain.aiVerifiedFixed, false, '重开后不得残留或误打 AI 核验已整改标记');

// 12.7 管理后台处置接口（当设置了 SMOKE_ADMIN_PASSWORD 时验证工单受理、时间线展示自定义经办人、及改出 fixed 清除 AI 徽章）
if (process.env.SMOKE_ADMIN_PASSWORD) {
  const adminLogin = await ok('/api/admin/login', {
    method: 'POST',
    json: { password: process.env.SMOKE_ADMIN_PASSWORD },
  });
  const adminHeaders = { 'x-admin-token': adminLogin.token };
  const adminHandleRes = await fetch(`${BASE}/api/admin/issues/${hIssue.id}/handle`, {
    method: 'POST',
    headers: adminHeaders,
    body: form({
      status: 'processing',
      handlerRole: '校园后勤·物业',
      handlerName: '后勤维修班-张师傅',
      note: '后台已派单，预计两小时内清理完毕',
      photo: new Blob([cleanImg], { type: 'image/jpeg' }),
    }),
  });
  assert.equal(adminHandleRes.status, 200, '管理后台处置接口应返回 200');
  const afterAdmin = await ok(`/api/issues/${hIssue.id}`);
  assert.equal(afterAdmin.status, 'processing');
  assert.equal(afterAdmin.handlerName, '后勤维修班-张师傅');
  assert.ok(
    afterAdmin.updates.some(
      (u: any) => u.type === 'processing' && u.nickname === '后勤维修班-张师傅' && u.note.includes('后台已派单') && !!u.photo,
    ),
    '管理后台处置记录、自定义经办人与照片应同步写入前台时间线',
  );
  // 验证管理员把 AI 核验已整改点位退回未整改状态时必须清除 aiVerifiedFixed 并写入 reopened 边界（P0-4）
  const adminRevert = await fetch(`${BASE}/api/admin/issues/${dupIssue.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'processing', note: '现场复核需返工处理' }),
  });
  assert.equal(adminRevert.status, 200);
  const revertedDup = await ok(`/api/issues/${dupIssue.id}`);
  assert.equal(revertedDup.status, 'processing');
  assert.equal(revertedDup.reportedAt, null, '管理员从 fixed 切至 processing 时必须清空旧轮次 reportedAt');
  assert.equal(revertedDup.aiVerifiedFixed, false, '管理员退回未整改状态时必须清除 aiVerifiedFixed');
  assert.ok(
    revertedDup.updates.some((u: any) => u.type === 'reopened'),
    '管理员将 fixed 改为非 fixed 时必须写入 reopened 轮次边界',
  );
  // 管理员从 processing 回退到 pending 时必须清空 reportedAt 与 handler_*，并写入 reopened 而非 processing
  const adminResetPending = await fetch(`${BASE}/api/admin/issues/${dupIssue.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'pending', note: '重置回待反映重新派单' }),
  });
  assert.equal(adminResetPending.status, 200);
  const resetDup = await ok(`/api/issues/${dupIssue.id}`);
  assert.equal(resetDup.status, 'pending');
  assert.equal(resetDup.reportedAt, null, '管理员退回 pending 必须清空 reportedAt');
  assert.equal(resetDup.handlerName, '', '管理员退回 pending 必须清空残留 handlerName');
  assert.equal(resetDup.updates.at(-1)?.type, 'reset', '非 fixed 回退 pending 应记录 reset 而非 reopened/processing');
  // 管理员直接结案时必须暴露 isAdminResolved = true，供前端重开守卫对齐后端规则
  const adminClose = await fetch(`${BASE}/api/admin/issues/${dupIssue.id}/handle`, {
    method: 'POST',
    headers: adminHeaders,
    body: form({ status: 'fixed', handlerRole: '平台管理员', handlerName: '顺路管理员', note: '后台核实办结' }),
  });
  assert.equal(adminClose.status, 200);
  const closedByAdmin = await ok(`/api/issues/${dupIssue.id}`);
  assert.equal(closedByAdmin.isAdminResolved, true, '管理员办结后必须暴露 isAdminResolved = true');
  // 再退回 processing 测试旧轮次不可自动结案
  await fetch(`${BASE}/api/admin/issues/${dupIssue.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'processing', note: '再次退回测试轮次隔离' }),
  });
  // 退回后单人上传 AI 不确定图，不得复用旧轮次自动结案
  token = uC.token;
  const afterAdminRevertCheck = await ok(`/api/issues/${dupIssue.id}/updates`, {
    method: 'POST',
    body: form({ type: 'fixed', photo: new Blob([dupSceneImg], { type: 'image/jpeg' }) }),
  });
  assert.notEqual(afterAdminRevertCheck.status, 'fixed', '管理员退回后不得复用旧轮次记录单人自动结案');

  // 验证 system_admin 与 deleted_user 不可通过后台用户管理被篡改或重置密码
  const patchSys = await fetch(`${BASE}/api/admin/users/system_admin`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ role: 'user' }),
  });
  assert.equal(patchSys.status, 403, '不得通过后台接口修改 system_admin 账号');
  const resetSys = await fetch(`${BASE}/api/admin/users/system_admin/reset-password`, {
    method: 'POST',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ newPassword: 'hacked-password-123' }),
  });
  assert.equal(resetSys.status, 403, '不得通过后台接口重置 system_admin 密码');
  const resetDeleted = await fetch(`${BASE}/api/admin/users/deleted_user/reset-password`, {
    method: 'POST',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ newPassword: 'hacked-password-123' }),
  });
  assert.equal(resetDeleted.status, 403, '不得通过后台接口重置 deleted_user 密码');
}

// 12.8 Round 2 安全与一致性回归测试
// (1) system_admin 静态 token 绝不可换取会话或访问接口，且不可密码登录
const sysMe = await fetch(`${BASE}/api/me`, { headers: { 'x-user-token': '__system_admin__' } });
assert.equal(sysMe.status, 401, '__system_admin__ 绝不得通过 x-user-token 登录');
const sysAdminList = await fetch(`${BASE}/api/admin/issues`, { headers: { 'x-user-token': '__system_admin__' } });
assert.equal(sysAdminList.status, 401, '__system_admin__ 绝不得绕过管理员认证');
const sysLogin = await rawCall('/api/auth/login', {
  method: 'POST',
  json: { nickname: '顺路管理员', password: 'any-password-123' },
});
assert.equal(sysLogin.status, 401, '顺路管理员系统账号不得允许密码登录');

// (2) 越界经纬度在 geocode 返回 400
const badGeocode = await rawCall('/api/geocode?lat=999&lng=116.4');
assert.equal(badGeocode.status, 400, 'geocode 越界经纬度必须返回 400');

// (3) 同一 draftId 不可被重复提交创建两条记录
token = uA.token;
const reuseDraft = await rawCall('/api/issues', {
  method: 'POST',
  body: form({
    draftId: hDraft.draftId,
    lat: String(ptMid.lat),
    lng: String(ptMid.lng),
    address: '重复草稿提交测试',
    city: '北京市',
    district: '朝阳区',
    category: '盲道被占用',
    title: '不应重复创建',
  }),
});
assert.ok(reuseDraft.status === 400 || reuseDraft.status === 404, `重复使用已消费草稿应被拦截，实际 ${reuseDraft.status}`);

// (4) reported 类型更新允许正式用户附带经 AI 审核打码的工单回执截图
const reportedWithPhoto = await ok(`/api/issues/${rIssue1.id}/updates`, {
  method: 'POST',
  body: form({ type: 'reported', channelUsed: '12345 热线/小程序', ticketNo: 'SMK-12345', note: '已拨打 12345 反映', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
assert.equal(reportedWithPhoto.status, 'reported');
const rIssue1Detail = await ok(`/api/issues/${rIssue1.id}`);
const latestReportedUpd = rIssue1Detail.updates.find((u: any) => u.type === 'reported' && u.note === '已拨打 12345 反映');
assert.ok(latestReportedUpd, '应写入 reported 时间线记录');
assert.ok(String(latestReportedUpd.photo || '').startsWith('/uploads/updates/'), '正式用户的工单回执截图应经审核打码后持久化');

// (5) 现场路人刚报「仍挡道」(<2h)时，远程未定位访客不得覆盖为「现在可以走了」
token = uB.token;
await ok(`/api/issues/${rIssue1.id}/passability`, {
  method: 'POST',
  json: { status: 'blocked', note: '现场确认仍被单车占压', lat: pt1.lat + 0.0003, lng: pt1.lng },
});
token = '';
const remoteGuest = await ok('/api/auth/guest', { method: 'POST' });
token = remoteGuest.token;
const spoofPass = await rawCall(`/api/issues/${rIssue1.id}/passability`, {
  method: 'POST',
  json: { status: 'passable', note: '远程乱点可以走了' },
});
assert.equal(spoofPass.status, 400, '现场刚确认仍挡道时，远程未定位访客不得直接覆盖为可通行');

// (5.1) 正式用户拍照复查「还是老样子」(pass_nearby = 0) 后，远程未定位访客同样不得在 2 小时内覆盖为可通行
token = uB.token;
await ok(`/api/issues/${rIssue2.id}/updates`, {
  method: 'POST',
  body: form({ type: 'recheck', note: '现场拍照复查仍破损', photo: new Blob([img], { type: 'image/jpeg' }) }),
});
token = remoteGuest.token;
const spoofPhotoBlocked = await rawCall(`/api/issues/${rIssue2.id}/passability`, {
  method: 'POST',
  json: { status: 'passable', note: '远程乱点可以走了' },
});
assert.equal(spoofPhotoBlocked.status, 400, '正式用户刚拍照复查仍挡道时，远程未定位访客不得直接覆盖为可通行');

// (6) 改名后 pass_by 随 pass_user_id 联动更新，不残留旧昵称
token = uB.token;
const renamedNick = `市民B_${Date.now().toString().slice(-4)}`;
await ok('/api/me', { method: 'PATCH', json: { nickname: renamedNick } });
const rIssue1AfterRename = await ok(`/api/issues/${rIssue1.id}`);
assert.equal(rIssue1AfterRename.passBy, renamedNick, '用户改名后最近通行确认人昵称应随 pass_user_id 联动更新');

// (7) 对已整改(fixed)点位点击冗余的「现在可以走了」应返回 400 引导
token = uA.token;
const fixedTargetImg = await makeSceneImg(60);
const fixedTargetDraft = await ok('/api/analyze', { method: 'POST', body: form({ image: new Blob([fixedTargetImg], { type: 'image/jpeg' }) }) });
const fixedTarget = await ok('/api/issues', {
  method: 'POST',
  body: form({
    draftId: fixedTargetDraft.draftId,
    lat: String(pt2.lat + 0.001),
    lng: String(pt2.lng),
    address: '已整改防误点测试点',
    city: '北京市',
    district: '朝阳区',
    category: '盲道被占用',
    title: '已整改防误点测试',
  }),
});
await ok(`/api/issues/${fixedTarget.id}/updates`, {
  method: 'POST',
  body: form({ type: 'fixed', photo: new Blob([cleanImg], { type: 'image/jpeg' }) }),
});
token = uC.token;
const redundantPass = await rawCall(`/api/issues/${fixedTarget.id}/passability`, {
  method: 'POST',
  json: { status: 'passable' },
});
assert.equal(redundantPass.status, 400, '对已整改记录重复点「现在可以走了」应返回 400 提示');

// 清理新增测试点位
token = uA.token;
await ok(`/api/issues/${dupIssue.id}`, { method: 'DELETE' });
await ok(`/api/issues/${rIssue1.id}`, { method: 'DELETE' });
await ok(`/api/issues/${rIssue2.id}`, { method: 'DELETE' });
await ok(`/api/issues/${hIssue.id}`, { method: 'DELETE' });
await ok(`/api/issues/${fixedTarget.id}`, { method: 'DELETE' });

    console.log('✅ 权限控制、防重复、AI 前后对比验真、出门前查顺路、顺手确认通行与问题处理全闭环测试全部通过！');
  } finally {
    try {
      ephemeralCleanup?.();
    } catch (err) {
      console.error('smoke cleanup failed:', err);
    }
    if (ephemeralServer) {
      const srv = ephemeralServer;
      ephemeralServer = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        srv.closeAllConnections?.();
      });
    }
  }
}

await runSmoke();
