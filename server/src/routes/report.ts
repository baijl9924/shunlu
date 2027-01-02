import { Hono } from 'hono';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HANDLE_OVERDUE_FIX_MS, REPORT_OVERDUE_ACCEPT_MS } from '../../../shared/passability.js';
import { AI_MOCK, CATEGORIES, summarizeCityWithMeta } from '../ai.js';
import { db, HANDLED_UPDATE_TYPES_SQL, type IssueRow } from '../db.js';
import { TtlLruCache } from '../lib/cache.js';
import { clientIp, now, rateLimit } from '../lib/http.js';
import { ISSUE_SELECT, loadVerifiedProfilesMap, publicIssue, walkthroughValidSql } from '../lib/issues.js';

export const reportRoutes = new Hono();

const AI_IP_HOURLY_LIMIT = Number(process.env.AI_IP_HOURLY_LIMIT || 120);
const statsCache = new TtlLruCache<string, unknown>(4, 10_000);
const leaderboardCache = new TtlLruCache<string, unknown>(64, 10_000);
const useHotCache = () => process.env.SHUNLU_TEST_IN_MEMORY !== '1';

export function invalidateHotStatsCaches(): void {
  statsCache.clear();
  leaderboardCache.clear();
}

const VERSION_FILE = path.resolve(import.meta.dirname, '../../../version.json');
let cachedVersion: { mtimeMs: number; data: Record<string, unknown> } | null = null;

/** 缓存 version.json（按 mtime 自动失效），避免每次请求重复同步磁盘 I/O */
function readVersion(): Record<string, unknown> {
  try {
    const stat = fs.statSync(VERSION_FILE);
    if (cachedVersion && cachedVersion.mtimeMs === stat.mtimeMs) return cachedVersion.data;
    const data = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    cachedVersion = { mtimeMs: stat.mtimeMs, data };
    return data;
  } catch {
    return { version: '1.0.0', versionCode: 1, notes: '', apkUrl: 'https://www.shunlu.org/shunlu.apk' };
  }
}

reportRoutes.get('/api/version', (c) => {
  c.header('cache-control', 'no-cache');
  return c.json(readVersion());
});

reportRoutes.get('/api/config', (c) => {
  c.header('cache-control', 'public, max-age=60');
  return c.json({ tmapKey: process.env.TMAP_KEY?.trim() || '', aiMock: AI_MOCK, categories: CATEGORIES });
});

