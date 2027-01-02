import { Hono } from 'hono';
import fs from 'node:fs';
import path from 'node:path';
import { getPilotZone, PILOT_ZONES } from '../../../shared/pilot.js';
import { CATEGORIES, generateReport, type Analysis } from '../ai.js';
import { db, type IssueRow } from '../db.js';
import { reverseGeocode } from '../geo.js';
import { parseManualRegions, pixelate, readImageSize, saveImage, UPLOAD_DIR } from '../image.js';
import { clientIp, GUEST_DAILY_ISSUES, isValidLatLng, now, parseCoordinate, rateLimit, uid } from '../lib/http.js';
import {
  browseIssues,
  canEditIssueReportReceipt,
  detectPilotZoneForCoord,
  findNearbyDuplicates,
  ISSUE_SELECT,
  isUserSelfResolver,
  latestReopenTs,
  loadVerifiedProfilesMap,
  publicIssue,
  queryActionableIssues,
  queryPilotZoneOverview,
} from '../lib/issues.js';
import { removeUploadQuietly, runTxWithPhotoCleanup } from '../lib/media.js';
import { moderatePublicText } from '../lib/moderation.js';
import { getUser, isAdmin } from '../lib/session.js';
import { findDuplicatePhotoByDHash } from './drafts.js';
import { invalidateHotStatsCaches } from './report.js';

const AI_IP_HOURLY_LIMIT = Number(process.env.AI_IP_HOURLY_LIMIT || 120);

export const issueRoutes = new Hono();

const inflightDrafts = new Set<string>();

