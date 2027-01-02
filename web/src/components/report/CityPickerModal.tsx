import { ChevronRight, Globe, LocateFixed, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useModalDismiss } from '../../lib/useModalDismiss';

const HOT_CITIES = ['北京市', '上海市', '广州市', '深圳市', '杭州市', '成都市', '武汉市', '南京市', '西安市', '重庆市', '长春市', '沈阳市'];

type Props = {
  activeCity: string;
  userCity?: string;
  dataCities: { city: string; issues: number }[];
  onLocateCity?: () => Promise<string | null>;
  onSelect: (city: string) => void;
  onClose: () => void;
  title?: string;
  allLabel?: string;
};

export default function CityPickerModal({
  activeCity,
  userCity,
  dataCities,
  onLocateCity,
  onSelect,
  onClose,
  title = '选择报告范围',
  allLabel = '全国汇总',
}: Props) {
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDismiss(true, onClose, { containerRef: dialogRef });

  const candidateCities = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of dataCities) map.set(c.city, c.issues);
    for (const c of HOT_CITIES) if (!map.has(c)) map.set(c, 0);
    if (userCity && !map.has(userCity)) map.set(userCity, 0);
    const list = Array.from(map.entries()).map(([city, issues]) => ({ city, issues }));
    const kw = query.trim();
    if (!kw) return list;
    return list.filter((c) => c.city.includes(kw));
  }, [dataCities, userCity, query]);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] outline-none sm:items-center"
      onClick={onClose}
    >
      <div
        className="sheet-up safe-bottom flex max-h-[80vh] w-full max-w-md flex-col rounded-t-3xl bg-white px-5 pt-4 [--sb-pad:1.25rem] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 grid h-11 w-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim()) onSelect(query.trim());
            }}
            aria-label="搜索城市名称"
            placeholder="输入城市名（如：长春市、杭州市）"
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface pl-9 pr-3 text-base text-ink outline-none focus:border-brand focus:bg-white placeholder:text-slate-600"
          />
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          {onLocateCity && (
            <button
              type="button"
              onClick={async () => {
                const city = userCity || (await onLocateCity());
                if (city) onSelect(city);
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-brand/25 bg-brand-soft px-3.5 text-sm font-semibold text-brand"
            >
              <LocateFixed className="h-4 w-4" />
              {userCity ? `当前定位：${userCity}` : '重新定位当前城市'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelect('')}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold ${
              !activeCity ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            <Globe className="h-4 w-4" />
            {allLabel}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {query.trim() && !candidateCities.some((c) => c.city === query.trim()) && (
            <button
              type="button"
              onClick={() => onSelect(query.trim())}
              className="mb-2 flex min-h-11 w-full items-center justify-between rounded-xl bg-brand-soft px-3.5 text-base font-semibold text-brand"
            >
              <span>查看「{query.trim()}」</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
          <div className="grid grid-cols-3 gap-2">
            {candidateCities.map((c) => (
              <button
                type="button"
                key={c.city}
                onClick={() => onSelect(c.city)}
                className={`min-h-12 rounded-xl border px-2 py-2 text-center text-sm transition active:scale-95 ${
                  activeCity === c.city ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-slate-200 bg-white text-ink active:bg-slate-50'
                }`}
              >
                <span className="block truncate">{c.city}</span>
                {c.issues > 0 && <span className="text-sm tabular-nums text-slate-600">{c.issues} 条</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
