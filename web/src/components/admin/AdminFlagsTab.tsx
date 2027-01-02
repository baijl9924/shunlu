import { Flag } from 'lucide-react';
import { timeAgo } from '../../lib/api';
import type { AdminFlag } from './types';

type Props = {
  flags: AdminFlag[];
  openFlagCount: number;
  rowBusyId: string;
  onHideAndResolve: (f: AdminFlag) => void;
  onDismiss: (flagId: string) => void;
};

/** 后台「举报处置」标签页 */
export default function AdminFlagsTab({ flags, openFlagCount, rowBusyId, onHideAndResolve, onDismiss }: Props) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white p-4">
      <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
        <span>
          共 {flags.length} 条举报，其中待处理 {openFlagCount} 条
        </span>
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
                        onClick={() => onHideAndResolve(f)}
                        className="rounded-lg bg-red-600 px-3 py-1 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        下架并结案
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={rowBusyId === f.id}
                      onClick={() => onDismiss(f.id)}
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
  );
}
