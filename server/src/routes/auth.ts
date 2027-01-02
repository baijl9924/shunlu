import { Hono, type Context } from 'hono';
import { hashPasswordAsync, hashToken, verifyPasswordAsync } from '../auth.js';
import { db, HANDLED_UPDATE_TYPES_SQL, POINTS_SQL, type IssueRow, type User } from '../db.js';
import {
  clientIp,
  createGuestNickname,
  GUEST_ANALYZE_HOURLY,
  GUEST_DAILY_ISSUES,
  now,
  rateLimit,
  uid,
  validNickname,
} from '../lib/http.js';
import { computeBadges, ISSUE_SELECT, levelOf, loadVerifiedProfilesMap, publicIssue } from '../lib/issues.js';
import { removeUploadQuietly } from '../lib/media.js';
import { moderatePublicText } from '../lib/moderation.js';
import { createSession, getUser } from '../lib/session.js';
import { invalidateHotStatsCaches } from './report.js';

export const authRoutes = new Hono();

async function registerFormalAccount(c: Context, opts: { pwdError: string; dupError: string; limitError: string }) {
  const body = await c.req.json().catch(() => ({}));
  const check = validNickname(body.nickname);
  if (!check.ok) return c.json({ error: check.error }, 400);
  const nickMod = moderatePublicText(check.value, { fieldLabel: '昵称' });
  if (!nickMod.ok) return c.json({ error: nickMod.error }, 400);
  const password = String(body.password || '');
  if (password.length < 6 || password.length > 64) return c.json({ error: opts.pwdError }, 400);
  if (!rateLimit(`reg:${clientIp(c)}`, 15, 3600_000)) return c.json({ error: opts.limitError }, 429);

  const dup = db.prepare('SELECT id FROM users WHERE nickname = ? COLLATE NOCASE').get(check.value);
  if (dup) return c.json({ error: opts.dupError, code: 'NICKNAME_TAKEN' }, 409);

  const id = uid();
  const pwdHash = await hashPasswordAsync(password);
  const t = now();
  try {
    db.prepare('INSERT INTO users (id, token, nickname, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      `__revoked__${id}`,
      check.value,
      pwdHash,
      'user',
      t,
    );
  } catch {
    return c.json({ error: '该昵称已被使用，请换一个昵称或直接登录', code: 'NICKNAME_TAKEN' }, 409);
  }
  const sessionToken = createSession(id);
  return c.json({ id, token: sessionToken, nickname: check.value, role: 'user', hasPassword: true, isGuest: false });
}

function syncDenormalizedNickname(userId: string, nickname: string): void {
  db.prepare('UPDATE issues SET handler_name = ? WHERE handler_user_id = ?').run(nickname, userId);
  db.prepare('UPDATE issues SET pass_by = ? WHERE pass_user_id = ?').run(nickname, userId);
  db.prepare('UPDATE issues SET user_verified_by = ? WHERE user_verified_user_id = ?').run(nickname, userId);
  db.prepare('UPDATE issues SET report_submitted_by = ? WHERE report_submitted_user_id = ?').run(nickname, userId);
}

authRoutes.post('/api/auth/register', (c) =>
  registerFormalAccount(c, {
    pwdError: '请设置 6–64 位登录密码',
    dupError: '该昵称已被使用，如果是你的账号请切换「登录」',
    limitError: '注册太频繁，请稍后再试',
  }),
);

