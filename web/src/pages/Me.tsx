import {
  Award,
  BadgeCheck,
  Camera,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Eye,
  Flag,
  Handshake,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Megaphone,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
  Trophy,
  Type,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog';
import IssueCard from '../components/IssueCard';
import { api, type Issue } from '../lib/api';
import { useApp } from '../lib/store';

const Poster = lazy(() => import('../components/Poster'));

type MeData = {
  id: string;
  seq: number;
  nickname: string;
  role: 'user' | 'admin';
  hasPassword: boolean;
  isGuest: boolean;
  guestQuota: { dailyIssueLimit: number; todayIssues: number; analyzeHourlyLimit: number } | null;
  stats: { points: number; issues: number; fixed: number; confirmed: number; helped: number; helpTrips?: number; rechecks: number; handled?: number; cities: number };
  level: { name: string; index: number; next: { name: string; need: number } | null };
  badges: { id: string; name: string; desc: string; got: boolean }[];
  issues: Issue[];
  handledIssues?: Issue[];
};

const BADGE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  first: Search,
  ten: Eye,
  echo: Megaphone,
  helper: Handshake,
  fixer: Wrench,
  recheck: RefreshCw,
  handler: ClipboardCheck,
  walkthrough: BadgeCheck,
  traveler: Compass,
};

