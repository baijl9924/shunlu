import { Camera, ChevronLeft, Image as ImageIcon, Lock, RotateCcw, Share2 } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { MeData } from '../components/me/types';
import { api } from '../lib/api';
import { useApp } from '../lib/store';

const Poster = lazy(() => import('../components/Poster'));

const BADGE_ASSET_IDS = new Set([
  'first',
  'ten',
  'echo',
  'helper',
  'fixer',
  'recheck',
  'handler',
  'walkthrough',
  'traveler',
]);

export function badgeImageUrl(id: string, ext: 'webp' | 'png' = 'webp') {
  const safe = BADGE_ASSET_IDS.has(id) ? id : 'shield';
  return `/badges/${safe}.${ext}`;
}

function badgeProgress(id: string, stats: MeData['stats']): { cur: number; target: number; actionPath?: string; actionLabel?: string } {
  switch (id) {
    case 'first':
      return { cur: Math.min(1, stats.issues), target: 1, actionPath: '/capture', actionLabel: '去随手拍' };
    case 'ten':
      return { cur: Math.min(10, stats.issues), target: 10, actionPath: '/capture', actionLabel: '去随手拍' };
    case 'echo':
      return { cur: Math.min(10, stats.confirmed), target: 10, actionPath: '/capture', actionLabel: '去标记' };
    case 'helper':
      return { cur: Math.min(5, stats.helped), target: 5, actionPath: '/tasks', actionLabel: '去确认' };
    case 'fixer':
      return { cur: Math.min(1, stats.fixed), target: 1, actionPath: '/tasks', actionLabel: '跟进整改' };
    case 'recheck':
      return { cur: Math.min(1, stats.rechecks), target: 1, actionPath: '/tasks', actionLabel: '去复查' };
    case 'handler':
      return { cur: Math.min(1, stats.handled ?? 0), target: 1, actionPath: '/tasks', actionLabel: '去处理台' };
    case 'walkthrough':
      return { cur: Math.min(1, (stats as MeData['stats'] & { walkthroughs?: number }).walkthroughs ?? 0), target: 1, actionPath: '/tasks?status=awaiting_verify', actionLabel: '去走通' };
    case 'traveler':
      return { cur: Math.min(2, stats.cities), target: 2, actionPath: '/capture', actionLabel: '去随手拍' };
    default:
      return { cur: 0, target: 1 };
  }
}

