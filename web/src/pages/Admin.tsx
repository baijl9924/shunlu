import { AlertCircle, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminFlagsTab from '../components/admin/AdminFlagsTab';
import AdminHandleModal from '../components/admin/AdminHandleModal';
import AdminIssuesTab from '../components/admin/AdminIssuesTab';
import AdminLoginForm from '../components/admin/AdminLoginForm';
import AdminUsersTab from '../components/admin/AdminUsersTab';
import type { AdminFlag, AdminIssue, AdminUser } from '../components/admin/types';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useArrowNav } from '../lib/useArrowNav';

const ADMIN_TABS = ['issues', 'flags', 'users'] as const;
type AdminTab = (typeof ADMIN_TABS)[number];

export default function Admin() {
  const { loggedIn, role, nickname, toast } = useApp();
  const nav = useNavigate();
  const [hasToken, setHasToken] = useState(!!sessionStorage.getItem('shunlu.admin'));
  const isRoleAdmin = loggedIn && role === 'admin';
  const authed = hasToken || isRoleAdmin;
  const [tab, setTab] = useState<AdminTab>('issues');
  const [showGuests, setShowGuests] = useState(false);
  const [list, setList] = useState<AdminIssue[]>([]);
  const [flags, setFlags] = useState<AdminFlag[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [err, setErr] = useState('');
  const [rowBusyId, setRowBusyId] = useState('');
  const [handling, setHandling] = useState<AdminIssue | null>(null);
  const loadCtrlRef = useRef<AbortController | null>(null);
  const { getItemProps: getTabProps } = useArrowNav(ADMIN_TABS, tab, setTab);

  const load = useCallback(
    (includeGuests = showGuests) => {
      loadCtrlRef.current?.abort();
      const ctrl = new AbortController();
      loadCtrlRef.current = ctrl;
      setErr('');
      const errors: string[] = [];
      const recordErr = (label: string, error: unknown) => {
        if (ctrl.signal.aborted) return;
        const msg = (error as Error)?.message || '加载失败';
        if (msg === '无权限') {
          sessionStorage.removeItem('shunlu.admin');
          setHasToken(false);
        }
        errors.push(`${label}：${msg}`);
      };
      Promise.all([
        api<AdminIssue[]>('/api/admin/issues', { signal: ctrl.signal })
          .then((rows) => {
            if (!ctrl.signal.aborted) setList(rows);
          })
          .catch((e) => recordErr('问题列表', e)),
        api<AdminFlag[]>('/api/admin/flags', { signal: ctrl.signal })
          .then((rows) => {
            if (!ctrl.signal.aborted) setFlags(rows);
          })
          .catch((e) => recordErr('举报列表', e)),
        api<AdminUser[]>(`/api/admin/users${includeGuests ? '?guests=1' : ''}`, { signal: ctrl.signal })
          .then((rows) => {
            if (!ctrl.signal.aborted) setUsers(rows);
          })
          .catch((e) => recordErr('用户列表', e)),
      ]).then(() => {
        if (!ctrl.signal.aborted && errors.length > 0) {
          setErr(errors.join('；'));
        }
      });
    },
    [showGuests],
  );

  useEffect(() => () => loadCtrlRef.current?.abort(), []);
  useEffect(() => {
    if (authed) load(showGuests);
  }, [authed, showGuests, load]);

  const openFlagCount = useMemo(() => flags.filter((f) => f.status === 'open').length, [flags]);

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

  async function logout() {
    if (hasToken) {
      await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
      sessionStorage.removeItem('shunlu.admin');
      setHasToken(false);
    }
    if (isRoleAdmin) nav('/me');
  }

  if (!authed) {
    return (
      <AdminLoginForm
        err={err}
        onClearErr={() => setErr('')}
        onErr={setErr}
        onAuthed={() => {
          setErr('');
          setHasToken(true);
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">顺路 · 问题处置工作台</h1>
          <p className="mt-0.5 text-sm text-slate-500">受理问题、复核相似图、处置内容举报并授权认证单位</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="后台工作区切换">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'issues'}
              {...getTabProps('issues', 0)}
              onClick={() => setTab('issues')}
              className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'issues' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}
            >
              问题处置（{list.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'flags'}
              {...getTabProps('flags', 1)}
              onClick={() => setTab('flags')}
              className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'flags' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}
            >
              举报处置（{openFlagCount}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'users'}
              {...getTabProps('users', 2)}
              onClick={() => setTab('users')}
              className={`min-h-10 rounded-lg px-3.5 py-1.5 text-base font-medium ${tab === 'users' ? 'bg-brand text-white' : 'bg-white text-slate-700'}`}
            >
              用户与认证（{users.length}）
            </button>
          </div>
          <button
            type="button"
            onClick={logout}
            className="min-h-10 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-base text-slate-700 hover:text-red-700"
          >
            退出
          </button>
        </div>
      </div>

      {err && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
            {err}
          </span>
          <button
            type="button"
            onClick={() => load(showGuests)}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl bg-brand px-3 text-sm font-semibold text-white active:bg-brand-dark"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重试加载
          </button>
        </div>
      )}

      {tab === 'issues' && (
        <AdminIssuesTab
          list={list}
          rowBusyId={rowBusyId}
          onOpenHandle={setHandling}
          onPatchIssue={patchIssue}
        />
      )}

      {tab === 'flags' && (
        <AdminFlagsTab
          flags={flags}
          openFlagCount={openFlagCount}
          rowBusyId={rowBusyId}
          onHideAndResolve={hideAndResolveFlag}
          onDismiss={dismissFlag}
        />
      )}

      {tab === 'users' && (
        <AdminUsersTab
          users={users}
          showGuests={showGuests}
          rowBusyId={rowBusyId}
          onSetRowBusyId={setRowBusyId}
          onToggleShowGuests={setShowGuests}
          onToggleRole={toggleRole}
          onReload={() => load(showGuests)}
          onToast={toast}
        />
      )}

      {handling && (
        <AdminHandleModal
          issue={handling}
          defaultActorName={isRoleAdmin && nickname ? nickname : '顺路管理员'}
          onClose={() => setHandling(null)}
          onSaved={() => load(showGuests)}
        />
      )}
    </div>
  );
}