authRoutes.post('/api/auth/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body.nickname || '').trim();
  const password = String(body.password || '');
  if (!name || !password) return c.json({ error: '请填写昵称和密码' }, 400);
  if (password.length > 64) return c.json({ error: '昵称或密码错误' }, 401);
  const ip = clientIp(c);
  const rlName = name.normalize('NFKC').slice(0, 32).toLowerCase();
  if (
    !rateLimit(`login:ip:${ip}`, 30, 600_000) ||
    !rateLimit(`login:${ip}:${rlName}`, 10, 600_000) ||
    !rateLimit(`login:acct:${rlName}`, 15, 600_000)
  ) {
    return c.json({ error: '尝试次数过多，请 10 分钟后再试' }, 429);
  }

  const user = db.prepare('SELECT * FROM users WHERE nickname = ? COLLATE NOCASE').get(name) as User | undefined;
  if (!user || user.id === 'system_admin' || user.id === 'deleted_user') return c.json({ error: '昵称或密码错误' }, 401);
  if (user.is_guest) {
    return c.json({ error: '该昵称是临时访客账号，请在原设备点击「升级正式账号」设置昵称与密码' }, 400);
  }
  if (!user.password_hash) {
    return c.json({ error: '该昵称尚未设置密码，请在原设备的「我的」里设置密码后再跨设备登录' }, 400);
  }
  if (!(await verifyPasswordAsync(password, user.password_hash))) return c.json({ error: '昵称或密码错误' }, 401);

  // 事务内复核账号仍存在且密码哈希未在 scrypt 期间变更，避免签发旧密码会话或并发删号触发外键 500
  const issueLoginSession = db.transaction(() => {
    const fresh = db
      .prepare(
        "SELECT * FROM users WHERE id = ? AND is_guest = 0 AND password_hash = ? AND id NOT IN ('system_admin', 'deleted_user')",
      )
      .get(user.id, user.password_hash) as User | undefined;
    if (!fresh) return null;
    const sessionToken = createSession(fresh.id);
    return { fresh, sessionToken };
  });
  const issued = issueLoginSession();
  if (!issued) return c.json({ error: '账号状态已变更，请重新登录' }, 401);
  const { fresh, sessionToken } = issued;
  return c.json({
    id: fresh.id,
    token: sessionToken,
    nickname: fresh.nickname,
    role: fresh.role,
    verifiedRole: fresh.verified_role || '',
    verifiedOrg: fresh.verified_org || '',
    hasPassword: true,
    isGuest: false,
  });
});

authRoutes.post('/api/auth/guest', (c) => {
  const existing = getUser(c);
  if (existing) {
    return c.json({
      id: existing.id,
      token: c.req.header('x-user-token') || '',
      nickname: existing.nickname,
      role: existing.role,
      verifiedRole: existing.verified_role || '',
      verifiedOrg: existing.verified_org || '',
      hasPassword: !!existing.password_hash,
      isGuest: !!existing.is_guest,
    });
  }
  if (!rateLimit(`guest:${clientIp(c)}`, 20, 3600_000)) {
    return c.json({ error: '访客创建过于频繁，请稍后再试或直接注册正式账号' }, 429);
  }
  const id = uid();
  const nickname = createGuestNickname();
  const t = now();
  try {
    db.prepare('INSERT INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id,
      `__revoked__${id}`,
      nickname,
      '',
      'user',
      1,
      t,
    );
  } catch {
    return c.json({ error: '创建访客身份失败，请重试' }, 409);
  }
  const sessionToken = createSession(id);
  return c.json({ id, token: sessionToken, nickname, role: 'user', hasPassword: false, isGuest: true });
});

