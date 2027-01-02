import { X } from 'lucide-react';
import { useRef } from 'react';
import { SEVERITY_TEXT } from '../../lib/api';
import { useArrowNav } from '../../lib/useArrowNav';
import { useModalDismiss } from '../../lib/useModalDismiss';

const SEVERITY_OPTIONS = [1, 2, 3] as const;

export type EditFormState = {
  title: string;
  description: string;
  category: string;
  severity: number;
};

type Props = {
  form: EditFormState;
  categories: string[];
  busy: boolean;
  onChange: (next: EditFormState) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
};

export default function IssueEditModal({ form, categories, busy, onChange, onSubmit, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDismiss(true, onClose, { containerRef: dialogRef });
  const { getItemProps: getSeverityProps } = useArrowNav(
    SEVERITY_OPTIONS,
    form.severity as (typeof SEVERITY_OPTIONS)[number],
    (s) => onChange({ ...form, severity: s }),
    { disabled: busy },
  );

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="编辑标记信息"
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] outline-none sm:items-center"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="sheet-up safe-bottom w-full max-w-md space-y-3.5 rounded-t-3xl bg-white px-5 pt-5 shadow-2xl [--sb-pad:1.5rem] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink">编辑标记信息</h2>
          <button type="button" onClick={onClose} className="-mr-2 grid h-11 w-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100" aria-label="关闭">
            <X className="h-5 w-5" />
          </button>
        </div>
        <label className="block">
          <span className="text-sm font-semibold text-slate-700">问题类型</span>
          <select
            value={form.category}
            onChange={(e) => onChange({ ...form, category: e.target.value })}
            className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span id="edit-severity-label" className="text-sm font-semibold text-slate-700">影响程度</span>
          <div className="mt-1 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1" role="radiogroup" aria-labelledby="edit-severity-label">
            {SEVERITY_OPTIONS.map((s, idx) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={form.severity === s}
                {...getSeverityProps(s, idx)}
                onClick={() => onChange({ ...form, severity: s })}
                className={`min-h-10 rounded-lg text-sm font-semibold transition ${
                  form.severity === s ? 'bg-white text-brand shadow-xs' : 'text-slate-600'
                }`}
              >
                {SEVERITY_TEXT[s]}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="text-sm font-semibold text-slate-700">标题</span>
          <input
            value={form.title}
            maxLength={20}
            onChange={(e) => onChange({ ...form, title: e.target.value })}
            className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
          />
        </label>
        <label className="block">
          <span className="text-sm font-semibold text-slate-700">现场说明</span>
          <textarea
            value={form.description}
            rows={3}
            maxLength={200}
            onChange={(e) => onChange({ ...form, description: e.target.value })}
            className="mt-1 w-full rounded-xl border border-slate-200 bg-surface p-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
          />
        </label>
        <button
          disabled={busy}
          className="min-h-12 w-full rounded-xl bg-brand text-base font-semibold text-white disabled:opacity-60"
        >
          {busy ? '保存中…' : '保存修改并同步更新反映文本'}
        </button>
      </form>
    </div>
  );
}
