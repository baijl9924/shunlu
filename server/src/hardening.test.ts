import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';

process.env.SHUNLU_TEST_IN_MEMORY = '1';
process.env.DASHSCOPE_API_KEY = '';

const { db, hashStoredSessionTokens, migrateLegacySessionTokens } = await import('./db.js');
assert.ok(db.memory);
const { AiUnavailableError, parseAnalyzeResponse, parseCompareResponse, parseRecheckModerationResponse } = await import('./ai.js');
const { createApp } = await import('./app.js');
const { UPLOAD_DIR } = await import('./image.js');
const { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto } = await import('./lib/media.js');
const { createAdminSession } = await import('./lib/session.js');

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
  db.exec("DELETE FROM updates; DELETE FROM confirmations; DELETE FROM issues; DELETE FROM sessions; DELETE FROM admin_sessions; DELETE FROM users WHERE id <> 'system_admin';");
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
});

describe('users.token legacy column holds no live credential', () => {
  it('registers and creates guests without storing a usable token in users.token', async () => {
    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: '源列清理测试', password: 'password123' }),
    });
    assert.equal(regRes.status, 200);
    const guestRes = await app.request('/api/auth/guest', { method: 'POST' });
    assert.equal(guestRes.status, 200);
    const rows = db.prepare("SELECT token FROM users WHERE id <> 'system_admin'").all() as { token: string }[];
    assert.equal(rows.length, 2);
    for (const r of rows) assert.ok(r.token.startsWith('__revoked__'), `users.token must be a revoked placeholder, got ${r.token}`);
  });

  it('scrubs the legacy plaintext token after migration and never resurrects it after logout', async () => {
    db.prepare("INSERT INTO users (id, token, nickname, password_hash, is_guest, created_at) VALUES ('legacy2', 'legacy-live-token', '免密老用户', '', 0, ?)").run(Date.now());

    migrateLegacySessionTokens();

    const user = db.prepare("SELECT token FROM users WHERE id = 'legacy2'").get() as { token: string };
    assert.ok(user.token.startsWith('__revoked__'));
    const me = await app.request('/api/me', { headers: { 'x-user-token': 'legacy-live-token' } });
    assert.equal(me.status, 200);

    await app.request('/api/auth/logout', { method: 'POST', headers: { 'x-user-token': 'legacy-live-token' } });
    migrateLegacySessionTokens();
    const meAfter = await app.request('/api/me', { headers: { 'x-user-token': 'legacy-live-token' } });
    assert.equal(meAfter.status, 401);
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
      assert.equal(pubVisible.headers.get('cache-control'), 'public, max-age=3600');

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