authRoutes.post('/api/auth/upgrade', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '未登录' }, 401);
  if (!user.is_guest) return c.json({ error: '当前已是正式账号' }, 400);
  const currentToken = c.req.header('x-user-token') || '';
  const body = await c.req.json().catch(() => ({}));
  const check = validNickname(body.nickname);
  if (!check.ok) return c.json({ error: check.error }, 400);
  const upgradeNickMod = moderatePublicText(check.value, { fieldLabel: '昵称' });
  if (!upgradeNickMod.ok) return c.json({ error: upgradeNickMod.error }, 400);
  const password = String(body.password || '');
  if (password.length < 6 || password.length > 64) return c.json({ error: '请设置 6–64 位登录密码' }, 400);
  if (!rateLimit(`reg:${clientIp(c)}`, 15, 3600_000)) return c.json({ error: '操作太频繁，请稍后再试' }, 429);

  const dup = db.prepare('SELECT id FROM users WHERE nickname = ? COLLATE NOCASE AND id <> ?').get(check.value, user.id);
  if (dup) return c.json({ error: '该昵称已被使用，请换一个昵称或切换「已有账号登录」', code: 'NICKNAME_TAKEN' }, 409);

  const pwdHash = await hashPasswordAsync(password);
  const currentHash = hashToken(currentToken);
  const ts = now();
  type UpgradeOutcome = { ok: true; token: string } | { ok: false; status: 401 | 409; error: string };
  let upgradeResult: UpgradeOutcome;
  try {
    const syncUpgrade = db.transaction((): UpgradeOutcome => {
      const activeSess = db
        .prepare('SELECT 1 FROM sessions WHERE token = ? AND user_id = ? AND expires_at > ?')
        .get(currentHash, user.id, ts);
      if (!activeSess) {
        return { ok: false, status: 401, error: '当前登录已失效，请重新进入后再升级账号' };
      }
      const upd = db
        .prepare('UPDATE users SET nickname = ?, password_hash = ?, is_guest = 0 WHERE id = ? AND is_guest = 1')
        .run(check.value, pwdHash, user.id);
      if (upd.changes !== 1) {
        return { ok: false, status: 409, error: '该账号已升级或状态已变更，请刷新后重试' };
      }
      syncDenormalizedNickname(user.id, check.value);
      // 升级正式账号时轮换会话令牌，旧访客令牌立即作废
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      return { ok: true, token: createSession(user.id) };
    });
    upgradeResult = syncUpgrade();
  } catch {
    return c.json({ error: '该昵称已被使用，请换一个昵称', code: 'NICKNAME_TAKEN' }, 409);
  }
  if (!upgradeResult.ok) return c.json({ error: upgradeResult.error }, upgradeResult.status);
  invalidateHotStatsCaches();
  return c.json({
    id: user.id,
    token: upgradeResult.token,
    nickname: check.value,
    role: user.role,
    hasPassword: true,
    isGuest: false,
  });
});

authRoutes.post('/api/auth/logout', (c) => {
  const token = c.req.header('x-user-token');
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
  return c.json({ ok: true });
});

authRoutes.post('/api/users', (c) =>
  registerFormalAccount(c, {
    pwdError: '请设置 6–64 位密码以保护你的账号',
    dupError: '该昵称已被使用，请换一个昵称或直接登录',
    limitError: '操作太频繁，请稍后再试',
  }),
);

authRoutes.get('/api/me', (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '未登录' }, 401);
  const stats = db
    .prepare(
      `SELECT ${POINTS_SQL} AS points,
        (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0) AS issues,
        (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0 AND i.status = 'fixed') AS fixed,
        (SELECT COUNT(*) FROM confirmations c JOIN issues i ON i.id = c.issue_id WHERE i.user_id = u.id AND i.hidden = 0) AS confirmed,
        (SELECT COUNT(*) FROM confirmations c JOIN issues i ON i.id = c.issue_id WHERE c.user_id = u.id AND i.hidden = 0) AS helped,
        (SELECT COUNT(*) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('fixed','recheck','fixed_claim') AND i.hidden = 0) AS rechecks,
        (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type = 'user_verified' AND i.hidden = 0) AS walkthroughs,
        (SELECT COUNT(*) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('passable','still_blocked','user_verified') AND i.hidden = 0) AS helpTrips,
        (SELECT COUNT(*) FROM issues i WHERE i.hidden = 0 AND (
          i.handler_user_id = u.id OR EXISTS (
            SELECT 1 FROM updates up
            WHERE up.issue_id = i.id AND up.user_id = u.id
              AND up.type IN (${HANDLED_UPDATE_TYPES_SQL})
          )
        )) AS handled,
        (SELECT COUNT(DISTINCT city) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0 AND i.city <> '') AS cities
      FROM users u WHERE u.id = ?`,
    )
    .get(user.id) as Record<string, number>;

  const mine = db
    .prepare(`${ISSUE_SELECT} WHERE i.user_id = ? AND i.hidden = 0 ORDER BY i.created_at DESC LIMIT 100`)
    .all(user.id) as IssueRow[];

  const handledIssues = db
    .prepare(
      `${ISSUE_SELECT}
       WHERE i.hidden = 0
         AND (
           i.handler_user_id = ?
           OR EXISTS (
             SELECT 1 FROM updates up
             WHERE up.issue_id = i.id AND up.user_id = ?
               AND up.type IN (${HANDLED_UPDATE_TYPES_SQL})
           )
         )
       ORDER BY i.updated_at DESC
       LIMIT 60`,
    )
    .all(user.id, user.id) as IssueRow[];

  const seq = user.is_guest
    ? 0
    : (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM users WHERE is_guest = 0 AND created_at <= ? AND (created_at < ? OR id <= ?) AND id NOT IN ('system_admin', 'deleted_user')",
          )
          .get(user.created_at, user.created_at, user.id) as { n: number }
      ).n;

  const todayIssues = user.is_guest
    ? (
        db.prepare('SELECT COUNT(*) AS n FROM issues WHERE user_id = ? AND created_at > ?').get(user.id, now() - 86400_000) as {
          n: number;
        }
      ).n
    : 0;

  const vpMap = loadVerifiedProfilesMap([...mine, ...handledIssues]);
  return c.json({
    id: user.id,
    seq,
    nickname: user.nickname,
    role: user.role,
    verifiedRole: user.verified_role || '',
    verifiedOrg: user.verified_org || '',
    hasPassword: !!user.password_hash,
    isGuest: !!user.is_guest,
    guestQuota: user.is_guest ? { dailyIssueLimit: GUEST_DAILY_ISSUES, todayIssues, analyzeHourlyLimit: GUEST_ANALYZE_HOURLY } : null,
    stats,
    level: levelOf(stats.points),
    badges: computeBadges(stats),
    issues: mine.map((r) => publicIssue(r, vpMap.get(r.id))),
    handledIssues: handledIssues.map((r) => publicIssue(r, vpMap.get(r.id))),
  });
});

