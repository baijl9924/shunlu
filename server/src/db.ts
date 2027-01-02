import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { distanceMeters } from '../../shared/geo.js';
import type { IssueStatus, PassStatus } from '../../shared/passability.js';
import { PILOT_ZONES } from '../../shared/pilot.js';
import { hashToken } from './auth.js';

export type { IssueStatus, PassStatus };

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
  verified_role TEXT NOT NULL DEFAULT '',
  verified_org TEXT NOT NULL DEFAULT '',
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
  password_fp TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  analysis TEXT NOT NULL,
  photo TEXT NOT NULL,
  photo_dhash TEXT NOT NULL DEFAULT '',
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
  user_verified_at INTEGER,
  user_verified_user_id TEXT NOT NULL DEFAULT '',
  user_verified_by TEXT NOT NULL DEFAULT '',
  user_verified_profile TEXT NOT NULL DEFAULT '',
  user_verified_checks TEXT NOT NULL DEFAULT '',
  user_verified_note TEXT NOT NULL DEFAULT '',
  user_verified_nearby INTEGER NOT NULL DEFAULT 0,
  report_channel_used TEXT NOT NULL DEFAULT '',
  report_ticket_no TEXT NOT NULL DEFAULT '',
  report_receipt_photo TEXT NOT NULL DEFAULT '',
  report_submitted_user_id TEXT NOT NULL DEFAULT '',
  report_submitted_by TEXT NOT NULL DEFAULT '',
  handler_org TEXT NOT NULL DEFAULT '',
  expected_fix_at INTEGER,
  pilot_zone TEXT NOT NULL DEFAULT '',
  photo_dhash TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT 'approved',
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_issues_city ON issues(city);
CREATE INDEX IF NOT EXISTS idx_issues_user ON issues(user_id);
CREATE INDEX IF NOT EXISTS idx_issues_geo ON issues(hidden, status, lat, lng);
CREATE INDEX IF NOT EXISTS idx_issues_hidden_created ON issues(hidden, created_at DESC);

