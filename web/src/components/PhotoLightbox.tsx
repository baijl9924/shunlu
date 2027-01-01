import { X } from 'lucide-react';
import { useRef } from 'react';
import { useModalDismiss } from '../lib/useModalDismiss';

/** 全屏照片查看器（支持点击遮罩、ESC 与系统返回键关闭） */
export default function PhotoLightbox({
  src,
  alt,
  caption,
  onClose,
}: {
  src: string | null;
  alt?: string;
  caption?: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDismiss(!!src, onClose, { containerRef: ref });

  if (!src) return null;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={caption || alt || '查看照片大图'}
      onClick={onClose}
      className="fixed inset-0 z-[1060] flex flex-col items-center justify-center bg-slate-950/92 p-4 outline-none"
    >
      <div className="safe-top fixed inset-x-0 top-0 flex items-center justify-between px-4 [--st-pad:0.75rem]">
        <span className="truncate text-sm font-medium text-white/90">{caption || ''}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭大图"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <img
        src={src}
        alt={alt || caption || '现场照片'}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] max-w-full rounded-xl object-contain shadow-2xl"
      />
      <p className="mt-3 text-sm text-white/75">轻点空白处关闭</p>
    </div>
  );
}
