import type { Hono } from 'hono';
import { ONSITE_VERIFY_RADIUS_M } from '../../../../shared/passability.js';
import { db, type IssueRow } from '../../db.js';
import { clientIp, isValidLatLng, now, parseCoordinate, rateLimit, uid } from '../../lib/http.js';
import { moderatePublicText } from '../../lib/moderation.js';
import { getUser, isAdmin } from '../../lib/session.js';
import { distanceMeters } from '../../lib/spatial.js';
import { invalidateHotStatsCaches } from '../report.js';

// ---------- 附近路人 1 秒顺手确认通行：「现在可以走了」 / 「目前仍挡道」（免拍照） ----------
export function registerPassabilityRoutes(app: Hono): void {
  app.post('/api/issues/:id/passability', async (c) => {
    const user = getUser(c);
    if (!user) return c.json({ error: '请先登录或开启游客体验' }, 401);
    if (user.is_guest && !rateLimit(`pass:guest:${clientIp(c)}`, 30, 3600_000)) {
      return c.json({ error: '操作太频繁，请稍后再试' }, 429);
    }
    if (!user.is_guest && !rateLimit(`pass:user:${user.id}`, 60, 3600_000)) {
      return c.json({ error: '操作太频繁，请稍后再试' }, 429);
    }

    const body = await c.req.json().catch(() => ({}));
    const passStatus = body.status === 'passable' ? 'passable' : body.status === 'blocked' ? 'blocked' : null;
    if (!passStatus) return c.json({ error: '请选择「现在可以走了」或「目前仍挡道」' }, 400);

    const storedType = passStatus === 'passable' ? 'passable' : 'still_blocked';
    const note = String(body.note || '').trim().slice(0, 100);
    const noteMod = moderatePublicText(note, { fieldLabel: '补充说明' });
    if (!noteMod.ok) return c.json({ error: noteMod.error }, 400);
    const rawLat = parseCoordinate(body.lat);
    const rawLng = parseCoordinate(body.lng);
    const adminActor = user.role === 'admin' || isAdmin(c);

    const commitPass = db.transaction(() => {
      const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
      if (!issue) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
      const ts = now();

      if (issue.status === 'fixed' && passStatus === 'passable' && issue.pass_status !== 'blocked') {
        return { ok: false as const, status: 400 as const, error: '该点位已标为整改恢复通行，无需重复确认「现在可以走了」' };
      }

      let nearby = 0;
      let distRounded: number | null = null;
      if (isValidLatLng(rawLat, rawLng)) {
        const d = distanceMeters({ lat: rawLat, lng: rawLng }, { lat: issue.lat, lng: issue.lng });
        if (d <= ONSITE_VERIFY_RADIUS_M) {
          nearby = 1;
          distRounded = Math.max(10, Math.round(d / 10) * 10);
        }
      }

      // 出行安全从严原则：确认「现在可以走了」必须在现场（300m 内）定位确认；报「还挡着」可远程随时反馈
      if (passStatus === 'passable' && !nearby && !adminActor) {
        return {
          ok: false as const,
          status: 400 as const,
          error: `确认「现在可以走了」需在现场 ${ONSITE_VERIFY_RADIUS_M} 米内开启定位提交；如果路障仍挡道可随时反馈`,
        };
      }

      // 防刷：同用户同点位 10 分钟内任一通行结论合并冷却（防反复切换），24 小时内最多确认 3 次
      const recentAny = db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('passable','still_blocked') AND created_at > ?")
        .get(issue.id, user.id, ts - 600_000);
      if (recentAny) {
        return { ok: false as const, status: 429 as const, error: '你刚刚已经确认过这条路况了，10 分钟后再更新吧' };
      }
      const dailyCount = (
        db
          .prepare("SELECT COUNT(*) AS n FROM updates WHERE issue_id = ? AND user_id = ? AND type IN ('passable','still_blocked') AND created_at > ?")
          .get(issue.id, user.id, ts - 86400_000) as { n: number }
      ).n;
      if (dailyCount >= 3) {
        return { ok: false as const, status: 429 as const, error: '今天对该点位提交的通行确认已达上限，明天再来吧' };
      }

      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, nearby, distance_meters, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      ).run(uid(), issue.id, user.id, storedType, note, nearby, distRounded, ts);

      db.prepare(
        `UPDATE issues
         SET pass_status = ?,
             pass_at = ?,
             pass_user_id = ?,
             pass_by = ?,
             pass_nearby = ?,
             pass_distance = ?,
             pass_note = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(passStatus, ts, user.id, user.nickname, nearby, distRounded, note, ts, issue.id);

      return { ok: true as const, ts, nearby: !!nearby, distRounded };
    });

    const r = commitPass();
    if (!r.ok) return c.json({ error: r.error }, r.status);
    invalidateHotStatsCaches();

    const label = passStatus === 'passable' ? '现在可以走了' : '还挡着';
    const nearbyHint = r.nearby ? `（现场约 ${r.distRounded} 米内）` : '';
    return c.json({
      ok: true,
      passStatus,
      passAt: r.ts,
      passBy: user.nickname,
      passNearby: r.nearby,
      passIsGuest: !!user.is_guest,
      passDistance: r.distRounded,
      passNote: note,
      message: `已确认「${label}」${nearbyHint}，感谢帮助后续出行者`,
    });
  });
}