CREATE TABLE IF NOT EXISTS confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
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
  verifier_profile TEXT NOT NULL DEFAULT '',
  verify_checks TEXT NOT NULL DEFAULT '',
  ticket_no TEXT NOT NULL DEFAULT '',
  channel_used TEXT NOT NULL DEFAULT '',
  handler_org TEXT NOT NULL DEFAULT '',
  expected_fix_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_updates_issue_created ON updates(issue_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_updates_user_type ON updates(user_id, type);

CREATE TABLE IF NOT EXISTS report_cache (
  key TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_flags (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_content_flags_issue ON content_flags(issue_id, status);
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
if (!cols.includes('verified_role')) {
  db.exec("ALTER TABLE users ADD COLUMN verified_role TEXT NOT NULL DEFAULT ''");
}
if (!cols.includes('verified_org')) {
  db.exec("ALTER TABLE users ADD COLUMN verified_org TEXT NOT NULL DEFAULT ''");
}
const adminSessionCols = (db.prepare('PRAGMA table_info(admin_sessions)').all() as { name: string }[]).map((c) => c.name);
if (!adminSessionCols.includes('password_fp')) {
  db.exec("ALTER TABLE admin_sessions ADD COLUMN password_fp TEXT NOT NULL DEFAULT ''");
}
const draftCols = (db.prepare('PRAGMA table_info(drafts)').all() as { name: string }[]).map((c) => c.name);
if (!draftCols.includes('is_demo')) {
  db.exec('ALTER TABLE drafts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
}
if (!draftCols.includes('photo_dhash')) {
  db.exec("ALTER TABLE drafts ADD COLUMN photo_dhash TEXT NOT NULL DEFAULT ''");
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
if (!issueCols.includes('user_verified_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN user_verified_at INTEGER');
}
if (!issueCols.includes('user_verified_by')) {
  db.exec("ALTER TABLE issues ADD COLUMN user_verified_by TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('user_verified_profile')) {
  db.exec("ALTER TABLE issues ADD COLUMN user_verified_profile TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('user_verified_checks')) {
  db.exec("ALTER TABLE issues ADD COLUMN user_verified_checks TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('user_verified_note')) {
  db.exec("ALTER TABLE issues ADD COLUMN user_verified_note TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('user_verified_nearby')) {
  db.exec('ALTER TABLE issues ADD COLUMN user_verified_nearby INTEGER NOT NULL DEFAULT 0');
}
if (!issueCols.includes('report_channel_used')) {
  db.exec("ALTER TABLE issues ADD COLUMN report_channel_used TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('report_ticket_no')) {
  db.exec("ALTER TABLE issues ADD COLUMN report_ticket_no TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('report_receipt_photo')) {
  db.exec("ALTER TABLE issues ADD COLUMN report_receipt_photo TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('report_submitted_by')) {
  db.exec("ALTER TABLE issues ADD COLUMN report_submitted_by TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('handler_org')) {
  db.exec("ALTER TABLE issues ADD COLUMN handler_org TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('expected_fix_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN expected_fix_at INTEGER');
}
if (!issueCols.includes('user_verified_user_id')) {
  db.exec("ALTER TABLE issues ADD COLUMN user_verified_user_id TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('report_submitted_user_id')) {
  db.exec("ALTER TABLE issues ADD COLUMN report_submitted_user_id TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('pilot_zone')) {
  db.exec("ALTER TABLE issues ADD COLUMN pilot_zone TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('photo_dhash')) {
  db.exec("ALTER TABLE issues ADD COLUMN photo_dhash TEXT NOT NULL DEFAULT ''");
}
if (!issueCols.includes('review_status')) {
  db.exec("ALTER TABLE issues ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved'");
}
if (!issueCols.includes('deleted_at')) {
  db.exec('ALTER TABLE issues ADD COLUMN deleted_at INTEGER');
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
if (!updateCols.includes('verifier_profile')) {
  db.exec("ALTER TABLE updates ADD COLUMN verifier_profile TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('verify_checks')) {
  db.exec("ALTER TABLE updates ADD COLUMN verify_checks TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('ticket_no')) {
  db.exec("ALTER TABLE updates ADD COLUMN ticket_no TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('channel_used')) {
  db.exec("ALTER TABLE updates ADD COLUMN channel_used TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('handler_org')) {
  db.exec("ALTER TABLE updates ADD COLUMN handler_org TEXT NOT NULL DEFAULT ''");
}
if (!updateCols.includes('expected_fix_at')) {
  db.exec('ALTER TABLE updates ADD COLUMN expected_fix_at INTEGER');
}

// 迁移旧版复合主键 confirmations(issue_id, user_id) 到代理主键 + 局部唯一索引，
// 使多名确认过同一问题点的正式用户注销后都能完整保留确认记录与作者积分，不因 ('deleted_user') 主键碰撞丢失
export function migrateConfirmationsTable(): void {
  const confCols = (db.prepare('PRAGMA table_info(confirmations)').all() as { name: string }[]).map((c) => c.name);
  if (!confCols.includes('id')) {
    const migrateConfirmations = db.transaction(() => {
      db.exec(`
        CREATE TABLE confirmations_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id),
          created_at INTEGER NOT NULL
        );
        INSERT INTO confirmations_v2 (issue_id, user_id, created_at)
        SELECT issue_id, user_id, created_at FROM confirmations;
        DROP TABLE confirmations;
        ALTER TABLE confirmations_v2 RENAME TO confirmations;
      `);
    });
    migrateConfirmations();
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_confirmations_user ON confirmations(user_id);
    CREATE INDEX IF NOT EXISTS idx_confirmations_issue_user ON confirmations(issue_id, user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_confirmations_active_unique
      ON confirmations(issue_id, user_id) WHERE user_id <> 'deleted_user';
  `);
}
migrateConfirmationsTable();

// 补齐高频查询与聚合索引（放在列迁移之后，兼容老库平滑升级）
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_guest_created ON users(is_guest, created_at, id);
  CREATE INDEX IF NOT EXISTS idx_issues_handler ON issues(handler_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_pass_user ON issues(pass_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_user_verified_uid ON issues(user_verified_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_report_sub_uid ON issues(report_submitted_user_id);
  CREATE INDEX IF NOT EXISTS idx_issues_hidden_city_status ON issues(hidden, city, status);
  CREATE INDEX IF NOT EXISTS idx_issues_pilot ON issues(hidden, pilot_zone);
  CREATE INDEX IF NOT EXISTS idx_issues_photo ON issues(photo);
  CREATE INDEX IF NOT EXISTS idx_issues_receipt_photo ON issues(report_receipt_photo);
  CREATE INDEX IF NOT EXISTS idx_issues_dhash ON issues(photo_dhash);
  CREATE INDEX IF NOT EXISTS idx_issues_review ON issues(review_status, hidden);
  CREATE INDEX IF NOT EXISTS idx_issues_deleted ON issues(hidden, deleted_at);
  CREATE INDEX IF NOT EXISTS idx_drafts_user ON drafts(user_id);
  CREATE INDEX IF NOT EXISTS idx_drafts_created ON drafts(created_at);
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
       AND up.created_at > COALESCE((SELECT MAX(r.created_at) FROM updates r WHERE r.issue_id = issues.id AND r.type IN ('reopened','reset')), 0)),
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

// 仅执行一次历史数据 pilot_zone 回填，避免重启后覆盖管理员手动移除试点标记的排除项
{
  const done = db.prepare("SELECT value FROM app_meta WHERE key = 'pilot_zone_backfilled'").get() as { value: string } | undefined;
  if (!done) {
    const untagged = db.prepare("SELECT id, lat, lng FROM issues WHERE pilot_zone = ''").all() as {
      id: string;
      lat: number;
      lng: number;
    }[];
    const tagStmt = db.prepare('UPDATE issues SET pilot_zone = ? WHERE id = ?');
    const backfill = db.transaction(() => {
      for (const row of untagged) {
        for (const z of PILOT_ZONES) {
          if (distanceMeters({ lat: row.lat, lng: row.lng }, { lat: z.lat, lng: z.lng }) <= z.radiusMeters) {
            tagStmt.run(z.id, row.id);
            break;
          }
        }
      }
      db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('pilot_zone_backfilled', '1')").run();
    });
    backfill();
  }
}

/**
 * 一次性迁移历史免密老正式账号的明文 users.token 到 sessions（直接落库 SHA-256 哈希），
 * 并立即清除 users.token 中的明文凭据，既避免库泄漏暴露可用令牌，也防止已登出老账号重启后被复活。
 */
export function migrateLegacyPasswordlessSessions(): void {
  const migrate = db.transaction(() => {
    const legacyUsers = db
      .prepare(
        `SELECT id, token, created_at FROM users
         WHERE token <> ''
           AND id NOT IN ('system_admin', 'deleted_user')
           AND token NOT LIKE '__migrated_%'
           AND token <> '__system_admin__'
           AND is_guest = 0
           AND password_hash = ''`,
      )
      .all() as { id: string; token: string; created_at: number }[];
    const hasSessionStmt = db.prepare('SELECT 1 FROM sessions WHERE user_id = ? LIMIT 1');
    const insertSessionStmt = db.prepare('INSERT OR IGNORE INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)');
    const scrubUserTokenStmt = db.prepare('UPDATE users SET token = ? WHERE id = ?');
    for (const u of legacyUsers) {
      if (!hasSessionStmt.get(u.id)) {
        insertSessionStmt.run(hashToken(u.token), u.id, u.created_at, u.created_at + 365 * 86400_000);
      }
      scrubUserTokenStmt.run(`__migrated_${u.id}`, u.id);
    }
    db.exec("UPDATE users SET token = '__revoked__' || id WHERE id NOT IN ('system_admin', 'deleted_user') AND SUBSTR(token, 1, 2) <> '__'");
    db.exec("DELETE FROM sessions WHERE user_id IN ('system_admin', 'deleted_user') OR token = '__system_admin__'");
  });
  migrate();
}
migrateLegacyPasswordlessSessions();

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
hashStoredSessionTokens();

// 预置系统管理员与已注销用户占位实体（先解决历史同名冲突，避免唯一索引阻止插入或外键失败）
export function ensureSystemSentinels(): void {
  const ensure = db.transaction(() => {
    const renameConflicts = (reservedName: string, keepId: string) => {
      const conflict = db
        .prepare('SELECT id, nickname FROM users WHERE nickname = ? COLLATE NOCASE AND id <> ?')
        .all(reservedName, keepId) as { id: string; nickname: string }[];
      for (let i = 0; i < conflict.length; i++) {
        let suffix = i + 2;
        let next = `顺路用户_${suffix}`;
        while (db.prepare('SELECT 1 FROM users WHERE nickname = ? COLLATE NOCASE').get(next)) {
          suffix++;
          next = `顺路用户_${suffix}`;
        }
        db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(next, conflict[i].id);
      }
    };

    renameConflicts('顺路管理员', 'system_admin');
    db.prepare(
      `INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at)
       VALUES ('system_admin', '__system_admin__', '顺路管理员', '', 'admin', 0, ?)`,
    ).run(Date.now());

    renameConflicts('已注销用户', 'deleted_user');
    db.prepare(
      "INSERT OR IGNORE INTO users (id, token, nickname, password_hash, role, is_guest, created_at) VALUES ('deleted_user', '__deleted_user_sentinel__', '已注销用户', '', 'user', 0, 0)",
    ).run();
  });
  ensure();
}
ensureSystemSentinels();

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
         WHERE u.nickname = ? COLLATE NOCASE
         ORDER BY CASE WHEN u.id IN ('system_admin', 'deleted_user') THEN 0 ELSE 1 END, issue_cnt DESC, u.created_at ASC`,
      )
      .all(g.lname) as { id: string; nickname: string; issue_cnt: number }[];
    for (let idx = 1; idx < members.length; idx++) {
      let suffix = idx + 1;
      const makeCandidate = (n: number) => {
        const suf = `_${n}`;
        return `${members[idx].nickname.slice(0, Math.max(1, 16 - suf.length))}${suf}`;
      };
      let candidate = makeCandidate(suffix);
      while (db.prepare('SELECT 1 FROM users WHERE nickname = ? COLLATE NOCASE').get(candidate)) {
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
  verified_role: string;
  verified_org: string;
  is_guest: number;
  created_at: number;
};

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
  user_verified_at?: number | null;
  user_verified_user_id?: string;
  user_verified_by?: string;
  user_verified_profile?: string;
  user_verified_checks?: string;
  user_verified_note?: string;
  user_verified_nearby?: number;
  report_channel_used?: string;
  report_ticket_no?: string;
  report_receipt_photo?: string;
  report_submitted_user_id?: string;
  report_submitted_by?: string;
  handler_org?: string;
  expected_fix_at?: number | null;
  pilot_zone?: string;
  photo_dhash?: string;
  review_status?: string;
  deleted_at?: number | null;
  created_at: number;
  updated_at: number;
};

/** 「参与处理」统计口径（认领/进展/通行确认/复查/实测验收/办结，供个人页与城市排行榜共享单一真相源） */
export const HANDLED_UPDATE_TYPES_SQL = `'claimed','processing','passable','still_blocked','fixed','fixed_claim','recheck','user_verified','walkthrough_failed'`;

/**
 * 公益贡献积分口径：
 * - 通行确认（现在能走/还挡着）与实测走通均不计积分，杜绝用积分诱导误报“安全可走”，单独记录“帮助出行次数”；
 * - 上报路障每日上限计 5 条（50 分/天），仅审核公开记录计分；
 * - 仅正式账号的「我也遇到」计 +2 分，访客确认不给发布者刷分；
 * - 标记已反映 +5、跟进处理他人点位 +10、整改复查/办结 +20（每点位一次，均排除已下架问题）。
 */
export const POINTS_SQL = `
  COALESCE((
    SELECT SUM(MIN(day_cnt, 5)) FROM (
      SELECT CAST((i.created_at + 28800000) / 86400000 AS INTEGER) AS d, COUNT(*) AS day_cnt
      FROM issues i
      WHERE i.user_id = u.id AND i.hidden = 0 AND COALESCE(i.review_status, 'approved') = 'approved'
      GROUP BY d
    )
  ), 0) * 10
  + (SELECT COUNT(*) FROM confirmations c JOIN issues i ON i.id = c.issue_id JOIN users cu ON cu.id = c.user_id WHERE i.user_id = u.id AND i.hidden = 0 AND cu.is_guest = 0) * 2
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type = 'reported' AND i.hidden = 0) * 5
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('claimed','processing') AND i.user_id <> u.id AND i.hidden = 0) * 10
  + (SELECT COUNT(DISTINCT up.issue_id) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.user_id = u.id AND up.type IN ('fixed','recheck','fixed_claim') AND (up.type <> 'recheck' OR i.user_id <> u.id) AND i.hidden = 0) * 20
`;
