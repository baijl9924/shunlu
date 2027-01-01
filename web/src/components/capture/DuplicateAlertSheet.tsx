import { AlertCircle, Check, ExternalLink, Loader2, MapPin, ThumbsUp, Users, X } from 'lucide-react';
import { useRef } from 'react';
import { assetUrl, isWalkthroughCurrentlyValid, timeAgo, type NearbyIssue } from '../../lib/api';
import { useModalDismiss } from '../../lib/useModalDismiss';
import { StatusBadge } from '../IssueCard';

type Props = {
  items: NearbyIssue[];
  confirmingId: string | null;
  onConfirmExisting: (item: NearbyIssue) => void;
  onContinueNew: () => void;
  onClose: () => void;
};

/** 50 米内同位置防重复弹窗：一键转为「我也遇到」帮已有路障顶上去，避免重复扎堆 */
export default function DuplicateAlertSheet({ items, confirmingId, onConfirmExisting, onContinueNew, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDismiss(items.length > 0, onClose, { handleBack: false, containerRef: dialogRef });

  if (items.length === 0) return null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-slate-950/50 backdrop-blur-[2px] outline-none sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dup-dialog-title"
    >
      <div
        className="sheet-up safe-bottom flex max-h-[84vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl [--sb-pad:1.25rem] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2.5 border-b border-slate-100 px-5 pb-3.5 pt-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-amber-50 text-amber-600">
            <AlertCircle className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="dup-dialog-title" className="text-lg font-bold leading-snug text-slate-900">
              附近已有标记，是同一处吗？
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              50 米内发现 {items.length} 处未整改记录。点「我也遇到」直接帮它顶上去，集中关注度、地图更清爽。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
            aria-label="关闭提醒"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <ul className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5">
          {items.map((item) => {
            const busy = confirmingId === item.id;
            return (
              <li key={item.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3">
                <div className="flex gap-3">
                  <img
                    src={assetUrl(item.photo)}
                    alt={item.title}
                    width={72}
                    height={72}
                    className="h-[72px] w-[72px] shrink-0 rounded-xl bg-slate-200 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-sm font-semibold tabular-nums text-amber-900">
                        <MapPin className="h-3 w-3" />
                        距此 {Math.max(1, item.distanceMeters)} 米
                      </span>
                      {item.sameCategory && (
                        <span className="rounded-full bg-brand-soft px-2 py-0.5 text-sm font-semibold text-brand">同类问题</span>
                      )}
                      <StatusBadge status={item.status} verified={isWalkthroughCurrentlyValid(item)} />
                    </div>
                    <h3 className="mt-1 truncate text-base font-semibold text-ink">{item.title}</h3>
                    <p className="mt-0.5 flex items-center gap-2 text-sm tabular-nums text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-slate-500" />
                        {item.confirmCount} 人也遇到
                      </span>
                      <span>·</span>
                      <span>{timeAgo(item.createdAt)}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!!confirmingId}
                  onClick={() => onConfirmExisting(item)}
                  className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition active:scale-[0.99] disabled:opacity-60 ${
                    item.mine || item.confirmedByMe
                      ? 'border border-brand/30 bg-white text-brand'
                      : 'bg-brand text-white shadow-xs shadow-brand/20'
                  }`}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : item.mine ? (
                    <ExternalLink className="h-4 w-4" />
                  ) : item.confirmedByMe ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <ThumbsUp className="h-4 w-4" />
                  )}
                  {busy
                    ? '正在帮你顶上去…'
                    : item.mine
                      ? '这是我之前标记的，去查看详情'
                      : item.confirmedByMe
                        ? '已点过「我也遇到」，去查看详情'
                        : '就是同一处，点「我也遇到」帮它顶上去'}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="border-t border-slate-100 px-4 pt-3">
          <button
            type="button"
            disabled={!!confirmingId}
            onClick={onContinueNew}
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-600 transition active:bg-slate-50"
          >
            不是同一处，继续提交新标记
          </button>
        </div>
      </div>
    </div>
  );
}