reportRoutes.get('/api/stats', (c) => {
  if (useHotCache()) {
    const cached = statsCache.get('global');
    if (cached) return c.json(cached);
  }
  const t = now();
  const s = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM issues WHERE hidden = 0) AS issues,
        (SELECT COUNT(*) FROM issues WHERE hidden = 0 AND status = 'processing') AS processing,
        (SELECT COUNT(*) FROM issues WHERE hidden = 0 AND status = 'fixed') AS fixed,
        (SELECT COUNT(*) FROM issues i WHERE i.hidden = 0 AND i.status = 'fixed' AND ${walkthroughValidSql('i')}) AS userVerified,
        (SELECT COUNT(*) FROM issues i WHERE i.hidden = 0 AND i.status = 'fixed' AND NOT ${walkthroughValidSql('i')}) AS awaitingVerify,
        (SELECT COUNT(*) FROM confirmations c JOIN issues i ON i.id = c.issue_id WHERE i.hidden = 0) AS confirmations,
        (SELECT COUNT(*) FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.type IN ('passable','still_blocked') AND i.hidden = 0) AS passChecks,
        (SELECT COUNT(DISTINCT city) FROM issues WHERE hidden = 0 AND city <> '') AS cities,
        (SELECT COUNT(*) FROM users WHERE is_guest = 0 AND id NOT IN ('system_admin', 'deleted_user')) AS users`,
    )
    .get(t, t);
  if (useHotCache()) statsCache.set('global', s);
  return c.json(s);
});

/** 排行榜：使用预聚合 CTE 与 POINTS_SQL 保持严格一致（安全通行确认与走通确认不计分，访客确认不加分，上报每日上限 5 条） */
reportRoutes.get('/api/leaderboard', (c) => {
  if (!rateLimit(`lb:ip:${clientIp(c)}`, 120, 600_000)) {
    return c.json({ error: '排行榜查询过于频繁，请稍后再试' }, 429);
  }
  const city = (c.req.query('city') || '').trim().slice(0, 32);
  if (useHotCache()) {
    const cached = leaderboardCache.get(city);
    if (cached) return c.json(cached);
  }
  const cities = db
    .prepare(
      `SELECT city, COUNT(*) AS issues, SUM(status = 'fixed') AS fixed, COUNT(DISTINCT user_id) AS users
       FROM issues WHERE hidden = 0 AND city <> '' GROUP BY city ORDER BY issues DESC LIMIT 50`,
    )
    .all();
  // 校验未知城市名，防止随机 ?city= 参数穿透击穿 LRU 缓存并重复执行 7-CTE 全表聚合
  if (city && !db.prepare('SELECT 1 FROM issues WHERE hidden = 0 AND city = ? LIMIT 1').get(city)) {
    return c.json({ users: [], cities });
  }
  const users = db
    .prepare(
      `WITH
        issue_daily AS (
          SELECT user_id, CAST((created_at + 28800000) / 86400000 AS INTEGER) AS d, COUNT(*) AS day_cnt
          FROM issues
          WHERE hidden = 0 AND COALESCE(review_status, 'approved') = 'approved'
            AND (@city = '' OR city = @city)
          GROUP BY user_id, d
        ),
        issue_pts AS (
          SELECT user_id,
                 SUM(MIN(day_cnt, 5)) AS capped_cnt,
                 SUM(day_cnt) AS city_cnt
          FROM issue_daily
          GROUP BY user_id
        ),
        confirm_pts AS (
          SELECT i.user_id, COUNT(*) AS cnt
          FROM confirmations c
          JOIN issues i ON i.id = c.issue_id
          JOIN users cu ON cu.id = c.user_id
          WHERE i.hidden = 0 AND cu.is_guest = 0
            AND (@city = '' OR i.city = @city)
          GROUP BY i.user_id
        ),
        report_pts AS (
          SELECT up.user_id, COUNT(DISTINCT up.issue_id) AS cnt
          FROM updates up JOIN issues i ON i.id = up.issue_id
          WHERE up.type = 'reported' AND i.hidden = 0
            AND (@city = '' OR i.city = @city)
          GROUP BY up.user_id
        ),
        handle_pts AS (
          SELECT up.user_id, COUNT(DISTINCT up.issue_id) AS cnt
          FROM updates up JOIN issues i ON i.id = up.issue_id
          WHERE up.type IN ('claimed','processing') AND i.user_id <> up.user_id AND i.hidden = 0
            AND (@city = '' OR i.city = @city)
          GROUP BY up.user_id
        ),
        recheck_pts AS (
          SELECT up.user_id, COUNT(DISTINCT up.issue_id) AS cnt
          FROM updates up JOIN issues i ON i.id = up.issue_id
          WHERE up.type IN ('fixed','recheck','fixed_claim')
            AND (up.type <> 'recheck' OR i.user_id <> up.user_id)
            AND i.hidden = 0
            AND (@city = '' OR i.city = @city)
          GROUP BY up.user_id
        ),
        handled_city AS (
          SELECT user_id, COUNT(DISTINCT issue_id) AS cnt
          FROM (
            SELECT up.user_id, up.issue_id
            FROM updates up JOIN issues i ON i.id = up.issue_id
            WHERE i.hidden = 0
              AND (@city = '' OR i.city = @city)
              AND up.type IN (${HANDLED_UPDATE_TYPES_SQL})
            UNION ALL
            SELECT i.handler_user_id AS user_id, i.id AS issue_id
            FROM issues i
            WHERE i.hidden = 0
              AND i.handler_user_id <> ''
              AND (@city = '' OR i.city = @city)
          )
          GROUP BY user_id
        )
       SELECT u.id, u.nickname,
              COALESCE(ip.capped_cnt, 0) * 10
                + COALESCE(cp.cnt, 0) * 2
                + COALESCE(rp.cnt, 0) * 5
                + COALESCE(hp.cnt, 0) * 10
                + COALESCE(rc.cnt, 0) * 20 AS points,
              COALESCE(ip.city_cnt, 0) AS issues,
              COALESCE(hc.cnt, 0) AS handled
       FROM users u
       LEFT JOIN issue_pts ip ON ip.user_id = u.id
       LEFT JOIN confirm_pts cp ON cp.user_id = u.id
       LEFT JOIN report_pts rp ON rp.user_id = u.id
       LEFT JOIN handle_pts hp ON hp.user_id = u.id
       LEFT JOIN recheck_pts rc ON rc.user_id = u.id
       LEFT JOIN handled_city hc ON hc.user_id = u.id
       WHERE u.is_guest = 0 AND u.id NOT IN ('system_admin', 'deleted_user')
         AND (COALESCE(ip.capped_cnt, 0) * 10 + COALESCE(cp.cnt, 0) * 2 + COALESCE(rp.cnt, 0) * 5 + COALESCE(hp.cnt, 0) * 10 + COALESCE(rc.cnt, 0) * 20) > 0
       ORDER BY points DESC
       LIMIT 50`,
    )
    .all({ city });

  const result = { users, cities };
  if (useHotCache()) leaderboardCache.set(city, result);
  return c.json(result);
});

// 同一份统计的并发请求共用生成任务。数据变化后即使旧请求较晚完成，也只会写入旧键；短暂失败冷却 60 秒防止上游抖动时雪崩重试。
const pendingSummaries = new Map<string, Promise<string>>();
const recentSummaryFallback = new TtlLruCache<string, string>(128, 60_000);

async function reportSummary(
  city: string,
  district: string,
  scope: string,
  stats: object,
  ip: string,
): Promise<{ ok: true; summary: string } | { ok: false; status: 429; error: string }> {
  const mode = AI_MOCK ? 'mock' : process.env.QWEN_TEXT_MODEL || 'qwen-plus';
  const key = crypto.createHash('sha256').update(JSON.stringify([city, district, mode, stats])).digest('hex');
  const cached = db.prepare('SELECT summary FROM report_cache WHERE key = ? AND created_at >= ?')
    .get(key, now() - 86400_000) as { summary: string } | undefined;
  if (cached) return { ok: true, summary: cached.summary };
  const fb = recentSummaryFallback.get(key);
  if (fb !== undefined) return { ok: true, summary: fb };
  const pending = pendingSummaries.get(key);
  if (pending) return { ok: true, summary: await pending };
  if (!rateLimit(`ai:ip:${ip}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
    return { ok: false, status: 429, error: '当前网络 AI 报告生成请求过多，请稍后再试' };
  }
  const task = summarizeCityWithMeta(scope, stats)
    .then(({ summary, isFallback }) => {
      if (!isFallback) {
        recentSummaryFallback.delete(key);
        db.prepare('INSERT OR REPLACE INTO report_cache (key, summary, created_at) VALUES (?, ?, ?)').run(key, summary, now());
      } else {
        recentSummaryFallback.set(key, summary, 60_000);
      }
      return summary;
    })
    .finally(() => pendingSummaries.delete(key));
  pendingSummaries.set(key, task);
  return { ok: true, summary: await task };
}

