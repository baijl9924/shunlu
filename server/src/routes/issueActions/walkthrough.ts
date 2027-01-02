import type { Hono } from 'hono';
import {
  isWalkthroughCurrentlyValid,
  normalizeVerifierProfile,
  ONSITE_VERIFY_RADIUS_M,
  walkthroughValidMs,
} from '../../../../shared/passability.js';
import { db, type IssueRow } from '../../db.js';
import { clientIp, isValidLatLng, now, parseCoordinate, rateLimit, readImage, uid } from '../../lib/http.js';
import { isUserSelfResolver, latestResolutionCycleTs } from '../../lib/issues.js';
import { moderateAndBlurUpdatePhoto, runTxWithPhotoCleanup } from '../../lib/media.js';
import { moderatePublicText } from '../../lib/moderation.js';
import { decideWalkthroughVerification, isOfficialHandlerRole } from '../../lib/recheck.js';
import { getUser, isAdmin } from '../../lib/session.js';
import { distanceMeters } from '../../lib/spatial.js';
import { invalidateHotStatsCaches } from '../report.js';
import { AI_IP_HOURLY_LIMIT, type IssueActionDeps } from './shared.js';

// ---------- 实际使用者实地走通验收（轮椅 / 视障 / 婴儿车 / 助行器） ----------
export function registerWalkthroughRoutes(app: Hono, deps: IssueActionDeps = {}): void {
  const moderatePhoto = deps.moderateAndBlurUpdatePhoto ?? moderateAndBlurUpdatePhoto;

  app.post('/api/issues/:id/verify-walkthrough', async (c) => {
    const user = getUser(c);
    if (!user) return c.json({ error: '请先登录' }, 401);
    if (user.is_guest && !isAdmin(c)) {
      return c.json({ error: '实测可通行验收涉及出行安全，请先升级为正式账号后再提交' }, 403);
    }
    if (!rateLimit(`walkthrough:${user.id}`, 20, 3600_000)) {
      return c.json({ error: '操作过于频繁，请稍后再试' }, 429);
    }
    const issue = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(c.req.param('id')) as IssueRow | undefined;
    if (!issue) return c.json({ error: '问题点不存在' }, 404);
    const startCycleTs = latestResolutionCycleTs(issue.id);

    const ct = c.req.header('content-type') || '';
    let profileRaw: unknown = '';
    let passed = true;
    let checksRaw: unknown = [];
    let note = '';
    let rawLat: number | null = null;
    let rawLng: number | null = null;
    let rawPhoto: Buffer | null = null;

    if (ct.includes('multipart/form-data')) {
      const body = await c.req.parseBody();
      profileRaw = body.profile;
      passed = String(body.passed) !== 'false' && String(body.passed) !== '0';
      if (typeof body.checks === 'string' && body.checks.trim()) {
        try {
          checksRaw = JSON.parse(body.checks);
        } catch {
          checksRaw = body.checks.split(',').map((s) => s.trim());
        }
      }
      note = String(body.note || '').trim().slice(0, 200);
      rawLat = parseCoordinate(body.lat);
      rawLng = parseCoordinate(body.lng);
      try {
        rawPhoto = await readImage(body.photo);
      } catch (e) {
        return c.json({ error: (e as Error).message || '图片读取失败' }, 400);
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      profileRaw = body.profile;
      passed = body.passed !== false && body.passed !== 'false' && body.passed !== 0 && body.passed !== '0';
      checksRaw = body.checks;
      note = String(body.note || '').trim().slice(0, 200);
      rawLat = parseCoordinate(body.lat);
      rawLng = parseCoordinate(body.lng);
    }

    const adminActor = user.role === 'admin' || isAdmin(c);
    const walkNoteMod = moderatePublicText(note, { fieldLabel: '实测说明' });
    if (!walkNoteMod.ok) return c.json({ error: walkNoteMod.error }, 400);

    const computeProximity = (row: IssueRow) => {
      let nearby = 0;
      let distRounded: number | null = null;
      if (isValidLatLng(rawLat, rawLng)) {
        const d = distanceMeters({ lat: rawLat, lng: rawLng }, { lat: row.lat, lng: row.lng });
        if (d <= ONSITE_VERIFY_RADIUS_M) {
          nearby = 1;
          distRounded = Math.max(10, Math.round(d / 10) * 10);
        }
      }
      return { nearby, distRounded };
    };
    const isSelfResolverFor = (row: IssueRow) => isUserSelfResolver(row, user.id);
    const hasSameProfileVerifiedInCycle = (row: IssueRow, profileVal: string | null, atTs = now()) => {
      if (!row.user_verified_at || !profileVal) return false;
      const validCutoff = Math.max(latestResolutionCycleTs(row.id), atTs - walkthroughValidMs(row.category));
      if (row.user_verified_profile === profileVal && row.user_verified_at > validCutoff) return true;
      return !!db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type = 'user_verified' AND verifier_profile = ? AND created_at > ?")
        .get(row.id, profileVal, validCutoff);
    };
    const normalizedProfile = normalizeVerifierProfile(profileRaw);
    const preProx = computeProximity(issue);

    if (!adminActor && issue.status === 'fixed') {
      if (!passed) {
        const recentFail = db
          .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('walkthrough_failed','reopened') AND created_at > ?")
          .get(issue.id, now() - 3600_000);
        if (recentFail) return c.json({ error: '该点位 1 小时内已被实测退回或重开过，请稍后再试' }, 429);
      } else {
        const recentMyVerify = db
          .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified' AND created_at > ?")
          .get(issue.id, user.id, now() - 86400_000);
        if (recentMyVerify) return c.json({ error: '24 小时内你已对该点位提交过实测验收，感谢支持' }, 429);
      }
    }

    const preDecision = decideWalkthroughVerification({
      currentStatus: issue.status,
      hasReportedAt: !!issue.reported_at,
      profile: profileRaw,
      passed,
      checks: checksRaw,
      note,
      isGuest: !!user.is_guest,
      isAdmin: adminActor,
      isOwner: issue.user_id === user.id,
      isSelfResolver: isSelfResolverFor(issue),
      alreadyVerified: !!issue.user_verified_at,
      alreadyVerifiedSameProfile: hasSameProfileVerifiedInCycle(issue, normalizedProfile),
      isAiVerifiedFixed: !!issue.ai_verified_fixed,
      isAdminResolved: issue.handler_user_id === 'system_admin',
      isNearby: !!preProx.nearby,
      hasPhoto: !!rawPhoto,
      hasHandler: isOfficialHandlerRole(issue.handler_role) || !!issue.handler_org,
      isFirstWalkthroughByUser: true,
    });
    if (!preDecision.accepted) return c.json({ error: preDecision.error }, preDecision.httpStatus);

    let savedPhoto: string | null = null;
    if (rawPhoto) {
      if (!rateLimit(`ai:ip:${clientIp(c)}`, AI_IP_HOURLY_LIMIT, 3600_000)) {
        return c.json({ error: '当前网络图片审核请求过多，请稍后再试' }, 429);
      }
      const saved = await moderatePhoto(rawPhoto);
      if (!saved.ok) return c.json({ error: saved.error }, saved.status);
      savedPhoto = saved.photo;
    }

    const commitWalkthrough = db.transaction(() => {
      const fresh = db.prepare('SELECT * FROM issues WHERE id = ? AND hidden = 0').get(issue.id) as IssueRow | undefined;
      if (!fresh) return { ok: false as const, status: 404 as const, error: '问题点不存在' };
      const freshCycleTs = latestResolutionCycleTs(fresh.id);
      if (freshCycleTs !== startCycleTs) {
        return { ok: false as const, status: 409 as const, error: '该问题点刚进入新一轮处理，请刷新后重新提交实测验收' };
      }
      const ts = now();
      if (!adminActor) {
        if (!passed) {
          const recentFail = db
            .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND type IN ('walkthrough_failed','reopened') AND created_at > ?")
            .get(fresh.id, ts - 3600_000);
          if (recentFail) return { ok: false as const, status: 429 as const, error: '该点位 1 小时内已被实测退回或重开过，请稍后再试' };
        } else {
          const recentMyVerify = db
            .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified' AND created_at > ?")
            .get(fresh.id, user.id, ts - 86400_000);
          if (recentMyVerify) return { ok: false as const, status: 429 as const, error: '24 小时内你已对该点位提交过实测验收，感谢支持' };
        }
      }
      const alreadyVerifiedByMe = !!db
        .prepare("SELECT 1 FROM updates WHERE issue_id = ? AND user_id = ? AND type = 'user_verified'")
        .get(fresh.id, user.id);

      const { nearby, distRounded } = computeProximity(fresh);

      const decision = decideWalkthroughVerification({
        currentStatus: fresh.status,
        hasReportedAt: !!fresh.reported_at,
        profile: profileRaw,
        passed,
        checks: checksRaw,
        note,
        isGuest: !!user.is_guest,
        isAdmin: adminActor,
        isOwner: fresh.user_id === user.id,
        isSelfResolver: isSelfResolverFor(fresh),
        alreadyVerified: !!fresh.user_verified_at,
        alreadyVerifiedSameProfile: hasSameProfileVerifiedInCycle(fresh, normalizedProfile, ts),
        isAiVerifiedFixed: !!fresh.ai_verified_fixed,
        isAdminResolved: fresh.handler_user_id === 'system_admin',
        isNearby: !!nearby,
        hasPhoto: !!savedPhoto,
        hasHandler: isOfficialHandlerRole(fresh.handler_role) || !!fresh.handler_org,
        isFirstWalkthroughByUser: !alreadyVerifiedByMe,
      });
      if (!decision.accepted) return { ok: false as const, status: decision.httpStatus, error: decision.error };

      const checksJson = JSON.stringify(decision.checks);
      db.prepare(
        `INSERT INTO updates (id, issue_id, user_id, type, note, photo, nearby, distance_meters, verifier_profile, verify_checks, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(uid(), fresh.id, user.id, decision.storedType, decision.note, savedPhoto, nearby, distRounded, decision.profile, checksJson, ts);

      if (decision.applyVerifiedStamp) {
        // 防止远程补充验收把仍在有效期内的「现场定位核验」高信用主印章降级；若已过期或此前有复发挡道，则刷新主印章/通行状态
        const existingValid = isWalkthroughCurrentlyValid(
          {
            status: fresh.status,
            category: fresh.category,
            userVerifiedAt: fresh.user_verified_at,
            userVerifiedProfile: fresh.user_verified_profile,
          },
          ts,
        );
        const keepExistingOnsiteStamp = existingValid && !!fresh.user_verified_nearby && !nearby;
        if (keepExistingOnsiteStamp) {
          if (fresh.pass_status === 'blocked') {
            db.prepare(
              `UPDATE issues
               SET pass_status = 'passable',
                   pass_at = ?,
                   pass_user_id = ?,
                   pass_by = ?,
                   pass_nearby = ?,
                   pass_distance = ?,
                   pass_note = ?,
                   updated_at = ?
               WHERE id = ?`,
            ).run(ts, user.id, user.nickname, nearby, distRounded, decision.note.slice(0, 100), ts, fresh.id);
          } else {
            db.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, fresh.id);
          }
        } else {
          db.prepare(
            `UPDATE issues
             SET status = 'fixed',
                 resolved_at = COALESCE(resolved_at, ?),
                 user_verified_at = ?,
                 user_verified_user_id = ?,
                 user_verified_by = ?,
                 user_verified_profile = ?,
                 user_verified_checks = ?,
                 user_verified_note = ?,
                 user_verified_nearby = ?,
                 pass_status = 'passable',
                 pass_at = ?,
                 pass_user_id = ?,
                 pass_by = ?,
                 pass_nearby = ?,
                 pass_distance = ?,
                 pass_note = ?,
                 updated_at = ?
             WHERE id = ?`,
          ).run(
            ts,
            ts,
            user.id,
            user.nickname,
            decision.profile,
            checksJson,
            decision.note,
            nearby,
            ts,
            user.id,
            user.nickname,
            nearby,
            distRounded,
            decision.note.slice(0, 100),
            ts,
            fresh.id,
          );
        }
      } else {
        // 实测退回继续整改时清空旧预计完成日期：
        // - 退回官方 processing 时保留责任单位 handler_* 并刷新 handled_at；
        // - 退回 reported/pending 时同步清空非官方 handler_*，避免残留历史跟进人元数据与自测锁死。
        const keepOfficialHandler = decision.nextStatus === 'processing' ? 1 : 0;
        db.prepare(
          `UPDATE issues
           SET status = ?,
               ai_verified_fixed = 0,
               ai_verify_note = '',
               ai_verified_at = NULL,
               resolved_at = NULL,
               expected_fix_at = NULL,
               handler_user_id = CASE WHEN ? = 1 THEN handler_user_id ELSE '' END,
               handler_name = CASE WHEN ? = 1 THEN handler_name ELSE '' END,
               handler_role = CASE WHEN ? = 1 THEN handler_role ELSE '' END,
               handler_org = CASE WHEN ? = 1 THEN handler_org ELSE '' END,
               handler_note = CASE WHEN ? = 1 THEN handler_note ELSE '' END,
               handled_at = CASE WHEN ? = 1 THEN ? ELSE NULL END,
               user_verified_at = NULL,
               user_verified_user_id = '',
               user_verified_by = '',
               user_verified_profile = '',
               user_verified_checks = '',
               user_verified_note = '',
               user_verified_nearby = 0,
               pass_status = 'blocked',
               pass_at = ?,
               pass_user_id = ?,
               pass_by = ?,
               pass_nearby = ?,
               pass_distance = ?,
               pass_note = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(
          decision.nextStatus,
          keepOfficialHandler,
          keepOfficialHandler,
          keepOfficialHandler,
          keepOfficialHandler,
          keepOfficialHandler,
          keepOfficialHandler,
          ts,
          ts,
          user.id,
          user.nickname,
          nearby,
          distRounded,
          decision.note.slice(0, 100),
          ts,
          fresh.id,
        );
      }
      db.prepare('DELETE FROM report_cache').run();
      return {
        ok: true as const,
        status: decision.nextStatus,
        passed: decision.passed,
        message: decision.message,
      };
    });

    const outcome = await runTxWithPhotoCleanup(savedPhoto, commitWalkthrough);
    if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
    invalidateHotStatsCaches();
    return c.json({ ok: true, status: outcome.status, passed: outcome.passed, message: outcome.message });
  });
}
