import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';

process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';

const { db, hashStoredSessionTokens, migrateLegacyPasswordlessSessions } = await import('./db.js');
assert.ok(db.memory);
const { AiUnavailableError, parseAnalyzeResponse, parseCompareResponse, parseRecheckModerationResponse } = await import('./ai.js');
const { createApp, runMaintenanceCleanup } = await import('./app.js');
const { MAX_MANUAL_REGIONS, parseManualRegions, UPLOAD_DIR } = await import('./image.js');
const { readImage, resolveClientIp } = await import('./lib/http.js');
const { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto } = await import('./lib/media.js');
const { createAdminSession, createSession } = await import('./lib/session.js');

const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shunlu-dist-test-'));
fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
fs.writeFileSync(path.join(tmpDist, 'assets', 'Home-Ab12_c34.js'), 'export const ok = 1;');
fs.writeFileSync(path.join(tmpDist, 'assets', 'system.css'), 'body { color: #000; }');

const app = createApp({ webDistDir: tmpDist });

after(() => {
  fs.rmSync(tmpDist, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec(
    "DELETE FROM content_flags; DELETE FROM drafts; DELETE FROM updates; DELETE FROM confirmations; DELETE FROM issues; DELETE FROM sessions; DELETE FROM admin_sessions; DELETE FROM users WHERE id NOT IN ('system_admin', 'deleted_user');",
  );
});

describe('AI fail-closed parsing & media availability guard', () => {
  it('rejects missing or non-boolean accept / same_scene instead of failing open', () => {
    for (const bad of [null, undefined, {}, { accept: 'true' }, { accept: 1 }, { accept: null }]) {
      assert.equal(parseAnalyzeResponse(bad).accept, false);
      assert.equal(parseRecheckModerationResponse(bad).accept, false);
      assert.equal(parseCompareResponse(bad).accept, false);
    }

    const okAnalyze = parseAnalyzeResponse({ accept: true, category: '盲道被占用', title: '占盲道' });
    assert.equal(okAnalyze.accept, true);

    const missingScene = parseCompareResponse({ accept: true, verdict: 'fixed', confidence: 95 });
    assert.equal(missingScene.accept, true);
    assert.equal(missingScene.sameScene, false);

    const okCompare = parseCompareResponse({ accept: true, same_scene: true, verdict: 'fixed', confidence: 95 });
    assert.equal(okCompare.accept, true);
    assert.equal(okCompare.sameScene, true);
  });

  it('blocks update photo upload with 503 when AI moderation or comparison is unavailable (even for admin enforceAccept=false)', async () => {
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cccccc' } }).jpeg().toBuffer();

    const modRes = await moderateAndBlurUpdatePhoto(jpeg, {
      enforceAccept: false,
      moderateFn: async () => {
        throw new AiUnavailableError('AI 超时');
      },
    });
    assert.equal(modRes.ok, false);
    if (!modRes.ok) {
      assert.equal(modRes.status, 503);
      assert.match(modRes.error, /超时|繁忙/);
    }

    const cmpRes = await prepareCompareUpdatePhoto(
      jpeg,
      { photo: 'issues/nonexistent.jpg', category: '盲道被占用', title: 't', description: 'd' },
      {
        compareFn: async () => {
          throw new AiUnavailableError('AI 对比超时');
        },
      },
    );
    assert.equal(cmpRes.ok, false);
    if (!cmpRes.ok) {
      assert.equal(cmpRes.status, 503);
    }
  });
});

describe('Session revocation on password change', () => {
  it('revokes other device sessions while keeping the current session active', async () => {
    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '顺路安全测试', password: 'oldpassword1' }),
    });
    assert.equal(regRes.status, 200);
    const { token: tokenA } = (await regRes.json()) as { token: string };

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '顺路安全测试', password: 'oldpassword1' }),
    });
    assert.equal(loginRes.status, 200);
    const { token: tokenB } = (await loginRes.json()) as { token: string };
    assert.notEqual(tokenA, tokenB);

    const pwdRes = await app.request('/api/me/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-token': tokenA },
      body: JSON.stringify({ oldPassword: 'oldpassword1', newPassword: 'newpassword2' }),
    });
    assert.equal(pwdRes.status, 200);

    const meA = await app.request('/api/me', { headers: { 'x-user-token': tokenA } });
    assert.equal(meA.status, 200);

    const meB = await app.request('/api/me', { headers: { 'x-user-token': tokenB } });
    assert.equal(meB.status, 401);
  });
});

