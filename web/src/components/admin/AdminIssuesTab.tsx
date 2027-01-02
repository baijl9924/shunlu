import { ClipboardCheck, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  assetUrl,
  fetchAuthedBlobUrl,
  isWalkthroughCurrentlyValid,
  shouldShowPassPill,
  STATUS_TEXT,
  timeAgo,
} from '../../lib/api';
import { PassabilityPill, StatusBadge } from '../IssueCard';
import type { AdminIssue, IssueFilter } from './types';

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

type Props = {
  list: AdminIssue[];
  rowBusyId: string;
  onOpenHandle: (item: AdminIssue) => void;
  onPatchIssue: (id: string, body: object) => void;
};

/** 后台「问题处置」标签页：多状态筛选、关键字搜索与工单表格 */
export default function AdminIssuesTab({ list, rowBusyId, onOpenHandle, onPatchIssue }: Props) {
  const [statusFilter, setStatusFilter] = useState<IssueFilter>('');
  const [showHidden, setShowHidden] = useState(false);
  const [kw, setKw] = useState('');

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

  return (
    <div className="space-y-4">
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
                      onChange={(e) => onPatchIssue(i.id, { status: e.target.value })}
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
                          type="button"
                          disabled={rowBusyId === i.id}
                          onClick={() => onOpenHandle(i)}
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
                          type="button"
                          disabled={rowBusyId === i.id}
                          onClick={() => onPatchIssue(i.id, { hidden: !i.hidden })}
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
  );
}
