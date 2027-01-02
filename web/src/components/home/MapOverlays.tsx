import { AlertCircle, CheckCircle2, ChevronRight, Flag, Footprints, Info, List, Loader2, LocateFixed, Map as MapIcon, MapPin, Route, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { assetUrl, formatFreshnessLine, isWalkthroughCurrentlyValid, shouldShowPassPill, STATUS_COLOR, UNVERIFIED_FIXED_COLOR, type Issue } from '../../lib/api';
import { useArrowNav } from '../../lib/useArrowNav';
import { useModalDismiss } from '../../lib/useModalDismiss';
import CategoryIcon from '../CategoryIcon';
import { PassabilityPill, StatusBadge, UserVerifiedBadge } from '../IssueCard';

const VIEW_MODES = ['map', 'list'] as const;

export type HomeStats = {
  issues: number;
  processing?: number;
  fixed: number;
  confirmations: number;
  passChecks?: number;
  cities: number;
  users: number;
};

export function Chip({
  active,
  onClick,
  floating,
  children,
}: {
  active: boolean;
  onClick: () => void;
  floating?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors active:scale-95 ${
        active
          ? 'border-brand bg-brand text-white'
          : floating
            ? 'border-slate-200/90 bg-white/96 text-slate-700 shadow-xs'
            : 'border-slate-200 bg-white text-slate-700'
      }`}
    >
      {children}
    </button>
  );
}

export function MapTopBar({
  cityTag,
  stats,
  visibleCount,
  matchCount,
  kw,
  view,
  category,
  categories,
  routeActive,
  onOpenSearch,
  onOpenRoute,
  onClearQuery,
  onViewChange,
  onCategoryChange,
}: {
  cityTag: string;
  stats: HomeStats | null;
  visibleCount: number;
  matchCount: number;
  kw: string;
  view: 'map' | 'list';
  category: string;
  categories: string[];
  routeActive: boolean;
  onOpenSearch: () => void;
  onOpenRoute: () => void;
  onClearQuery: () => void;
  onViewChange: (v: 'map' | 'list') => void;
  onCategoryChange: (c: string) => void;
}) {
  const { getItemProps: getViewTabProps } = useArrowNav(VIEW_MODES, view, onViewChange);

  return (
    <>
      <div className="pointer-events-auto overflow-hidden rounded-2xl border border-slate-200/90 bg-white/96 shadow-sm backdrop-blur-sm">
        {/* 第一行：品牌、城市与实时统计 + 右侧地图/列表切换 */}
        <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <img src="/logo.svg" width={30} height={30} alt="" className="shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="shrink-0 whitespace-nowrap text-base font-bold leading-none tracking-tight text-ink">顺路</h1>
                {cityTag && (
                  <button
                    type="button"
                    onClick={onOpenSearch}
                    aria-label={`当前城市：${cityTag}，点击切换城市或搜索`}
                    className="inline-flex min-h-8 max-w-[116px] items-center truncate whitespace-nowrap rounded-full bg-brand-soft px-2.5 text-sm font-medium leading-tight text-brand transition active:bg-brand/15"
                  >
                    <span className="truncate">{cityTag}</span>
                  </button>
                )}
              </div>
              {visibleCount > 0 && matchCount > visibleCount ? (
                <p className="mt-1 truncate text-sm leading-none tabular-nums text-slate-600">
                  显示附近 {visibleCount} / {matchCount} 条
                </p>
              ) : stats && (
                <p className="mt-1 truncate whitespace-nowrap text-sm leading-none tabular-nums text-slate-600">
                  {stats.issues} 处记录
                  {(stats.processing ?? 0) > 0 ? ` · ${stats.processing} 处理中` : ''} · {stats.fixed} 已整改
                </p>
              )}
            </div>
          </div>

          <div className="relative grid shrink-0 grid-cols-2 rounded-xl bg-slate-100 p-0.5 text-sm" role="tablist" aria-label="视图切换">
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
              style={{ transform: view === 'map' ? 'translateX(0%)' : 'translateX(100%)' }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={view === 'map'}
              {...getViewTabProps('map', 0)}
              onClick={() => onViewChange('map')}
              className={`relative z-10 flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors ${view === 'map' ? 'text-brand' : 'text-slate-600'}`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              地图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'list'}
              {...getViewTabProps('list', 1)}
              onClick={() => onViewChange('list')}
              className={`relative z-10 flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors ${view === 'list' ? 'text-brand' : 'text-slate-600'}`}
            >
              <List className="h-3.5 w-3.5" />
              列表
            </button>
          </div>
        </div>

        {/* 第二行：独立搜索框 + 查顺路路线入口（44px 舒适触控区） */}
        <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2">
          <div className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-xl border border-slate-200/80 bg-surface pl-3 pr-1 text-sm">
            <button
              type="button"
              onClick={onOpenSearch}
              className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left"
              aria-label="搜索地点、城市或路障"
            >
              <Search className={`h-4 w-4 shrink-0 ${kw ? 'text-brand' : 'text-slate-500'}`} />
              <span className={`truncate ${kw ? 'font-medium text-ink' : 'text-slate-600'}`}>
                {kw || '搜索地点、城市或路障…'}
              </span>
            </button>
            {kw && (
              <button
                type="button"
                onClick={onClearQuery}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-200/70"
                aria-label="清空搜索"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenRoute}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-sm font-semibold transition active:scale-95 ${
              routeActive
                ? 'bg-brand text-white'
                : 'border border-brand/25 bg-brand-soft text-brand'
            }`}
            aria-label="查沿途顺不顺"
            title="查沿途顺不顺"
          >
            <Route className="h-4 w-4" />
            {routeActive ? '沿途路况' : '查顺路'}
          </button>
        </div>
      </div>

      {!routeActive && (
        <div className="no-scrollbar pointer-events-auto mt-2 flex gap-1.5 overflow-x-auto pb-1" aria-label="按类型筛选">
          <Link
            to="/pilot"
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50/96 px-3.5 py-1.5 text-sm font-semibold text-emerald-900 shadow-xs transition active:scale-95"
          >
            <Flag className="h-3.5 w-3.5 text-emerald-700" />
            校园试点
          </Link>
          <Chip active={!category} onClick={() => onCategoryChange('')} floating>
            全部
          </Chip>
          {categories.map((c) => (
            <Chip key={c} active={category === c} onClick={() => onCategoryChange(c)} floating>
              <CategoryIcon category={c} className="h-3.5 w-3.5" />
              {c}
            </Chip>
          ))}
        </div>
      )}
    </>
  );
}

