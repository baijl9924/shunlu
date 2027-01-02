import { ChevronDown, ChevronRight, LogOut, Pencil, RotateCcw, ShieldAlert, UserCheck } from 'lucide-react';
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
  const [profileOpen, setProfileOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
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
        <div role="alert" className="card-3a w-full max-w-sm p-5 text-center">
          <p className="text-base font-semibold text-ink">加载个人信息失败</p>
          <p className="mt-1.5 text-sm text-rose-700">{loadError}</p>
          <div className="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={load}
              className="btn-tactile-cobalt inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-base font-semibold"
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
        <div className="h-44 rounded-3xl bg-brand/15 p-4" />
        <div className="h-24 rounded-[20px] bg-white p-4" />
        <div className="h-48 rounded-[20px] bg-white p-4" />
      </div>
    );
  }

  const { stats, level } = me;
  const nextTotal = level.next ? stats.points + level.next.need : stats.points;
  const progress = level.next ? Math.min(100, Math.round((stats.points / nextTotal) * 100)) : 100;
  const earnedBadges = !me.isGuest ? me.badges.filter((b) => b.got) : [];

  return (
    <div className="safe-top min-h-full bg-surface px-4 pb-11 [--st-pad:0.75rem]">
      {/* 顶部标题栏：我的 + 轻视觉 34px 胶囊编辑资料（外扩 44px 无障碍热区） */}
      <header className="mb-3 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-ink">我的</h1>
        {!editName && (
          <button
            type="button"
            onClick={() => (me.isGuest ? openAuth('upgrade') : setEditName(true))}
            className="inline-flex min-h-11 items-center justify-end"
            aria-label={me.isGuest ? '升级正式账号并修改昵称' : '编辑资料与昵称'}
          >
            <span className="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-[#d5deec] bg-white px-3.5 text-xs font-semibold text-ink shadow-[0_1px_2px_rgba(20,33,61,0.05)] active:bg-slate-50">
              <Pencil className="h-3.5 w-3.5 text-brand" />
              {me.isGuest ? '转正改名' : '编辑资料'}
            </span>
          </button>
        )}
      </header>

      {/* 内联昵称编辑表单 */}
      {editName && !me.isGuest && (
        <form
          className="card-3a mb-3.5 flex items-center gap-2 p-3"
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
            className="min-h-11 flex-1 rounded-xl border border-[#e2e8f2] bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
            aria-label="昵称"
            autoFocus
          />
          <button
            type="submit"
            disabled={savingName}
            className="btn-tactile-cobalt min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-50"
          >
            保存
          </button>
          <button
            type="button"
            onClick={() => {
              setName(me.nickname);
              setEditName(false);
            }}
            className="min-h-11 rounded-xl border border-[#d5deec] bg-white px-3 text-sm font-medium text-muted"
          >
            取消
          </button>
        </form>
      )}

      {/* 紧凑钴蓝通行证身份卡 */}
      <section
        aria-label="体检官身份"
        className="rounded-3xl bg-brand px-[18px] py-4 text-white shadow-[0_10px_24px_rgba(31,95,214,0.22)]"
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="pass-identity-row flex flex-wrap items-center gap-2">
              <span className="truncate text-[26px] font-bold leading-tight tracking-tight text-white">{me.nickname}</span>
              {me.isGuest ? (
                <span className="inline-flex shrink-0 items-center rounded-full bg-tactile px-2.5 py-0.5 text-xs font-bold text-ink">
                  访客体验
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center rounded-full bg-white px-2.5 py-0.5 text-xs font-bold tabular-nums text-brand-dark shadow-[0_2px_6px_rgba(13,47,112,0.18)]">
                  第 {me.seq} 号体检官
                </span>
              )}
              {me.role === 'admin' && (
                <span className="inline-flex shrink-0 items-center rounded-full bg-tactile px-2 py-0.5 text-xs font-bold text-ink">
                  管理员
                </span>
              )}
            </div>
            <p className="mt-1.5 text-sm font-medium tabular-nums text-white">
              {me.isGuest ? `${stats.points} 积分 · 暂不入榜` : `${level.name} · ${stats.points} 积分`}
            </p>
            <p className="mt-0.5 text-xs tabular-nums text-[#dce8fc]">
              {(stats.helpTrips ?? 0) > 0 ? `已帮助 ${stats.helpTrips} 次出行` : '还没有帮助记录'}
            </p>
          </div>
          <div className="grid h-[82px] w-[70px] shrink-0 place-items-center">
            <img
              src="/badges/shield.webp"
              alt=""
              width={68}
              height={80}
              fetchPriority="high"
              className="h-20 w-[68px] object-contain"
            />
          </div>
        </div>

        {!me.isGuest && (
          <div className="mt-3.5 rounded-[14px] bg-brand-dark px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs tabular-nums">
              <span className="text-brand-soft">
                {level.next ? `再得 ${level.next.need} 积分升级为「${level.next.name}」` : '已达到最高等级，感谢同行'}
              </span>
              <span className="shrink-0 font-bold text-tactile">
                {level.next ? `${stats.points} / ${nextTotal}` : `${stats.points} 分`}
              </span>
            </div>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-[#0d2f70]"
              role="progressbar"
              aria-label="升级进度"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full rounded-full bg-tactile transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
      </section>

      <div className="mt-3.5 space-y-3.5">
        {me.isGuest ? (
          <section className="card-3a flex items-center gap-3 px-4 py-3.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <UserCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-ink">转正保留记录与积分</p>
              <p className="text-xs tabular-nums text-muted">
                今日发布 {me.guestQuota?.todayIssues ?? 0}/{me.guestQuota?.dailyIssueLimit ?? 3} · 设昵称即可入榜
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAuth('upgrade')}
              className="btn-tactile-cobalt min-h-10 shrink-0 rounded-xl px-3.5 text-xs font-semibold"
            >
              去转正
            </button>
          </section>
        ) : (
          !me.hasPassword && (
            <section className="rounded-[20px] border border-[#f6d7b6] bg-[#fff8ef] p-3.5 text-sm text-[#8f3d07]">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#b45309]" />
                <div className="flex-1">
                  <p className="font-bold">建议立即设置登录密码</p>
                  <p className="mt-0.5 text-xs leading-relaxed">你使用的是免密账号，设置密码后即可跨设备安全找回全部记录。</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSecurityOpen(true);
                      setPwdOpen(true);
                    }}
                    className="mt-2.5 min-h-10 rounded-xl bg-[#b45309] px-3.5 text-xs font-semibold text-white"
                  >
                    现在设置密码
                  </button>
                </div>
              </div>
            </section>
          )
        )}

        {/* 数据区：常规 4 列 / 125% 大字模式自动切换 2x2 网格 */}
        <dl aria-label="我的数据" className="card-3a stat-dock-grid overflow-hidden py-3.5 text-center tabular-nums">
          <Stat n={stats.issues} label="标记问题" />
          <Stat n={stats.handled ?? 0} label="参与处理" />
          <Stat n={stats.confirmed} label="获得确认" />
          <Stat n={stats.fixed} label="推动整改" />
        </dl>

        {/* 我的记录（悬浮白滑块分段切换器）+ 核心功能导航组（试点 / 排行 / 成就勋章） */}
        <MeIssuesAndLinks me={me} earnedBadgeCount={earnedBadges.length} />

        {/* 弱化沉底的「显示与账号设置」分组：大字模式开关 + 本机举报资料卡 + 账号与安全 */}
        <section className="pt-1" aria-labelledby="me-settings-h">
          <h2 id="me-settings-h" className="mb-2 px-1 text-xs font-semibold text-muted">
            显示与账号设置
          </h2>
          <div className="card-3a divide-y divide-[#e2e8f2] overflow-hidden px-4 py-1">
            {/* 大字模式（125%）高对比度开关 */}
            <div className="flex min-h-[64px] items-center gap-3 py-3">
              <div id="big-text-label" className="min-w-0 flex-1">
                <p className="text-base font-medium text-ink">大字模式（125%）</p>
                <p className="text-xs text-muted">放大全站文字与按钮标签</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={largeText}
                aria-labelledby="big-text-label"
                onClick={() => setLargeText(!largeText)}
                className="inline-flex h-11 w-[54px] shrink-0 items-center justify-center"
              >
                <span
                  className={`flex h-[30px] w-[52px] items-center rounded-full p-[3px] transition-colors ${
                    largeText ? 'bg-brand' : 'bg-[#6b7894]'
                  }`}
                >
                  <span
                    className={`h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(20,33,61,0.22)] transition-transform ${
                      largeText ? 'translate-x-[22px]' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>

            {/* 12345 举报资料卡（按需展开） */}
            <div className="py-1">
              <button
                type="button"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((v) => !v)}
                className="flex min-h-[58px] w-full items-center gap-3 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium text-ink">12345 举报资料卡</span>
                  <span className="block text-xs text-muted">
                    {profile.name || profile.phone ? '已保存在本机' : '仅存本机 · 生成反映文本时自动填入'}
                  </span>
                </span>
                {profileOpen ? (
                  <ChevronDown className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
                ) : (
                  <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
                )}
              </button>
              {profileOpen && (
                <div className="pb-3 pt-1">
                  <MeBadgesAndProfile
                    me={me}
                    profile={profile}
                    onSaveProfile={saveProfile}
                    onOpenPoster={() => setPoster(true)}
                    onOpenUpgrade={() => openAuth('upgrade')}
                    onToast={toast}
                    compactProfileOnly
                  />
                </div>
              )}
            </div>

            {/* 账号与安全（按需展开） */}
            <div className="py-1">
              <button
                type="button"
                aria-expanded={securityOpen}
                onClick={() => setSecurityOpen((v) => !v)}
                className="flex min-h-[58px] w-full items-center gap-3 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium text-ink">账号与安全</span>
                  <span className="block text-xs text-muted">修改密码 / 退出 / 注销</span>
                </span>
                {securityOpen ? (
                  <ChevronDown className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
                ) : (
                  <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
                )}
              </button>
              {securityOpen && (
                <div className="pb-3 pt-1">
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
                    embedded
                  />
                </div>
              )}
            </div>
          </div>
        </section>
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
            badgesCount={earnedBadges.length}
            featuredBadgeId={earnedBadges[earnedBadges.length - 1]?.id || 'shield'}
            featuredBadgeName={earnedBadges[earnedBadges.length - 1]?.name || ''}
            onClose={() => setPoster(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  const highlighted = n > 0;
  return (
    <div className={`stat-dock-item flex flex-col-reverse items-center justify-center px-1 ${highlighted ? 'bg-[#f4f8ff]/60 sm:bg-transparent' : ''}`}>
      <dt className={`mt-0.5 whitespace-nowrap text-xs ${highlighted ? 'font-semibold text-ink' : 'text-muted'}`}>{label}</dt>
      <dd className={`text-2xl font-bold leading-tight tracking-tight ${highlighted ? 'text-brand' : 'text-muted'}`}>{n}</dd>
    </div>
  );
}
