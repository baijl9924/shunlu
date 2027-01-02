import type { Context } from 'hono';
import { hashToken, newToken } from '../auth.js';
import { db, type User } from '../db.js';
import { now } from './http.js';

export const SESSION_TTL = 30 * 86400_000;
export const ADMIN_TTL = 24 * 3600_000;
export const MAX_USER_SESSIONS = 10;
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD?.trim() || '';
export const ADMIN_PASSWORD_VALID = !!ADMIN_PASSWORD && ADMIN_PASSWORD !== 'change-me';
const ADMIN_PASSWORD_FP = ADMIN_PASSWORD_VALID ? hashToken(`admin_pwd:${ADMIN_PASSWORD}`) : '';

const findSessionUserStmt = db.prepare(
  `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
   WHERE s.token = ? AND s.expires_at > ? AND u.id NOT IN ('system_admin', 'deleted_user')`,
);
const findAdminSessionStmt = db.prepare(
  'SELECT 1 FROM admin_sessions WHERE token = ? AND expires_at > ? AND password_fp = ?',
);
const insertSessionStmt = db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)');
const pruneUserExpiredSessionsStmt = db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?');
const evictOldestUserSessionsStmt = db.prepare(
  `DELETE FROM sessions WHERE user_id = ? AND token NOT IN (
     SELECT token FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
   )`,
);
const insertAdminSessionStmt = db.prepare(
  'INSERT INTO admin_sessions (token, password_fp, created_at, expires_at) VALUES (?, ?, ?, ?)',
);

export function getUser(c: Context): User | null {
  const token = c.req.header('x-user-token');
  if (!token) return null;
  const row = findSessionUserStmt.get(hashToken(token), now()) as User | undefined;
  return row || null;
}

export function isAdmin(c: Context): boolean {
  const user = getUser(c);
  if (user?.role === 'admin') return true;
  const token = c.req.header('x-admin-token');
  if (!token) return false;
  return !!findAdminSessionStmt.get(hashToken(token), now(), ADMIN_PASSWORD_FP);
}

export function createSession(userId: string): string {
  const token = newToken();
  const t = now();
  pruneUserExpiredSessionsStmt.run(userId, t);
  evictOldestUserSessionsStmt.run(userId, userId, MAX_USER_SESSIONS - 1);
  insertSessionStmt.run(hashToken(token), userId, t, t + SESSION_TTL);
  return token;
}

export function createAdminSession(): string {
  const token = newToken();
  const t = now();
  insertAdminSessionStmt.run(hashToken(token), ADMIN_PASSWORD_FP, t, t + ADMIN_TTL);
  return token;
}
