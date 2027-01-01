import { Camera, ChevronRight, Flag, Footprints, List, Map as MapIcon, MapPin, Route, Search, X } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { shouldShowPassPill, type Issue } from '../../lib/api';
import { distanceMeters } from '../../lib/geo';
import type { MobilityProfile, RouteCheckResult, RoutePoint } from '../../lib/route';
import CategoryIcon from '../CategoryIcon';
import IssueCard from '../IssueCard';
import { Chip, type HomeStats } from './MapOverlays';
import RouteCheckSheet from './RouteCheckSheet';

type Props = {
  city?: string;
  stats: HomeStats | null;
  hasMap: boolean;
  view: 'map' | 'list';
  query: string;
  kw: string;
  category: string;
  categories: string[];
  sortBy: 'latest' | 'nearest';
  shown: Issue[];
  total: number;
  loading: boolean;
  error: string;
  hasMore: boolean;
  onLoadMore: () => void;
  routeSession: { id: string; origin: RoutePoint; destination: RoutePoint; report: RouteCheckResult } | null;
  profile: MobilityProfile;
  onViewChange: (v: 'map' | 'list') => void;
  onQueryChange: (q: string) => void;
  onCategoryChange: (c: string) => void;
  onSortLatest: () => void;
  onSortNearest: () => void;
  onOpenRoutePlanner: () => void;
  onProfileChange: (p: MobilityProfile) => void;
  onClearRoute: () => void;
  needConfirmCount?: number;
  processingCount?: number;
};

