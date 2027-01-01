import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

type Stats = { issues: number; fixed: number };

const SPLASH_SEEN_KEY = 'shunlu.splash.seen';

function shouldShowSplash(): boolean {
  // 网页端直达主功能，不再拦截首屏；仅在原生 App 冷启动时展示可跳过的极简过渡屏
  if (!Capacitor.isNativePlatform()) return false;
  try {
    if (sessionStorage.getItem(SPLASH_SEEN_KEY) === '1') return false;
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/** 原生冷启动过渡屏（仅 App 冷启动单次展示，可点击立即跳过，后台同步拉取数据） */
export default function Splash() {
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>(() => (shouldShowSplash() ? 'show' : 'gone'));
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    if (phase === 'gone') return;
    let alive = true;
    api<Stats>('/api/stats')
      .then((s) => alive && setStats(s))
      .catch(() => {});
    const t1 = window.setTimeout(() => setPhase('fade'), 950);
    const t2 = window.setTimeout(() => setPhase('gone'), 1250);
    return () => {
      alive = false;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (phase === 'gone') return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="顺路启动欢迎页"
      onClick={() => setPhase('gone')}
      className={`fixed inset-0 z-[1200] flex flex-col items-center justify-between overflow-hidden bg-surface px-6 py-16 transition-opacity duration-300 ease-out ${
        phase === 'fade' ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="flex w-full max-w-md justify-end">
        <button
          type="button"
          onClick={() => setPhase('gone')}
          className="min-h-11 rounded-full border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700"
        >
          跳过
        </button>
      </div>

      <div className="relative flex flex-col items-center text-center">
        <img src="/logo.svg" alt="" width={84} height={84} className="splash-logo rounded-[22px] border border-slate-200/80 shadow-sm" />

        <p className="splash-text font-splash-brush mt-5 text-[44px] font-normal leading-none tracking-[0.18em] text-ink" style={{ animationDelay: '120ms' }}>
          顺路
        </p>
        <p className="splash-text font-splash-tagline mt-3 text-[16px] tracking-[0.16em] text-slate-600" style={{ animationDelay: '200ms' }}>
          让每条路都顺
        </p>

        <div
          className="splash-text mt-6 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-[13px] text-slate-700"
          style={{ animationDelay: '280ms' }}
        >
          <span className="h-2 w-2 rounded-full bg-brand" />
          {stats && stats.issues > 0 ? (
            <span className="tabular-nums">
              已记录 <b className="font-semibold text-brand">{stats.issues}</b> 处路障
              {stats.fixed > 0 ? (
                <>
                  {' '}
                  · <b className="font-semibold text-emerald-700">{stats.fixed}</b> 处已整改
                </>
              ) : null}
            </span>
          ) : (
            <span>随手拍下路障，点亮无障碍出行地图</span>
          )}
        </div>
      </div>

      <p className="splash-text text-[12px] tracking-widest text-slate-600" style={{ animationDelay: '260ms' }}>
        AI 向善 · 城市无障碍共治
      </p>
    </div>
  );
}
