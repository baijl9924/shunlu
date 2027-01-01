import { useId, useRef } from 'react';
import { useModalDismiss } from '../lib/useModalDismiss';

export type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 无障碍二次确认对话框（替代原生 window.confirm，内置焦点捕获与返回键关闭） */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useModalDismiss(open, () => {
    if (!busy) onCancel();
  }, { containerRef: ref });

  if (!open) return null;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClick={busy ? undefined : onCancel}
      className="fixed inset-0 z-[1050] flex items-center justify-center bg-slate-950/45 px-5 outline-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sheet-up w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
      >
        <h2 id={titleId} className="text-lg font-bold text-ink">
          {title}
        </h2>
        {description && (
          <p id={descId} className="mt-2 text-base leading-relaxed text-slate-600">
            {description}
          </p>
        )}
        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-white text-base font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-11 flex-1 rounded-xl text-base font-semibold text-white active:scale-[0.98] disabled:opacity-50 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-brand hover:bg-brand-dark'
            }`}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