describe('Session tokens are hashed at rest', () => {
  const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

  it('stores only the SHA-256 hash of user and admin session tokens, never the plaintext', async () => {
    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '令牌哈希测试', password: 'password123' }),
    });
    assert.equal(regRes.status, 200);
    const { token } = (await regRes.json()) as { token: string };

    const row = db.prepare('SELECT token FROM sessions').get() as { token: string };
    assert.notEqual(row.token, token);
    assert.equal(row.token, sha256(token));

    const me = await app.request('/api/me', { headers: { 'x-user-token': token } });
    assert.equal(me.status, 200);

    const adminToken = createAdminSession();
    const adminRow = db.prepare('SELECT token FROM admin_sessions').get() as { token: string };
    assert.notEqual(adminRow.token, adminToken);
    assert.equal(adminRow.token, sha256(adminToken));

    const logout = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { 'x-user-token': token },
    });
    assert.equal(logout.status, 200);
    const meAfter = await app.request('/api/me', { headers: { 'x-user-token': token } });
    assert.equal(meAfter.status, 401);
  });

  it('migrates legacy plaintext session rows to hashes without logging users out', async () => {
    db.prepare("INSERT INTO users (id, token, nickname, created_at) VALUES ('legacy1', 'legacy-user-token', '老用户', 1)").run();
    db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      'legacy-plaintext-session-token',
      'legacy1',
      Date.now(),
      Date.now() + 86400_000,
    );
    db.prepare('INSERT INTO admin_sessions (token, created_at, expires_at) VALUES (?, ?, ?)').run(
      'legacy-plaintext-admin-token',
      Date.now(),
      Date.now() + 86400_000,
    );

    hashStoredSessionTokens();

    const row = db.prepare('SELECT token FROM sessions').get() as { token: string };
    assert.equal(row.token, sha256('legacy-plaintext-session-token'));
    const adminRow = db.prepare('SELECT token FROM admin_sessions').get() as { token: string };
    assert.equal(adminRow.token, sha256('legacy-plaintext-admin-token'));

    const me = await app.request('/api/me', { headers: { 'x-user-token': 'legacy-plaintext-session-token' } });
    assert.equal(me.status, 200);

    // 幂等：重复迁移不能把哈希再哈希一遍
    hashStoredSessionTokens();
    const meAgain = await app.request('/api/me', { headers: { 'x-user-token': 'legacy-plaintext-session-token' } });
    assert.equal(meAgain.status, 200);
  });

  it('scrubs legacy users.token so logged-out passwordless sessions never resurrect on restart', async () => {
    db.prepare(
      "INSERT INTO users (id, token, nickname, password_hash, is_guest, created_at) VALUES ('legacy_res', 'raw-legacy-bearer', '免密老用户', '', 0, ?)",
    ).run(Date.now());
    migrateLegacyPasswordlessSessions();

    const uRow = db.prepare("SELECT token FROM users WHERE id = 'legacy_res'").get() as { token: string };
    assert.notEqual(uRow.token, 'raw-legacy-bearer');
    assert.ok(uRow.token.startsWith('__migrated_'));

    const meBeforeLogout = await app.request('/api/me', { headers: { 'x-user-token': 'raw-legacy-bearer' } });
    assert.equal(meBeforeLogout.status, 200);

    await app.request('/api/auth/logout', { method: 'POST', headers: { 'x-user-token': 'raw-legacy-bearer' } });
    // 模拟重启再次执行迁移：已登出用户不得被复活
    migrateLegacyPasswordlessSessions();
    const meAfterRestart = await app.request('/api/me', { headers: { 'x-user-token': 'raw-legacy-bearer' } });
    assert.equal(meAfterRestart.status, 401);
  });
});

