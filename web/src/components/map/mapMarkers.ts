import type { IssueStatus } from '../../lib/api';

export type PinStyleKey = IssueStatus | 'stale' | 'fixed_verified' | 'fixed_ai_only';

// 模块级 SVG Data-URI 缓存，避免地图平移/缩放触发聚合更新时重复编码 SVG
const svgCache = new Map<string, string>();

function cached(key: string, build: () => string): string {
  let hit = svgCache.get(key);
  if (!hit) {
    hit = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(build())}`;
    svgCache.set(key, hit);
  }
  return hit;
}

/** 颜色 + 图形双编码图钉：色觉障碍用户也能仅凭内部符号区分状态与时效 */
function statusGlyph(status?: PinStyleKey): string {
  if (status === 'pending') {
    // 感叹号：待反映 / 仍受阻
    return '<rect x="16.5" y="10.5" width="3" height="8.5" rx="1.5" fill="#fff"/><circle cx="18" cy="22.5" r="1.8" fill="#fff"/>';
  }
  if (status === 'stale') {
    // 问号：动态临时占道超过 48 小时未复核，可能已变化
    return '<path d="M14.8 14.2a3.3 3.3 0 0 1 6.4 1c0 1.9-2.2 2.4-2.8 3.6-.2.4-.3.8-.3 1.2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="18" cy="23.2" r="1.5" fill="#fff"/>';
  }
  if (status === 'reported') {
    // 钟表指针：已反映等待处理
    return '<circle cx="18" cy="17.5" r="6.2" fill="none" stroke="#fff" stroke-width="2"/><path d="M18 14v3.8l2.6 1.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  if (status === 'processing') {
    // 三圆点：处理中
    return '<circle cx="12.8" cy="17.5" r="1.9" fill="#fff"/><circle cx="18" cy="17.5" r="1.9" fill="#fff"/><circle cx="23.2" cy="17.5" r="1.9" fill="#fff"/>';
  }
  if (status === 'fixed_verified') {
    // 双勾：已由实际使用者实地走通确认可通行
    return '<path d="M11 18l2.8 2.8L19.5 14.8" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.5 18l2.8 2.8L25 14.8" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  if (status === 'fixed_ai_only') {
    // 虚线圆 + 单勾：仅 AI 照片初审，待实测验收
    return '<circle cx="18" cy="17.5" r="7" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="2.6 2.2"/><path d="M14.2 17.8l2.6 2.6L22 15.2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  if (status === 'fixed') {
    // 单勾：已整改
    return '<path d="M13 17.8l3.4 3.4L23.5 14" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  return '<circle cx="18" cy="17.5" r="5.5" fill="#fff"/>';
}

export function pinSvg(color: string, status?: PinStyleKey): string {
  return cached(`pin:${color}:${status || 'plain'}`, () =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="46" viewBox="0 0 36 46"><path d="M18 45s15-15.6 15-27A15 15 0 0 0 3 18c0 11.4 15 27 15 27z" fill="${color}" stroke="#fff" stroke-width="3"/>${statusGlyph(status)}</svg>`,
  );
}

export function clusterSvg(label: string, color: string, size: number): string {
  return cached(`cl:${label}:${color}:${size}`, () => {
    const r = size / 2;
    const inner = r - 5;
    const fontSize = label.length >= 3 ? 12 : label.length === 2 ? 13 : 14;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${r}" cy="${r}" r="${r}" fill="${color}" fill-opacity="0.22"/><circle cx="${r}" cy="${r}" r="${inner}" fill="${color}" stroke="#fff" stroke-width="2.5"/><text x="${r}" y="${r + 0.5}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-family="system-ui,-apple-system,sans-serif" font-size="${fontSize}" font-weight="700">${label}</text></svg>`;
  });
}

export function meDotSvg(): string {
  return cached('me', () =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="8" fill="#0e5fd8" stroke="#fff" stroke-width="3"/></svg>`,
  );
}

export function routeEndpointSvg(kind: 'origin' | 'destination'): string {
  return cached(`ep:${kind}`, () => {
    const color = kind === 'origin' ? '#047857' : '#0e5fd8';
    const text = kind === 'origin' ? '起' : '终';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="42" viewBox="0 0 34 42"><path d="M17 41s14-14.2 14-24.5A14 14 0 0 0 3 16.5C3 26.8 17 41 17 41z" fill="${color}" stroke="#fff" stroke-width="2.5"/><text x="17" y="17.5" text-anchor="middle" dominant-baseline="central" fill="#fff" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="700">${text}</text></svg>`;
  });
}

/** 路线沿途高亮路障编号气泡：critical 用高对比深红，normal 用 AA 达标深琥珀色 */
export function routeObstacleSvg(index: number, critical: boolean): string {
  const label = index > 99 ? '!' : String(index);
  return cached(`obs:${label}:${critical ? 'c' : 'n'}`, () => {
    const color = critical ? '#dc2626' : '#b45309';
    const ring = critical ? '#ef4444' : '#d97706';
    const size = critical ? 44 : 38;
    const r = size / 2;
    const inner = r - 6;
    const fontSize = label.length >= 2 ? 12 : 14;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${r}" cy="${r}" r="${r}" fill="${ring}" fill-opacity="0.26"/><circle cx="${r}" cy="${r}" r="${inner}" fill="${color}" stroke="#fff" stroke-width="2.5"/><text x="${r}" y="${r + 0.5}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-family="system-ui,-apple-system,sans-serif" font-size="${fontSize}" font-weight="800">${label}</text></svg>`;
  });
}