function sanitizeGeoText(raw: unknown, maxLen: number): string {
  return String(raw || '')
    .replace(/[\r\n\t<>]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

// ---------- 50 米内同位置自动防重复检测 ----------
issueRoutes.get('/api/issues/nearby', (c) => {
  if (!rateLimit(`nearby:${clientIp(c)}`, 120, 600_000)) return c.json({ error: '请求过于频繁' }, 429);
  const lat = parseCoordinate(c.req.query('lat'));
  const lng = parseCoordinate(c.req.query('lng'));
  if (!isValidLatLng(lat, lng)) return c.json({ error: '坐标无效' }, 400);
  const radius = Number(c.req.query('radius')) || 50;
  const category = c.req.query('category') || undefined;
  const user = getUser(c);
  const items = findNearbyDuplicates({
    lat,
    lng,
    radiusMeters: radius,
    category,
    userId: user?.id ?? null,
    limit: 5,
  });
  return c.json({ radius: Math.max(10, Math.min(200, Math.round(radius))), items });
});

// ---------- 附近待顺手确认 & 问题处理台聚合清单 ----------
issueRoutes.get('/api/issues/actionable', (c) => {
  if (!rateLimit(`actionable:${clientIp(c)}`, 120, 600_000)) return c.json({ error: '请求过于频繁' }, 429);
  const lat = parseCoordinate(c.req.query('lat'));
  const lng = parseCoordinate(c.req.query('lng'));
  const validPos = isValidLatLng(lat, lng);
  const city = c.req.query('city') || undefined;
  const pilotZone = c.req.query('pilotZone') || undefined;
  const status = c.req.query('status') || '';
  if (
    status !== '' &&
    status !== 'pending' &&
    status !== 'reported' &&
    status !== 'processing' &&
    status !== 'fixed' &&
    status !== 'need_confirm' &&
    status !== 'awaiting_verify'
  ) {
    return c.json({ error: '处理状态无效' }, 400);
  }
  const offset = Number(c.req.query('offset') ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return c.json({ error: '分页位置无效' }, 400);
  const limit = Number(c.req.query('limit')) || 40;
  const result = queryActionableIssues({
    lat: validPos ? lat : null,
    lng: validPos ? lng : null,
    city,
    pilotZone,
    status,
    limit,
    offset,
  });
  return c.json(result);
});

// ---------- 校园/社区单点闭环试点看板 ----------
issueRoutes.get('/api/pilots', (c) => {
  if (!rateLimit(`pilots:${clientIp(c)}`, 120, 60_000)) return c.json({ error: '请求过于频繁' }, 429);
  const list = PILOT_ZONES.map((z) => {
    const ov = queryPilotZoneOverview(z);
    return { zone: ov.zone, scopeNote: ov.scopeNote, funnel: ov.funnel };
  });
  return c.json(list);
});

issueRoutes.get('/api/pilots/:id', (c) => {
  if (!rateLimit(`pilots:${clientIp(c)}`, 120, 60_000)) return c.json({ error: '请求过于频繁' }, 429);
  const zone = getPilotZone(c.req.param('id'));
  if (!zone) return c.json({ error: '试点专区不存在' }, 404);
  return c.json(queryPilotZoneOverview(zone));
});

// ---------- 问题点 CRUD ----------
issueRoutes.post('/api/issues', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录' }, 401);
  if (user.is_guest) {
    const todayCount = (
      db.prepare('SELECT COUNT(*) AS n FROM issues WHERE user_id = ? AND created_at > ?').get(user.id, now() - 86400_000) as {
        n: number;
      }
    ).n;
    if (todayCount >= GUEST_DAILY_ISSUES) {
      return c.json({ error: `访客每日最多可发布 ${GUEST_DAILY_ISSUES} 条路障标记，升级正式账号即可解除限制并入榜` }, 429);
    }
    if (!rateLimit(`issue:guest:ip:${clientIp(c)}`, 12, 86400_000)) {
      return c.json({ error: '当前网络今日访客发布已达上限，请注册或登录正式账号' }, 429);
    }
  } else if (!rateLimit(`issue:${user.id}`, 20, 3600_000)) {
    return c.json({ error: '提交过于频繁，请稍后再试' }, 429);
  }
  if (!rateLimit(`ai:ip:${clientIp(c)}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
    return c.json({ error: '当前网络请求过于频繁，请稍后再试' }, 429);
  }
  const body = await c.req.parseBody();
  const draftId = String(body.draftId || '').trim();
  const lockKey = `${user.id}:${draftId}`;
  if (!draftId) return c.json({ error: '草稿不存在、无权限或已提交' }, 400);
  if (inflightDrafts.has(lockKey)) {
    return c.json({ error: '正在提交该记录，请勿重复点击' }, 409);
  }
  inflightDrafts.add(lockKey);

  try {
    const draft = db.prepare('SELECT * FROM drafts WHERE id = ? AND user_id = ?').get(draftId, user.id) as
      | { id: string; analysis: string; photo: string; photo_dhash?: string; is_demo: number }
      | undefined;
    if (!draft) return c.json({ error: '草稿不存在、无权限或已提交' }, 400);
    if (draft.is_demo) return c.json({ error: '示例图试玩仅用于预览体验，不会写入公共地图' }, 400);
    const a = JSON.parse(draft.analysis) as Analysis;

    const lat = parseCoordinate(body.lat);
    const lng = parseCoordinate(body.lng);
    if (!isValidLatLng(lat, lng)) return c.json({ error: '缺少有效位置信息' }, 400);

    const category = CATEGORIES.includes(body.category as any) ? String(body.category) : a.category;
    const severity = [1, 2, 3].includes(Number(body.severity)) ? Number(body.severity) : a.severity;
    const title = String(body.title || a.title).trim().slice(0, 20) || a.title;
    const description = String(body.description || a.description).trim().slice(0, 200);
    const titleMod = moderatePublicText(title, { fieldLabel: '问题标题' });
    if (!titleMod.ok) return c.json({ error: titleMod.error }, 400);
    const descMod = moderatePublicText(description, { fieldLabel: '问题描述' });
    if (!descMod.ok) return c.json({ error: descMod.error }, 400);
    const reqAddress = sanitizeGeoText(body.address, 120);
    const reqCity = sanitizeGeoText(body.city, 32);
    const reqDistrict = sanitizeGeoText(body.district, 32);
    const addrMod = moderatePublicText(reqAddress, { fieldLabel: '地点描述' });
    if (!addrMod.ok) return c.json({ error: addrMod.error }, 400);
    const cityMod = moderatePublicText(reqCity, { fieldLabel: '城市名称' });
    if (!cityMod.ok) return c.json({ error: cityMod.error }, 400);
    const distMod = moderatePublicText(reqDistrict, { fieldLabel: '区县名称' });
    if (!distMod.ok) return c.json({ error: distMod.error }, 400);
    // 优先采用服务端逆地理编码结果确定城市/区县，防止客户端伪造任意城市名污染全国导航；外部服务不可用时回退至已限长的客户端字段
    const resolved = await reverseGeocode(lat, lng);
    const geo = {
      address: reqAddress || sanitizeGeoText(resolved.address, 120),
      city: sanitizeGeoText(resolved.city, 32) || reqCity,
      district: sanitizeGeoText(resolved.district, 32) || reqDistrict,
    };

    const reportText = await generateReport(
      {
        category,
        title,
        description,
        address: geo.address,
        department: a.department,
        channel: a.channel,
        severity,
        time: new Date(),
      },
      { signal: c.req.raw.signal },
    );

    // 先落盘到 issues 目录，再在事务内原子校验访客每日额度并消费草稿，彻底消除双击重复提交与并发超发竞态
    const id = uid();
    const t = now();
    const draftFull = path.join(UPLOAD_DIR, draft.photo);
    let stagedPhoto = '';

    try {
      const draftBuf = await fs.promises.readFile(draftFull);
      if (typeof body.manualRegions === 'string' && body.manualRegions.trim()) {
        const { width, height } = await readImageSize(draftBuf);
        const manual = width > 0 && height > 0 ? parseManualRegions(body.manualRegions, width, height) : [];
        if (manual.length > 0) {
          const manualBlock = Math.max(10, Math.round(Math.max(width, height) / 40));
          const blurred = await pixelate(draftBuf, manual, manualBlock);
          stagedPhoto = await saveImage(blurred, 'issues');
        } else {
          stagedPhoto = await saveImage(draftBuf, 'issues');
        }
      } else {
        stagedPhoto = await saveImage(draftBuf, 'issues');
      }
    } catch {
      return c.json({ error: '草稿照片已失效或已提交，请重新拍照' }, 400);
    }

    // 试点归属严格按坐标半径计算；若照片感知指纹与已有公开记录高度一致（汉明距离 <= 6），自动转入人工复核，防重复网图直接上地图
    const pilotZone = detectPilotZoneForCoord(lat, lng);
    const photoDhash = draft.photo_dhash || '';
    const adminActor = isAdmin(c);
    const commitIssue = db.transaction(() => {
      if (user.is_guest) {
        const todayCount = (
          db.prepare('SELECT COUNT(*) AS n FROM issues WHERE user_id = ? AND created_at > ?').get(user.id, t - 86400_000) as {
            n: number;
          }
        ).n;
        if (todayCount >= GUEST_DAILY_ISSUES) {
          return {
            ok: false as const,
            status: 429 as const,
            error: `访客每日最多可发布 ${GUEST_DAILY_ISSUES} 条路障标记，升级正式账号即可解除限制并入榜`,
          };
        }
      }
      const del = db.prepare('DELETE FROM drafts WHERE id = ? AND user_id = ? AND is_demo = 0').run(draft.id, user.id);
      if (del.changes !== 1) {
        return { ok: false as const, status: 400 as const, error: '草稿不存在、无权限或已提交' };
      }
      const dupMatch = !adminActor && photoDhash ? findDuplicatePhotoByDHash(photoDhash) : null;
      const pendingReview = !!dupMatch;
      db.prepare(
        `INSERT INTO issues (id, user_id, lat, lng, address, city, district, category, severity, title, description,
          department, channel, report_text, photo, status, hidden, pilot_zone, photo_dhash, review_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        user.id,
        lat,
        lng,
        geo.address,
        geo.city,
        geo.district,
        category,
        severity,
        title,
        description,
        a.department,
        a.channel,
        reportText,
        stagedPhoto,
        pendingReview ? 1 : 0,
        pilotZone,
        photoDhash,
        pendingReview ? 'pending_review' : 'approved',
        t,
        t,
      );
      db.prepare('DELETE FROM report_cache').run();
      return { ok: true as const, pendingReview };
    });

    const committed = await runTxWithPhotoCleanup(stagedPhoto, commitIssue);
    if (!committed.ok) return c.json({ error: committed.error }, committed.status);

    invalidateHotStatsCaches();
    await removeUploadQuietly(draft.photo);
    return c.json({
      id,
      ...(committed.pendingReview
        ? { pendingReview: true, message: '检测到与已有记录高度相似的照片，已转入人工复核，核实通过后将在地图公开' }
        : {}),
    });
  } finally {
    inflightDrafts.delete(lockKey);
  }
});

// 城市导航独立聚合，不受首页当前页、关键词和分类的影响。
issueRoutes.get('/api/issues/cities', (c) => {
  if (!rateLimit(`cities:${clientIp(c)}`, 180, 60_000)) return c.json({ error: '请求过于频繁' }, 429);
  const rows = db.prepare(`
    WITH ranked AS (
      SELECT city, lat, lng, COUNT(*) OVER (PARTITION BY city) AS count,
             ROW_NUMBER() OVER (PARTITION BY city ORDER BY created_at DESC, id) AS position
      FROM issues WHERE hidden = 0 AND city <> ''
    )
    SELECT city, lat, lng, count FROM ranked WHERE position = 1 ORDER BY count DESC, city
  `).all();
  return c.json(rows);
});

issueRoutes.get('/api/issues', (c) => {
  if (!rateLimit(`issues:list:${clientIp(c)}`, 300, 60_000)) return c.json({ error: '请求过于频繁' }, 429);
  // 旧客户端继续接收数组。新客户端用 paged=1 获取分页元数据。
  const paged = c.req.query('paged') === '1';
  const offset = Number(c.req.query('offset') ?? 0);
  const limit = Number(c.req.query('limit') ?? (paged ? 60 : 1000));
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return c.json({ error: '分页参数无效' }, 400);
  }
  const sort = c.req.query('sort') || 'latest';
  if (sort !== 'latest' && sort !== 'nearest') return c.json({ error: '排序方式无效' }, 400);
  let origin;
  if (sort === 'nearest') {
    const lat = parseCoordinate(c.req.query('lat'));
    const lng = parseCoordinate(c.req.query('lng'));
    if (!isValidLatLng(lat, lng)) return c.json({ error: '距离排序需要有效的位置' }, 400);
    origin = { lat, lng };
  }
  const result = browseIssues({
    city: c.req.query('city'),
    category: c.req.query('category'),
    status: c.req.query('status'),
    pilotZone: c.req.query('pilotZone'),
    keyword: c.req.query('q')?.trim() || '',
    origin,
    limit,
    offset,
  });
  return c.json(paged ? result : result.items);
});