export default function IssueListView({
  city,
  stats,
  hasMap,
  view,
  query,
  kw,
  category,
  categories,
  sortBy,
  shown,
  total,
  loading,
  error,
  hasMore,
  onLoadMore,
  routeSession,
  profile,
  onViewChange,
  onQueryChange,
  onCategoryChange,
  onSortLatest,
  onSortNearest,
  onOpenRoutePlanner,
  onProfileChange,
  onClearRoute,
  needConfirmCount = 0,
  processingCount = 0,
}: Props) {
  // 只合并附近风险和处理状态一致的记录，避免通行提示遮住受阻提醒。
  const grouped = useMemo(() => {
    const groups: { rep: Issue; count: number; totalConfirm: number; pass: Issue['passStatus'] | null }[] = [];
    for (const item of shown) {
      const pass = shouldShowPassPill(item) ? item.passStatus : null;
      let hit: (typeof groups)[number] | null = null;
      for (const g of groups) {
        if (g.rep.status !== item.status || g.rep.severity !== item.severity || g.pass !== pass) continue;
        if (item.category !== g.rep.category) continue;
        const d = distanceMeters(item, g.rep);
        if (d <= 60) {
          hit = g;
          break;
        }
      }
      if (hit) {
        hit.count += 1;
        hit.totalConfirm += item.confirmCount;
      } else {
        groups.push({ rep: item, count: 1, totalConfirm: item.confirmCount, pass });
      }
    }
    return groups;
  }, [shown]);

  return (
    <div className="flex min-h-full flex-col bg-surface">
      <header className="safe-top sticky top-0 z-10 border-b border-slate-200 bg-white/98 px-4 pb-2.5 backdrop-blur-sm [--st-pad:0.75rem]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <img src="/logo.svg" width={30} height={30} alt="" className="shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="shrink-0 whitespace-nowrap text-lg font-bold leading-none tracking-tight text-ink">顺路</h1>
                {city && (
                  <span className="max-w-[108px] truncate whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 text-sm font-medium leading-tight text-brand">
                    {city}
                  </span>
                )}
              </div>
              {stats && (
                <p className="mt-1 truncate whitespace-nowrap text-sm leading-none tabular-nums text-slate-600">
                  {stats.issues} 处记录
                  {(stats.processing ?? 0) > 0 ? ` · ${stats.processing} 处理中` : ''} · {stats.fixed} 已整改
                </p>
              )}
            </div>
          </div>
          {hasMap && (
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
                onClick={() => onViewChange('list')}
                className={`relative z-10 flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors ${view === 'list' ? 'text-brand' : 'text-slate-600'}`}
              >
                <List className="h-3.5 w-3.5" />
                列表
              </button>
            </div>
          )}
        </div>

        <div className="mt-2.5 flex items-center gap-2">
          <div className="relative flex min-h-11 min-w-0 flex-1 items-center rounded-xl border border-slate-200 bg-surface pl-3 pr-1 transition focus-within:border-brand focus-within:bg-white">
            <Search className="h-4 w-4 shrink-0 text-slate-500" />
            <input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="搜索地点、城市或路障…"
              className="min-w-0 flex-1 bg-transparent px-2 text-sm text-ink outline-none placeholder:text-slate-600"
              aria-label="搜索路障"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-200/70"
                aria-label="清空搜索"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenRoutePlanner}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-sm font-semibold transition active:scale-95 ${
              routeSession
                ? 'bg-brand text-white'
                : 'border border-brand/25 bg-brand-soft text-brand'
            }`}
          >
            <Route className="h-4 w-4" />
            {routeSession ? '沿途路况' : '查顺路'}
          </button>
        </div>

        <div className="no-scrollbar -mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-0.5" aria-label="按类型筛选">
          <Chip active={!category} onClick={() => onCategoryChange('')}>
            全部
          </Chip>
          {categories.map((c) => (
            <Chip key={c} active={category === c} onClick={() => onCategoryChange(c)}>
              <CategoryIcon category={c} className="h-3.5 w-3.5" />
              {c}
            </Chip>
          ))}
        </div>
      </header>

      <div className="flex-1 space-y-3 p-4">
        {routeSession && (
          <RouteCheckSheet
            key={routeSession.id}
            inline
            origin={routeSession.origin}
            destination={routeSession.destination}
            report={routeSession.report}
            profile={profile}
            onProfileChange={onProfileChange}
            onEditRoute={onOpenRoutePlanner}
            onClose={onClearRoute}
          />
        )}

        {/* 校园闭环试点快速入口 */}
        <Link
          to="/pilot"
          className="flex min-h-14 items-center gap-3 rounded-2xl border border-emerald-200/90 bg-white px-3.5 py-2.5 transition hover:border-emerald-300 active:scale-[0.99]"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
            <Flag className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">校园闭环试点 · 吉林大学前卫南区</p>
            <p className="mt-0.5 truncate text-sm text-slate-600">查看从发现、工单受理到轮椅/视障实测走通的完整证据链</p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
        </Link>

        {/* 克制纸面待回看提示条 */}
        {needConfirmCount > 0 && (
          <Link
            to="/tasks"
            className="flex min-h-14 items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 transition hover:border-slate-300 active:scale-[0.99]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700">
              <Footprints className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold tabular-nums text-ink">{needConfirmCount} 处急需路人顺手确认</p>
              <p className="mt-0.5 truncate text-sm tabular-nums text-slate-600">
                {processingCount > 0 ? `${processingCount} 处处理中 · ` : ''}前往处理台帮视障朋友看一眼路况
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
          </Link>
        )}

        {grouped.length > 0 && (
          <div className="flex items-center justify-between px-0.5 text-sm">
            <span className="tabular-nums text-slate-600">
              {shown.length < total ? `已加载 ${shown.length}/${total} 条` : `共 ${shown.length} 条`}
              {shown.length > grouped.length && ` · 合并为 ${grouped.length} 处`}
            </span>
            <div className="inline-flex rounded-xl bg-slate-200/75 p-0.5 font-semibold" role="group" aria-label="排序方式">
              <button
                type="button"
                aria-pressed={sortBy === 'latest'}
                onClick={onSortLatest}
                className={`min-h-9 rounded-lg px-2.5 text-sm transition ${sortBy === 'latest' ? 'bg-white text-brand shadow-xs' : 'text-slate-600'}`}
              >
                最新发布
              </button>
              <button
                type="button"
                aria-pressed={sortBy === 'nearest'}
                onClick={onSortNearest}
                className={`min-h-9 rounded-lg px-2.5 text-sm transition ${sortBy === 'nearest' ? 'bg-white text-brand shadow-xs' : 'text-slate-600'}`}
              >
                离我最近
              </button>
            </div>
          </div>
        )}

        {!loading && !error && grouped.length === 0 && (
          <div className="flex flex-col items-center py-16 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-soft text-brand">
              {kw ? <Search className="h-7 w-7" /> : <MapPin className="h-7 w-7" />}
            </div>
            <p className="mt-4 text-lg font-semibold text-ink">{kw ? `没有找到包含「${kw}」的路障记录` : '附近还没有路障记录'}</p>
            <p className="mt-1 text-sm text-slate-600">{kw ? '试试其他城市、路名或分类关键词' : '路过盲道被占或坡道破损时，顺手拍一张'}</p>
            {kw ? (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-5 text-base font-semibold text-slate-700"
              >
                清空搜索条件
              </button>
            ) : (
              <Link to="/capture" className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-5 text-base font-semibold text-white">
                <Camera className="h-4 w-4" />
                拍下第一条
              </Link>
            )}
          </div>
        )}

        <div className="space-y-2.5">
          {grouped.map(({ rep, count, totalConfirm }) => (
            <div key={rep.id} className="cv-issue-card">
              <IssueCard issue={count > 1 ? { ...rep, confirmCount: totalConfirm } : rep} reportCount={count} />
            </div>
          ))}
        </div>
        {loading && <p role="status" className="py-4 text-center text-sm text-slate-600">正在加载路障…</p>}
        {error && <p role="alert" className="text-center text-sm text-rose-700">{error}</p>}
        {!loading && (hasMore || error) && (
          <button
            type="button"
            onClick={onLoadMore}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base font-semibold text-brand active:bg-slate-50"
          >
            {error ? '重新加载' : '加载更多路障'}
          </button>
        )}
      </div>
    </div>
  );
}
