import { useState } from 'react';
import { api } from '../../lib/api';

type Props = {
  err: string;
  onClearErr: () => void;
  onErr: (msg: string) => void;
  onAuthed: (token: string) => void;
};

/** 管理员密码登录表单 */
export default function AdminLoginForm({ err, onClearErr, onErr, onAuthed }: Props) {
  const [pwd, setPwd] = useState('');

  return (
    <form
      className="mx-auto mt-24 max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-xs"
      onSubmit={async (e) => {
        e.preventDefault();
        onClearErr();
        try {
          const r = await api<{ token: string }>('/api/admin/login', { method: 'POST', json: { password: pwd } });
          sessionStorage.setItem('shunlu.admin', r.token);
          onAuthed(r.token);
          setPwd('');
        } catch (error) {
          onErr((error as Error).message);
        }
      }}
    >
      <h1 className="text-xl font-bold text-slate-900">顺路 · 问题处置工作台</h1>
      <input
        type="password"
        autoComplete="current-password"
        value={pwd}
        onChange={(e) => setPwd(e.target.value)}
        aria-label="管理密码"
        placeholder="管理密码"
        className="w-full rounded-xl border border-slate-200 px-3 py-2.5 outline-none focus:border-brand"
      />
      <button className="w-full rounded-xl bg-brand py-2.5 font-semibold text-white">登录</button>
      {err && (
        <p role="alert" className="text-sm text-red-700">
          {err}
        </p>
      )}
    </form>
  );
}
