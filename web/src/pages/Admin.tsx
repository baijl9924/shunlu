import { BadgeCheck, ClipboardCheck, Flag, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminHandleModal from '../components/admin/AdminHandleModal';
import { PassabilityPill, StatusBadge } from '../components/IssueCard';
import {
  api,
  assetUrl,
  fetchAuthedBlobUrl,
  isWalkthroughCurrentlyValid,
  OFFICIAL_HANDLER_ROLES,
  shouldShowPassPill,
  STATUS_TEXT,
  timeAgo,
  type Issue,
  type IssueStatus,
} from '../lib/api';
import { useApp } from '../lib/store';
import { useModalDismiss } from '../lib/useModalDismiss';

type AdminIssue = Issue & {
  reviewStatus?: string;
  deletedAt?: number | null;
  openFlags?: number;
};

type AdminUser = {
  id: string;
  nickname: string;
  role: 'user' | 'admin';
  verifiedRole?: string;
  verifiedOrg?: string;
  isGuest?: number;
  hasPassword: number;
  createdAt: number;
  issues: number;
};

type AdminFlag = {
  id: string;
  issueId: string;
  reason: string;
  status: 'open' | 'resolved';
  createdAt: number;
  issueTitle: string;
  issueHidden: number;
  reporterName?: string;
};

type IssueFilter = '' | IssueStatus | 'pending_review' | 'flagged';

function AdminThumb({ photo, title, hidden, reviewStatus }: { photo: string; title: string; hidden: boolean; reviewStatus?: string }) {
  const [blobUrl, setBlobUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!hidden) {
      setBlobUrl('');
      setFailed(false);
      return;
    }
    let alive = true;
    let created = '';
    setFailed(false);
    fetchAuthedBlobUrl(assetUrl(photo))
      .then((u) => {
        if (!alive) {
          URL.revokeObjectURL(u);
          return;
        }
        created = u;
        setBlobUrl(u);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [photo, hidden]);

  if (!hidden) {
    return (
      <a href={assetUrl(photo)} target="_blank" rel="noreferrer" aria-label={`查看「${title}」原图`}>
        <img src={assetUrl(photo)} alt={title} className="h-14 w-14 rounded-lg bg-slate-100 object-cover" />
      </a>
    );
  }
  if (blobUrl) {
    return (
      <a href={blobUrl} target="_blank" rel="noreferrer" aria-label={`查看待审核或已下架记录「${title}」原图`} className="relative block h-14 w-14">
        <img src={blobUrl} alt={title} className="h-14 w-14 rounded-lg bg-slate-100 object-cover ring-1 ring-amber-300" />
        <span className="absolute inset-x-0 bottom-0 rounded-b-lg bg-slate-900/75 py-0.5 text-center text-[10px] font-medium text-white">
          {reviewStatus === 'pending_review' ? '待复核' : '已下架'}
        </span>
      </a>
    );
  }
  return (
    <div className="grid h-14 w-14 place-items-center rounded-lg bg-slate-100 text-xs font-medium text-slate-600">
      {failed ? (reviewStatus === 'pending_review' ? '待复核' : '已下架') : '加载中'}
    </div>
  );
}

export default function Admin() {
  const { loggedIn, role, nickname, toast } = useApp();
  const nav = useNavigate();
  const [hasToken, setHasToken] = useState(!!sessionStorage.getItem('shunlu.admin'));
  const isRoleAdmin = loggedIn && role === 'admin';
  const authed = hasToken || isRoleAdmin;
  const [tab, setTab] = useState<'issues' | 'flags' | 'users'>('issues');
  const [statusFilter, setStatusFilter] = useState<IssueFilter>('');
  const [showHidden, setShowHidden] = useState(false);
  const [kw, setKw] = useState('');
  const [showGuests, setShowGuests] = useState(false);
  const [pwd, setPwd] = useState('');
  const [list, setList] = useState<AdminIssue[]>([]);
  const [flags, setFlags] = useState<AdminFlag[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [err, setErr] = useState('');
  const [rowBusyId, setRowBusyId] = useState('');
  const [handling, setHandling] = useState<AdminIssue | null>(null);
  const [verifyingUser, setVerifyingUser] = useState<AdminUser | null>(null);
  const [verifyRoleInput, setVerifyRoleInput] = useState('');
  const [verifyOrgInput, setVerifyOrgInput] = useState('');
  const [resettingUser, setResettingUser] = useState<AdminUser | null>(null);
  const [resetPwdInput, setResetPwdInput] = useState('');
  const verifyDialogRef = useRef<HTMLDivElement>(null);
  const resetDialogRef = useRef<HTMLDivElement>(null);
  const loadCtrlRef = useRef<AbortController | null>(null);

  useModalDismiss(!!verifyingUser, () => setVerifyingUser(null), { containerRef: verifyDialogRef });
  useModalDismiss(!!resettingUser, () => (setResettingUser(null), setResetPwdInput('')), { containerRef: resetDialogRef });

  const load = (includeGuests = showGuests) => {
    loadCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadCtrlRef.current = ctrl;
    Promise.all([
      api<AdminIssue[]>('/api/admin/issues', { signal: ctrl.signal })
        .then((rows) => {
          if (!ctrl.signal.aborted) setList(rows);
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return;
          setErr(e.message);
          if (e.message === '无权限') (sessionStorage.removeItem('shunlu.admin'), setHasToken(false));
        }),
      api<AdminFlag[]>('/api/admin/flags', { signal: ctrl.signal })
        .then((rows) => {
          if (!ctrl.signal.aborted) setFlags(rows);
        })
        .catch(() => {}),
      api<AdminUser[]>(`/api/admin/users${includeGuests ? '?guests=1' : ''}`, { signal: ctrl.signal })
        .then((rows) => {
          if (!ctrl.signal.aborted) setUsers(rows);
        })
        .catch(() => {}),
    ]);
  };
  useEffect(() => () => loadCtrlRef.current?.abort(), []);
  useEffect(() => {
    if (authed) load(showGuests);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, showGuests]);

  const counts = useMemo(() => {
    const c = { all: 0, pending: 0, reported: 0, processing: 0, fixed: 0, hidden: 0, pendingReview: 0, flagged: 0 };
    for (const item of list) {
      if ((item.openFlags || 0) > 0) c.flagged += 1;
      if (item.hidden && item.reviewStatus === 'pending_review' && !item.deletedAt) c.pendingReview += 1;
      if (item.hidden) {
        c.hidden += 1;
        continue;
      }
      c.all += 1;
      c[item.status] += 1;
    }
    return c;
  }, [list]);

  const openFlagCount = useMemo(() => flags.filter((f) => f.status === 'open').length, [flags]);

  const filteredList = useMemo(() => {
    const q = kw.trim().toLowerCase();
    return list.filter((i) => {
      if (statusFilter === 'pending_review') {
        if (!(i.hidden && i.reviewStatus === 'pending_review' && !i.deletedAt)) return false;
      } else if (statusFilter === 'flagged') {
        if ((i.openFlags || 0) <= 0) return false;
      } else {
        if (!showHidden && i.hidden) return false;
        if (statusFilter && (i.hidden || i.status !== statusFilter)) return false;
      }
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        i.address.toLowerCase().includes(q) ||
        i.city.toLowerCase().includes(q) ||
        i.nickname.toLowerCase().includes(q) ||
        (i.handlerName || '').toLowerCase().includes(q)
      );
    });
  }, [list, statusFilter, showHidden, kw]);

  function openHandleModal(item: AdminIssue) {
    setHandling(item);
  }

  function openVerifyUser(u: AdminUser) {
    setVerifyingUser(u);
    setVerifyRoleInput(u.verifiedRole || OFFICIAL_HANDLER_ROLES[0]);
    setVerifyOrgInput(u.verifiedOrg || '');
  }

  async function saveUserVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyingUser || rowBusyId) return;
    setRowBusyId(verifyingUser.id);
    try {
      await api(`/api/admin/users/${verifyingUser.id}`, {
        method: 'PATCH',
        json: { verifiedRole: verifyRoleInput, verifiedOrg: verifyOrgInput.trim() },
      });
      setVerifyingUser(null);
      toast('已保存单位认证配置');
      load();
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function patchIssue(id: string, body: object) {
    if (rowBusyId) return;
    setRowBusyId(id);
    try {
      await api(`/api/admin/issues/${id}`, { method: 'PATCH', json: body });
      load();
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function dismissFlag(flagId: string) {
    if (rowBusyId) return;
    setRowBusyId(flagId);
    try {
      await api(`/api/admin/flags/${flagId}/dismiss`, { method: 'POST' });
      load();
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function hideAndResolveFlag(f: AdminFlag) {
    if (rowBusyId) return;
    setRowBusyId(f.id);
    try {
      await api(`/api/admin/issues/${f.issueId}`, { method: 'PATCH', json: { hidden: true } });
      await api(`/api/admin/flags/${f.id}/dismiss`, { method: 'POST' });
      load();
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function toggleRole(u: AdminUser) {
    if (rowBusyId) return;
    setRowBusyId(u.id);
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: { role: u.role === 'admin' ? 'user' : 'admin' } });
      load();
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  function openResetPassword(u: AdminUser) {
    if (rowBusyId) return;
    setResettingUser(u);
    setResetPwdInput('');
  }

  async function submitResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resettingUser || rowBusyId) return;
    if (resetPwdInput.length < 6 || resetPwdInput.length > 64) {
      toast('新密码需为 6–64 位');
      return;
    }
    setRowBusyId(resettingUser.id);
    try {
      await api(`/api/admin/users/${resettingUser.id}/reset-password`, { method: 'POST', json: { newPassword: resetPwdInput } });
      toast(`已重置「${resettingUser.nickname}」的密码，该用户需重新登录`);
      setResettingUser(null);
      setResetPwdInput('');
      load();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function logout() {
    if (hasToken) {
      await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
      sessionStorage.removeItem('shunlu.admin');
      setHasToken(false);
    }
    if (isRoleAdmin) nav('/me');
  }

  if (!authed)
    return (
      <form
        className="mx-auto mt-24 max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-xs"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          try {
            const r = await api<{ token: string }>('/api/admin/login', { method: 'POST', json: { password: pwd } });
            sessionStorage.setItem('shunlu.admin', r.token);
            setHasToken(true);
            setPwd('');
          } catch (e) {
            setErr((e as Error).message);
          }
        }}
      >
        <h1 className="text-xl font-bold text-slate-900">顺路 · 问题处置工作台</h1>
        <input type="password" autoComplete="current-password" value={pwd} onChange={(e) => setPwd(e.target.value)} aria-label="管理密码" placeholder="管理密码" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 outline-none focus:border-brand" />
        <button className="w-full rounded-xl bg-brand py-2.5 font-semibold text-white">登录</button>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      </form>
    );

  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">顺路 · 问题处置工作台</h1>
          <p className="mt-0.5 text-sm text-slate-500">受理问题、复核相似图、处置内容举报并授权认证单位</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="后台工作区切换">
            <button type="button" role="tab" aria-selected={tab === 'issues'} onClick={() => setTab('issues')} className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'issues' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}>
              问题处置（{list.length}）
            </button>
            <button type="button" role="tab" aria-selected={tab === 'flags'} onClick={() => setTab('flags')} className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'flags' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}>
              举报处置（{openFlagCount}）
            </button>
            <button type="button" role="tab" aria-selected={tab === 'users'} onClick={() => setTab('users')} className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'users' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}>
              用户与认证（{users.length}）
            </button>
          </div>
          <button type="button" onClick={logout} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-base text-slate-700 hover:text-red-700">
            退出
          </button>
        </div>
      </div>

      {tab === 'issues' && (
        <div className="space-y-4">
          {/* 顶部筛选与搜索栏 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['', `全部 (${counts.all})`],
                  ['pending', `待反映 (${counts.pending})`],
                  ['reported', `已反映 (${counts.reported})`],
                  ['processing', `处理中 (${counts.processing})`],
                  ['fixed', `已整改 (${counts.fixed})`],
                  ['pending_review', `待复核 (${counts.pendingReview})`],
                  ['flagged', `被举报 (${counts.flagged})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  key={key || 'all'}
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className={`min-h-9 rounded-full px-3 py-1 text-sm font-medium transition ${
                    statusFilter === key
                      ? 'bg-brand text-white'
                      : (key === 'pending_review' && counts.pendingReview > 0) || (key === 'flagged' && counts.flagged > 0)
                        ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {counts.hidden > 0 && statusFilter !== 'pending_review' && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-slate-600">
                  <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="rounded accent-brand" />
                  含已下架（{counts.hidden}）
                </label>
              )}
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={kw}
                  onChange={(e) => setKw(e.target.value)}
                  aria-label="搜索问题、地点、城市或处理人"
                  placeholder="搜索问题、地点、城市或处理人…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm outline-none focus:border-brand focus:bg-white"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl bg-white p-4">
            <table className="w-full text-base">
              <thead>
                <tr className="border-b border-slate-200 text-left text-sm text-slate-500">
                  <th className="py-2.5 pr-3 font-medium">照片</th>
                  <th className="py-2.5 pr-3 font-medium">问题与实时通行</th>
                  <th className="py-2.5 pr-3 font-medium">位置</th>
                  <th className="py-2.5 pr-3 font-medium">处理进展</th>
                  <th className="py-2.5 pr-3 font-medium">快捷状态</th>
                  <th className="py-2.5 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredList.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                      当前筛选条件下没有问题记录
                    </td>
                  </tr>
                )}
                {filteredList.map((i) => {
                  const isPendingReview = i.hidden && i.reviewStatus === 'pending_review' && !i.deletedAt;
                  const isUserDeleted = !!i.deletedAt;
                  return (
                    <tr key={i.id} className={`border-b border-slate-100 align-top last:border-b-0 ${i.hidden && !isPendingReview ? 'opacity-55' : ''}`}>
                      <td className="py-3 pr-3">
                        <AdminThumb photo={i.photo} title={i.title} hidden={i.hidden} reviewStatus={i.reviewStatus} />
                      </td>
                      <td className="max-w-xs py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={i.status} verified={isWalkthroughCurrentlyValid(i)} />
                          {isPendingReview && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">疑似重图待复核</span>
                          )}
                          {isUserDeleted && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">用户已删</span>
                          )}
                          {(i.openFlags || 0) > 0 && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">举报 {i.openFlags}</span>
                          )}
                          {i.hidden ? (
                            <span className="font-semibold text-slate-900">{i.title}</span>
                          ) : (
                            <a href={`/issue/${i.id}`} target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                              {i.title}
                            </a>
                          )}
                        </div>
                        <p className="mt-0.5 text-sm text-slate-500">
                          {i.category} · 上报人：{i.nickname} · {timeAgo(i.createdAt)}
                        </p>
                        {shouldShowPassPill(i) && (
                          <div className="mt-1">
                            <PassabilityPill passStatus={i.passStatus} passAt={i.passAt} passNearby={i.passNearby} compact />
                          </div>
                        )}
                      </td>
                      <td className="max-w-xs py-3 pr-3 text-sm text-slate-600">{i.address || `${i.lat.toFixed(4)},${i.lng.toFixed(4)}`}</td>
                      <td className="max-w-xs py-3 pr-3 text-sm text-slate-600">
                        {i.handlerName ? (
                          <>
                            <p className="font-medium text-slate-800">
                              {i.handlerName}
                              {i.handlerRole ? `（${i.handlerRole}）` : ''}
                            </p>
                            {i.handlerOrg && <p className="text-xs text-slate-500">{i.handlerOrg}</p>}
                            {i.handlerNote && <p className="mt-0.5 line-clamp-2 text-slate-500">{i.handlerNote}</p>}
                          </>
                        ) : (
                          <span className="text-slate-600">尚未认领处理</span>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <select
                          disabled={rowBusyId === i.id || isUserDeleted}
                          value={i.status}
                          aria-label={`快捷修改「${i.title}」的处理状态`}
                          onChange={(e) => patchIssue(i.id, { status: e.target.value })}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700 outline-none focus:border-brand disabled:opacity-50"
                        >
                          {Object.entries(STATUS_TEXT).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          {!isUserDeleted && (
                            <button
                              disabled={rowBusyId === i.id}
                              onClick={() => openHandleModal(i)}
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              受理/处置
                            </button>
                          )}
                          {isUserDeleted ? (
                            <span className="text-xs text-slate-500">满7天自动清理</span>
                          ) : (
                            <button
                              disabled={rowBusyId === i.id}
                              onClick={() => patchIssue(i.id, { hidden: !i.hidden })}
                              className={`rounded-lg px-3 py-1 text-sm font-medium text-white transition disabled:opacity-50 ${
                                isPendingReview
                                  ? 'bg-emerald-600 hover:bg-emerald-700'
                                  : i.hidden
                                    ? 'bg-slate-500 hover:bg-slate-600'
                                    : 'bg-red-600 hover:bg-red-700'
                              }`}
                            >
                              {isPendingReview ? '通过公开' : i.hidden ? '恢复' : '下架'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'flags' && (
        <div className="overflow-x-auto rounded-2xl bg-white p-4">
          <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
            <span>共 {flags.length} 条举报，其中待处理 {openFlagCount} 条</span>
          </div>
          <table className="w-full text-base">
            <thead>
              <tr className="border-b border-slate-200 text-left text-sm text-slate-500">
                <th className="py-2.5 pr-3 font-medium">状态</th>
                <th className="py-2.5 pr-3 font-medium">被举报记录</th>
                <th className="py-2.5 pr-3 font-medium">举报原因</th>
                <th className="py-2.5 pr-3 font-medium">举报人 / 时间</th>
                <th className="py-2.5 font-medium">处置</th>
              </tr>
            </thead>
            <tbody>
              {flags.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                    暂无内容举报记录
                  </td>
                </tr>
              )}
              {flags.map((f) => (
                <tr key={f.id} className={`border-b border-slate-100 align-top last:border-b-0 ${f.status === 'resolved' ? 'opacity-55' : ''}`}>
                  <td className="whitespace-nowrap py-3 pr-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        f.status === 'open' ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <Flag className="h-3 w-3" />
                      {f.status === 'open' ? '待核查' : '已处置'}
                    </span>
                  </td>
                  <td className="max-w-xs py-3 pr-3">
                    {f.issueHidden ? (
                      <span className="font-medium text-slate-600">{f.issueTitle}（已下架）</span>
                    ) : (
                      <a href={`/issue/${f.issueId}`} target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                        {f.issueTitle}
                      </a>
                    )}
                  </td>
                  <td className="max-w-sm py-3 pr-3 text-sm text-slate-800">{f.reason}</td>
                  <td className="whitespace-nowrap py-3 pr-3 text-sm text-slate-500">
                    {f.reporterName || '匿名用户'} · {timeAgo(f.createdAt)}
                  </td>
                  <td className="whitespace-nowrap py-3">
                    {f.status === 'open' ? (
                      <div className="flex items-center gap-1.5">
                        {!f.issueHidden && (
                          <button
                            type="button"
                            disabled={rowBusyId === f.id}
                            onClick={() => hideAndResolveFlag(f)}
                            className="rounded-lg bg-red-600 px-3 py-1 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            下架并结案
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={rowBusyId === f.id}
                          onClick={() => dismissFlag(f.id)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          忽略举报
                        </button>
                      </div>
                    ) : (
                      <span className="text-sm text-slate-500">已处理</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'users' && (
        <div className="overflow-x-auto rounded-2xl bg-white p-4">
          <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
            <span>
              正式用户 {users.filter((u) => !u.isGuest).length} 人 · 临时访客 {users.filter((u) => !!u.isGuest).length} 人
            </span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-600">
              <input type="checkbox" checked={showGuests} onChange={(e) => setShowGuests(e.target.checked)} className="rounded accent-brand" />
              显示临时访客
            </label>
          </div>
          <table className="w-full text-base">
            <thead>
              <tr className="border-b border-slate-200 text-left text-sm text-slate-500">
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">昵称</th>
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">身份与单位认证</th>
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">密码保护</th>
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">标记数</th>
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">创建时间</th>
                <th className="whitespace-nowrap py-2.5 font-medium">权限操作</th>
              </tr>
            </thead>
            <tbody>
              {users
                .filter((u) => showGuests || !u.isGuest)
                .map((u) => (
                  <tr key={u.id} className="border-b border-slate-100 last:border-b-0">
                    <td className="whitespace-nowrap py-2.5 pr-3 font-semibold text-slate-900">{u.nickname}</td>
                    <td className="whitespace-nowrap pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-sm font-medium ${
                            u.isGuest ? 'bg-amber-50 text-amber-700' : u.role === 'admin' ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {u.isGuest ? '临时访客' : u.role === 'admin' ? '管理员' : '普通用户'}
                        </span>
                        {u.verifiedRole && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            <BadgeCheck className="h-3.5 w-3.5" />
                            {u.verifiedRole}
                            {u.verifiedOrg ? ` · ${u.verifiedOrg}` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap pr-3">{u.isGuest ? '访客未转正' : u.hasPassword ? '已设密码' : '旧版免密'}</td>
                    <td className="whitespace-nowrap pr-3">{u.issues}</td>
                    <td className="whitespace-nowrap pr-3 text-slate-500">{new Date(u.createdAt).toLocaleString('zh-CN')}</td>
                    <td className="space-x-2 whitespace-nowrap">
                      {u.isGuest ? (
                        <span className="text-sm text-slate-600">待用户转正</span>
                      ) : (
                        <>
                          <button type="button" disabled={rowBusyId === u.id} onClick={() => openVerifyUser(u)} className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
                            {u.verifiedRole ? '修改单位认证' : '认证单位'}
                          </button>
                          <button type="button" disabled={rowBusyId === u.id} onClick={() => toggleRole(u)} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-700 hover:border-brand hover:text-brand disabled:opacity-50">
                            {u.role === 'admin' ? '取消管理员' : '设为管理员'}
                          </button>
                          <button type="button" disabled={rowBusyId === u.id} onClick={() => openResetPassword(u)} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50">
                            重置密码
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 受理与处置工单弹窗 */}
      {handling && (
        <AdminHandleModal
          issue={handling}
          defaultActorName={isRoleAdmin && nickname ? nickname : '顺路管理员'}
          onClose={() => setHandling(null)}
          onSaved={load}
        />
      )}

      {/* 单位身份授权弹窗 */}
      {verifyingUser && (
        <div
          ref={verifyDialogRef}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 outline-none backdrop-blur-[1px]"
          onClick={() => setVerifyingUser(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`配置「${verifyingUser.nickname}」的单位认证身份`}
        >
          <form
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onSubmit={saveUserVerify}
          >
            <h2 className="text-lg font-bold text-ink">单位身份认证：{verifyingUser.nickname}</h2>
            <p className="text-sm text-slate-600">
              授权后，该账号可在前台以对应官方身份认领问题、标注责任单位并设定预计完成时限。
            </p>
            <div>
              <label className="mb-1 block text-sm font-semibold text-ink">认证身份</label>
              <select
                value={verifyRoleInput}
                onChange={(e) => setVerifyRoleInput(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-ink outline-none focus:border-brand"
              >
                <option value="">取消单位认证（恢复普通用户）</option>
                {OFFICIAL_HANDLER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            {verifyRoleInput && (
              <div>
                <label className="mb-1 block text-sm font-semibold text-ink">单位名称（可选，最多 48 字）</label>
                <input
                  value={verifyOrgInput}
                  onChange={(e) => setVerifyOrgInput(e.target.value)}
                  maxLength={48}
                  placeholder="如：吉林大学后勤处 / 朝阳区市政养护队"
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-ink outline-none focus:border-brand"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setVerifyingUser(null)}
                className="min-h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={rowBusyId === verifyingUser.id}
                className="min-h-10 rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                保存认证
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 安全重置用户密码弹窗（掩码输入，替代明文 window.prompt） */}
      {resettingUser && (
        <div
          ref={resetDialogRef}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 outline-none backdrop-blur-[1px]"
          onClick={() => (setResettingUser(null), setResetPwdInput(''))}
          role="dialog"
          aria-modal="true"
          aria-label={`重置「${resettingUser.nickname}」的登录密码`}
        >
          <form
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitResetPassword}
          >
            <h2 className="text-lg font-bold text-ink">重置密码：{resettingUser.nickname}</h2>
            <p className="text-sm text-slate-600">重置后该账号的所有旧登录会话将立即失效，需使用新密码重新登录。</p>
            <div>
              <label className="mb-1 block text-sm font-semibold text-ink">新密码（6–64 位）</label>
              <input
                type="password"
                autoComplete="new-password"
                value={resetPwdInput}
                onChange={(e) => setResetPwdInput(e.target.value)}
                minLength={6}
                maxLength={64}
                placeholder="输入至少 6 位新密码"
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-ink outline-none focus:border-brand"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => (setResettingUser(null), setResetPwdInput(''))}
                className="min-h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={rowBusyId === resettingUser.id}
                className="min-h-10 rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                确认重置
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
