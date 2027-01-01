import { AlertCircle, CheckCircle2, ChevronRight, Clock, Footprints, Loader2, MapPin, Wrench, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { assetUrl, isWalkthroughCurrentlyValid, shouldShowPassPill, timeAgo, type ActionableIssue } from '../../lib/api';
import { formatDistance } from '../../lib/geo';
import { useModalDismiss } from '../../lib/useModalDismiss';
import { PassabilityPill, StatusBadge } from '../IssueCard';

type Props = {
  items: ActionableIssue[];
  counts: { pending: number; reported: number; processing: number; fixed: number; needConfirm: number } | null;
  onQuickPassability: (issueId: string, status: 'passable' | 'blocked') => Promise<void>;
  onClose: () => void;
};

export default function QuickConfirmDrawer({ items, counts, onQuickPassability, onClose }: Props) {
  const [busyKey, setBusyKey] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalDismiss(true, onClose, { handleBack: false, containerRef: dialogRef });

  useEffect(() => {
    closeBtnRef.current?.focus();
  }, []);

  async function handleQuick(id: string, status: 'passable' | 'blocked') {
    const key = `${id}:${status}`;
    setBusyKey(key);
    try {
      await onQuickPassability(id, status);
    } finally {
      setBusyKey('');
    }
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="sheet-up absolute inset-x-3.5 bottom-8 z-20 lg:right-auto lg:w-[400px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl outline-none"
      role="region"
      aria-label="附近待顺手确认与问题处理"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pl-3.5 pr-1.5 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-teal-50 text-teal-700">
            <Footprints className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-ink">顺手确认 · 帮视障朋友看一眼</h2>
            <p className="truncate text-sm tabular-nums text-slate-600">
              {counts
                ? `${counts.needConfirm} 处急需回看 · ${counts.processing} 处处理中`
                : `${items.length} 处未整改路障待确认`}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            to="/tasks"
            onClick={onClose}
            className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-brand/20 bg-brand-soft px-3 text-sm font-semibold text-brand"
          >
            <Wrench className="h-3.5 w-3.5" />
            处理台
          </Link>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
            aria-label="关闭顺手确认清单"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-slate-600">
          <p>附近待回看点位近期都已被热心路人确认过，感谢大家守护无障碍通行！</p>
          <Link
            to="/tasks"
            onClick={onClose}
            className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white"
          >
            <Wrench className="h-4 w-4" />
            进入问题处理台
          </Link>
        </div>
      ) : (
        <ul className="max-h-[46vh] divide-y divide-slate-100 overflow-y-auto px-3.5">
          {items.map((item) => {
            const freshPass = shouldShowPassPill(item);
            const isBusyPass = busyKey === `${item.id}:passable`;
            const isBusyBlock = busyKey === `${item.id}:blocked`;
            const disabled = !!busyKey;
            return (
              <li key={item.id} className="py-3">
                <div className="flex items-start gap-3">
                  <Link to={`/issue/${item.id}`} onClick={onClose} className="shrink-0">
                    <img
                      src={assetUrl(item.photo)}
                      alt={item.title}
                      width={56}
                      height={56}
                      className="h-14 w-14 rounded-xl bg-slate-100 object-cover"
                      loading="lazy"
                    />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={item.status} verified={isWalkthroughCurrentlyValid(item)} />
                      {freshPass && (
                        <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
                      )}
                      {item.distanceMeters !== null && (
                        <span className="inline-flex items-center gap-0.5 text-sm font-medium tabular-nums text-brand">
                          <MapPin className="h-3 w-3" />
                          {formatDistance(item.distanceMeters)}
                        </span>
                      )}
                    </div>
                    <Link to={`/issue/${item.id}`} onClick={onClose} className="mt-1 line-clamp-2 text-base font-semibold leading-snug text-ink">
                      {item.title}
                    </Link>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm tabular-nums text-slate-600">
                      <span className="truncate">{item.address || item.city || '查看具体位置'}</span>
                      <span>·</span>
                      {item.daysSinceReported !== null ? (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-amber-800">
                          <Clock className="h-3 w-3" />
                          {item.daysSinceReported >= 1 ? `已反映 ${item.daysSinceReported} 天` : '今日已反映'}
                        </span>
                      ) : (
                        <span className="shrink-0">{timeAgo(item.createdAt)}</span>
                      )}
                    </p>
                  </div>
                </div>

                {/* 44px 顺手确认操作栏（允许在 360px 窄屏或系统大字体下自动折行不溢出） */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleQuick(item.id, 'passable')}
                    aria-label={`确认「${item.title}」现在可以走了`}
                    className="inline-flex min-h-11 min-w-[120px] flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-teal-700 px-3 text-sm font-semibold text-white transition active:scale-[0.98] active:bg-teal-800 disabled:opacity-50"
                  >
                    {isBusyPass ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    现在可以走了
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleQuick(item.id, 'blocked')}
                    aria-label={`确认「${item.title}」目前仍挡道`}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 transition active:scale-[0.98] active:bg-rose-100 disabled:opacity-50"
                  >
                    {isBusyBlock ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5" />}
                    仍挡道
                  </button>
                  <Link
                    to={`/issue/${item.id}?action=claim#handle`}
                    onClick={onClose}
                    aria-label={`去处理「${item.title}」`}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 active:bg-slate-50"
                  >
                    去处理
                    <ChevronRight className="h-4 w-4 text-slate-500" />
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