issueRoutes.get('/api/issues/:id', (c) => {
  if (!rateLimit(`issues:detail:${clientIp(c)}`, 300, 60_000)) return c.json({ error: '请求过于频繁' }, 429);
  const user = getUser(c);
  const row = db.prepare(`${ISSUE_SELECT} WHERE i.id = ?`).get(c.req.param('id')) as IssueRow | undefined;
  if (!row || row.hidden) return c.json({ error: '问题点不存在或已下架' }, 404);
  const updates = db
    .prepare(
      `SELECT up.id, up.type, up.note, up.photo, up.ai_verdict AS aiVerdict, up.ai_confidence AS aiConfidence,
              up.ai_reason AS aiReason, up.role_label AS roleLabel, up.nearby, up.distance_meters AS distanceMeters,
              up.verifier_profile AS verifierProfile, up.verify_checks AS verifyChecks,
              up.ticket_no AS ticketNo, up.channel_used AS channelUsed,
              up.handler_org AS handlerOrg, up.expected_fix_at AS expectedFixAt,
              up.created_at AS createdAt, COALESCE(NULLIF(up.actor_name, ''), u.nickname) AS nickname
       FROM updates up JOIN users u ON u.id = up.user_id WHERE up.issue_id = ? ORDER BY up.created_at ASC`,
    )
    .all(row.id)
    .map((u: any) => {
      let checks: string[] = [];
      if (u.verifyChecks) {
        try {
          const arr = JSON.parse(u.verifyChecks);
          if (Array.isArray(arr)) checks = arr.map((x: unknown) => String(x)).filter(Boolean);
        } catch {
          checks = [];
        }
      }
      return { ...u, verifyChecks: checks, nearby: !!u.nearby, photo: u.photo ? `/uploads/${u.photo}` : null };
    });
  const lastReopenTs = latestReopenTs(row.id);
  const confirmed = user
    ? !!db.prepare('SELECT 1 FROM confirmations WHERE issue_id = ? AND user_id = ?').get(row.id, user.id)
    : false;
  const reportedByMe = user
    ? !!db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'reported' AND created_at > ?")
        .get(row.id, user.id, lastReopenTs)
    : false;
  const adminActor = isAdmin(c);
  const canManage = adminActor || (!!user && user.id === row.user_id);
  const isHandler = !!user && !!row.handler_user_id && row.handler_user_id === user.id;
  const isSelfResolver = user ? isUserSelfResolver(row, user.id) : false;
  // 未登录访客在首次提交时会自动创建游客会话（ensureSession），展示层按“潜在访客”评估是否可登记回执，避免空白 pending 点位误显示“已锁定”
  const canEditReportReceipt = canEditIssueReportReceipt(row, user || { id: '', is_guest: 1 }, adminActor);
  const verifiedProfiles = loadVerifiedProfilesMap([row]).get(row.id) || [];
  return c.json({
    ...publicIssue(row, verifiedProfiles),
    updates,
    confirmed,
    reportedByMe,
    mine: user?.id === row.user_id,
    canManage,
    isHandler,
    isSelfResolver,
    canEditReportReceipt,
  });
});