authRoutes.patch('/api/me', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '未登录' }, 401);
  if (user.is_guest) return c.json({ error: '访客账号请通过「升级正式账号」同时设置昵称和密码' }, 403);
  if (!rateLimit(`rename:${user.id}`, 10, 3600_000)) return c.json({ error: '改名太频繁，请稍后再试' }, 429);
  const { nickname } = await c.req.json().catch(() => ({}));
  const check = validNickname(nickname);
  if (!check.ok) return c.json({ error: check.error }, 400);
  const renameMod = moderatePublicText(check.value, { fieldLabel: '昵称' });
  if (!renameMod.ok) return c.json({ error: renameMod.error }, 400);
  const dup = db.prepare('SELECT id FROM users WHERE nickname = ? COLLATE NOCASE AND id <> ?').get(check.value, user.id);
  if (dup) return c.json({ error: '该昵称已被其他用户使用，请换一个', code: 'NICKNAME_TAKEN' }, 409);
  const syncRename = db.transaction(() => {
    db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(check.value, user.id);
    syncDenormalizedNickname(user.id, check.value);
  });
  try {
    syncRename();
  } catch {
    return c.json({ error: '该昵称已被其他用户使用，请换一个', code: 'NICKNAME_TAKEN' }, 409);
  }
  invalidateHotStatsCaches();
  return c.json({ ok: true, nickname: check.value });
});

