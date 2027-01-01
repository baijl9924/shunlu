import { useCallback, useEffect, useState } from 'react';
import '../components/landing/landing.css';
import { APK_URL } from '../components/landing/landingData';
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
import { api } from '../lib/api';

const TASTE_SCRIPTS = ['/assets/system.js', '/assets/motion/motion.js', '/assets/layout/layout.js', '/assets/diagrams/mount.js'];

export default function Landing() {
  const [stats, setStats] = useState<LandingStats | null>(null);
  const [ver, setVer] = useState<{ version: string; notes: string } | null>(null);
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
        <HeroSection appUrl={appUrl} proofLine={proofLine} />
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
