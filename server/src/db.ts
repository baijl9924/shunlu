import Database from 'better-sqlite3';
import { hashToken } from './auth.js';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(import.meta.dirname, '../data');
const inMemory = process.env.SHUNLU_TEST_IN_MEMORY === '1';
if (!inMemory) fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(inMemory ? ':memory:' : path.join(DATA_DIR, 'shunlu.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  is_guest INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  analysis TEXT NOT NULL,
  photo TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  severity INTEGER NOT NULL DEFAULT 2,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '12345',
  report_text TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  hidden INTEGER NOT NULL DEFAULT 0,
  ai_verified_fixed INTEGER NOT NULL DEFAULT 0,
  ai_verify_note TEXT NOT NULL DEFAULT '',
  ai_verified_at INTEGER,
  handler_user_id TEXT NOT NULL DEFAULT '',
  handler_name TEXT NOT NULL DEFAULT '',
  handler_role TEXT NOT NULL DEFAULT '',
  handler_note TEXT NOT NULL DEFAULT '',
  handled_at INTEGER,
  reported_at INTEGER,
  resolved_at INTEGER,
  pass_status TEXT NOT NULL DEFAULT '',
  pass_at INTEGER,
  pass_user_id TEXT NOT NULL DEFAULT '',
  pass_by TEXT NOT NULL DEFAULT '',
  pass_nearby INTEGER NOT NULL DEFAULT 0,
  pass_distance INTEGER,
  pass_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_issues_city ON issues(city);
CREATE INDEX IF NOT EXISTS idx_issues_user ON issues(user_id);
CREATE INDEX IF NOT EXISTS idx_issues_geo ON issues(hidden, status, lat, lng);
CREATE INDEX IF NOT EXISTS idx_issues_hidden_created ON issues(hidden, created_at DESC);

CREATE TABLE IF NOT EXISTS confirmations (
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (issue_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user ON confirmations(user_id);

CREATE TABLE IF NOT EXISTS updates (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  photo TEXT,
  ai_verdict TEXT NOT NULL DEFAULT '',
  ai_confidence INTEGER NOT NULL DEFAULT 0,
  ai_reason TEXT NOT NULL DEFAULT '',
  role_label TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  nearby INTEGER NOT NULL DEFAULT 0,
  distance_meters INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_updates_issue_created ON updates(issue_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_updates_user_type ON updates(user_id, type);

CREATE TABLE IF NOT EXISTS report_cache (
  key TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`);

// 平滑迁移老库：补齐 password_hash / role / is_guest 与 drafts.is_demo 字段，并将历史重名空号去重后加上唯一索引
const cols = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
if (!cols.includes('password_hash')) {
  db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''");
}
if (!cols.includes('role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
}
if (!cols.includes('is_guest')) {
  db.exec('ALTER TABLE users ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0');
}
const draftCols = (db.prepare('PRAGMA table_info(drafts)').all() as { name: string }[]).map((c) => c.name);
if (!draftCols.includes('is_demo')) {
  db.exec('ALTER TABLE drafts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
}
const issueCols = (db.prepare('PRAGMA table_info(issues)').all() as { name: string }[]).map((c) => c.name);
if (!issueCols.includes('ai_verified_fixed')) {
  db.exec('ALTER TABLE issues ADD COLUMN ai_verified_fixed INTEGER NOT NULL DEFAULT 0');
}
if (!issueCols.includes('ai_verify_note')) {
  db.exec("ALTER TABLE issues ADD COLUMN ai_verify_note TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('ai_verified_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN ai_verified_at INTEGER');
}
if (!issueCols.includes('handler_user_id')) {
  db.exec("ALTER TABLE issues ADD COLUMN handler_user_id TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('handler_name')) {
  db.exec("ALTER TABLE issues ADD COLUMN handler_name TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('handler_role')) {
  db.exec("ALTER TABLE issues ADD COLUMN handler_role TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('handler_note')) {
  db.exec("ALTER TABLE issues ADD COLUMN handler_note TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('handled_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN handled_at INTEGER');
}
if (!issueCols.includes('reported_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN reported_at INTEGER');
}
if (!issueCols.includes('resolved_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN resolved_at INTEGER');
}
if (!issueCols.includes('pass_status')) {
  db.exec("ALTER TABLE issues ADD COLUMN pass_status TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('pass_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN pass_at INTEGER');
}
if (!issueCols.includes('pass_user_id')) {
  db.exec("ALTER TABLE issues ADD COLUMN pass_user_id TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('pass_by')) {
  db.exec("ALTER TABLE issues ADD COLUMN pass_by TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('pass_nearby')) {
  db.exec('ALTER TABLE issues ADD COLUMN pass_nearby INTEGER NOT NULL DEFAULT 0');
}
if (!issueCols.includes('pass_distance')) {
  db.exec('ALTER TABLE issues ADD COLUMN pass_distance INTEGER');
}
if (!issueCols.includes('pass_note')) {
  db.exec("ALTER TABLE issues ADD COLUMN pass_note TEXT NOT NULL DEFAULT ''");
}
const updateCols = (db.prepare('PRAGMA table_info(updates)').all() as { name: string }[]).map((c) => c.name);
if (!updateCols.includes('ai_verdict')) {
  db.exec("ALTER TABLE updates ADD COLUMN ai_verdict TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('ai_confidence')) {
  db.exec('ALTER TABLE updates ADD COLUMN ai_confidence INTEGER NOT NULL DEFAULT 0');
}
if (!updateCols.includes('ai_reason')) {
  db.exec("ALTER TABLE updates ADD COLUMN ai_reason TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('role_label')) {
  db.exec("ALTER TABLE updates ADD COLUMN role_label TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('actor_name')) {
  db.exec("ALTER TABLE updates ADD COLUMN actor_name TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('nearby')) {
  db.exec('ALTER TABLE updates ADD COLUMN nearby INTEGER NOT NULL DEFAULT 0');
}
if (!updateCols.includes('distance_meters')) {
  db.exec('ALTER TABLE updates ADD COLUMN distance_meters INTEGER');
}

// 补齐高频查询与聚合索引（放在列迁移之后，兼容老库平滑升级）
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_issues_handler ON issues(handler_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_pass_user ON issues(pass_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_hidden_city_status ON issues(hidden, city, status);
  CREATE INDEX IF NOT EXISTS idx_issues_photo ON issues(photo);
  CREATE INDEX IF NOT EXISTS idx_updates_issue_type_created ON updates(issue_id, type, created_at);
  CREATE INDEX IF NOT EXISTS idx_updates_type_user_issue ON updates(type, user_id, issue_id);
  CREATE INDEX IF NOT EXISTS idx_updates_photo ON updates(photo);
`);

// 回填历史数据中的首次反映时间与整改完成时间：
// 仅回填非待反映状态，并剔除重开前的旧记录，避免重启后把已重开的问题误标回「已反映 X 天」
db.exec(`
  UPDATE issues
  SET reported_at = COALESCE(
    (SELECT MIN(up.created_at) FROM updates up
     WHERE up.issue_id = issues.id AND up.type = 'reported'
       AND up.created_at > COALESCE((SELECT MAX(r.created_at) FROM updates r WHERE r.issue_id = issues.id AND r.type = 'reopened'), 0)),
    CASE WHEN status = 'reported' THEN updated_at ELSE NULL END
  )
  WHERE status <> 'pending' AND reported_at IS NULL;

  UPDATE issues
  SET resolved_at = COALESCE(
    (SELECT MAX(up.created_at) FROM updates up WHERE up.issue_id = issues.id AND up.type = 'fixed'),
    ai_verified_at,
    updated_at
  )
  WHERE status = 'fixed' AND resolved_at IS NULL;
`);

/**
 * 将历史明文会话令牌就地迁移为 SHA-256 哈希（幂等：64 位十六进制视为已哈希跳过）。
 * 客户端持有的仍是原令牌，服务端查哈希比对，迁移不踢任何已登录用户/管理员下线。
 */
export function hashStoredSessionTokens(): void {
  const migrate = db.transaction(() => {
    for (const table of ['sessions', 'admin_sessions'] as const) {
      const rows = db.prepare(`SELECT token FROM ${table}`).all() as { token: string }[];
      const update = db.prepare(`UPDATE ${table} SET token = ? WHERE token = ?`);
      for (const { token } of rows) {
        if (/^[0-9a-f]{64}$/.test(token)) continue;
        update.run(hashToken(token), token);
      }
    }
  });
  migrate();
}

/**
 * 历史令牌迁移（启动时执行，幂等）：
 * 1. 仅把尚未拥有 session 的免密老正式账号的 users.token 注入 sessions（绝不复活 system_admin
 *    或已被重置密码撤销的旧 token）；
 * 2. sessions/admin_sessions 明文就地哈希；
 * 3. users.token 源列统一擦除为 __revoked__<id> 占位——该列不再保存任何活凭据，
 *    数据库泄漏无可冒充之物，登出删 session 后重启也不会被重新注入复活。
 */
export function migrateLegacySessionTokens(): void {
  db.exec(`
    INSERT OR IGNORE INTO sessions (token, user_id, created_at, expires_at)
    SELECT token, id, created_at, created_at + 365 * 86400000
    FROM users
    WHERE token <> ''
      AND id <> 'system_admin'
      AND SUBSTR(token, 1, 2) <> '__'
      AND is_guest = 0
      AND password_hash = ''
      AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = users.id);
    DELETE FROM sessions WHERE user_id = 'system_admin' OR token = '__system_admin__';
  `);
  hashStoredSessionTokens();
  db.exec("UPDATE users SET token = '__revoked__' || id WHERE id <> 'system_admin' AND SUBSTR(token, 1, 2) <> '__'");
}
migrateLegacySessionTokens();

// 预置系统管理员实体（用于密码登录的管理后台写入处理时间线，避免外键失败或与普通用户昵称冲突）
{
  const conflict = db
    .prepare("SELECT id, nickname FROM users WHERE LOWER(nickname) = LOWER('顺路管理员') AND id <> 'system_admin'")
    .all() as { id: string; nickname: string }[];
  for (let i = 0; i < conflict.length; i++) {
    let suffix = i + 2;
    let next = `顺路用户_${suffix}`;
    while (db.prepare('SELECT 1 FROM users WHERE LOWER(nickname) = LOWER(?)').get(next)) {
      suffix++;
      next = `顺路用户_${suffix}`;
    }
    db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(next, conflict[i].id);
  }
  db.prepare(
    `INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at)
     VALUES ('system_admin', '__system_admin__', '顺路管理员', '', 'admin', 0, ?)`,
  ).run(Date.now());
}

// 清理历史重名冲突（保留系统账号、有上报记录或最早注册的账号原名，重复账号自动截断前缀并追加序号后缀）
{
  const dupGroups = db
    .prepare(
      `SELECT LOWER(nickname) AS lname FROM users GROUP BY LOWER(nickname) HAVING COUNT(*) > 1`,
    )
    .all() as { lname: string }[];
  for (const g of dupGroups) {
    const members = db
      .prepare(
        `SELECT u.id, u.nickname,
          (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id) AS issue_cnt
         FROM users u
         WHERE LOWER(u.nickname) = ?
         ORDER BY CASE WHEN u.id = 'system_admin' THEN 0 ELSE 1 END, issue_cnt DESC, u.created_at ASC`,
      )
      .all(g.lname) as { id: string; nickname: string; issue_cnt: number }[];
    for (let idx = 1; idx < members.length; idx++) {
      let suffix = idx + 1;
      const makeCandidate = (n: number) => {
        const suf = `_${n}`;
        return `${members[idx].nickname.slice(0, Math.max(1, 16 - suf.length))}${suf}`;
      };
      let candidate = makeCandidate(suffix);
      while (db.prepare('SELECT 1 FROM users WHERE LOWER(nickname) = LOWER(?)').get(candidate)) {
        suffix++;
        candidate = makeCandidate(suffix);
      }
      db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(candidate, members[idx].id);
    }
  }
}

db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nickname_unique ON users(nickname COLLATE NOCASE)');

export type User = {
  id: string;
  token: string;
  nickname: string;
  password_hash: string;
  role: 'user' | 'admin';
  is_guest: number;
  created_at: number;
};

export type IssueStatus = 'pending' | 'reported' | 'processing' | 'fixed';
export type PassStatus = '' | 'passable' | 'blocked';

export type IssueRow = {
  id: string;
  user_id: string;
  lat: number;
  lng: number;
  address: string;
  city: string;
  district: string;
  category: string;
  severity: number;
  title: string;
  description: string;
  department: string;
  channel: string;
  report_text: string;
  photo: string;
  status: IssueStatus;
  hidden: number;
  ai_verified_fixed?: number;
  ai_verify_note?: string;
  ai_verified_at?: number | null;
  handler_user_id?: string;
  handler_name?: string;
  handler_role?: string;
  handler_note?: string;
  handled_at?: number | null;
  reported_at?: number | null;
  resolved_at?: number | null;
  pass_status?: PassStatus;
  pass_at?: number | null;
  pass_user_id?: string;
  pass_by?: string;
  pass_nearby?: number;
  pass_distance?: number | null;
  pass_note?: string;
  created_at: number;
  updated_at: number;
};

/** 「参与处理」统计口径（认领/进展/通行确认/复查/办结，供个人页与城市排行榜共享单一真相源） */
export const HANDLED_UPDATE_TYPES_SQL = `'claimed','processing','passable','still_blocked','fixed','fixed_claim','recheck'`;

/** 积分：上报 +10，被确认 +2，标记已反映 +5，顺手确认他人点位通行 +3（每点位一次），认领处理他人点位 +10（每点位一次），整改复查/办结 +20（每点位一次，均排除已下架问题） */
export const POINTS_SQL = `
  (SELECT COUNT(*) FROM issues i WHERE i.user_id = u.id AND i.hidden = 0) * 10
  + (SELECT COUNT(*) FROM confirmations c JOIN issues i ON i.id = c.issue_id WHERE i.user_id = u.id AND i.hidden = 0) * 2
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type = 'reported' AND i.hidden = 0) * 5
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('passable','still_blocked') AND i.user_id <> u.id AND i.hidden = 0) * 3
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('claimed','processing') AND i.user_id <> u.id AND i.hidden = 0) * 10
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('fixed','recheck','fixed_claim') AND i.hidden = 0) * 20
`;