reportRoutes.get('/api/report', async (c) => {
  if (!rateLimit(`report:ip:${clientIp(c)}`, 60, 600_000)) {
    return c.json({ error: '报告查询过于频繁，请稍后再试' }, 429);
  }
  const city = c.req.query('city') || '';
  const district = c.req.query('district') || '';
  const where = ['hidden = 0'];
  const params: string[] = [];
  if (city) (where.push('city = ?'), params.push(city));
  if (district) (where.push('district = ?'), params.push(district));
  const w = where.join(' AND ');
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(status='fixed'), 0) AS fixed, COALESCE(SUM(status='processing'), 0) AS processing,
              COALESCE(SUM(status='reported'), 0) AS reported, COALESCE(SUM(severity=3), 0) AS severe, COUNT(DISTINCT user_id) AS users
       FROM issues WHERE ${w}`,
    )
    .get(...params) as Record<string, number>;
  const byCategory = db.prepare(`SELECT category, COUNT(*) AS n FROM issues WHERE ${w} GROUP BY category ORDER BY n DESC, category`).all(...params);
  const byDistrict = db
    .prepare(`SELECT city, district, COUNT(*) AS n, SUM(status='fixed') AS fixed
              FROM issues WHERE ${w} AND district <> '' GROUP BY city, district ORDER BY n DESC, city, district LIMIT 20`)
    .all(...params);
  // 统计范围可以只包括一个区，但切换栏始终列出该市所有有记录的区县。
  const districtOptions = city ? db.prepare(
    `SELECT district, COUNT(*) AS n FROM issues WHERE hidden = 0 AND city = ? AND district <> ''
     GROUP BY district ORDER BY n DESC, district`,
  ).all(city) : [];
  const wi = where.map((x) => `i.${x}`).join(' AND ');
  const topRows = db.prepare(`${ISSUE_SELECT} WHERE ${wi} ORDER BY confirm_count DESC, i.severity DESC, i.id LIMIT 5`).all(...params) as IssueRow[];
  const topVpMap = loadVerifiedProfilesMap(topRows);
  const top = topRows.map((r) => publicIssue(r, topVpMap.get(r.id)));
  const scope = city ? city + district : district ? `全国同名区县（${district}）` : '全国';

  const tsNow = now();
  const closedLoop = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN i.status = 'fixed' AND ${walkthroughValidSql('i')} THEN 1 ELSE 0 END), 0) AS userVerified,
         COALESCE(SUM(CASE WHEN i.status = 'fixed' AND NOT ${walkthroughValidSql('i')} THEN 1 ELSE 0 END), 0) AS awaitingVerify,
         COALESCE(SUM(CASE WHEN i.report_ticket_no <> '' OR i.report_receipt_photo <> '' THEN 1 ELSE 0 END), 0) AS withTicket,
         COALESCE(SUM(CASE
           WHEN i.status = 'reported' AND i.reported_at IS NOT NULL AND i.reported_at <= ? THEN 1
           WHEN i.status = 'processing' AND (
             (i.expected_fix_at IS NOT NULL AND i.expected_fix_at < ?)
             OR (i.expected_fix_at IS NULL AND i.handled_at IS NOT NULL AND i.handled_at <= ?)
           ) THEN 1
           ELSE 0
         END), 0) AS overdue
       FROM issues i WHERE ${wi}`,
    )
    .get(tsNow, tsNow, tsNow - REPORT_OVERDUE_ACCEPT_MS, tsNow, tsNow - HANDLE_OVERDUE_FIX_MS, ...params) as Record<string, number>;

  let summary = '';
  if (total.n > 0) {
    const sumRes = await reportSummary(
      city,
      district,
      scope,
      {
        total,
        closedLoop,
        byCategory,
        byDistrict,
        top: top.map((t) => ({ title: t.title, address: t.address, confirm: t.confirmCount, severity: t.severity })),
      },
      clientIp(c),
    );
    if (!sumRes.ok) return c.json({ error: sumRes.error }, sumRes.status);
    summary = sumRes.summary;
  }
  return c.json({ scope, total, closedLoop, byCategory, byDistrict, districtOptions, top, summary, generatedAt: now() });
});