const LEGEND_ITEMS: { key: string; label: string; glyph: string; color: string }[] = [
  { key: 'pending', label: '待反映 / 受阻', glyph: '!', color: STATUS_COLOR.pending },
  { key: 'stale', label: '超48h待核实', glyph: '?', color: '#64748b' },
  { key: 'reported', label: '已反映', glyph: '○', color: STATUS_COLOR.reported },
  { key: 'processing', label: '处理中', glyph: '…', color: STATUS_COLOR.processing },
  { key: 'fixed_ai', label: '修好待走通', glyph: '✓', color: UNVERIFIED_FIXED_COLOR },
  { key: 'fixed_verified', label: '有人走通', glyph: '✓✓', color: STATUS_COLOR.fixed },
];

export function MapLegendAndLocate({
  onLocate,
  needConfirmCount = 0,
  onOpenQuickConfirm,
}: {
  onLocate: () => void;
  needConfirmCount?: number;
  onOpenQuickConfirm?: () => void;
}) {
  const [legendOpen, setLegendOpen] = useState(false);

  return (
    <div className="pointer-events-none absolute inset-x-3.5 bottom-8 z-10 flex flex-col items-start gap-2">
      {legendOpen && (
        <div
          className="panel-drop pointer-events-auto rounded-2xl border border-slate-200 bg-white/98 px-3.5 py-2.5 shadow-sm"
          role="region"
          aria-label="地图状态图例"
        >
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-sm font-medium text-slate-700">
            {LEGEND_ITEMS.map(({ key, label, glyph, color }) => (
              <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold leading-none text-white"
                  style={{ background: color }}
                  aria-hidden
                >
                  {glyph}
                </span>
                {label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 底部单行浮层：图例开关 + 顺手确认轻量提示 + 定位按钮（移除重复蓝色「处理台」，已提升至底部导航） */}
      <div className="flex w-full items-center gap-2">
        <button
          type="button"
          onClick={() => setLegendOpen((v) => !v)}
          aria-expanded={legendOpen}
          className={`pointer-events-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold shadow-xs transition active:scale-95 ${
            legendOpen
              ? 'border-brand bg-brand-soft text-brand'
              : 'border-slate-200 bg-white/96 text-slate-700'
          }`}
        >
          <Info className="h-4 w-4" />
          图例
        </button>

        {onOpenQuickConfirm ? (
          <button
            type="button"
            onClick={onOpenQuickConfirm}
            className="pointer-events-auto flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white/96 px-3 text-left shadow-xs transition active:scale-[0.98]"
          >
            <Footprints className="h-4 w-4 shrink-0 text-teal-700" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums text-ink">
              {needConfirmCount > 0 ? `${needConfirmCount} 处急需顺手确认` : '顺手确认路况'}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
          </button>
        ) : (
          <div className="flex-1" />
        )}

        <button
          type="button"
          onClick={onLocate}
          className="pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white/96 text-ink shadow-xs transition active:scale-95"
          aria-label="定位到当前位置"
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

export function ClusterSheet({ items, onClose }: { items: Issue[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDismiss(true, onClose, { handleBack: false, trapFocus: false, containerRef: ref });

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="region"
      aria-label={`此处共有 ${items.length} 处路障记录`}
      className="sheet-up absolute inset-x-3.5 bottom-8 z-20 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg outline-none"
    >
      <div className="flex items-center justify-between border-b border-slate-100 pl-4 pr-1.5 py-1.5">
        <span className="text-base font-bold tabular-nums text-ink">此处共有 {items.length} 处路障记录</span>
        <button
          type="button"
          onClick={onClose}
          className="grid h-11 w-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
          aria-label="关闭重合点位列表"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <ul className="max-h-[42vh] divide-y divide-slate-100 overflow-y-auto px-3.5">
        {items.map((item) => {
          const freshness = formatFreshnessLine(item);
          return (
            <li key={item.id}>
              <Link to={`/issue/${item.id}`} className="flex items-center gap-3 py-3 active:bg-slate-50">
                <img src={assetUrl(item.photo)} alt={item.title} width={48} height={48} className="h-12 w-12 shrink-0 rounded-lg bg-slate-100 object-cover" loading="lazy" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={item.status} verified={isWalkthroughCurrentlyValid(item)} />
                    {shouldShowPassPill(item) ? (
                      <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
                    ) : isWalkthroughCurrentlyValid(item) ? (
                      <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
                    ) : null}
                    <span className="truncate text-sm text-slate-600">{item.category}</span>
                  </div>
                  <p className="mt-1 truncate text-base font-semibold text-ink">{item.title}</p>
                  <p className="mt-0.5 truncate text-sm tabular-nums text-slate-600">{freshness.text}</p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function IssuePreviewCard({
  issue,
  onClose,
  onQuickPassability,
}: {
  issue: Issue;
  onClose: () => void;
  onQuickPassability?: (issueId: string, status: 'passable' | 'blocked') => Promise<void>;
}) {
  const [busyStatus, setBusyStatus] = useState<'passable' | 'blocked' | null>(null);
  const showPassPill = shouldShowPassPill(issue);
  const freshness = formatFreshnessLine(issue);

  async function trigger(status: 'passable' | 'blocked') {
    if (!onQuickPassability || busyStatus) return;
    setBusyStatus(status);
    try {
      await onQuickPassability(issue.id, status);
    } finally {
      setBusyStatus(null);
    }
  }

  return (
    <section
      role="region"
      aria-label={`路障预览：${issue.title}`}
      className="sheet-up absolute inset-x-3.5 bottom-8 z-20 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
        aria-label="关闭预览"
      >
        <X className="h-5 w-5" />
      </button>
      <Link to={`/issue/${issue.id}`} className="flex gap-3 pr-9">
        <img src={assetUrl(issue.photo)} alt={issue.title} width={80} height={80} className="h-20 w-20 shrink-0 rounded-xl bg-slate-100 object-cover" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={issue.status} verified={isWalkthroughCurrentlyValid(issue)} />
            {showPassPill ? (
              <PassabilityPill passStatus={issue.passStatus} passAt={issue.passAt} passNearby={issue.passNearby} compact />
            ) : isWalkthroughCurrentlyValid(issue) ? (
              <UserVerifiedBadge profile={issue.userVerifiedProfile} compact />
            ) : null}
          </div>
          <h3 className="mt-1 line-clamp-2 text-base font-semibold leading-snug text-ink">{issue.title}</h3>
          <p className="mt-0.5 flex items-center gap-1 truncate text-sm text-slate-600">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{issue.category} · {issue.address || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`}</span>
          </p>
          <p className={`mt-0.5 truncate text-sm font-medium tabular-nums ${freshness.tone === 'stale' ? 'text-amber-800' : freshness.tone === 'verified' ? 'text-emerald-800' : freshness.tone === 'danger' ? 'text-rose-700' : 'text-slate-600'}`}>
            {freshness.text}
          </p>
        </div>
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        {issue.status !== 'fixed' && onQuickPassability && (
          <>
            <button
              type="button"
              disabled={busyStatus !== null}
              onClick={() => trigger('passable')}
              aria-label={`确认「${issue.title}」现在可以走了`}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-teal-700 px-3 text-sm font-semibold text-white active:bg-teal-800 disabled:opacity-50"
            >
              {busyStatus === 'passable' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              现在可以走了
            </button>
            <button
              type="button"
              disabled={busyStatus !== null}
              onClick={() => trigger('blocked')}
              aria-label={`确认「${issue.title}」目前仍挡道`}
              className="inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 active:bg-rose-100 disabled:opacity-50"
            >
              {busyStatus === 'blocked' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5" />}
              仍挡道
            </button>
          </>
        )}
        <Link
          to={`/issue/${issue.id}`}
          className={`inline-flex min-h-11 items-center justify-center gap-0.5 whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${
            issue.status !== 'fixed' && onQuickPassability
              ? 'border border-brand/25 bg-brand-soft text-brand'
              : 'w-full border border-brand/25 bg-brand-soft text-brand'
          }`}
        >
          详情
          <ChevronRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
