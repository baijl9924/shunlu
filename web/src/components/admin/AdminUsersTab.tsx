import { BadgeCheck } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, OFFICIAL_HANDLER_ROLES } from '../../lib/api';
import { useModalDismiss } from '../../lib/useModalDismiss';
import type { AdminUser } from './types';

type Props = {
  users: AdminUser[];
  showGuests: boolean;
  rowBusyId: string;
  onSetRowBusyId: (id: string) => void;
  onToggleShowGuests: (show: boolean) => void;
  onToggleRole: (u: AdminUser) => void;
  onReload: () => void;
  onToast: (msg: string) => void;
};

/** 后台「用户与认证」标签页（含单位身份授权与安全重置密码弹窗） */
export default function AdminUsersTab({
  users,
  showGuests,
  rowBusyId,
  onSetRowBusyId,
  onToggleShowGuests,
  onToggleRole,
  onReload,
  onToast,
}: Props) {
  const [verifyingUser, setVerifyingUser] = useState<AdminUser | null>(null);
  const [verifyRoleInput, setVerifyRoleInput] = useState('');
  const [verifyOrgInput, setVerifyOrgInput] = useState('');
  const [resettingUser, setResettingUser] = useState<AdminUser | null>(null);
  const [resetPwdInput, setResetPwdInput] = useState('');
  const verifyDialogRef = useRef<HTMLDivElement>(null);
  const resetDialogRef = useRef<HTMLDivElement>(null);

  useModalDismiss(!!verifyingUser, () => setVerifyingUser(null), { containerRef: verifyDialogRef });
  useModalDismiss(!!resettingUser, () => (setResettingUser(null), setResetPwdInput('')), { containerRef: resetDialogRef });

  function openVerifyUser(u: AdminUser) {
    setVerifyingUser(u);
    setVerifyRoleInput(u.verifiedRole || OFFICIAL_HANDLER_ROLES[0]);
    setVerifyOrgInput(u.verifiedOrg || '');
  }

  async function saveUserVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyingUser || rowBusyId) return;
    onSetRowBusyId(verifyingUser.id);
    try {
      await api(`/api/admin/users/${verifyingUser.id}`, {
        method: 'PATCH',
        json: { verifiedRole: verifyRoleInput, verifiedOrg: verifyOrgInput.trim() },
      });
      setVerifyingUser(null);
      onToast('已保存单位认证配置');
      onReload();
    } catch (error) {
      onToast((error as Error).message);
    } finally {
      onSetRowBusyId('');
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
      onToast('新密码需为 6–64 位');
      return;
    }
    onSetRowBusyId(resettingUser.id);
    try {
      await api(`/api/admin/users/${resettingUser.id}/reset-password`, {
        method: 'POST',
        json: { newPassword: resetPwdInput },
      });
      onToast(`已重置「${resettingUser.nickname}」的密码，该用户需重新登录`);
      setResettingUser(null);
      setResetPwdInput('');
      onReload();
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      onSetRowBusyId('');
    }
  }

  return (
    <>
      <div className="overflow-x-auto rounded-2xl bg-white p-4">
        <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
          <span>
            正式用户 {users.filter((u) => !u.isGuest).length} 人 · 临时访客 {users.filter((u) => !!u.isGuest).length} 人
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-600">
            <input type="checkbox" checked={showGuests} onChange={(e) => onToggleShowGuests(e.target.checked)} className="rounded accent-brand" />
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
                        <button
                          type="button"
                          disabled={rowBusyId === u.id}
                          onClick={() => openVerifyUser(u)}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          {u.verifiedRole ? '修改单位认证' : '认证单位'}
                        </button>
                        <button
                          type="button"
                          disabled={rowBusyId === u.id}
                          onClick={() => onToggleRole(u)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-700 hover:border-brand hover:text-brand disabled:opacity-50"
                        >
                          {u.role === 'admin' ? '取消管理员' : '设为管理员'}
                        </button>
                        <button
                          type="button"
                          disabled={rowBusyId === u.id}
                          onClick={() => openResetPassword(u)}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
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

      {/* 安全重置用户密码弹窗 */}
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
    </>
  );
}
