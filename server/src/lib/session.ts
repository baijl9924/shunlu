import type { Context } from 'hono';
import { hashToken, newToken } from '../auth.js';
import { db, type User } from '../db.js';
import { now } from './http.js';

export const SESSION_TTL = 30 * 86400_000;
export const ADMIN_TTL = 24 * 3600_000;
export const MAX_USER_SESSIONS = 10;
export const MAX_ADMIN_SESSIONS = 20;
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD?.trim() || '';
export const ADMIN_PASSWORD_VALID = !!ADMIN_PASSWORD && ADMIN_PASSWORD !== 'change-me';

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD?.trim() || '';
}

export function isAdminPasswordValid(): boolean {
  const pwd = getAdminPassword();
  return !!pwd && pwd !== 'change-me';
}

function getAdminPasswordFp(): string {
  const pwd = getAdminPassword();
  return pwd && pwd !== 'change-me' ? hashToken(`admin_pwd:${pwd}`) : '';
}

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
     SELECT token FROM sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
   )`,
);
const pruneExpiredAdminSessionsStmt = db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?');
const evictOldestAdminSessionsStmt = db.prepare(
  `DELETE FROM admin_sessions WHERE token NOT IN (
     SELECT token FROM admin_sessions ORDER BY created_at DESC, rowid DESC LIMIT ?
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
  if (!isAdminPasswordValid()) return false;
  const token = c.req.header('x-admin-token');
  if (!token) return false;
  return !!findAdminSessionStmt.get(hashToken(token), now(), getAdminPasswordFp());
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
  if (!isAdminPasswordValid()) {
    throw new Error('ADMIN_PASSWORD is not configured');
  }
  const token = newToken();
  const t = now();
  const fp = getAdminPasswordFp();
  pruneExpiredAdminSessionsStmt.run(t);
  evictOldestAdminSessionsStmt.run(MAX_ADMIN_SESSIONS - 1);
  insertAdminSessionStmt.run(hashToken(token), fp, t, t + ADMIN_TTL);
  return token;
}
