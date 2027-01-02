import type { Context } from 'hono';
import crypto from 'node:crypto';
import net from 'node:net';
import { db } from '../db.js';
import { isAllowedRasterMagic, UNSUPPORTED_IMAGE_FORMAT_ERROR } from '../image.js';

export const MAX_IMAGE = 12 * 1024 * 1024;
export const GUEST_ANALYZE_HOURLY = 5;
export const GUEST_DAILY_ISSUES = 3;
export const GUEST_RECHECK_HOURLY = 5;
export const GUEST_RECHECK_IP_HOURLY = 15;
export const GUEST_HANDLE_HOURLY = 8;
export const GUEST_HANDLE_IP_HOURLY = 20;

const RESERVED_NICKNAMES = new Set([
  '顺路管理员',
  '系统管理员',
  '平台管理员',
  '管理员',
  '已注销用户',
  'admin',
  'administrator',
  'system',
]);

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

function parseIpv6Groups(addr: string): number[] | null {
  let working = addr.toLowerCase();
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const total = left.length + right.length;
  if (halves.length === 1 && total !== 8) return null;
  if (halves.length === 2 && total >= 8) return null;
  const zeros = halves.length === 2 ? new Array<string>(8 - total).fill('0') : [];
  const parts = [...left, ...zeros, ...right];
  if (parts.length !== 8) return null;
  const groups: number[] = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function normalizeIp(raw?: string | null): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct);
  const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  if (v4Mapped && net.isIPv4(v4Mapped[1])) return v4Mapped[1];
  if (net.isIPv4(s)) return s;
  if (net.isIPv6(s)) {
    const groups = parseIpv6Groups(s);
    if (!groups) return s;
    // 保留回环 ::1 原样，避免破坏本地反代白名单判定
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0 &&
      groups[6] === 0 &&
      groups[7] === 1
    ) {
      return '::1';
    }
    // 规范化十六进制形式 IPv4-mapped IPv6（::ffff:aabb:ccdd）
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0xffff
    ) {
      return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    }
    // 统一按 /64 网段聚合 IPv6 客户端地址，防止单主机轮换后缀绕过限流
    return `${groups
      .slice(0, 4)
      .map((g) => g.toString(16))
      .join(':')}::/64`;
  }
  return s;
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

type RateBucket = { n: number; limit: number; reset: number };
const MAX_PUBLIC_RATE_LIMIT_BUCKETS = 20_000;
const MAX_CRITICAL_RATE_LIMIT_BUCKETS = 20_000;
const publicBuckets = new Map<string, RateBucket>();
const criticalBuckets = new Map<string, RateBucket>();

function isCriticalRateLimitKey(key: string): boolean {
  return (
    key.startsWith('admin:') ||
    key.startsWith('login:') ||
    key.startsWith('pwd:') ||
    key.startsWith('pwdip:') ||
    key.startsWith('del:') ||
    key.startsWith('delip:') ||
    key.startsWith('ai:')
  );
}

function pruneBucketMap(map: Map<string, RateBucket>, t: number): void {
  for (const [k, b] of map.entries()) {
    if (b.reset < t) map.delete(k);
  }
}

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const t = now();
  const critical = isCriticalRateLimitKey(key);
  const store = critical ? criticalBuckets : publicBuckets;
  const maxBuckets = critical ? MAX_CRITICAL_RATE_LIMIT_BUCKETS : MAX_PUBLIC_RATE_LIMIT_BUCKETS;
  const b = store.get(key);
  if (!b || b.reset < t) {
    if (b) store.delete(key);
    if (store.size >= maxBuckets) {
      pruneBucketMap(store, t);
      if (store.size >= maxBuckets) {
        // 优先淘汰最早且尚未触发限流的非饱和桶，避免活跃封禁被新键挤出
        let evictKey: string | undefined;
        for (const [k, entry] of store.entries()) {
          if (entry.n < entry.limit) {
            evictKey = k;
            break;
          }
        }
        if (evictKey !== undefined) {
          store.delete(evictKey);
        } else if (critical) {
          // 关键安全/成本桶全部处于活跃封禁饱和态时 fail-closed，绝不清除已有封禁
          return false;
        } else {
          const oldest = store.keys().next().value;
          if (oldest !== undefined) store.delete(oldest);
        }
      }
    }
    store.set(key, { n: 1, limit, reset: t + windowMs });
    return 1 <= limit;
  }
  b.n++;
  b.limit = limit;
  // 命中时刷新 LRU 位置，保持活跃封禁与热键远离淘汰队头
  store.delete(key);
  store.set(key, b);
  return b.n <= limit;
}

export function pruneRateLimitBuckets(t = now()): void {
  pruneBucketMap(publicBuckets, t);
  pruneBucketMap(criticalBuckets, t);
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
  const stmt = db.prepare('SELECT 1 FROM users WHERE nickname = ? COLLATE NOCASE');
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
  const buf = Buffer.from(await f.arrayBuffer());
  if (!isAllowedRasterMagic(buf)) {
    throw new Error(UNSUPPORTED_IMAGE_FORMAT_ERROR);
  }
  return buf;
}