export default function Badges() {
  const nav = useNavigate();
  const { loggedIn, isGuest, openAuth, toast } = useApp();
  const [me, setMe] = useState<MeData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [posterOpen, setPosterOpen] = useState(false);
  const ctrlRef = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setLoadError('');
    api<MeData>('/api/me', { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setMe(res);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setLoadError((err as Error).message || '加载勋章数据失败');
          toast((err as Error).message);
        }
      });
  }, [toast]);

  useEffect(() => {
    if (loggedIn) load();
    else setMe(null);
    return () => ctrlRef.current?.abort();
  }, [loggedIn, isGuest, load]);

  const earnedBadges = useMemo(() => (me && !me.isGuest ? me.badges.filter((b) => b.got) : []), [me]);
  const featuredBadge = useMemo(() => {
    if (!me) return null;
    if (selectedId) {
      const hit = me.badges.find((b) => b.id === selectedId);
      if (hit) return hit;
    }
    if (earnedBadges.length > 0) return earnedBadges[earnedBadges.length - 1];
    return me.badges[0] || null;
  }, [me, selectedId, earnedBadges]);

  const nextEasyBadge = useMemo(() => {
    if (!me) return null;
    const locked = me.badges.filter((b) => !b.got || me.isGuest);
    if (!locked.length) return null;
    return locked.find((b) => b.id === 'first') || locked.find((b) => b.id === 'handler') || locked[0];
  }, [me]);

  const goBack = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/me', { replace: true }));

  if (!loggedIn) {
    return (
      <div className="safe-top min-h-full bg-surface p-4 [--st-pad:0.75rem]">
        <header className="mb-4 flex items-center gap-2">
          <button
            type="button"
            onClick={goBack}
            className="grid h-10 w-10 place-items-center rounded-full border border-[#e2e8f2] bg-white text-ink shadow-2xs"
            aria-label="返回"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h1 className="text-xl font-bold text-ink">成就勋章</h1>
        </header>
        <section className="card-3a p-6 text-center">
          <img src="/badges/handler.webp" alt="" width={88} height={88} className="mx-auto h-[88px] w-[88px] object-contain" />
          <h2 className="mt-3 text-lg font-bold text-ink">登录解锁 9 枚 3D 公益勋章</h2>
          <p className="mt-1 text-sm text-muted">记录路障、顺手确认通行或实地走通验收，点亮你的顺路体检官勋章馆。</p>
          <button
            type="button"
            onClick={() => openAuth('login')}
            className="btn-tactile-yellow mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-[14px] text-base font-bold"
          >
            立即登录查看勋章
          </button>
        </section>
      </div>
    );
  }

  if (!me && loadError) {
    return (
      <div className="safe-top flex min-h-[60vh] items-center justify-center p-4">
        <div role="alert" className="card-3a w-full max-w-sm p-5 text-center">
          <p className="text-base font-bold text-ink">加载勋章失败</p>
          <p className="mt-1 text-sm text-rose-700">{loadError}</p>
          <button
            type="button"
            onClick={load}
            className="btn-tactile-cobalt mt-4 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold"
          >
            <RotateCcw className="h-4 w-4" />
            重新加载
          </button>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="safe-top space-y-3.5 p-4" aria-busy="true" aria-label="正在加载成就勋章">
        <div className="h-48 rounded-3xl bg-brand/15" />
        <div className="h-72 rounded-[22px] bg-white" />
      </div>
    );
  }

  const totalBadges = me.badges.length || 9;
  const unlockedCount = earnedBadges.length;
  const pct = Math.min(100, Math.round((unlockedCount / totalBadges) * 100));
  const featuredUnlocked = !!featuredBadge && !me.isGuest && featuredBadge.got;
  const featuredProg = featuredBadge ? badgeProgress(featuredBadge.id, me.stats) : null;
  const nextProg = nextEasyBadge ? badgeProgress(nextEasyBadge.id, me.stats) : null;

  return (
    <div className="safe-top safe-bottom min-h-full bg-surface px-4 pb-8 [--st-pad:0.75rem] [--sb-pad:2rem]">
      <header className="mb-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goBack}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#e2e8f2] bg-white text-ink shadow-2xs active:scale-95"
            aria-label="返回"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h1 className="text-xl font-bold tracking-tight text-ink">成就勋章</h1>
        </div>
        {!me.isGuest ? (
          <button
            type="button"
            onClick={() => setPosterOpen(true)}
            className="inline-flex min-h-11 items-center"
            aria-label="打开体检官分享海报"
          >
            <span className="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-[#d5deec] bg-white px-3.5 text-xs font-semibold text-ink shadow-2xs active:bg-slate-50">
              <Share2 className="h-3.5 w-3.5 text-brand" />
              分享海报
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => openAuth('upgrade')}
            className="inline-flex min-h-11 items-center"
          >
            <span className="inline-flex h-[34px] items-center gap-1 rounded-full border border-[#c6d8fa] bg-brand-soft px-3 text-xs font-semibold text-brand-dark">
              <Lock className="h-3.5 w-3.5" />
              转正点亮
            </span>
          </button>
        )}
      </header>

      {/* 顶部钴蓝主展卡：突出当前选中/最新点亮的 3D 珐琅勋章 */}
      {featuredBadge && (
        <section
          className="rounded-3xl bg-brand px-[18px] py-[18px] text-white shadow-[0_10px_24px_rgba(31,95,214,0.22)]"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-brand-dark shadow-2xs">
                <span className={`h-1.5 w-1.5 rounded-full ${featuredUnlocked ? 'bg-[#0b5d3b]' : 'bg-[#6b7894]'}`} />
                {featuredUnlocked ? '已点亮 · 3D 珐琅勋章' : me.isGuest ? '访客预览 · 转正后点亮' : '未解锁 · 勋章目标'}
              </span>
              <h2 className="mt-2 text-2xl font-bold leading-tight text-white">{featuredBadge.name}</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#dce8fc]">{featuredBadge.desc}</p>
              <p className="mt-1 text-xs font-bold tabular-nums text-[#fff3b0]">
                {featuredUnlocked
                  ? `${me.nickname} 已达成`
                  : featuredProg
                    ? `当前进度：${featuredProg.cur} / ${featuredProg.target}`
                    : '继续参与即可点亮'}
              </p>
            </div>
            <div className="grid h-[94px] w-[94px] shrink-0 place-items-center">
              <img
                src={badgeImageUrl(featuredBadge.id, 'webp')}
                alt={`${featuredBadge.name} 3D 勋章`}
                width={94}
                height={94}
                fetchPriority="high"
                className={`h-[92px] w-[92px] object-contain transition ${featuredUnlocked ? '' : 'opacity-55 grayscale'}`}
              />
            </div>
          </div>

          <div className="mt-3.5 rounded-[14px] bg-brand-dark px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-medium text-brand-soft">体检官勋章收集进度</span>
              <span className="font-bold text-tactile">
                {unlockedCount} / {totalBadges} 枚
              </span>
            </div>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-[#0d2f70]"
              role="progressbar"
              aria-label="勋章收集进度"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full rounded-full bg-tactile transition-all" style={{ width: `${Math.max(unlockedCount > 0 ? 12 : 0, pct)}%` }} />
            </div>
          </div>

          {!me.isGuest ? (
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              className="btn-tactile-yellow mt-3.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-[14px] text-sm font-bold"
            >
              <ImageIcon className="h-4 w-4" />
              生成体检官分享海报
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuth('upgrade')}
              className="btn-tactile-yellow mt-3.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-[14px] text-sm font-bold"
            >
              <Lock className="h-4 w-4" />
              转正账号并点亮勋章
            </button>
          )}
        </section>
      )}

      {/* 3x3 全部 9 枚公益勋章收藏阵 */}
      <section className="card-3a mt-3.5 p-4" aria-label="全部公益勋章">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">全部公益勋章</h2>
          <span className="text-xs font-medium tabular-nums text-muted">已获 {unlockedCount} / {totalBadges} · 点击看条件</span>
        </div>

        <ul className="grid grid-cols-3 gap-2" role="list">
          {me.badges.map((b) => {
            const unlocked = !me.isGuest && b.got;
            const active = featuredBadge?.id === b.id;
            const prog = badgeProgress(b.id, me.stats);
            return (
              <li key={b.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedId(b.id)}
                  className={`flex w-full flex-col items-center rounded-2xl border px-1.5 py-2.5 text-center transition active:scale-[0.98] ${
                    unlocked
                      ? active
                        ? 'border-[1.5px] border-tactile bg-[#fffdf2] shadow-[0_4px_12px_rgba(184,135,0,0.14)]'
                        : 'border-[#f5dfa0] bg-[#fffdf5]'
                      : active
                        ? 'border-brand bg-brand-soft/60'
                        : 'border-[#e2e8f2] bg-[#f8fafe]'
                  }`}
                >
                  <span
                    className={`grid h-[62px] w-[62px] place-items-center rounded-full ${
                      unlocked ? '' : 'bg-[#eaf1fc]/60'
                    }`}
                  >
                    <img
                      src={badgeImageUrl(b.id, 'webp')}
                      alt=""
                      width={58}
                      height={58}
                      loading="lazy"
                      className={`h-[56px] w-[56px] object-contain ${unlocked ? '' : 'opacity-35 grayscale'}`}
                    />
                  </span>
                  <span className={`mt-1.5 text-xs leading-tight ${unlocked ? 'font-bold text-ink' : 'font-semibold text-muted'}`}>
                    {b.name}
                  </span>
                  <span
                    className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      unlocked
                        ? 'border border-[#bce7d0] bg-[#e0f5ea] text-[#0b5d3b]'
                        : 'bg-[#eaf1fc] text-muted'
                    }`}
                  >
                    {unlocked ? '已点亮' : `${prog.cur} / ${prog.target}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 下一步最易解锁行动引导 */}
      {nextEasyBadge && nextProg && (
        <section className="mt-3.5 flex items-center gap-3 rounded-[20px] border border-[#c6d8fa] bg-brand-soft px-4 py-3.5">
          <img
            src={badgeImageUrl(nextEasyBadge.id, 'webp')}
            alt=""
            width={50}
            height={50}
            loading="lazy"
            className="h-[50px] w-[50px] shrink-0 object-contain"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-brand-dark">下一枚最容易点亮</p>
            <p className="text-sm font-bold text-ink">{nextEasyBadge.name}</p>
            <p className="text-xs text-muted">{nextEasyBadge.desc}</p>
          </div>
          {nextProg.actionPath && (
            <Link
              to={nextProg.actionPath}
              className="btn-tactile-yellow inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-bold"
            >
              {nextProg.actionPath === '/capture' && <Camera className="h-3.5 w-3.5" />}
              {nextProg.actionLabel}
            </Link>
          )}
        </section>
      )}

      {posterOpen && !me.isGuest && (
        <Suspense fallback={null}>
          <Poster
            nickname={me.nickname}
            seq={me.seq}
            level={me.level.name}
            issues={me.stats.issues}
            handled={me.stats.handled ?? 0}
            confirmed={me.stats.confirmed}
            fixed={me.stats.fixed}
            badgesCount={unlockedCount}
            featuredBadgeId={earnedBadges[earnedBadges.length - 1]?.id || 'shield'}
            featuredBadgeName={earnedBadges[earnedBadges.length - 1]?.name || ''}
            onClose={() => setPosterOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
