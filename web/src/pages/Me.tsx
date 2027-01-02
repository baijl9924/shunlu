import { Award, LogOut, Pencil, RotateCcw, ShieldAlert, Type, UserCheck } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import MeAccountSecurity from '../components/me/MeAccountSecurity';
import MeBadgesAndProfile from '../components/me/MeBadgesAndProfile';
import MeGuestLanding from '../components/me/MeGuestLanding';
import MeIssuesAndLinks from '../components/me/MeIssuesAndLinks';
import type { MeData } from '../components/me/types';
import { api } from '../lib/api';
import { useApp } from '../lib/store';

const Poster = lazy(() => import('../components/Poster'));

export default function Me() {
  const {
    loggedIn,
    isGuest,
    largeText,
    setLargeText,
    enterAsGuest,
    openAuth,
    logout,
    deleteAccount,
    toast,
    setNickname,
    markHasPassword,
    profile,
    saveProfile,
  } = useApp();
  const [me, setMe] = useState<MeData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [poster, setPoster] = useState(false);
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState('');
  const [pwdOpen, setPwdOpen] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const loadCtrlRef = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    loadCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadCtrlRef.current = ctrl;
    setLoadError('');
    api<MeData>('/api/me', { signal: ctrl.signal })
      .then((d) => {
        if (!ctrl.signal.aborted) {
          setMe(d);
          setName(d.nickname);
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          setLoadError((e as Error).message || '加载个人信息失败，请稍后重试');
          toast((e as Error).message);
        }
      });
  }, [toast]);

  useEffect(() => {
    if (loggedIn) load();
    else {
      setMe(null);
      setLoadError('');
    }
    return () => loadCtrlRef.current?.abort();
  }, [loggedIn, isGuest, load]);

  if (!loggedIn) {
    return (
      <MeGuestLanding
        largeText={largeText}
        onToggleLargeText={setLargeText}
        onEnterAsGuest={async () => {
          const ok = await enterAsGuest();
          if (ok) toast('已开启游客体验');
        }}
        onOpenAuth={openAuth}
      />
    );
  }

  if (!me && loadError) {
    return (
      <div className="safe-top flex min-h-[60vh] items-center justify-center p-4">
        <div role="alert" className="w-full max-w-sm rounded-2xl border border-rose-200 bg-white p-5 text-center">
          <p className="text-base font-semibold text-ink">加载个人信息失败</p>
          <p className="mt-1.5 text-sm text-rose-700">{loadError}</p>
          <div className="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={load}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
            >
              <RotateCcw className="h-4 w-4" />
              重新加载
            </button>
            <button
              type="button"
              onClick={async () => {
                await logout();
                toast('已退出当前登录');
              }}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 text-base font-semibold text-red-700"
            >
              <LogOut className="h-4 w-4" />
              退出登录
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="safe-top space-y-3.5 p-4" aria-busy="true" aria-label="正在加载个人信息">
        <div className="h-32 rounded-2xl bg-white p-4" />
        <div className="h-24 rounded-2xl bg-white p-4" />
      </div>
    );
  }

  const { stats, level } = me;
  const progress = level.next ? Math.min(100, Math.round((stats.points / (stats.points + level.next.need)) * 100)) : 100;

  return (
    <div className="min-h-full bg-surface pb-12">
      {/* 纸面化个人档案抬头 */}
      <section className="safe-top border-b border-slate-200 bg-white px-4 pb-5 [--st-pad:1rem]">
        {editName && !me.isGuest ? (
          <form
            className="flex items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (savingName) return;
              setSavingName(true);
              try {
                await api('/api/me', { method: 'PATCH', json: { nickname: name } });
                setNickname(name.trim());
                setEditName(false);
                toast('昵称已更新');
                load();
              } catch (err) {
                toast((err as Error).message);
              } finally {
                setSavingName(false);
              }
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setName(me.nickname);
                  setEditName(false);
                }
              }}
              maxLength={16}
              className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              aria-label="昵称"
              autoFocus
            />
            <button
              type="submit"
              disabled={savingName}
              className="min-h-11 rounded-xl bg-brand px-4 text-base font-semibold text-white disabled:opacity-50"
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setName(me.nickname);
                setEditName(false);
              }}
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-base font-medium text-slate-700"
            >
              取消
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => (me.isGuest ? openAuth('upgrade') : setEditName(true))}
              className="inline-flex min-h-11 min-w-0 items-center gap-2 text-left"
              aria-label={me.isGuest ? '升级正式账号并修改昵称' : '修改昵称'}
            >
              <span className="truncate text-2xl font-bold tracking-tight text-ink">{me.nickname}</span>
              <Pencil className="h-4 w-4 shrink-0 text-slate-500" />
            </button>
            <div className="flex shrink-0 items-center gap-1.5">
              {me.isGuest ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-sm font-semibold text-amber-900">访客</span>
              ) : (
                <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-sm font-semibold tabular-nums text-brand">第 {me.seq} 号体检官</span>
              )}
              {me.role === 'admin' && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-sm font-semibold text-amber-900">管理员</span>
              )}
            </div>
          </div>
        )}

        <p className="mt-1 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium tabular-nums text-slate-700">
          <span className="inline-flex items-center gap-1">
            <Award className="h-4 w-4 text-brand" />
            {me.isGuest ? `${stats.points} 积分 · 暂不入榜` : `${level.name} · ${stats.points} 积分`}
          </span>
          {(stats.helpTrips ?? 0) > 0 && <span className="text-emerald-800">· 已帮助 {stats.helpTrips} 次出行</span>}
        </p>

        {!me.isGuest && (
          <>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
              aria-label="升级进度"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full rounded-full bg-brand" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-1.5 text-sm tabular-nums text-slate-600">
              {level.next ? `再得 ${level.next.need} 积分升级为「${level.next.name}」` : '已达到最高等级，感谢同行'}
            </p>
          </>
        )}
      </section>

      <div className="space-y-3.5 p-4">
        <section className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3" aria-label="显示与阅读设置">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Type className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-ink">大字模式（125%）</p>
            <p className="text-xs text-slate-600">放大全站文字与按钮标签，适配长者及低视力阅读</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={largeText}
            aria-label="切换大字模式"
            onClick={() => setLargeText(!largeText)}
            className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition ${largeText ? 'bg-brand' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition ${largeText ? 'translate-x-7' : 'translate-x-1'}`} />
          </button>
        </section>

        {me.isGuest ? (
          <section className="flex items-center gap-3 rounded-2xl border border-brand/25 bg-white px-4 py-3.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <UserCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-ink">转正保留记录与积分</p>
              <p className="text-sm tabular-nums text-slate-600">
                今日发布 {me.guestQuota?.todayIssues ?? 0}/{me.guestQuota?.dailyIssueLimit ?? 3} · 设昵称即可入榜
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAuth('upgrade')}
              className="min-h-10 shrink-0 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white active:bg-brand-dark"
            >
              去转正
            </button>
          </section>
        ) : (
          !me.hasPassword && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div className="flex-1">
                  <p className="font-semibold">建议立即设置登录密码</p>
                  <p className="mt-0.5 text-sm text-amber-900">你使用的是旧版免密账号，设置密码后即可跨设备安全找回所有记录。</p>
                  <button
                    type="button"
                    onClick={() => setPwdOpen(true)}
                    className="mt-2.5 min-h-10 rounded-xl bg-amber-700 px-3.5 text-sm font-semibold text-white"
                  >
                    现在设置密码
                  </button>
                </div>
              </div>
            </section>
          )
        )}

        <section className="grid grid-cols-4 divide-x divide-slate-100 rounded-2xl bg-white py-4 text-center tabular-nums">
          <Stat n={stats.issues} label="标记问题" />
          <Stat n={stats.handled ?? 0} label="参与处理" />
          <Stat n={stats.confirmed} label="获得确认" />
          <Stat n={stats.fixed} label="推动整改" />
        </section>

        <MeIssuesAndLinks me={me} />

        <MeBadgesAndProfile
          me={me}
          profile={profile}
          onSaveProfile={saveProfile}
          onOpenPoster={() => setPoster(true)}
          onOpenUpgrade={() => openAuth('upgrade')}
          onToast={toast}
        />

        <MeAccountSecurity
          me={me}
          pwdOpen={pwdOpen}
          onSetPwdOpen={setPwdOpen}
          onOpenLogin={() => openAuth('login')}
          onMarkHasPassword={markHasPassword}
          onLogout={logout}
          onDeleteAccount={deleteAccount}
          onReload={load}
          onToast={toast}
        />
      </div>

      {poster && (
        <Suspense fallback={null}>
          <Poster
            nickname={me.nickname}
            seq={me.seq}
            level={level.name}
            issues={stats.issues}
            handled={stats.handled ?? 0}
            confirmed={stats.confirmed}
            fixed={stats.fixed}
            onClose={() => setPoster(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="px-1">
      <p className="text-2xl font-bold tracking-tight text-ink">{n}</p>
      <p className="mt-0.5 text-sm text-slate-600">{label}</p>
    </div>
  );
}
