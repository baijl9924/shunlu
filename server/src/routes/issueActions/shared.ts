import { parseDateEndOfDayCST, REPORT_CHANNELS } from '../../../../shared/passability.js';
import { db, type IssueRow } from '../../db.js';
import type { moderateAndBlurUpdatePhoto, prepareCompareUpdatePhoto } from '../../lib/media.js';

export const AI_IP_HOURLY_LIMIT = Number(process.env.AI_IP_HOURLY_LIMIT || 120);
export const HANDLER_LOCK_MS = 72 * 3600_000;

export type IssueActionDeps = {
  prepareCompareUpdatePhoto?: typeof prepareCompareUpdatePhoto;
  moderateAndBlurUpdatePhoto?: typeof moderateAndBlurUpdatePhoto;
};

export function normalizeReportChannel(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if ((REPORT_CHANNELS as readonly string[]).includes(s)) return s;
  return s.slice(0, 24);
}

export function parseExpectedFixAt(raw: unknown, nowMs: number): number | null {
  return parseDateEndOfDayCST(raw, nowMs);
}

/**
 * 计算写库时的 handler_org：
 * - 管理员可保留或覆盖现有单位名；
 * - 经管理员授权的官方单位只能写自己认证的单位名；
 * - 普通市民/志愿者严禁继承先前官方单位的 handler_org。
 */
export function resolveHandlerOrgForWrite(
  adminActor: boolean,
  isVerifiedOfficial: boolean,
  effectiveHandlerOrg: string,
  existingHandlerOrg?: string,
): string {
  if (adminActor) return effectiveHandlerOrg || existingHandlerOrg || '';
  if (isVerifiedOfficial) return effectiveHandlerOrg;
  return '';
}

export function isFormalHandlerLocked(row: IssueRow, userId: string, tsNow: number, isCallerGuest = false): boolean {
  if (!row.handler_user_id || row.handler_user_id === userId || row.handler_user_id === 'deleted_user') return false;
  if (row.handler_user_id === 'system_admin') return true;
  const curHandler = db.prepare('SELECT is_guest FROM users WHERE id = ?').get(row.handler_user_id) as
    | { is_guest: number }
    | undefined;
  const curIsFormal = !(curHandler && curHandler.is_guest === 1);
  if (!curIsFormal) return false;
  // 匿名访客不得接管正式用户已认领的处理中点位
  if (isCallerGuest) return true;
  // 若已约定预计完成日期且尚未过期，保护原处理人不被提前劫持
  if (row.expected_fix_at && tsNow <= row.expected_fix_at) return true;
  return !row.handled_at || tsNow - row.handled_at < HANDLER_LOCK_MS;
}