export default function Me() {
  const { loggedIn, isGuest, largeText, setLargeText, enterAsGuest, openAuth, logout, deleteAccount, toast, setNickname, markHasPassword, profile, saveProfile } = useApp();
  const [me, setMe] = useState<MeData | null>(null);
  const [poster, setPoster] = useState(false);
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState('');
  const [p, setP] = useState(profile);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePwd, setDeletePwd] = useState('');
  const [deleteMode, setDeleteMode] = useState<'anonymize' | 'delete_all'>('anonymize');
  const [listTab, setListTab] = useState<'mine' | 'handled'>('mine');
  const [selectedBadgeId, setSelectedBadgeId] = useState<string | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [guestLoginConfirmOpen, setGuestLoginConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadCtrlRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setP(profile);
  }, [profile]);

  const load = useCallback(() => {
    loadCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadCtrlRef.current = ctrl;
    api<MeData>('/api/me', { signal: ctrl.signal })
      .then((d) => {
        if (!ctrl.signal.aborted) {
          setMe(d);
          setName(d.nickname);
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) toast(e.message);
      });
  }, [toast]);

  useEffect(() => {
    if (loggedIn) load();
    else setMe(null);
    return () => loadCtrlRef.current?.abort();
  }, [loggedIn, isGuest, load]);

  if (!loggedIn) {
    return (
      <div className="safe-top min-h-full bg-surface p-4 pb-10 [--st-pad:1rem]">
        <section className="rounded-2xl bg-white p-5">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" width={48} height={48} alt="" className="rounded-xl" />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-ink">顺路无障碍体检</h1>
              <p className="mt-0.5 text-sm text-slate-600">免注册即可体验，登录可同步记录并参与排行</p>
            </div>
          </div>

          <ul className="mt-4 space-y-2 border-y border-slate-100 py-3.5 text-sm text-slate-700">
            <li className="flex items-center gap-2">
              <Camera className="h-4 w-4 shrink-0 text-brand" />
              随手拍自动识别路障、人脸车牌打码与生成 12345 文本
            </li>
            <li className="flex items-center gap-2">
              <Wrench className="h-4 w-4 shrink-0 text-brand" />
              顺手确认实时通行状态、认领处理与整改对比核验
            </li>
            <li className="flex items-center gap-2">
              <Trophy className="h-4 w-4 shrink-0 text-brand" />
              累计公益积分、解锁体检官勋章并生成分享海报
            </li>
          </ul>

          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              onClick={async () => {
                const ok = await enterAsGuest();
                if (ok) toast('已开启游客体验');
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
            >
              <Compass className="h-4 w-4" />
              一键游客体验
            </button>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => openAuth('login')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-base font-semibold text-ink hover:bg-slate-50"
              >
                <LogIn className="h-4 w-4 text-brand" />
                登录账号
              </button>
              <button
                type="button"
                onClick={() => openAuth('register')}
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base font-semibold text-ink hover:bg-slate-50"
              >
                注册新账号
              </button>
            </div>
          </div>
        </section>

        <div className="mt-3.5 space-y-2.5">
          {/* 无障碍大字模式开关（未登录也可立即开启） */}
          <div className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <Type className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-ink">大字模式（125%）</span>
              <span className="block text-xs text-slate-600">放大全站文字，更适合长者与低视力者阅读</span>
            </span>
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
          </div>
          <Link
            to="/pilot"
            className="flex min-h-14 items-center gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3 active:bg-slate-50"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <Flag className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-ink">校园无障碍闭环试点</span>
              <span className="block text-sm text-slate-600">吉林大学前卫南区五步真实闭环样板</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
          <Link
            to="/rank"
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3 active:bg-slate-50"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <Trophy className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-ink">体检官与城市排行榜</span>
              <span className="block text-sm text-slate-600">查看各地公益贡献与城市整改排行</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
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
  const earnedBadgeCount = me.badges.filter((b) => b.got).length;
  const selectedBadge = me.badges.find((b) => b.id === selectedBadgeId) || null;

  async function savePwd(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (newPwd.length < 6) return toast('密码至少 6 位');
    setSaving(true);
    try {
      await api('/api/me/password', { method: 'POST', json: { oldPassword: oldPwd, newPassword: newPwd } });
      markHasPassword();
      setOldPwd('');
      setNewPwd('');
      setPwdOpen(false);
      toast('密码已保存，以后换设备也可以用昵称+密码登录');
      load();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function doLogout() {
    setLogoutConfirmOpen(false);
    const wasGuest = me?.isGuest;
    await logout();
    toast(wasGuest ? '已退出访客' : '已退出登录');
  }

  return (
    <div className="min-h-full bg-surface pb-12">
      {/* 纸面化个人档案抬头，统一全站克制视觉语言 */}
      <section className="safe-top border-b border-slate-200 bg-white px-4 pb-5 [--st-pad:1rem]">
        {editName && !me.isGuest ? (
          <form
            className="flex items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (saving) return;
              setSaving(true);
              try {
                await api('/api/me', { method: 'PATCH', json: { nickname: name } });
                setNickname(name.trim());
                setEditName(false);
                toast('昵称已更新');
                load();
              } catch (err) {
                toast((err as Error).message);
              } finally {
                setSaving(false);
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
              disabled={saving}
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
          {(stats.helpTrips ?? 0) > 0 && (
            <span className="text-emerald-800">· 已帮助 {stats.helpTrips} 次出行</span>
          )}
        </p>

        {!me.isGuest && (
          <>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar"
              aria-label="升级进度" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-brand" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-1.5 text-sm tabular-nums text-slate-600">
              {level.next ? `再得 ${level.next.need} 积分升级为「${level.next.name}」` : '已达到最高等级，感谢同行'}
            </p>
          </>
        )}
      </section>

      <div className="space-y-3.5 p-4">
        {/* 无障碍大字模式开关 */}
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

        <section>
          <div className="mb-2.5 flex items-center gap-2" role="tablist" aria-label="我的记录列表切换">
            <button
              type="button"
              role="tab"
              aria-selected={listTab === 'mine'}
              onClick={() => setListTab('mine')}
              className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition ${
                listTab === 'mine' ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              我的标记（{me.issues.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={listTab === 'handled'}
              onClick={() => setListTab('handled')}
              className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition ${
                listTab === 'handled' ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              我参与处理（{me.handledIssues?.length ?? 0}）
            </button>
          </div>
          {listTab === 'mine' ? (
            <div className="space-y-2.5">
              {me.issues.length === 0 && (
                <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-600">还没有标记，去随手拍下第一处吧</p>
              )}
              {me.issues.map((i) => (
                <div key={i.id} className="cv-issue-card">
                  <IssueCard issue={i} />
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {(!me.handledIssues || me.handledIssues.length === 0) && (
                <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-600">
                  <p>还没有处理或顺手确认记录</p>
                  <Link to="/tasks" className="mt-2 inline-block font-semibold text-brand">
                    去问题处理台认领或顺手确认 →
                  </Link>
                </div>
              )}
              {me.handledIssues?.map((i) => (
                <div key={i.id} className="cv-issue-card">
                  <IssueCard issue={i} />
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white">
          <Link to="/pilot" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <Flag className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-ink">校园无障碍闭环试点</p>
              <p className="text-sm text-slate-600">查看吉林大学前卫南区发现、工单受理到实测走通全过程</p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
          <Link to="/rank" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <Trophy className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-ink">体检官与城市排行榜</p>
              <p className="text-sm text-slate-600">查看全国/同城体检官积分与城市整改率</p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
          <Link to="/tasks" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700">
              <Wrench className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-ink">问题处理台与顺手确认</p>
              <p className="text-sm text-slate-600">认领待处理路障、帮视障朋友确认现在能不能走</p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
          {me.role === 'admin' && (
            <Link to="/admin" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-800">
                <ClipboardCheck className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-ink">管理员处置工作台</p>
                <p className="text-sm text-slate-600">统一受理问题、上传整改凭证、管理用户与权限</p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </Link>
          )}
        </section>

        {!me.isGuest && (
          <section className="rounded-2xl bg-white p-4">
            <p className="text-base leading-relaxed tabular-nums text-slate-700">
              {stats.issues > 0 ? (
                <>
                  你标记的问题已获得 <b className="text-brand">{stats.confirmed}</b> 次确认，推动 <b className="text-emerald-700">{stats.fixed}</b> 处整改
                  {(stats.handled ?? 0) > 0 && (
                    <>
                      ，并参与处理与确认了 <b className="text-teal-700">{stats.handled}</b> 处路障
                    </>
                  )}
                  。每一次顺手记录都在帮出行不便的朋友少走弯路。
                </>
              ) : (stats.handled ?? 0) > 0 ? (
                <>
                  你已顺手参与处理与确认了 <b className="text-teal-700">{stats.handled}</b> 处无障碍问题。每一次顺手确认都在帮准备出门的视障朋友少走弯路。
                </>
              ) : (
                <>每一次随手拍或顺手确认「现在可以走了」，都在帮出行不便的朋友少走弯路。</>
              )}
            </p>
            <button
              type="button"
              onClick={() => setPoster(true)}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
            >
              <Share2 className="h-4 w-4" />
              生成体检官分享海报
            </button>
          </section>
        )}

        <section className="rounded-2xl bg-white p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink">成就勋章</h2>
            {me.isGuest ? (
              <button type="button" onClick={() => openAuth('upgrade')} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand">
                <Lock className="h-3.5 w-3.5" />
                {earnedBadgeCount > 0 ? `${earnedBadgeCount} 枚待解锁` : '转正解锁'}
              </button>
            ) : (
              <span className="text-sm tabular-nums text-slate-600">
                已获 {earnedBadgeCount}/{me.badges.length} · 点击查看条件
              </span>
            )}
          </div>
          <ul className="grid grid-cols-3 gap-x-2.5 gap-y-3">
            {me.badges.map((b) => {
              const Icon = BADGE_ICON[b.id] || Award;
              const unlocked = !me.isGuest && b.got;
              const selected = selectedBadgeId === b.id;
              return (
                <li key={b.id} className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      if (me.isGuest) openAuth('upgrade');
                      else setSelectedBadgeId((prev) => (prev === b.id ? null : b.id));
                    }}
                    aria-pressed={selected}
                    className={`w-full rounded-xl py-1.5 text-center transition ${
                      selected ? 'bg-brand-soft/60 ring-1 ring-brand/40' : ''
                    }`}
                  >
                    <div
                      className={`mx-auto grid h-14 w-14 place-items-center rounded-lg ${
                        unlocked ? 'bg-tactile text-ink' : 'border-2 border-dashed border-slate-300 text-slate-400'
                      }`}
                      aria-hidden
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <p className={`mt-1.5 text-sm ${unlocked ? 'font-bold text-ink' : 'text-slate-600'}`}>{b.name}</p>
                    <span className="sr-only">
                      {unlocked ? '已获得' : '未解锁'}：{b.desc}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {selectedBadge && !me.isGuest && (
            <p className="mt-3 border-t border-slate-100 pt-2.5 text-sm text-slate-700" role="status">
              <b className="text-ink">{selectedBadge.name}</b>（{selectedBadge.got ? '已获得' : '未解锁'}）：{selectedBadge.desc}
            </p>
          )}
        </section>

        <section className="rounded-2xl bg-white p-4">
          <h2 className="text-base font-bold text-ink">举报资料卡</h2>
          <p className="mb-3 mt-0.5 text-sm text-slate-600">生成 12345 反映文本时自动填入，仅保存在本机。</p>
          <div className="grid gap-2">
            <input
              value={p.name}
              onChange={(e) => setP({ ...p, name: e.target.value })}
              autoComplete="name"
              placeholder="姓名"
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              aria-label="姓名"
            />
            <input
              value={p.phone}
              onChange={(e) => setP({ ...p, phone: e.target.value })}
              autoComplete="tel"
              placeholder="联系电话"
              inputMode="tel"
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              aria-label="联系电话"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              saveProfile(p);
              toast('已保存到本机');
            }}
            className="mt-2.5 min-h-11 w-full rounded-xl border border-brand bg-white text-base font-semibold text-brand active:bg-brand-soft"
          >
            保存资料
          </button>
        </section>

        <section className="rounded-2xl bg-white p-4">
          <h2 className="text-base font-bold text-ink">账号与安全</h2>
          <div className="mt-3 flex gap-2.5">
            {me.isGuest ? (
              <button
                type="button"
                onClick={() => {
                  const hasGuestRecords = me.issues.length > 0 || (me.handledIssues?.length ?? 0) > 0 || stats.points > 0;
                  if (hasGuestRecords) setGuestLoginConfirmOpen(true);
                  else openAuth('login');
                }}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-ink"
              >
                <LogIn className="h-4 w-4 text-brand" />
                登录已有账号
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPwdOpen((v) => !v)}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-ink"
              >
                <KeyRound className="h-4 w-4 text-brand" />
                {me.hasPassword ? '修改密码' : '设置密码'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (me.isGuest || !me.hasPassword) setLogoutConfirmOpen(true);
                else void doLogout();
              }}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 text-sm font-semibold text-red-700"
            >
              <LogOut className="h-4 w-4" />
              {me.isGuest ? '退出访客' : '退出登录'}
            </button>
          </div>
          {!me.isGuest && pwdOpen && (
            <form onSubmit={savePwd} className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
              {me.hasPassword && (
                <input
                  type="password"
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  autoComplete="current-password"
                  aria-label="当前密码"
                  placeholder="当前密码"
                  className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
                />
              )}
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                autoComplete="new-password"
                aria-label="新密码（至少 6 位）"
                placeholder="新密码（至少 6 位）"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              />
              <button
                type="submit"
                disabled={saving}
                className="min-h-11 w-full rounded-xl bg-brand text-base font-semibold text-white disabled:opacity-50"
              >
                确认保存密码
              </button>
            </form>
          )}

          {/* 账号注销入口 */}
          <div className="mt-3 border-t border-slate-100 pt-3">
            {!deleteOpen ? (
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-red-700"
              >
                <Trash2 className="h-4 w-4" />
                注销账号与清除个人数据
              </button>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-red-200 bg-red-50/50 p-3">
                <p className="text-sm font-semibold text-red-900">确认注销当前账号？</p>
                <p className="text-xs leading-relaxed text-red-900/90">
                  注销后将立即清除你的昵称、密码与所有登录会话，无法恢复。请选择如何处理你发布过的公开路障记录：
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    aria-pressed={deleteMode === 'anonymize'}
                    onClick={() => setDeleteMode('anonymize')}
                    className={`min-h-10 rounded-xl border px-3 text-xs font-semibold ${
                      deleteMode === 'anonymize'
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    公开记录保留并匿名
                  </button>
                  <button
                    type="button"
                    aria-pressed={deleteMode === 'delete_all'}
                    onClick={() => setDeleteMode('delete_all')}
                    className={`min-h-10 rounded-xl border px-3 text-xs font-semibold ${
                      deleteMode === 'delete_all'
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    本人记录一并删除（7 天后彻底清除）
                  </button>
                </div>
                {!me.isGuest && me.hasPassword && (
                  <input
                    type="password"
                    value={deletePwd}
                    onChange={(e) => setDeletePwd(e.target.value)}
                    autoComplete="current-password"
                    aria-label="输入当前密码确认注销"
                    placeholder="输入当前密码以确认注销"
                    className="min-h-11 w-full rounded-xl border border-red-200 bg-white px-3 text-sm text-ink outline-none focus:border-red-600"
                  />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await deleteAccount({ password: deletePwd || undefined, mode: deleteMode });
                        setDeleteOpen(false);
                        setDeletePwd('');
                        toast('账号已注销，个人登录信息已清除');
                      } catch (err) {
                        toast((err as Error).message);
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="min-h-11 flex-1 rounded-xl bg-red-600 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    确认永久注销
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteOpen(false);
                      setDeletePwd('');
                    }}
                    className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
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
            onClose={() => setPoster(false)}
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={logoutConfirmOpen}
        title={me.isGuest ? '确认退出访客体验？' : '确认退出未设密账号？'}
        description={
          me.isGuest
            ? '退出后当前未转正的访客记录将无法找回。建议先设昵称和密码转正。'
            : '当前账号尚未设置密码，退出后将无法再次登录找回记录。'
        }
        confirmLabel="仍然退出"
        cancelLabel="暂不退出"
        danger
        onConfirm={doLogout}
        onCancel={() => setLogoutConfirmOpen(false)}
      />

      <ConfirmDialog
        open={guestLoginConfirmOpen}
        title="切换账号将丢弃当前访客记录"
        description="你当前访客身份下已有标记或积分记录。直接登录其他已有账号会放弃当前访客会话，如需保留请先点「去转正」。"
        confirmLabel="放弃并登录已有账号"
        cancelLabel="取消"
        danger
        onConfirm={() => {
          setGuestLoginConfirmOpen(false);
          openAuth('login');
        }}
        onCancel={() => setGuestLoginConfirmOpen(false)}
      />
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