authRoutes.post('/api/me/password', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '未登录' }, 401);
  if (user.is_guest) return c.json({ error: '访客账号请通过「升级正式账号」同时设置昵称和密码' }, 403);
  if (!rateLimit(`pwd:${user.id}`, 10, 600_000) || !rateLimit(`pwdip:${clientIp(c)}`, 20, 600_000)) {
    return c.json({ error: '修改密码尝试过于频繁，请 10 分钟后再试' }, 429);
  }
  const { oldPassword, newPassword } = await c.req.json().catch(() => ({}));
  const oldStr = String(oldPassword || '');
  const next = String(newPassword || '');
  if (next.length < 6 || next.length > 64) return c.json({ error: '新密码需为 6–64 位' }, 400);
  if (oldStr.length > 64) return c.json({ error: '原密码不正确' }, 400);
  if (user.password_hash && !(await verifyPasswordAsync(oldStr, user.password_hash))) {
    return c.json({ error: '原密码不正确' }, 400);
  }
  const nextHash = await hashPasswordAsync(next);
  const currentToken = c.req.header('x-user-token') || '';
  const currentHash = hashToken(currentToken);
  const ts = now();
  const updatePwd = db.transaction((): { ok: true } | { ok: false; status: 401 | 409; error: string } => {
    const activeSess = db
      .prepare('SELECT 1 FROM sessions WHERE token = ? AND user_id = ? AND expires_at > ?')
      .get(currentHash, user.id, ts);
    if (!activeSess) {
      return { ok: false, status: 401, error: '当前登录已失效，请重新登录' };
    }
    const upd = db
      .prepare('UPDATE users SET password_hash = ?, token = ? WHERE id = ? AND is_guest = 0 AND password_hash = ?')
      .run(nextHash, `__revoked__${user.id}`, user.id, user.password_hash);
    if (upd.changes !== 1) {
      return { ok: false, status: 409, error: '账号密码已变更，请刷新后重试' };
    }
    // 保留当前设备会话，同时注销该账号在其他设备上的全部旧会话
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(user.id, currentHash);
    return { ok: true };
  });
  const pwdRes = updatePwd();
  if (!pwdRes.ok) return c.json({ error: pwdRes.error }, pwdRes.status);
  return c.json({ ok: true });
});

