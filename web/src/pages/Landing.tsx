import { useCallback, useEffect, useMemo, useState } from 'react';
import '../components/landing/landing.css';
import { APK_URL, FALLBACK_HERO_ROWS, type HeroRow } from '../components/landing/landingData';
import {
  CapabilitiesSection,
  DownloadSection,
  FaqSection,
  HeroSection,
  LandingFooter,
  LandingHeader,
  ProductFrameSection,
  WorkflowSection,
  type LandingStats,
} from '../components/landing/LandingSections';
import { api, assetUrl, type Issue } from '../lib/api';

const TASTE_SCRIPTS = ['/assets/system.js', '/assets/motion/motion.js', '/assets/layout/layout.js', '/assets/diagrams/mount.js'];

export default function Landing() {
  const [stats, setStats] = useState<LandingStats | null>(null);
  const [ver, setVer] = useState<{ version: string; notes: string } | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [qrApk, setQrApk] = useState('');
  const [qrWeb, setQrWeb] = useState('');

  const host = typeof window !== 'undefined' ? location.hostname : '';
  const prodBaseDomain = host.endsWith('shunlu.org')
    ? 'shunlu.org'
    : host.endsWith('shunlu.cc.cd')
      ? 'shunlu.cc.cd'
      : '';
  const appUrl = useCallback(
    (path = '') => (prodBaseDomain ? `https://app.${prodBaseDomain}${path || '/'}` : path || '/app'),
    [prodBaseDomain],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    const origin = location.origin;
    const h5Url = prodBaseDomain ? `https://app.${prodBaseDomain}/` : `${origin}/app`;

    Promise.all([
      api<LandingStats>('/api/stats', { signal: ctrl.signal }).then(setStats).catch(() => {}),
      api<{ version: string; notes: string }>('/api/version', { signal: ctrl.signal }).then(setVer).catch(() => {}),
      api<Issue[]>('/api/issues?limit=5', { signal: ctrl.signal })
        .then(setIssues)
        .catch(() => {}),
      import('qrcode')
        .then(({ default: QRCode }) =>
          Promise.all([
            QRCode.toDataURL(`${origin}${APK_URL}`, { margin: 1, width: 180, color: { dark: '#111318', light: '#ffffff' } }).then(setQrApk),
            QRCode.toDataURL(h5Url, { margin: 1, width: 180, color: { dark: '#0e5fd8', light: '#ffffff' } }).then(setQrWeb),
          ]),
        )
        .catch(() => {}),
    ]);
    return () => ctrl.abort();
  }, [prodBaseDomain]);

  useEffect(() => {
    const win = window as unknown as { __TASTE_MOUNTED__?: boolean };
    if (win.__TASTE_MOUNTED__) return;
    win.__TASTE_MOUNTED__ = true;
    for (const src of TASTE_SCRIPTS) {
      const s = document.createElement('script');
      s.type = 'module';
      s.src = src;
      document.body.appendChild(s);
    }
  }, []);

  const heroRows = useMemo<HeroRow[]>(
    () =>
      issues.length > 0
        ? issues.slice(0, 5).map((item, idx) => ({
            id: item.id,
            title: item.title,
            address: [item.address || item.city, item.category].filter(Boolean).join(' · '),
            status: item.status,
            thumb: item.photo && !item.photo.endsWith('/uploads/') ? assetUrl(item.photo) : '',
            color: ['#dce6f5', '#e8dfd0', '#dfe7dd', '#e5e7eb'][idx % 4],
          }))
        : FALLBACK_HERO_ROWS,
    [issues],
  );

  const proofLine = stats
    ? stats.issues < 20
      ? '正在征集第一批现场记录，欢迎拍下身边的无障碍路障。'
      : `地图现有 ${stats.issues} 处记录，其中已标修好 ${stats.fixed} 处、经实际使用者走通 ${stats.userVerified ?? 0} 处，覆盖 ${stats.cities} 座城市。`
    : '打开地图查看市民现场记录与最新通行状况。';

  const versionLabel = ver ? `v${ver.version}` : 'v1.5.1';

  return (
    <>
      <LandingHeader appUrl={appUrl} />
      <main id="top">
        <HeroSection appUrl={appUrl} proofLine={proofLine} demo={issues.length === 0} heroRows={heroRows} />
        <ProductFrameSection appUrl={appUrl} />
        <CapabilitiesSection appUrl={appUrl} />
        <WorkflowSection />
        <FaqSection />
        <DownloadSection versionLabel={versionLabel} qrApk={qrApk} qrWeb={qrWeb} />
      </main>
      <LandingFooter appUrl={appUrl} />
    </>
  );
}
