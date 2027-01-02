import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Flag,
  Footprints,
  Info,
  List,
  Loader2,
  LocateFixed,
  MapPin,
  Route,
  Search,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  formatFreshnessLine,
  isWalkthroughCurrentlyValid,
  shouldShowPassPill,
  STATUS_COLOR,
  UNVERIFIED_FIXED_COLOR,
  type Issue,
} from '../../lib/api';
import { useModalDismiss } from '../../lib/useModalDismiss';
import CategoryIcon from '../CategoryIcon';
import { PassabilityPill, StatusBadge, UserVerifiedBadge } from '../IssueCard';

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
      className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1 text-xs font-semibold transition-colors active:scale-95 ${
        active
          ? 'border-brand bg-brand text-white shadow-[0_3px_8px_rgba(31,95,214,0.22)]'
          : floating
            ? 'border-[#e2e8f2] bg-white/96 text-ink shadow-[0_2px_6px_rgba(20,33,61,0.07)]'
            : 'border-[#e2e8f2] bg-white text-ink'
      }`}
    >
      {children}
    </button>
  );
}

/** 极简精修版地图顶栏：收拢为 1 条 50px 搜索+查顺路胶囊 + 1 条轻量筛选条，彻底消除 3 层叠压与文字截断 */
export function MapTopBar({
  cityTag,
  kw,
  category,
  categories,
  routeActive,
  onOpenSearch,
  onOpenRoute,
  onClearQuery,
  onCategoryChange,
}: {
  cityTag: string;
  stats?: HomeStats | null;
  visibleCount?: number;
  matchCount?: number;
  kw: string;
  view?: 'map' | 'list';
  category: string;
  categories: string[];
  routeActive: boolean;
  onOpenSearch: () => void;
  onOpenRoute: () => void;
  onClearQuery: () => void;
  onViewChange?: (v: 'map' | 'list') => void;
  onCategoryChange: (c: string) => void;
}) {
  return (
    <>
      <div className="pointer-events-auto flex min-h-[50px] items-center gap-2 rounded-[18px] border border-[#e2e8f2] bg-white/98 px-2 py-1.5 shadow-[0_8px_24px_rgba(20,33,61,0.10)] backdrop-blur-sm">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={`当前范围：${cityTag || '全国'}，点击切换城市或搜索`}
          className="inline-flex h-[34px] max-w-[104px] shrink-0 items-center gap-1 rounded-xl bg-brand-soft px-2.5 text-xs font-bold text-brand-dark transition active:bg-brand/15"
        >
          <span className="truncate">{cityTag || '全国'}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-brand-dark" />
        </button>

        <div className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 pl-0.5 text-left"
            aria-label="搜索地点、城市或路障"
          >
            <Search className={`h-4 w-4 shrink-0 ${kw ? 'text-brand' : 'text-muted'}`} />
            <span className={`truncate text-sm ${kw ? 'font-semibold text-ink' : 'text-muted'}`}>
              {kw || '搜索地点或路障'}
            </span>
          </button>
          {kw && (
            <button
              type="button"
              onClick={onClearQuery}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-slate-100"
              aria-label="清空搜索"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenRoute}
          className={`btn-tactile-cobalt inline-flex h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold ${
            routeActive ? 'ring-2 ring-brand/25' : ''
          }`}
          aria-label="查沿途顺不顺"
          title="查沿途顺不顺"
        >
          <Route className="h-3.5 w-3.5" />
          {routeActive ? '沿途路况' : '查顺路'}
        </button>
      </div>

      {!routeActive && (
        <div className="no-scrollbar pointer-events-auto mt-2 flex items-center gap-1.5 overflow-x-auto pb-1" aria-label="按类型筛选">
          <Chip active={!category} onClick={() => onCategoryChange('')} floating>
            全部
          </Chip>
          {categories.map((c) => (
            <Chip key={c} active={category === c} onClick={() => onCategoryChange(c)} floating>
              <CategoryIcon category={c} className="h-3.5 w-3.5" />
              {c}
            </Chip>
          ))}
          <Link
            to="/pilot"
            className="inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#bce7d0] bg-[#e0f5ea]/95 px-3 py-1 text-xs font-semibold text-[#0b5d3b] shadow-[0_2px_6px_rgba(11,93,59,0.09)] transition active:scale-95"
          >
            <Flag className="h-3.5 w-3.5 text-[#0b5d3b]" />
            吉大试点
          </Link>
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
  { key: 'fixed_verified', label: '已走通', glyph: '✓✓', color: STATUS_COLOR.fixed },
];

/** 右侧垂直地图功能轨（列表/图例/定位）+ 底部防碰撞轻量实时栏（避让圆形随手拍与底图水印） */
export function MapLegendAndLocate({
  onLocate,
  onOpenList,
  cityTag,
  stats,
  visibleCount = 0,
  matchCount = 0,
  needConfirmCount = 0,
  onOpenQuickConfirm,
}: {
  onLocate: () => void;
  onOpenList?: () => void;
  cityTag?: string;
  stats?: HomeStats | null;
  visibleCount?: number;
  matchCount?: number;
  needConfirmCount?: number;
  onOpenQuickConfirm?: () => void;
}) {
  const [legendOpen, setLegendOpen] = useState(false);

  const summaryText =
    visibleCount > 0 && matchCount > visibleCount
      ? `显示附近 ${visibleCount} / ${matchCount} 条`
      : stats
        ? `${stats.issues} 处记录${(stats.processing ?? 0) > 0 ? ` · ${stats.processing} 处理中` : ''} · ${stats.fixed} 已整改`
        : cityTag || '顺路无障碍动态地图';

  return (
    <>
      {/* 右侧垂直地图功能轨：列表 / 图例 + 定位 */}
      <div className="pointer-events-none absolute bottom-[112px] right-3.5 z-10 flex flex-col items-end gap-2">
        {legendOpen && (
          <div
            className="panel-drop pointer-events-auto mr-1 max-w-[270px] rounded-2xl border border-[#e2e8f2] bg-white/98 px-3.5 py-2.5 shadow-[0_8px_24px_rgba(20,33,61,0.12)]"
            role="region"
            aria-label="地图状态图例"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-medium text-ink">
              {LEGEND_ITEMS.map(({ key, label, glyph, color }) => (
                <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold leading-none text-white"
                    style={{ background: color }}
                    aria-hidden="true"
                  >
                    {glyph}
                  </span>
                  {label}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="pointer-events-auto flex w-11 flex-col items-center overflow-hidden rounded-2xl border border-[#e2e8f2] bg-white/96 shadow-[0_6px_18px_rgba(20,33,61,0.10)] backdrop-blur-sm">
          {onOpenList && (
            <>
              <button
                type="button"
                onClick={onOpenList}
                className="flex h-11 w-11 flex-col items-center justify-center gap-0.5 text-ink transition active:bg-slate-100"
                aria-label="切换至列表视图"
              >
                <List className="h-[18px] w-[18px]" />
                <span className="text-[10px] font-semibold leading-none text-muted">列表</span>
              </button>
              <span className="h-px w-7 bg-[#e2e8f2]" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            aria-expanded={legendOpen}
            aria-label="地图状态图例"
            className={`flex h-11 w-11 flex-col items-center justify-center gap-0.5 transition active:bg-slate-100 ${
              legendOpen ? 'bg-brand-soft text-brand' : 'text-ink'
            }`}
          >
            <Info className="h-[18px] w-[18px]" />
            <span className={`text-[10px] font-semibold leading-none ${legendOpen ? 'text-brand' : 'text-muted'}`}>
              图例
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onLocate}
          className="pointer-events-auto grid h-11 w-11 place-items-center rounded-[14px] border border-[#e2e8f2] bg-white/96 text-brand shadow-[0_6px_18px_rgba(20,33,61,0.10)] backdrop-blur-sm transition active:scale-95"
          aria-label="定位到当前位置"
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      </div>

      {/* 底部防碰撞实时确认栏：抬高至 bottom-9 完全避让凸出的 58px 圆形随手拍与底图署名 */}
      <div className="pointer-events-none absolute inset-x-3.5 bottom-9 z-10">
        {onOpenQuickConfirm ? (
          <button
            type="button"
            onClick={onOpenQuickConfirm}
            className="pointer-events-auto flex min-h-[56px] w-full items-center gap-2.5 rounded-[18px] border border-[#e2e8f2] bg-white/97 px-3 py-2 text-left shadow-[0_8px_24px_rgba(20,33,61,0.11)] backdrop-blur-sm transition active:scale-[0.99]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-[#e0f5ea] text-[#0b5d3b]" aria-hidden="true">
              <Footprints className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold leading-snug tabular-nums text-ink">
                {needConfirmCount > 0 ? `${needConfirmCount} 处急需顺手确认` : '顺手确认附近路况'}
              </span>
              <span className="block truncate text-[11px] font-medium leading-snug tabular-nums text-muted">
                {summaryText}
              </span>
            </span>
            <span className="inline-flex h-[30px] shrink-0 items-center gap-0.5 rounded-full bg-brand-soft px-2.5 text-xs font-bold text-brand-dark">
              去确认
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
        ) : (
          <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-2xl border border-[#e2e8f2] bg-white/95 px-3.5 py-2.5 shadow-[0_6px_18px_rgba(20,33,61,0.08)] backdrop-blur-sm">
            <span className="truncate text-xs font-medium tabular-nums text-muted">{summaryText}</span>
            {onOpenList && (
              <button
                type="button"
                onClick={onOpenList}
                className="shrink-0 text-xs font-bold text-brand"
              >
                看列表 ›
              </button>
            )}
          </div>
        )}
      </div>
    </>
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
      className="sheet-up absolute inset-x-3.5 bottom-9 z-20 overflow-hidden rounded-[22px] border border-[#e2e8f2] bg-white shadow-[0_12px_32px_rgba(20,33,61,0.16)] outline-none"
    >
      <div className="flex items-center justify-between border-b border-[#e2e8f2] py-1.5 pl-4 pr-1.5">
        <span className="text-base font-bold tabular-nums text-ink">此处共有 {items.length} 处路障记录</span>
        <button
          type="button"
          onClick={onClose}
          className="grid h-11 w-11 place-items-center rounded-full text-muted hover:bg-slate-100"
          aria-label="关闭重合点位列表"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <ul className="max-h-[42vh] divide-y divide-[#e2e8f2] overflow-y-auto px-3.5">
        {items.map((item) => {
          const freshness = formatFreshnessLine(item);
          return (
            <li key={item.id}>
              <Link to={`/issue/${item.id}`} className="flex items-center gap-3 py-3 active:bg-slate-50">
                <img
                  src={assetUrl(item.photo)}
                  alt={item.title}
                  width={48}
                  height={48}
                  className="h-12 w-12 shrink-0 rounded-xl border border-[#e2e8f2] bg-slate-100 object-cover"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={item.status} verified={isWalkthroughCurrentlyValid(item)} />
                    {shouldShowPassPill(item) ? (
                      <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
                    ) : isWalkthroughCurrentlyValid(item) ? (
                      <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
                    ) : null}
                    <span className="truncate text-xs text-muted">{item.category}</span>
                  </div>
                  <p className="mt-1 truncate text-base font-semibold text-ink">{item.title}</p>
                  <p className="mt-0.5 truncate text-xs tabular-nums text-muted">{freshness.text}</p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#6b7894]" />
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
      className="sheet-up absolute inset-x-3.5 bottom-9 z-20 rounded-[22px] border border-[#e2e8f2] bg-white p-3.5 shadow-[0_12px_32px_rgba(20,33,61,0.16)]"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-surface text-muted hover:bg-slate-200/70"
        aria-label="关闭预览"
      >
        <X className="h-4 w-4" />
      </button>
      <Link to={`/issue/${issue.id}`} className="flex gap-3 pr-9">
        <img
          src={assetUrl(issue.photo)}
          alt={issue.title}
          width={80}
          height={80}
          className="h-20 w-20 shrink-0 rounded-[14px] border border-[#e2e8f2] bg-slate-100 object-cover"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={issue.status} verified={isWalkthroughCurrentlyValid(issue)} />
            {showPassPill ? (
              <PassabilityPill passStatus={issue.passStatus} passAt={issue.passAt} passNearby={issue.passNearby} compact />
            ) : isWalkthroughCurrentlyValid(issue) ? (
              <UserVerifiedBadge profile={issue.userVerifiedProfile} compact />
            ) : null}
          </div>
          <h3 className="mt-1 line-clamp-2 text-base font-bold leading-snug text-ink">{issue.title}</h3>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">
              {issue.category} · {issue.address || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`}
            </span>
          </p>
          <p
            className={`mt-0.5 truncate text-xs font-semibold tabular-nums ${
              freshness.tone === 'stale'
                ? 'text-[#8f3d07]'
                : freshness.tone === 'verified'
                  ? 'text-[#0b5d3b]'
                  : freshness.tone === 'danger'
                    ? 'text-[#9b1c1c]'
                    : 'text-muted'
            }`}
          >
            {freshness.text}
          </p>
        </div>
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#e2e8f2] pt-3">
        {issue.status !== 'fixed' && onQuickPassability && (
          <>
            <button
              type="button"
              disabled={busyStatus !== null}
              onClick={() => trigger('passable')}
              aria-label={`确认「${issue.title}」现在可以走了`}
              className="btn-tactile-emerald inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-bold disabled:opacity-50"
            >
              {busyStatus === 'passable' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              现在可以走了
            </button>
            <button
              type="button"
              disabled={busyStatus !== null}
              onClick={() => trigger('blocked')}
              aria-label={`确认「${issue.title}」目前仍挡道`}
              className="inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#f8d0d0] bg-[#fdecec] px-3.5 text-sm font-bold text-[#9b1c1c] active:bg-red-100 disabled:opacity-50"
            >
              {busyStatus === 'blocked' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5" />}
              仍挡道
            </button>
          </>
        )}
        <Link
          to={`/issue/${issue.id}`}
          className={`inline-flex min-h-11 items-center justify-center gap-0.5 whitespace-nowrap rounded-xl border border-[#c6d8fa] bg-brand-soft px-3 text-sm font-bold text-brand-dark ${
            issue.status !== 'fixed' && onQuickPassability ? '' : 'w-full'
          }`}
        >
          详情
          <ChevronRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