issueRoutes.patch('/api/issues/:id', async (c) => {
  const user = getUser(c);
  if (!user && !isAdmin(c)) return c.json({ error: '请先登录' }, 401);
  if (user) {
    const okLimit = user.is_guest
      ? rateLimit(`patch:guest:${user.id}`, 10, 3600_000) && rateLimit(`patch:guest:ip:${clientIp(c)}`, 20, 3600_000)
      : rateLimit(`patch:user:${user.id}`, 30, 3600_000);
    if (!okLimit) return c.json({ error: '编辑次数过多，请稍后再试' }, 429);
  }
  const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);
  if (!isAdmin(c) && issue.user_id !== user?.id) return c.json({ error: '无权修改他人的标记' }, 403);
  const body = await c.req.json().catch(() => ({}));
  const trimmedTitle = body.title !== undefined ? String(body.title).trim().slice(0, 20) : '';
  const title = trimmedTitle || issue.title;
  const description = body.description !== undefined ? String(body.description).trim().slice(0, 200) : issue.description;
  const titleMod = moderatePublicText(title, { fieldLabel: '问题标题' });
  if (!titleMod.ok) return c.json({ error: titleMod.error }, 400);
  const descMod = moderatePublicText(description, { fieldLabel: '问题描述' });
  if (!descMod.ok) return c.json({ error: descMod.error }, 400);
  const nextCategory = CATEGORIES.includes(body.category) ? String(body.category) : issue.category;
  const nextSeverity = [1, 2, 3].includes(Number(body.severity)) ? Number(body.severity) : issue.severity;
  const adminActor = isAdmin(c);
  if (issue.status === 'fixed' && !adminActor && (nextCategory !== issue.category || nextSeverity !== issue.severity)) {
    return c.json({ error: '该点位已标为「已整改」，非管理员不能更改问题分类或严重程度' }, 400);
  }
  const category = nextCategory;
  const severity = nextSeverity;
  const changed =
    title !== issue.title || description !== issue.description || category !== issue.category || severity !== issue.severity;
  if (changed && !rateLimit(`ai:ip:${clientIp(c)}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
    return c.json({ error: '当前网络 AI 请求过多，请稍后再试' }, 429);
  }
  const reportText = changed
    ? await generateReport(
        {
          category,
          title,
          description,
          address: issue.address,
          department: issue.department,
          channel: issue.channel,
          severity,
          time: new Date(issue.created_at),
        },
        { signal: c.req.raw.signal },
      )
    : issue.report_text;
  const commitPatch = db.transaction(() => {
    const fresh = db.prepare('SELECT status, category, severity FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as
      | { status: IssueRow['status']; category: string; severity: number }
      | undefined;
    if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
    if (fresh.status === 'fixed' && !adminActor && (category !== fresh.category || severity !== fresh.severity)) {
      return { ok: false as const, status: 400 as const, error: '该点位已标为「已整改」，非管理员不能更改问题分类或严重程度' };
    }
    db.prepare(
      'UPDATE issues SET title = ?, description = ?, category = ?, severity = ?, report_text = ?, updated_at = ? WHERE id = ? AND hidden = 0',
    ).run(title, description, category, severity, reportText, now(), issue.id);
    if (changed) db.prepare('DELETE FROM report_cache').run();
    return { ok: true as const };
  });
  const patchRes = commitPatch();
  if (!patchRes.ok) return c.json({ error: patchRes.error }, patchRes.status);
  if (changed) invalidateHotStatsCaches();
  return c.json({ ok: true, reportText });
});

issueRoutes.delete('/api/issues/:id', (c) => {
  const user = getUser(c);
  if (!user && !isAdmin(c)) return c.json({ error: '请先登录' }, 401);
  const issue = db.prepare('SELECT id, user_id FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as
    | { id: string; user_id: string }
    | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);
  if (!isAdmin(c) && issue.user_id !== user?.id) return c.json({ error: '无权删除他人的标记' }, 403);
  const ts = now();
  // 先隐藏 7 天，之后由定时清理任务彻底删除数据库记录与磁盘照片文件
  db.prepare('UPDATE issues SET hidden = 1, deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, issue.id);
  db.prepare('DELETE FROM report_cache').run();
  invalidateHotStatsCaches();
  return c.json({ ok: true, purgeAfterDays: 7 });
});

/** 举报不当内容（文字广告、网图冒充、辱骂等） */
issueRoutes.post('/api/issues/:id/flag', async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录或开启游客体验后再举报' }, 401);
  if (!rateLimit(`flag:${clientIp(c)}`, 15, 3600_000) || !rateLimit(`flag:u:${user.id}`, 15, 3600_000)) {
    return c.json({ error: '举报过于频繁，请稍后再试' }, 429);
  }
  const issue = db.prepare('SELECT id FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as { id: string } | undefined;
  if (!issue) return c.json({ error: '问题点不存在' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const reason = String(body.reason || '').trim().slice(0, 120);
  if (reason.length < 2) return c.json({ error: '请简要说明举报原因（至少 2 个字）' }, 400);
  const dup = db
    .prepare("SELECT 1 FROM content_flags WHERE issue_id = ? AND user_id = ? AND status = 'open'")
    .get(issue.id, user.id);
  if (dup) return c.json({ ok: true, message: '你已提交过举报，管理员正在核查' });
  db.prepare('INSERT INTO content_flags (id, issue_id, user_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    uid(),
    issue.id,
    user.id,
    reason,
    'open',
    now(),
  );
  return c.json({ ok: true, message: '已收到举报，管理员将尽快核实处理' });
});

issueRoutes.post('/api/issues/:id/confirm', (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: '请先登录' }, 401);
  if (user.is_guest && !rateLimit(`confirm:guest:${clientIp(c)}`, 30, 3600_000)) {
    return c.json({ error: '操作太频繁，请稍后再试' }, 429);
  }
  if (!user.is_guest && !rateLimit(`confirm:user:${user.id}`, 60, 3600_000)) {
    return c.json({ error: '操作太频繁，请稍后再试' }, 429);
  }
  const row = db.prepare('SELECT user_id FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as
    | { user_id: string }
    | undefined;
  if (!row) return c.json({ error: '问题点不存在' }, 404);
  if (row.user_id === user.id) return c.json({ error: '不能确认自己的标记' }, 400);
  const ins = db.prepare('INSERT OR IGNORE INTO confirmations (issue_id, user_id, created_at) VALUES (?, ?, ?)').run(
    c.req.param('id'),
    user.id,
    now(),
  );
  if (ins.changes > 0) invalidateHotStatsCaches();
  return c.json({ ok: true });
});