describe('Static caching, SPA fallback boundaries, hidden upload access & global error handler', () => {
  it('returns 404 no-store for missing assets/uploads/api instead of immutable 200 HTML, and caches only hashed assets', async () => {
    const hashed = await app.request('/assets/Home-Ab12_c34.js');
    assert.equal(hashed.status, 200);
    assert.equal(hashed.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(hashed.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(hashed.headers.get('x-frame-options'), 'SAMEORIGIN');

    const unhashed = await app.request('/assets/system.css');
    assert.equal(unhashed.status, 200);
    assert.equal(unhashed.headers.get('cache-control'), 'no-cache');

    const missingAsset = await app.request('/assets/Home-doesnotexist.js');
    assert.equal(missingAsset.status, 404);
    assert.equal(missingAsset.headers.get('cache-control'), 'no-store');
    assert.ok(!(missingAsset.headers.get('content-type') || '').includes('text/html'));

    const missingUpload = await app.request('/uploads/issues/doesnotexist.jpg');
    assert.equal(missingUpload.status, 404);
    assert.equal(missingUpload.headers.get('cache-control'), 'no-store');

    const missingApi = await app.request('/api/does-not-exist');
    assert.equal(missingApi.status, 404);
    assert.equal(missingApi.headers.get('cache-control'), 'no-store');
    assert.match(missingApi.headers.get('content-type') || '', /application\/json/);

    const draftBlock = await app.request('/uploads/drafts/secret.jpg');
    assert.equal(draftBlock.status, 403);
    assert.equal(draftBlock.headers.get('cache-control'), 'no-store');

    const traversalBlock = await app.request('/uploads/issues/..%2Fdrafts%2Fsecret.jpg');
    assert.equal(traversalBlock.status, 403);

    const spaRoute = await app.request('/issue/sample-id');
    assert.equal(spaRoute.status, 200);
    assert.equal(spaRoute.headers.get('cache-control'), 'no-cache');
    assert.match(spaRoute.headers.get('content-type') || '', /text\/html/);
    assert.match(spaRoute.headers.get('content-security-policy') || '', /child-src 'self' blob:/);
    assert.match(spaRoute.headers.get('content-security-policy') || '', /https:\/\/\*\.qpic\.cn/);

    // APK 缺失时返回 404 JSON + no-store，绝不回退 200 text/html；存在时支持 HEAD 与断点续传 Range 206/416
    const missingApk = await app.request('/shunlu.apk');
    assert.equal(missingApk.status, 404);
    assert.equal(missingApk.headers.get('cache-control'), 'no-store');
    assert.match(missingApk.headers.get('content-type') || '', /application\/json/);

    const fakeApk = Buffer.from('PK\x03\x04fake-apk-bytes');
    const tmpApk = path.join(tmpDist, 'test-shunlu.apk');
    fs.writeFileSync(tmpApk, fakeApk);
    const apkApp = createApp({ webDistDir: tmpDist, apkFilePath: tmpApk });
    const apkRes = await apkApp.request('/shunlu.apk');
    assert.equal(apkRes.status, 200);
    assert.equal(apkRes.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(apkRes.headers.get('cache-control'), 'no-cache');
    assert.equal(apkRes.headers.get('accept-ranges'), 'bytes');
    const apkHead = await apkApp.request('/shunlu.apk', { method: 'HEAD' });
    assert.equal(apkHead.status, 200);
    assert.equal(apkHead.headers.get('content-length'), String(fakeApk.length));
    const apkRange = await apkApp.request('/shunlu.apk', { headers: { range: 'bytes=0-3' } });
    assert.equal(apkRange.status, 206);
    assert.equal(apkRange.headers.get('content-range'), `bytes 0-3/${fakeApk.length}`);
    assert.equal(Buffer.from(await apkRange.arrayBuffer()).toString('binary'), 'PK\x03\x04');
    const apkBadRange = await apkApp.request('/shunlu.apk', { headers: { range: 'bytes=9999-' } });
    assert.equal(apkBadRange.status, 416);
  });

  it('blocks public access to photos of hidden/deleted issues and their updates while allowing admin access', async () => {
    const issuePhoto = 'issues/test-hardening-hidden-issue.jpg';
    const updatePhoto = 'updates/test-hardening-hidden-update.jpg';
    const issueFull = path.join(UPLOAD_DIR, issuePhoto);
    const updateFull = path.join(UPLOAD_DIR, updatePhoto);
    fs.mkdirSync(path.dirname(issueFull), { recursive: true });
    fs.mkdirSync(path.dirname(updateFull), { recursive: true });
    const tinyJpeg = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#888888' } }).jpeg().toBuffer();
    fs.writeFileSync(issueFull, tinyJpeg);
    fs.writeFileSync(updateFull, tinyJpeg);

    try {
      db.prepare("INSERT INTO users (id, token, nickname, created_at) VALUES ('u1', 't1', '测试用户', 1)").run();
      db.prepare(
        `INSERT INTO issues (id, user_id, lat, lng, title, city, district, category, description, photo, hidden, created_at, updated_at)
         VALUES ('i1', 'u1', 39.9, 116.4, '盲道占压', '北京市', '朝阳区', '盲道被占用', 'desc', ?, 0, 1, 1)`,
      ).run(issuePhoto);
      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, created_at)
         VALUES ('up1', 'i1', 'u1', 'processing', '跟进中', ?, 2)`,
      ).run(updatePhoto);

      const pubVisible = await app.request(`/uploads/${issuePhoto}`);
      assert.equal(pubVisible.status, 200);
      assert.equal(pubVisible.headers.get('cache-control'), 'public, no-cache');

      db.prepare("UPDATE issues SET hidden = 1 WHERE id = 'i1'").run();

      const pubHiddenIssue = await app.request(`/uploads/${issuePhoto}`);
      assert.equal(pubHiddenIssue.status, 404);
      assert.equal(pubHiddenIssue.headers.get('cache-control'), 'no-store');

      const pubHiddenUpdate = await app.request(`/uploads/${updatePhoto}`);
      assert.equal(pubHiddenUpdate.status, 404);
      assert.equal(pubHiddenUpdate.headers.get('cache-control'), 'no-store');

      const adminToken = createAdminSession();
      const adminHiddenIssue = await app.request(`/uploads/${issuePhoto}`, {
        headers: { 'x-admin-token': adminToken },
      });
      assert.equal(adminHiddenIssue.status, 200);
      assert.equal(adminHiddenIssue.headers.get('cache-control'), 'private, no-store');
    } finally {
      fs.rmSync(issueFull, { force: true });
      fs.rmSync(updateFull, { force: true });
    }
  });

  it('returns uniform JSON 500 on unhandled route exceptions', async () => {
    const boomApp = createApp({ webDistDir: tmpDist });
    boomApp.post('/boom-test', () => {
      throw new Error('simulated crash');
    });
    const res = await boomApp.request('/boom-test', { method: 'POST' });
    assert.equal(res.status, 500);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const data = (await res.json()) as { error: string };
    assert.equal(data.error, '服务暂时异常，请稍后重试');
  });
});

describe('Round 1 security hardening: clientIp, readImage, manualRegions cap, PATCH guards & pilotZone integrity', () => {
  it('enforces strict proxy trust in resolveClientIp and validates readImage input cleanly', async () => {
    // peerIp 缺失时 fail-closed，绝不轻信伪造 XFF
    assert.equal(resolveClientIp(undefined, { xff: '1.2.3.4' }), 'local');
    // TRUST_PROXY_HOPS = 0 时禁用 XFF
    assert.equal(resolveClientIp('127.0.0.1', { xff: '1.2.3.4' }, { trustProxyHops: 0 }), '127.0.0.1');
    // 默认仅信任回环反代，不信任公网或未显式放行的 RFC1918 peer
    assert.equal(resolveClientIp('10.0.0.5', { xff: '8.8.8.8' }, { trustPrivateProxy: false }), '10.0.0.5');
    assert.equal(resolveClientIp('127.0.0.1', { xff: '9.9.9.9, 1.2.3.4' }, { trustProxyHops: 1 }), '1.2.3.4');
    assert.equal(
      resolveClientIp('127.0.0.1', { xff: '9.9.9.9', cfIp: '5.6.7.8' }, { trustProxyHops: 1, trustCfConnectingIp: true }),
      '5.6.7.8',
    );

    // readImage 遇到伪造 JSON 对象应返回友好错误，不抛原始 TypeError
    await assert.rejects(() => readImage({ notAFile: true }), /有效的图片文件/);
    assert.equal(await readImage(null), null);
    assert.equal(await readImage(''), null);

    // parseManualRegions 严格截断至 MAX_MANUAL_REGIONS（互不重叠的分区区域不被面积预算误伤）
    const oversized = Array.from({ length: 200 }, (_, i) => ({
      x: (i % 20) / 20, y: Math.floor(i / 20) / 10, w: 0.05, h: 0.1,
    }));
    assert.equal(parseManualRegions(oversized, 1000, 1000).length, MAX_MANUAL_REGIONS);
  });

  it('prevents whitespace title wipe and post-fix category/severity downgrade in PATCH /api/issues/:id', async () => {
    db.prepare("INSERT INTO users (id, token, nickname, password_hash, is_guest, created_at) VALUES ('u_edit', 't_edit', '编辑测试用户', 'h', 0, 1)").run();
    const userTok = createSession('u_edit');
    db.prepare(
      `INSERT INTO issues (id, user_id, lat, lng, title, city, district, category, severity, description, photo, status, hidden, created_at, updated_at)
       VALUES ('i_edit', 'u_edit', 43.8226, 125.2768, '原标题不清空', '长春市', '朝阳区', '坡道过陡', 3, 'desc', 'issues/x.jpg', 'fixed', 0, 1, 1)`,
    ).run();

    // 纯空白标题不应覆盖原标题为空串
    const wsRes = await app.request('/api/issues/i_edit', {
      method: 'PATCH',
      headers: { 'x-user-token': userTok, 'content-type': 'application/json' },
      body: JSON.stringify({ title: '    ' }),
    });
    assert.equal(wsRes.status, 200);
    const rowAfterWs = db.prepare("SELECT title FROM issues WHERE id = 'i_edit'").get() as { title: string };
    assert.equal(rowAfterWs.title, '原标题不清空');

    // 已整改记录非管理员不可偷偷改分类绕过结构性隐患路线提醒
    const downgradeRes = await app.request('/api/issues/i_edit', {
      method: 'PATCH',
      headers: { 'x-user-token': userTok, 'content-type': 'application/json' },
      body: JSON.stringify({ category: '其他' }),
    });
    assert.equal(downgradeRes.status, 400);
  });

  it('physically purges deleted issues and photos after 7 days and supports self-service account deletion (7.3)', async () => {
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '注销测试市民', password: 'deletepass1' }),
    });
    assert.equal(reg.status, 200);
    const { id: uidDel, token: tokDel } = (await reg.json()) as { id: string; token: string };

    const relPhoto = 'issues/test-hard-delete-7d.jpg';
    const fullPhoto = path.join(UPLOAD_DIR, relPhoto);
    fs.mkdirSync(path.dirname(fullPhoto), { recursive: true });
    fs.writeFileSync(fullPhoto, Buffer.from('fake-jpg-bytes'));

    try {
      db.prepare(
        `INSERT INTO issues (id, user_id, lat, lng, title, city, district, category, severity, description, photo, status, hidden, created_at, updated_at)
         VALUES ('i_del7', ?, 39.9, 116.4, '待彻底删除记录', '北京市', '东城区', '盲道被占用', 2, 'desc', ?, 'pending', 0, 1000, 1000)`,
      ).run(uidDel, relPhoto);

      const delRes = await app.request('/api/issues/i_del7', {
        method: 'DELETE',
        headers: { 'x-user-token': tokDel },
      });
      assert.equal(delRes.status, 200);

      // 满 7 天前仍保留软删除状态，满 7 天后定时任务彻底物理删除记录与磁盘文件
      runMaintenanceCleanup(Date.now() + 3 * 86400_000);
      assert.ok(db.prepare("SELECT 1 FROM issues WHERE id = 'i_del7'").get());
      assert.equal(fs.existsSync(fullPhoto), true);

      runMaintenanceCleanup(Date.now() + 8 * 86400_000);
      assert.equal(db.prepare("SELECT 1 FROM issues WHERE id = 'i_del7'").get(), undefined);
      assert.equal(fs.existsSync(fullPhoto), false);

      // 账号注销：错误密码被拒（400），正确密码注销后会话立即失效且账号行删除
      const badPwd = await app.request('/api/me/delete', {
        method: 'POST',
        headers: { 'x-user-token': tokDel, 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'wrongpassword', mode: 'anonymize' }),
      });
      assert.equal(badPwd.status, 400);

      const okDel = await app.request('/api/me/delete', {
        method: 'POST',
        headers: { 'x-user-token': tokDel, 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'deletepass1', mode: 'anonymize' }),
      });
      assert.equal(okDel.status, 200);

      const meAfter = await app.request('/api/me', { headers: { 'x-user-token': tokDel } });
      assert.equal(meAfter.status, 401);
      assert.equal(db.prepare('SELECT 1 FROM users WHERE id = ?').get(uidDel), undefined);
    } finally {
      fs.rmSync(fullPhoto, { force: true });
    }
  });
});

describe('Reserved nickname impersonation guard', () => {
  it('rejects invisible/fullwidth/spaced variants of reserved names but allows normal nicknames', async () => {
    const register = (nickname: string) =>
      app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ nickname, password: 'password123' }),
      });

    // 零宽字符拼出的「顺路管理员」与系统账号在界面上完全一致，必须拒绝
    for (const spoof of ['顺路管理员\u200b', '顺路管理员\u200d', '顺路 管理员', 'ａｄｍｉｎ', '张三\u202e', '李四\u0007']) {
      const res = await register(spoof);
      assert.equal(res.status, 400, `nickname ${JSON.stringify(spoof)} must be rejected`);
    }

    const ok = await register('顺路热心市民');
    assert.equal(ok.status, 200);
  });
});

describe('Security, privacy & admin queue hardening regressions', () => {
  it('never writes raw tokens into users.token, invalidates admin sessions on password fingerprint rotation, and protects deleted_user', async () => {
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '安全审计用户A', password: 'password123' }),
    });
    assert.equal(reg.status, 200);
    const { id: uidA, token: tokA } = (await reg.json()) as { id: string; token: string };

    const guest = await app.request('/api/auth/guest', { method: 'POST' });
    assert.equal(guest.status, 200);
    const { id: uidG } = (await guest.json()) as { id: string };

    const pwdChange = await app.request('/api/me/password', {
      method: 'POST',
      headers: { 'x-user-token': tokA, 'content-type': 'application/json' },
      body: JSON.stringify({ oldPassword: 'password123', newPassword: 'password456' }),
    });
    assert.equal(pwdChange.status, 200);

    const adminTok = createAdminSession();
    const adminReset = await app.request(`/api/admin/users/${uidA}/reset-password`, {
      method: 'POST',
      headers: { 'x-admin-token': adminTok, 'content-type': 'application/json' },
      body: JSON.stringify({ newPassword: 'password789' }),
    });
    assert.equal(adminReset.status, 200);

    // deleted_user 与 system_admin 均禁止重置密码
    const delUserReset = await app.request('/api/admin/users/deleted_user/reset-password', {
      method: 'POST',
      headers: { 'x-admin-token': adminTok, 'content-type': 'application/json' },
      body: JSON.stringify({ newPassword: 'password789' }),
    });
    assert.equal(delUserReset.status, 403);

    for (const checkId of [uidA, uidG]) {
      const row = db.prepare('SELECT token FROM users WHERE id = ?').get(checkId) as { token: string };
      assert.match(row.token, /^__revoked__/, `users.token for ${checkId} must only hold revoked placeholder`);
    }

    // 模拟 ADMIN_PASSWORD 轮换后旧 admin_sessions 指纹不匹配立即失效
    db.prepare("UPDATE admin_sessions SET password_fp = 'rotated_old_fp'").run();
    const staleAdminRes = await app.request('/api/admin/users', {
      headers: { 'x-admin-token': adminTok },
    });
    assert.equal(staleAdminRes.status, 401);
  });

  it('keeps formal users visible under guest bursts, prioritizes flagged/pending issues in admin, purges receipt files on delete_all, and rate-limits confirm', async () => {
    const adminTok = createAdminSession();
    // 插入 1 名较早注册的正式用户 + 220 名后续访客：默认 /api/admin/users 必须仍返回正式用户
    db.prepare(
      "INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_early_formal', '__revoked__f', '早期正式用户', 'h', 'user', 0, 100)",
    ).run();
    const insertGuest = db.prepare(
      "INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES (?, ?, ?, '', 'user', 1, ?)",
    );
    db.transaction(() => {
      for (let i = 0; i < 220; i++) {
        insertGuest.run(`g_burst_${i}`, `__revoked__g${i}`, `访客批量${i}`, 1000 + i);
      }
    })();

    const formalList = (await (
      await app.request('/api/admin/users', { headers: { 'x-admin-token': adminTok } })
    ).json()) as { id: string; isGuest: number }[];
    assert.equal(formalList.some((u) => u.id === 'u_early_formal'), true);
    assert.equal(formalList.every((u) => !u.isGuest), true);

    const withGuests = (await (
      await app.request('/api/admin/users?guests=1', { headers: { 'x-admin-token': adminTok } })
    ).json()) as { id: string; isGuest: number }[];
    assert.equal(withGuests.some((u) => u.isGuest === 1), true);

    // 管理后台问题列表优先置顶待复核与被举报项，不被新普通记录挤出
    db.prepare(
      `INSERT INTO issues (id, user_id, lat, lng, title, city, district, category, severity, description, photo, status, hidden, review_status, created_at, updated_at)
       VALUES
         ('i_old_flagged', 'u_early_formal', 39.9, 116.4, '早期被举报点位', '北京市', '朝阳区', '盲道被占用', 2, 'd', 'a.jpg', 'pending', 0, 'approved', 50, 50),
         ('i_new_normal', 'u_early_formal', 39.9, 116.4, '最新普通点位', '北京市', '朝阳区', '盲道被占用', 2, 'd', 'b.jpg', 'pending', 0, 'approved', 5000, 5000)`,
    ).run();
    db.prepare(
      "INSERT INTO content_flags (id, issue_id, user_id, reason, status, created_at) VALUES ('cf_1', 'i_old_flagged', 'u_early_formal', '疑似广告', 'open', 60)",
    ).run();
    const adminIssues = (await (
      await app.request('/api/admin/issues?limit=1', { headers: { 'x-admin-token': adminTok } })
    ).json()) as { id: string; openFlags: number }[];
    assert.equal(adminIssues[0]?.id, 'i_old_flagged');
    assert.equal(adminIssues[0]?.openFlags, 1);

    // POST /api/issues 地址栏垃圾引流词拦截
    const tokEarly = createSession('u_early_formal');
    db.prepare(
      "INSERT INTO drafts (id, user_id, analysis, photo, photo_dhash, is_demo, created_at) VALUES ('dr_spam_addr', 'u_early_formal', ?, 'drafts/nonexistent.jpg', '', 0, ?)",
    ).run(
      JSON.stringify({
        accept: true,
        category: '盲道被占用',
        severity: 2,
        title: '盲道受阻',
        description: '客观描述',
        department: '城管',
        channel: '12345',
        privacy_boxes: [],
      }),
      Date.now(),
    );
    const spamFd = new FormData();
    spamFd.append('draftId', 'dr_spam_addr');
    spamFd.append('lat', '39.9');
    spamFd.append('lng', '116.4');
    spamFd.append('address', '朝阳路加微信 abcdef123 领红包');
    const spamIssueRes = await app.request('/api/issues', {
      method: 'POST',
      headers: { 'x-user-token': tokEarly },
      body: spamFd,
    });
    assert.equal(spamIssueRes.status, 400);

    // delete_all 注销时清理该用户在他人点位上传的工单回执截图、时间线照片与工单号
    db.prepare(
      "INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_rcpt_leaver', '__revoked__l', '上传回执者', '', 'user', 1, 200)",
    ).run();
    const leaverTok = createSession('u_rcpt_leaver');
    const rcptRel = 'updates/test-leaver-receipt.jpg';
    const rcptFull = path.join(UPLOAD_DIR, rcptRel);
    fs.mkdirSync(path.dirname(rcptFull), { recursive: true });
    fs.writeFileSync(rcptFull, Buffer.from('fake-receipt'));
    try {
      db.prepare(
        "UPDATE issues SET report_receipt_photo = ?, report_ticket_no = 'SENSITIVE-123', report_submitted_user_id = 'u_rcpt_leaver', report_submitted_by = '上传回执者' WHERE id = 'i_new_normal'",
      ).run(rcptRel);
      db.prepare(
        "INSERT INTO updates (id, issue_id, user_id, type, note, photo, ticket_no, created_at) VALUES ('up_leaver_1', 'i_new_normal', 'u_rcpt_leaver', 'reported', '回执', ?, 'SENSITIVE-123', 300)",
      ).run(rcptRel);

      const delAll = await app.request('/api/me/delete', {
        method: 'POST',
        headers: { 'x-user-token': leaverTok, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'delete_all' }),
      });
      assert.equal(delAll.status, 200);
      assert.equal(fs.existsSync(rcptFull), false);
      const cleanedIssue = db
        .prepare("SELECT report_receipt_photo, report_ticket_no FROM issues WHERE id = 'i_new_normal'")
        .get() as { report_receipt_photo: string; report_ticket_no: string };
      assert.equal(cleanedIssue.report_receipt_photo, '');
      assert.equal(cleanedIssue.report_ticket_no, '');
    } finally {
      fs.rmSync(rcptFull, { force: true });
    }

    // 正式用户 confirm 接口每小时 60 次上限生效（Issue #37 回归保护）
    db.prepare(
      "INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('u_confirmer', '__revoked__c', '连续确认测试员', 'h', 'user', 0, 200)",
    ).run();
    const confirmerTok = createSession('u_confirmer');
    let lastConfirmStatus = 200;
    for (let i = 0; i < 61; i++) {
      const r = await app.request('/api/issues/i_new_normal/confirm', {
        method: 'POST',
        headers: { 'x-user-token': confirmerTok },
      });
      lastConfirmStatus = r.status;
    }
    assert.equal(lastConfirmStatus, 429);
  });
});
