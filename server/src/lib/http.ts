import type { Context } from 'hono';
import crypto from 'node:crypto';
import { db } from '../db.js';

export const MAX_IMAGE = 12 * 1024 * 1024;
export const GUEST_ANALYZE_HOURLY = 5;
export const GUEST_DAILY_ISSUES = 3;
export const GUEST_RECHECK_HOURLY = 5;
export const GUEST_RECHECK_IP_HOURLY = 15;
export const GUEST_HANDLE_HOURLY = 8;
export const GUEST_HANDLE_IP_HOURLY = 20;

const RESERVED_NICKNAMES = new Set(['顺路管理员', '系统管理员', '平台管理员', '管理员', 'admin', 'administrator', 'system']);

/** 空字段和 null 都表示缺失，不能被 Number 解释成赤道或本初子午线。 */
export function parseCoordinate(value: unknown): number {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

const rawTrustHops = process.env.TRUST_PROXY_HOPS?.trim();
const TRUST_PROXY_HOPS =
  rawTrustHops === '0' ? 0 : Math.max(1, Math.floor(Number(rawTrustHops || 1) || 1));
const TRUST_PRIVATE_PROXY = process.env.TRUST_PRIVATE_PROXY === '1';
const TRUST_CF_CONNECTING_IP = process.env.TRUST_CF_CONNECTING_IP === '1';

export const uid = () => crypto.randomBytes(9).toString('base64url');
export const now = () => Date.now();

function normalizeIp(raw?: string | null): string {
  const s = String(raw || '').trim();
  return s.startsWith('::ffff:') ? s.slice(7) : s;
}

function isTrustedProxyIp(ip: string, allowPrivate = TRUST_PRIVATE_PROXY): boolean {
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (!allowPrivate) return false;
  return (
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  );
}

/** 可测试的纯函数客户端 IP 解析：默认仅信任回环反代，peerIp 缺失时 fail-closed 不信任可伪造头 */
export function resolveClientIp(
  rawPeerIp: string | undefined,
  headers: { xff?: string; cfIp?: string },
  opts: { trustProxyHops?: number; trustPrivateProxy?: boolean; trustCfConnectingIp?: boolean } = {},
): string {
  const peerIp = normalizeIp(rawPeerIp);
  const hops = opts.trustProxyHops ?? TRUST_PROXY_HOPS;
  const allowPrivate = opts.trustPrivateProxy ?? TRUST_PRIVATE_PROXY;
  const trustCf = opts.trustCfConnectingIp ?? TRUST_CF_CONNECTING_IP;

  if (!peerIp) return 'local';
  if (hops <= 0 || !isTrustedProxyIp(peerIp, allowPrivate)) return peerIp;

  if (trustCf) {
    const cfIp = normalizeIp(headers.cfIp);
    if (cfIp) return cfIp;
  }
  if (headers.xff) {
    const parts = headers.xff
      .split(',')
      .map((p) => normalizeIp(p))
      .filter(Boolean);
    if (parts.length > 0) return parts[Math.max(0, parts.length - hops)];
  }
  return peerIp;
}

/** 仅当直连来源为本地可信反代且 TRUST_PROXY_HOPS > 0 时，才解析反代转发的真实客户端 IP */
export function clientIp(c: Context): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return resolveClientIp(incoming?.socket?.remoteAddress, {
    xff: c.req.header('x-forwarded-for'),
    cfIp: c.req.header('cf-connecting-ip'),
  });
}

const MAX_RATE_LIMIT_BUCKETS = 20_000;
const buckets = new Map<string, { n: number; reset: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const t = now();
  const b = buckets.get(key);
  if (!b || b.reset < t) {
    if (!b && buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      pruneRateLimitBuckets(t);
      if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
    }
    buckets.set(key, { n: 1, reset: t + windowMs });
    return true;
  }
  b.n++;
  return b.n <= limit;
}

export function pruneRateLimitBuckets(t = now()): void {
  for (const [k, b] of buckets.entries()) {
    if (b.reset < t) buckets.delete(k);
  }
}

export function validNickname(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const name = String(raw || '').trim();
  if (name.length < 2) return { ok: false, error: '昵称至少 2 个字' };
  if (name.length > 16) return { ok: false, error: '昵称最多 16 个字' };
  if (/[\r\n\t<>]/.test(name)) return { ok: false, error: '昵称不能包含特殊控制字符' };
  // 零宽/方向控制等不可见格式字符（Cf）与控制字符（Cc）会让昵称与系统账号或他人昵称
  // 在界面上完全一致（如「顺路管理员」+ U+200B），绕过保留名与重名校验，必须拒绝
  if (/[\p{Cf}\p{Cc}]/u.test(name)) return { ok: false, error: '昵称不能包含不可见或方向控制字符' };
  // 保留名按骨架比对：NFKC 折叠全角/兼容字符并去掉内部空白，
  // 防止「ａｄｍｉｎ」「顺路 管理员」等视觉等价变体冒充系统账号
  const skeleton = name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  if (RESERVED_NICKNAMES.has(skeleton)) return { ok: false, error: '该昵称为系统保留名称，请换一个昵称' };
  return { ok: true, value: name };
}

export function createGuestNickname(): string {
  const stmt = db.prepare('SELECT 1 FROM users WHERE LOWER(nickname) = LOWER(?)');
  for (let i = 0; i < 12; i++) {
    const code = String(crypto.randomInt(1000, 10000));
    const candidate = `顺路访客_${code}`;
    if (!stmt.get(candidate)) return candidate;
  }
  return `顺路访客_${crypto.randomBytes(3).toString('hex')}`;
}

export async function readImage(v: unknown): Promise<Buffer | null> {
  if (v === undefined || v === null || v === '' || typeof v === 'string') return null;
  if (typeof v !== 'object' || typeof (v as File).arrayBuffer !== 'function' || typeof (v as File).size !== 'number') {
    throw new Error('请上传有效的图片文件');
  }
  const f = v as File;
  if (f.size <= 0) return null;
  if (f.size > MAX_IMAGE) throw new Error('图片过大（最大 12MB）');
  return Buffer.from(await f.arrayBuffer());
}
