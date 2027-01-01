import { useCallback, useEffect, useState } from 'react';
import '../components/landing/landing.css';
import { APK_URL } from '../components/landing/landingData';
import { FaqSection, Hero, PromiseSection, SiteFooter, SiteHeader, StepsSection, StreetSection } from '../components/landing/LandingSections';
import { api } from '../lib/api';

export default function Landing() {
  const [version, setVersion] = useState('');
  const [qrApk, setQrApk] = useState('');
  const [qrWeb, setQrWeb] = useState('');

  const host = typeof window !== 'undefined' ? location.hostname : '';
  const prodBaseDomain = host.endsWith('shunlu.org') ? 'shunlu.org' : host.endsWith('shunlu.cc.cd') ? 'shunlu.cc.cd' : '';
  const appUrl = useCallback(
    (path = '') => (prodBaseDomain ? `https://app.${prodBaseDomain}${path || '/'}` : path || '/app'),
    [prodBaseDomain],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    const origin = location.origin;
    const webUrl = prodBaseDomain ? `https://app.${prodBaseDomain}/` : `${origin}/app`;
    api<{ version: string }>('/api/version', { signal: ctrl.signal }).then((v) => setVersion(`v${v.version}`)).catch(() => {});
    import('qrcode')
      .then(({ default: QRCode }) => {
        const opt = { margin: 2, width: 264, color: { dark: '#17191c', light: '#ffffff' } };
        return Promise.all([QRCode.toDataURL(`${origin}${APK_URL}`, opt).then(setQrApk), QRCode.toDataURL(webUrl, opt).then(setQrWeb)]);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [prodBaseDomain]);

  return (
    <div className="lp">
      <SiteHeader appUrl={appUrl} />
      <main id="top">
        <Hero appUrl={appUrl} />
        <StreetSection />
        <StepsSection />
        <PromiseSection />
        <FaqSection />
      </main>
      <SiteFooter appUrl={appUrl} version={version} qrApk={qrApk} qrWeb={qrWeb} />
    </div>
  );
}
