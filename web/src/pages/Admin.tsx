import { ClipboardCheck, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminHandleModal from '../components/admin/AdminHandleModal';
import { PassabilityPill, StatusBadge } from '../components/IssueCard';
import { api, assetUrl, shouldShowPassPill, STATUS_TEXT, timeAgo, type Issue, type IssueStatus } from '../lib/api';
import { useApp } from '../lib/store';

type AdminUser = { id: string; nickname: string; role: 'user' | 'admin'; isGuest?: number; hasPassword: number; createdAt: number; issues: number };

export default function Admin() {
  const { loggedIn, role, nickname } = useApp();
  const nav = useNavigate();
  const [hasToken, setHasToken] = useState(!!sessionStorage.getItem('shunlu.admin'));
  const isRoleAdmin = loggedIn && role === 'admin';
  const authed = hasToken || isRoleAdmin;
  const [tab, setTab] = useState<'issues' | 'users'>('issues');
  const [statusFilter, setStatusFilter] = useState<'' | IssueStatus>('');
  const [showHidden, setShowHidden] = useState(false);
  const [kw, setKw] = useState('');
  const [showGuests, setShowGuests] = useState(false);
  const [pwd, setPwd] = useState('');
  const [list, setList] = useState<Issue[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [err, setErr] = useState('');
  const [rowBusyId, setRowBusyId] = useState('');
  const [handling, setHandling] = useState<Issue | null>(null);
  const loadCtrlRef = useRef<AbortController | null>(null);

  const load = () => {
    loadCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadCtrlRef.current = ctrl;
    Promise.all([
      api<Issue[]>('/api/admin/issues', { signal: ctrl.signal })
        .then((rows) => {
          if (!ctrl.signal.aborted) setList(rows);
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return;
          setErr(e.message);
          if (e.message === '无权限') (sessionStorage.removeItem('shunlu.admin'), setHasToken(false));
        }),
      api<AdminUser[]>('/api/admin/users', { signal: ctrl.signal })
        .then((rows) => {
          if (!ctrl.signal.aborted) setUsers(rows);
        })
        .catch(() => {}),
    ]);
  };
  useEffect(() => () => loadCtrlRef.current?.abort(), []);
  useEffect(() => {
    if (authed) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  const counts = useMemo(() => {
    const c = { all: 0, pending: 0, reported: 0, processing: 0, fixed: 0, hidden: 0 };
    for (const item of list) {
      if (item.hidden) {
        c.hidden += 1;
        continue;
      }
      c.all += 1;
      c[item.status] += 1;
    }
    return c;
  }, [list]);

  const filteredList = useMemo(() => {
    const q = kw.trim().toLowerCase();
    return list.filter((i) => {
      if (!showHidden && i.hidden) return false;
      if (statusFilter && (i.hidden || i.status !== statusFilter)) return false;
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

  function openHandleModal(item: Issue) {
    setHandling(item);
  }

  async function patchIssue(id: string, body: object) {
    if (rowBusyId) return;
    setRowBusyId(id);
    try {
      await api(`/api/admin/issues/${id}`, { method: 'PATCH', json: body });
      load();
    } catch (error) {
      window.alert((error as Error).message);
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
      window.alert((error as Error).message);
    } finally {
      setRowBusyId('');
    }
  }

  async function resetPassword(u: AdminUser) {
    if (rowBusyId) return;
    const next = window.prompt(`为「${u.nickname}」设置新密码（至少 6 位）：`);
    if (!next) return;
    setRowBusyId(u.id);
    try {
      await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST', json: { newPassword: next } });
      window.alert(`已重置「${u.nickname}」的密码，该用户需重新登录`);
      load();
    } catch (e) {
      window.alert((e as Error).message);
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
        className="mx-auto mt-24 max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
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
        <input type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} aria-label="管理密码" placeholder="管理密码" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 outline-none focus:border-brand" />
        <button className="w-full rounded-xl bg-brand py-2.5 font-semibold text-white">登录</button>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      </form>
    );

  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">顺路 · 问题处置工作台</h1>
          <p className="mt-0.5 text-sm text-slate-500">受理问题、填写处置措施与整改凭证并实时同步至前台时间线</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2" role="tablist" aria-label="后台工作区切换">
            <button type="button" role="tab" aria-selected={tab === 'issues'} onClick={() => setTab('issues')} className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'issues' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}>
              问题处置（{list.length}）
            </button>
            <button type="button" role="tab" aria-selected={tab === 'users'} onClick={() => setTab('users')} className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'users' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}>
              用户与权限（{users.length}）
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['', `全部 (${counts.all})`],
                  ['pending', `待反映 (${counts.pending})`],
                  ['reported', `已反映 (${counts.reported})`],
                  ['processing', `处理中 (${counts.processing})`],
                  ['fixed', `已整改 (${counts.fixed})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  key={key || 'all'}
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className={`min-h-9 rounded-full px-3 py-1 text-sm font-medium transition ${
                    statusFilter === key ? 'bg-brand text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {counts.hidden > 0 && (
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

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4">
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
                {filteredList.map((i) => (
                  <tr key={i.id} className={`border-b border-slate-100 align-top last:border-b-0 ${i.hidden ? 'opacity-45' : ''}`}>
                    <td className="py-3 pr-3">
                      {i.hidden ? (
                        <div className="grid h-14 w-14 place-items-center rounded-lg bg-slate-100 text-sm font-medium text-slate-600">
                          已下架
                        </div>
                      ) : (
                        <a href={assetUrl(i.photo)} target="_blank" rel="noreferrer" aria-label={`查看「${i.title}」原图`}>
                          <img src={assetUrl(i.photo)} alt={i.title} className="h-14 w-14 rounded-lg bg-slate-100 object-cover" />
                        </a>
                      )}
                    </td>
                    <td className="max-w-xs py-3 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={i.status} />
                        <a href={`/issue/${i.id}`} target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                          {i.title}
                        </a>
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
                          {i.handlerNote && <p className="mt-0.5 line-clamp-2 text-slate-500">{i.handlerNote}</p>}
                        </>
                      ) : (
                        <span className="text-slate-600">尚未认领处理</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <select
                        disabled={rowBusyId === i.id}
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
                        <button
                          disabled={rowBusyId === i.id}
                          onClick={() => openHandleModal(i)}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                        >
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          受理/处置
                        </button>
                        <button
                          disabled={rowBusyId === i.id}
                          onClick={() => patchIssue(i.id, { hidden: !i.hidden })}
                          className={`rounded-lg px-3 py-1 text-sm font-medium text-white transition disabled:opacity-50 ${i.hidden ? 'bg-slate-500 hover:bg-slate-600' : 'bg-red-600 hover:bg-red-700'}`}
                        >
                          {i.hidden ? '恢复' : '下架'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4">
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
                <th className="whitespace-nowrap py-2.5 pr-3 font-medium">身份</th>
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
                      <span
                        className={`rounded-full px-2 py-0.5 text-sm font-medium ${
                          u.isGuest ? 'bg-amber-50 text-amber-700' : u.role === 'admin' ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u.isGuest ? '临时访客' : u.role === 'admin' ? '管理员' : '普通用户'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap pr-3">{u.isGuest ? '访客未转正' : u.hasPassword ? '已设密码' : '旧版免密'}</td>
                    <td className="whitespace-nowrap pr-3">{u.issues}</td>
                    <td className="whitespace-nowrap pr-3 text-slate-500">{new Date(u.createdAt).toLocaleString('zh-CN')}</td>
                    <td className="space-x-2 whitespace-nowrap">
                      {u.isGuest ? (
                        <span className="text-sm text-slate-600">待用户转正</span>
                      ) : (
                        <>
                          <button type="button" disabled={rowBusyId === u.id} onClick={() => toggleRole(u)} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-700 hover:border-brand hover:text-brand disabled:opacity-50">
                            {u.role === 'admin' ? '取消管理员' : '设为管理员'}
                          </button>
                          <button type="button" disabled={rowBusyId === u.id} onClick={() => resetPassword(u)} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50">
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
    </div>
  );
}