/** 注销账号：清除昵称、密码与所有会话，并按用户选择匿名保留公开记录或将本人记录一并标记 7 天后彻底删除 */
authRoutes.post('/api/me/delete', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '未登录' }, 401);
  if (user.id === 'system_admin' || user.id === 'deleted_user') {
    return c.json({ error: '内置系统账号不可注销' }, 403);
  }
  if (!rateLimit(`del:${user.id}`, 10, 600_000) || !rateLimit(`delip:${clientIp(c)}`, 20, 600_000)) {
    return c.json({ error: '操作过于频繁，请 10 分钟后再试' }, 429);
  }
  const currentToken = c.req.header('x-user-token') || '';
  const body = await c.req.json().catch(() => ({}));
  const mode = body.mode === 'delete_all' ? 'delete_all' : 'anonymize';
  if (!user.is_guest && user.password_hash) {
    const pwd = String(body.password || '');
    if (!pwd || pwd.length > 64 || !(await verifyPasswordAsync(pwd, user.password_hash))) {
      return c.json({ error: '请输入正确的当前密码以确认注销' }, 400);
    }
  }
  const filesToUnlink = new Set<string>();
  const currentHash = hashToken(currentToken);
  const ts = now();
  const purgeAccount = db.transaction((): { ok: true } | { ok: false; status: 401 | 409; error: string } => {
    const activeSess = db
      .prepare('SELECT 1 FROM sessions WHERE token = ? AND user_id = ? AND expires_at > ?')
      .get(currentHash, user.id, ts);
    if (!activeSess) {
      return { ok: false, status: 401, error: '当前登录已失效，请重新登录后再操作' };
    }
    const freshUser = db
      .prepare('SELECT id, is_guest, password_hash FROM users WHERE id = ? AND is_guest = ? AND password_hash = ?')
      .get(user.id, user.is_guest, user.password_hash) as { id: string; is_guest: number; password_hash: string } | undefined;
    if (!freshUser) {
      return { ok: false, status: 409, error: '账号状态已变更，请刷新后重试' };
    }

    for (const d of db.prepare('SELECT photo FROM drafts WHERE user_id = ?').all(user.id) as { photo: string }[]) {
      if (d.photo) filesToUnlink.add(d.photo);
    }
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM drafts WHERE user_id = ?').run(user.id);
    if (mode === 'delete_all') {
      // 删除本人上传至他人点位时间线/工单回执的照片及工单号（本人创建的点位进入 7 天待物理清理窗口）；
      // issues.report_receipt_photo 按本人实际上传的 updates.photo 路径精确匹配清理，避免误删他人上传的回执图或漏清已转手的回执图
      const otherUpdatePhotos = (
        db
          .prepare(
            "SELECT up.photo FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = ? AND i.user_id <> ? AND up.photo IS NOT NULL AND up.photo <> ''",
          )
          .all(user.id, user.id) as { photo: string }[]
      ).map((u) => u.photo);
      for (const p of otherUpdatePhotos) filesToUnlink.add(p);
      db.prepare(
        "UPDATE issues SET hidden = 1, review_status = 'deleted', deleted_at = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL",
      ).run(ts, ts, user.id);
      db.prepare(
        "UPDATE updates SET photo = NULL, ticket_no = '' WHERE user_id = ? AND issue_id NOT IN (SELECT id FROM issues WHERE user_id = ?)",
      ).run(user.id, user.id);
      if (otherUpdatePhotos.length > 0) {
        db.prepare(
          "UPDATE issues SET report_receipt_photo = '' WHERE user_id <> ? AND report_receipt_photo IN (SELECT value FROM json_each(?))",
        ).run(user.id, JSON.stringify(otherUpdatePhotos));
      }
      db.prepare("UPDATE issues SET report_ticket_no = '' WHERE report_submitted_user_id = ? AND user_id <> ?").run(
        user.id,
        user.id,
      );
    }

    if (freshUser.is_guest) {
      // 访客注销时直接清除其确认记录与无权重的 fixed_claim，绝不迁移至 deleted_user 洗白成正式账号权重或刷分
      for (const u of db
        .prepare("SELECT photo FROM updates WHERE user_id = ? AND type = 'fixed_claim' AND photo IS NOT NULL AND photo <> ''")
        .all(user.id) as { photo: string }[]) {
        filesToUnlink.add(u.photo);
      }
      db.prepare("DELETE FROM updates WHERE user_id = ? AND type = 'fixed_claim'").run(user.id);
      db.prepare('DELETE FROM confirmations WHERE user_id = ?').run(user.id);
    } else {
      // 正式账号注销时保留所有确认记录与作者积分（confirmations 采用代理主键 + 非 deleted_user 局部唯一索引，多正式用户注销无主键碰撞）
      db.prepare("UPDATE confirmations SET user_id = 'deleted_user' WHERE user_id = ?").run(user.id);
    }

    db.prepare("UPDATE content_flags SET user_id = 'deleted_user' WHERE user_id = ?").run(user.id);
    db.prepare("UPDATE issues SET user_id = 'deleted_user' WHERE user_id = ?").run(user.id);
    // 非已整改点位解除已注销处理人的认领锁定，防止死号锁死 72 小时
    db.prepare(
      `UPDATE issues
       SET handler_user_id = CASE WHEN status = 'fixed' THEN 'deleted_user' ELSE '' END,
           handler_name = '已注销用户'
       WHERE handler_user_id = ?`,
    ).run(user.id);
    db.prepare("UPDATE issues SET pass_user_id = 'deleted_user', pass_by = '已注销用户' WHERE pass_user_id = ?").run(user.id);
    db.prepare("UPDATE issues SET user_verified_user_id = 'deleted_user', user_verified_by = '已注销用户' WHERE user_verified_user_id = ?").run(user.id);
    db.prepare("UPDATE issues SET report_submitted_user_id = 'deleted_user', report_submitted_by = '已注销用户' WHERE report_submitted_user_id = ?").run(user.id);
    db.prepare("UPDATE updates SET user_id = 'deleted_user', actor_name = CASE WHEN actor_name <> '' THEN '已注销用户' ELSE '' END WHERE user_id = ?").run(user.id);
    const delUser = db
      .prepare('DELETE FROM users WHERE id = ? AND is_guest = ? AND password_hash = ?')
      .run(user.id, user.is_guest, user.password_hash);
    if (delUser.changes !== 1) {
      throw new Error('USER_STATE_CHANGED');
    }
    db.prepare('DELETE FROM report_cache').run();
    return { ok: true };
  });
  const delOutcome = purgeAccount();
  if (!delOutcome.ok) return c.json({ error: delOutcome.error }, delOutcome.status);
  invalidateHotStatsCaches();
  for (const p of filesToUnlink) await removeUploadQuietly(p);
  return c.json({ ok: true, mode });
});
