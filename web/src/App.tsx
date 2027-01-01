import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import BottomNav from './components/BottomNav';
import ErrorBoundary, { tryAutoReloadOnChunkError } from './components/ErrorBoundary';
import Onboarding from './components/Onboarding';
import Splash from './components/Splash';
import UpdateBanner from './components/UpdateBanner';
import { useApp } from './lib/store';

// 路由级代码分割（bundle-dynamic-imports）：官网落地页、后台与次级功能按需加载，显著压低首屏包体积
const Home = lazy(() => import('./pages/Home'));
const Capture = lazy(() => import('./pages/Capture'));
const IssuePage = lazy(() => import('./pages/Issue'));
const Me = lazy(() => import('./pages/Me'));
const Rank = lazy(() => import('./pages/Rank'));
const Report = lazy(() => import('./pages/Report'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Pilot = lazy(() => import('./pages/Pilot'));
const Admin = lazy(() => import('./pages/Admin'));
const Landing = lazy(() => import('./pages/Landing'));

/** 在原生 APK 或 app.* 子域名下，根路径 / 直接进应用；主站（如 www.shunlu.cc.cd）下，/ 进入官网下载页 */
export const isAppEntryHost = () => Capacitor.isNativePlatform() || window.location.hostname.startsWith('app.');
export const appHomePath = () => (isAppEntryHost() ? '/' : '/app');

const PageFallback = (
  <div className="safe-top grid min-h-[50vh] place-items-center text-[14px] text-slate-600">加载中…</div>
);

export default function App() {
  const { toast } = useApp();
  const loc = useLocation();
  const nav = useNavigate();
  const appHost = isAppEntryHost();
  const isAdmin = loc.pathname.startsWith('/admin');
  const isSite =
    loc.pathname.startsWith('/site') ||
    loc.pathname.startsWith('/download') ||
    (!appHost && (loc.pathname === '/' || loc.pathname === '/index.html'));
  const isFullPage = isAdmin || isSite;
  const showNav =
    !isFullPage &&
    !loc.pathname.startsWith('/capture') &&
    !loc.pathname.startsWith('/issue') &&
    !loc.pathname.startsWith('/rank') &&
    !loc.pathname.startsWith('/pilot');

  const ref = useRef({ path: loc.pathname, nav, toast, lastBack: 0 });
  ref.current.path = loc.pathname;
  ref.current.nav = nav;
  ref.current.toast = toast;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      const ev = new CustomEvent('shunlu:back', { cancelable: true });
      if (!window.dispatchEvent(ev)) return;
      const { path, nav: go, toast: notify } = ref.current;
      const home = appHomePath();
      if (path !== '/' && path !== '/app') {
        if ((window.history.state?.idx ?? 0) > 0) go(-1);
        else go(home, { replace: true });
        return;
      }
      const now = Date.now();
      if (now - ref.current.lastBack < 2000) {
        CapApp.exitApp();
      } else {
        ref.current.lastBack = now;
        notify('再滑一次退出顺路');
      }
    }).then((h) => {
      if (disposed) h.remove();
      else handle = h;
    });
    return () => {
      disposed = true;
      handle?.remove();
    };
  }, []);

  useEffect(() => {
    const onPreloadError = (e: Event) => {
      e.preventDefault();
      tryAutoReloadOnChunkError();
    };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  }, []);

  const isCapture = loc.pathname.startsWith('/capture');
  const isAppHome = loc.pathname === appHomePath();

  if (isSite) {
    return (
      <ErrorBoundary homePath="/">
        <Suspense fallback={PageFallback}>
          <Landing />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <div className={isFullPage ? (isAdmin ? 'safe-top min-h-full bg-surface' : 'min-h-full bg-surface') : 'mx-auto flex h-full max-w-md flex-col bg-surface shadow-xl'}>
      <main key={loc.pathname} className={`${isFullPage ? '' : 'relative flex-1 overflow-y-auto'} ${isCapture ? 'capture-enter' : !isFullPage && !isAppHome ? 'page-enter' : ''}`}>
        <ErrorBoundary homePath={appHomePath()}>
          <Suspense fallback={PageFallback}>
            <Routes>
              <Route path="/" element={appHost ? <Home /> : <Landing />} />
              <Route path="/index.html" element={appHost ? <Home /> : <Landing />} />
              <Route path="/app" element={<Home />} />
              <Route path="/site" element={<Landing />} />
              <Route path="/download" element={<Landing />} />
              <Route path="/capture" element={<Capture />} />
              <Route path="/issue/:id" element={<IssuePage />} />
              <Route path="/me" element={<Me />} />
              <Route path="/rank" element={<Rank />} />
              <Route path="/report" element={<Report />} />
              <Route path="/tasks" element={<Tasks />} />
              <Route path="/pilot" element={<Pilot />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      {showNav && <BottomNav />}
      {!isFullPage && <UpdateBanner />}
      {!isFullPage && <Onboarding />}
      {!isFullPage && <Splash />}
    </div>
  );
}
