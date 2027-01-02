import { KeyRound, LogIn, LogOut, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import ConfirmDialog from '../ConfirmDialog';
import type { MeData } from './types';

type Props = {
  me: MeData;
  pwdOpen: boolean;
  onSetPwdOpen: (open: boolean) => void;
  onOpenLogin: () => void;
  onMarkHasPassword: () => void;
  onLogout: () => Promise<void>;
  onDeleteAccount: (opts: { password?: string; mode: 'anonymize' | 'delete_all' }) => Promise<void>;
  onReload: () => void;
  onToast: (msg: string) => void;
  embedded?: boolean;
};

/** 账号与安全卡片：修改/设置密码、退出登录、永久注销账号及二次确认弹窗 */
export default function MeAccountSecurity({
  me,
  pwdOpen,
  onSetPwdOpen,
  onOpenLogin,
  onMarkHasPassword,
  onLogout,
  onDeleteAccount,
  onReload,
  onToast,
  embedded = false,
}: Props) {
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePwd, setDeletePwd] = useState('');
  const [deleteMode, setDeleteMode] = useState<'anonymize' | 'delete_all'>('anonymize');
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [guestLoginConfirmOpen, setGuestLoginConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  async function savePwd(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (newPwd.length < 6) return onToast('密码至少 6 位');
    setSaving(true);
    try {
      await api('/api/me/password', { method: 'POST', json: { oldPassword: oldPwd, newPassword: newPwd } });
      onMarkHasPassword();
      setOldPwd('');
      setNewPwd('');
      onSetPwdOpen(false);
      onToast('密码已保存，以后换设备也可以用昵称+密码登录');
      onReload();
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function doLogout() {
    setLogoutConfirmOpen(false);
    const wasGuest = me.isGuest;
    await onLogout();
    onToast(wasGuest ? '已退出访客' : '已退出登录');
  }

  return (
    <>
      <section className={embedded ? '' : 'card-3a p-4'}>
        {!embedded && <h2 className="text-base font-bold text-ink">账号与安全</h2>}
        <div className={embedded ? 'flex gap-2.5' : 'mt-3 flex gap-2.5'}>
          {me.isGuest ? (
            <button
              type="button"
              onClick={() => {
                const hasGuestRecords = me.issues.length > 0 || (me.handledIssues?.length ?? 0) > 0 || me.stats.points > 0;
                if (hasGuestRecords) setGuestLoginConfirmOpen(true);
                else onOpenLogin();
              }}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-ink"
            >
              <LogIn className="h-4 w-4 text-brand" />
              登录已有账号
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSetPwdOpen(!pwdOpen)}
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
                      await onDeleteAccount({ password: deletePwd || undefined, mode: deleteMode });
                      setDeleteOpen(false);
                      setDeletePwd('');
                      onToast('账号已注销，个人登录信息已清除');
                    } catch (err) {
                      onToast((err as Error).message);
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
          onOpenLogin();
        }}
        onCancel={() => setGuestLoginConfirmOpen(false)}
      />
    </>
  );
}
