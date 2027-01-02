import { ArrowUpDown, ChevronRight, Compass, Loader2, LocateFixed, MapPin, Navigation, Route, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { issueStatusColor, type Issue, type PlaceItem } from '../../lib/api';
import { distanceMeters, formatDistance } from '../../lib/geo';
import { MOBILITY_PROFILES, type MobilityProfile, type RoutePoint } from '../../lib/route';
import { useArrowNav } from '../../lib/useArrowNav';
import { useModalDismiss } from '../../lib/useModalDismiss';
import { usePlaceSearch } from '../../lib/usePlaceSearch';

const SEARCH_MODES = ['search', 'route'] as const;
const PROFILE_IDS = MOBILITY_PROFILES.map((p) => p.id);

export type CitySummary = { city: string; count: number; lat: number; lng: number };

type Props = {
  initialMode: 'search' | 'route';
  query: string;
  onQueryChange: (q: string) => void;
  userCity?: string;
  defaultOrigin: RoutePoint | null;
  initialOrigin?: RoutePoint | null;
  initialDestination?: RoutePoint | null;
  profile: MobilityProfile;
  onProfileChange: (p: MobilityProfile) => void;
  routeLoading: boolean;
  dataCities: CitySummary[];
  recentIssues: Issue[];
  matchedIssues: Issue[];
  issueLoading: boolean;
  issueError: string;
  matchCount: number;
  matchedCities: CitySummary[];
  onClose: () => void;
  onSelectIssue: (item: Issue) => void;
  onSelectPlace: (p: { title: string; city?: string; lat: number; lng: number }, zoom?: number) => void;
  onCheckRoute: (origin: RoutePoint, destination: RoutePoint, profile: MobilityProfile) => void;
  onLocateOrigin: () => Promise<RoutePoint | null>;
};

export default function MapSearchPanel({
  initialMode,
  query,
  onQueryChange,
  userCity,
  defaultOrigin,
  initialOrigin,
  initialDestination,
  profile,
  onProfileChange,
  routeLoading,
  dataCities,
  recentIssues,
  matchedIssues,
  issueLoading,
  issueError,
  matchCount,
  matchedCities,
  onClose,
  onSelectIssue,
  onSelectPlace,
  onCheckRoute,
  onLocateOrigin,
}: Props) {
  const [mode, setMode] = useState<'search' | 'route'>(initialMode);
  const [swappedTick, setSwappedTick] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const originInputRef = useRef<HTMLInputElement>(null);
  const locateRevision = useRef(0);
  const destInputRef = useRef<HTMLInputElement>(null);

  useModalDismiss(true, onClose, { handleBack: false, containerRef: panelRef });

  // 路线规划模式下的起点与终点状态
  const [origin, setOrigin] = useState<RoutePoint | null>(initialOrigin || defaultOrigin);
  const [destination, setDestination] = useState<RoutePoint | null>(initialDestination || null);
  const [activeField, setActiveField] = useState<'origin' | 'destination'>(initialDestination || !origin ? 'origin' : 'destination');
  const [originInput, setOriginInput] = useState(origin?.label || '');
  const [destInput, setDestInput] = useState(initialDestination?.label || '');

  const kw = query.trim();
  const routeKw = (activeField === 'origin' ? originInput : destInput).trim();
  const profileIdx = Math.max(0, MOBILITY_PROFILES.findIndex((p) => p.id === profile));
  const { getItemProps: getModeTabProps } = useArrowNav(SEARCH_MODES, mode, setMode);
  const { getItemProps: getProfileProps } = useArrowNav(PROFILE_IDS, profile, onProfileChange);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const input = mode === 'search' ? searchInputRef.current : originInputRef.current?.value ? destInputRef.current : originInputRef.current;
    if (input && !input.value) input.focus();
  }, [mode]);

  const { items: places, loading: placeLoading, error: placeError } = usePlaceSearch(mode === 'search' ? kw : '', userCity);
  const activePoint = activeField === 'origin' ? origin : destination;
  const { items: routeSuggestions, loading: routeSuggestLoading, error: routeError } = usePlaceSearch(
    mode === 'route' && !activePoint ? routeKw : '', userCity,
  );

  const liveAnnouncement = useMemo(() => {
    if (mode === 'route') {
      if (routeSuggestLoading) return '正在联想地点';
      if (routeKw && !activePoint) return `找到 ${routeSuggestions.length} 个候选地点`;
      return '';
    }
    if (!kw) return '';
    if (issueLoading || placeLoading) return '正在搜索';
    const totalFound = places.length + matchedCities.length + matchedIssues.length;
    return totalFound > 0 ? `找到 ${places.length + matchedCities.length} 个地点和 ${matchCount} 条相关路障` : '未找到相关路障或地点';
  }, [mode, routeSuggestLoading, routeKw, activePoint, routeSuggestions.length, kw, issueLoading, placeLoading, places.length, matchedCities.length, matchedIssues.length, matchCount]);

  // 按距离当前起点由近到远筛选并做空间去重（同处 60m 内只留 1 个代表路段并统计上报次数）
  const nearbyCandidates = useMemo(() => {
    if (!origin || recentIssues.length === 0) {
      return { list: [] as { item: Issue; dist: number; shortLabel: string; count: number }[], isLocal: true };
    }
    const withDist = recentIssues
      .map((item) => {
        const dist = distanceMeters(origin, { lat: item.lat, lng: item.lng });
        const rawLabel = (item.address || item.title).replace(/^(中国)?[^市区县]{1,6}省/, '');
        const shortLabel = userCity && rawLabel.startsWith(userCity) ? rawLabel.slice(userCity.length) || rawLabel : rawLabel;
        return { item, dist, shortLabel };
      })
      .filter((x) => x.dist >= 40)
      .sort((a, b) => a.dist - b.dist);

    const clusterPick = (arr: typeof withDist) => {
      const groups: { item: Issue; dist: number; shortLabel: string; count: number }[] = [];
      for (const x of arr) {
        const hit = groups.find(
          (g) => distanceMeters(x.item, g.item) <= 60 || g.shortLabel.slice(0, 12) === x.shortLabel.slice(0, 12),
        );
        if (hit) {
          hit.count += 1;
        } else {
          groups.push({ ...x, count: 1 });
        }
      }
      return groups.slice(0, 3);
    };

    const walkingRange = withDist.filter((x) => x.dist <= 10_000);
    if (walkingRange.length > 0) {
      return { list: clusterPick(walkingRange), isLocal: true };
    }
    return { list: clusterPick(withDist), isLocal: false };
  }, [recentIssues, origin, userCity]);

  // 「搜地点」页的最新路障记录同样按同位置去重
  const dedupedRecentIssues = useMemo(() => {
    const groups: { item: Issue; count: number }[] = [];
    for (const item of recentIssues) {
      const hit = groups.find((g) => {
        if (item.category !== g.item.category) return false;
        const d = distanceMeters(item, g.item);
        return d <= 60;
      });
      if (hit) hit.count += 1;
      else groups.push({ item, count: 1 });
      if (groups.length >= 4 && recentIssues.length > 30) break;
    }
    return groups.slice(0, 4);
  }, [recentIssues]);

  function pickRoutePlace(p: PlaceItem) {
    const pt: RoutePoint = { lat: p.lat, lng: p.lng, label: p.title || p.address };
    if (activeField === 'origin') {
      locateRevision.current++;
      setOrigin(pt);
      setOriginInput(pt.label);
      setActiveField('destination');
      window.setTimeout(() => destInputRef.current?.focus(), 40);
    } else {
      setDestination(pt);
      setDestInput(pt.label);
    }
  }

  function swapEndpoints() {
    if (!origin || !destination) return;
    setSwappedTick((t) => t + 1);
    const prevOrigin = origin;
    setOrigin(destination);
    setOriginInput(destination.label);
    setDestination(prevOrigin);
    setDestInput(prevOrigin.label);
  }

  function quickCheckToPlace(p: PlaceItem) {
    const dest: RoutePoint = { lat: p.lat, lng: p.lng, label: p.title || p.address };
    if (origin) onCheckRoute(origin, dest, profile);
    else {
      setDestination(dest);
      setDestInput(dest.label);
      setActiveField('origin');
      setMode('route');
    }
  }

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'route' ? '查顺路路线规划' : '搜索地点、城市或路障'}
      className="panel-drop pointer-events-auto overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl outline-none"
    >
      <p className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </p>

      {/* 顶部模式切换栏 */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pl-3.5 pr-1.5 py-2">
        <div className="relative grid grid-cols-2 rounded-xl bg-slate-100 p-0.5 text-sm" role="tablist" aria-label="搜索模式">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[10px] bg-white shadow-xs transition-transform duration-200 ease-out"
            style={{ transform: mode === 'search' ? 'translateX(0%)' : 'translateX(100%)' }}
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'search'}
            {...getModeTabProps('search', 0)}
            disabled={routeLoading}
            onClick={() => setMode('search')}
            className={`relative z-10 inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-[10px] px-3 font-semibold transition-colors ${
              mode === 'search' ? 'text-ink' : 'text-slate-600'
            }`}
          >
            <Search className={`h-3.5 w-3.5 ${mode === 'search' ? 'text-brand' : 'text-slate-500'}`} />
            搜地点
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'route'}
            {...getModeTabProps('route', 1)}
            onClick={() => setMode('route')}
            className={`relative z-10 inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-[10px] px-3 font-semibold transition-colors ${
              mode === 'route' ? 'text-ink' : 'text-slate-600'
            }`}
          >
            <Route className={`h-3.5 w-3.5 ${mode === 'route' ? 'text-brand' : 'text-slate-500'}`} />
            查顺路
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="min-h-11 rounded-xl px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 active:bg-slate-200"
        >
          取消
        </button>
      </div>

      {mode === 'route' ? (
        <div className="p-3.5">
          {/* 起终点一体式卡片 + 右侧 44px 互换按钮 */}
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-surface">
              <span
                aria-hidden
                className="pointer-events-none absolute left-[18.25px] top-[28px] bottom-[28px] border-l-[1.5px] border-dashed border-slate-300"
              />

              {/* 起点行 */}
              <div
                className={`relative flex min-h-12 items-center gap-2.5 border-b border-slate-200/80 pl-3.5 pr-1 transition-colors ${
                  activeField === 'origin' ? 'bg-white' : 'bg-transparent'
                }`}
              >
                <span className="relative z-10 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-700 ring-4 ring-emerald-700/15" aria-hidden />
                <input
                  ref={originInputRef}
                  value={originInput}
                  disabled={routeLoading}
                  onFocus={() => setActiveField('origin')}
                  onChange={(e) => {
                    locateRevision.current++;
                    setOriginInput(e.target.value);
                    setOrigin(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !routeSuggestLoading && routeSuggestions.length) {
                      pickRoutePlace(routeSuggestions[0]);
                    }
                  }}
                  placeholder="我的位置 / 输入起点"
                  className="min-w-0 flex-1 bg-transparent text-base font-medium text-ink outline-none placeholder:font-normal placeholder:text-slate-600"
                  aria-label="出发地"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const revision = ++locateRevision.current;
                    setOrigin(null);
                    setOriginInput('');
                    const pt = await onLocateOrigin();
                    if (pt && revision === locateRevision.current) {
                      setOrigin(pt);
                      setOriginInput(pt.label);
                    }
                  }}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-brand transition hover:bg-brand-soft/60 active:scale-95"
                  title="定位当前位置为起点"
                  disabled={routeLoading}
                  aria-label="使用当前位置作为起点"
                >
                  <LocateFixed className="h-4 w-4" />
                </button>
              </div>

              {/* 终点行 */}
              <div
                className={`relative flex min-h-12 items-center gap-2.5 pl-3.5 pr-1 transition-colors ${
                  activeField === 'destination' ? 'bg-white' : 'bg-transparent'
                }`}
              >
                <span className="relative z-10 h-2.5 w-2.5 shrink-0 rounded-full bg-brand ring-4 ring-brand/15" aria-hidden />
                <input
                  ref={destInputRef}
                  value={destInput}
                  disabled={routeLoading}
                  onFocus={() => setActiveField('destination')}
                  onChange={(e) => {
                    setDestInput(e.target.value);
                    setDestination(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && origin && !routeLoading && !routeSuggestLoading) {
                      if (destination) onCheckRoute(origin, destination, profile);
                      else if (routeSuggestions.length > 0) {
                        const first = routeSuggestions[0];
                        const pt = { lat: first.lat, lng: first.lng, label: first.title || first.address };
                        setDestination(pt);
                        setDestInput(pt.label);
                        onCheckRoute(origin, pt, profile);
                      }
                    }
                  }}
                  placeholder="输入目的地（医院、商场、地铁站）"
                  className="min-w-0 flex-1 bg-transparent text-base font-medium text-ink outline-none placeholder:font-normal placeholder:text-slate-600"
                  aria-label="目的地"
                />
                {destInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setDestInput('');
                      setDestination(null);
                      destInputRef.current?.focus();
                    }}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-600 transition hover:bg-slate-200/70"
                    aria-label="清空目的地"
                    disabled={routeLoading}
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={swapEndpoints}
              disabled={!origin || !destination || routeLoading}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 transition active:scale-95 active:bg-slate-100 disabled:opacity-40"
              aria-label="互换起点和终点"
              title="互换起终点"
            >
              <ArrowUpDown
                className="h-4 w-4 transition-transform duration-300 ease-out"
                style={{ transform: `rotate(${swappedTick * 180}deg)` }}
              />
            </button>
          </div>

          {/* 4 等分出行视角栏 */}
          <div className="mt-3">
            <div className="relative grid grid-cols-4 rounded-xl bg-slate-100 p-0.5 text-sm" role="radiogroup" aria-label="出行需求">
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(25%-1px)] rounded-[10px] bg-white shadow-xs transition-transform duration-200 ease-out"
                style={{ transform: `translateX(${profileIdx * 100}%)` }}
              />
              {MOBILITY_PROFILES.map((item, idx) => {
                const active = profile === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    {...getProfileProps(item.id, idx)}
                    onClick={() => onProfileChange(item.id)}
                    className={`relative z-10 min-h-9 rounded-[10px] font-semibold transition-colors ${
                      active ? 'text-brand' : 'text-slate-600'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {routeError && <p role="alert" className="mt-3 text-sm text-rose-700">{routeError}</p>}

          {(routeSuggestLoading || routeSuggestions.length > 0) && (
            <div className="mt-3 max-h-[34vh] overflow-y-auto border-t border-slate-100 pt-2.5">
              <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-600">
                选择{activeField === 'origin' ? '起点' : '目的地'}
                {routeSuggestLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />}
              </p>
              <ul className="divide-y divide-slate-100">
                {routeSuggestions.map((p, idx) => (
                  <li key={`${idx}:${p.title}`}>
                    <button
                      type="button"
                      onClick={() => pickRoutePlace(p)}
                      className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-1.5 py-2.5 text-left transition active:bg-slate-50"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
                        <MapPin className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold text-ink">{p.title}</p>
                        <p className="truncate text-sm text-slate-600">{p.address || `${p.city}${p.district}`}</p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {origin && !routeSuggestLoading && routeSuggestions.length === 0 && !destInput && !destination && nearbyCandidates.list.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-2.5">
              <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-600">
                <Compass className="h-3.5 w-3.5 text-brand" />
                {nearbyCandidates.isLocal ? '附近有记录路段 · 点一下直接排查' : '快速体验路线排查（示例点位）'}
              </p>
              <ul className="divide-y divide-slate-100">
                {nearbyCandidates.list.map(({ item, dist, shortLabel, count }) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={routeLoading}
                      onClick={() => {
                        const pt = { lat: item.lat, lng: item.lng, label: shortLabel };
                        setDestination(pt);
                        setDestInput(shortLabel);
                        onCheckRoute(origin, pt, profile);
                      }}
                      className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-1 py-2 text-left transition active:bg-slate-50 disabled:opacity-60"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                        <Navigation className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-ink">{shortLabel}</p>
                          {count > 1 && (
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 text-sm font-semibold tabular-nums text-brand">
                              {count}条
                            </span>
                          )}
                        </div>
                        <p className="truncate text-sm text-slate-600">{item.title}</p>
                      </div>
                      {nearbyCandidates.isLocal && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-sm font-medium tabular-nums text-slate-700">
                          {formatDistance(dist)}
                        </span>
                      )}
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            disabled={!origin || !destination || routeLoading}
            onClick={() => origin && destination && onCheckRoute(origin, destination, profile)}
            className={`mt-3 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl text-base font-semibold transition active:scale-[0.99] ${
              (origin && destination) || routeLoading
                ? 'bg-brand text-white'
                : 'border border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            {routeLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />}
            {routeLoading ? '正在排查沿途路障…' : !origin ? '请先点选起点或使用当前位置' : destination ? '开始排查沿途顺不顺' : '请先输入或点选目的地'}
          </button>
        </div>
      ) : (
        <>
          <div className="px-3.5 pb-2.5 pt-3">
            <div className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-surface pl-3 pr-1 transition focus-within:border-brand focus-within:bg-white">
              <Search className="h-4 w-4 shrink-0 text-brand" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onClose();
                  if (e.key === 'Enter' && kw && !e.nativeEvent.isComposing && !issueLoading) {
                    if (matchedIssues.length > 0) onSelectIssue(matchedIssues[0]);
                    else if (matchedCities.length > 0) {
                      const c = matchedCities[0];
                      onSelectPlace({ title: c.city, city: c.city, lat: c.lat, lng: c.lng }, 13);
                    } else if (places.length > 0) onSelectPlace(places[0], 14);
                  }
                }}
                placeholder="搜索地点、城市或路障关键词…"
                className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-slate-600"
                aria-label="搜索地点、城市或路障"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => onQueryChange('')}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-200/70"
                  aria-label="清空搜索"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-[54vh] overflow-y-auto px-3.5 pb-3.5">
            {!kw ? (
              <div className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => setMode('route')}
                  className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-brand/20 bg-brand-soft/65 px-3.5 py-2.5 text-left transition active:scale-[0.99]"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand text-white">
                    <Route className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold text-ink">出门前查一下「这一路顺不顺」</p>
                    <p className="text-sm text-slate-600">画步行路线、高亮沿途路障，支持轮椅/视障语音播报</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-brand" />
                </button>

                {dataCities.length > 0 && (
                  <div>
                    <p className="mb-2 text-sm font-semibold text-slate-600">已有记录的城市</p>
                    <div className="flex flex-wrap gap-1.5">
                      {dataCities.slice(0, 12).map((c) => (
                        <button
                          key={c.city}
                          type="button"
                          onClick={() => onSelectPlace({ title: c.city, city: c.city, lat: c.lat, lng: c.lng }, 13)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 text-sm font-medium text-ink transition active:bg-brand-soft active:text-brand"
                        >
                          <MapPin className="h-3.5 w-3.5 text-brand" />
                          {c.city}
                          <span className="text-sm tabular-nums text-slate-600">{c.count}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {dedupedRecentIssues.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-600">路障记录</p>
                    <ul className="divide-y divide-slate-100">
                      {dedupedRecentIssues.map(({ item, count }) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => onSelectIssue(item)}
                            className="flex min-h-12 w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                          >
                            <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: issueStatusColor(item) }} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-sm font-medium text-ink">{item.title}</p>
                                {count > 1 && (
                                  <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 text-sm font-semibold tabular-nums text-brand">
                                    同处 {count} 次
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-sm text-slate-600">{item.address || item.city}</p>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {(matchedCities.length > 0 || places.length > 0 || placeLoading) && (
                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-600">
                      地点与城市（点右侧直接查顺路）
                      {placeLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />}
                    </p>
                    <ul className="divide-y divide-slate-100">
                      {places.map((p, idx) => (
                        <li key={`place:${idx}:${p.title}`} className="flex items-center gap-2 py-2">
                          <button
                            type="button"
                            onClick={() => onSelectPlace(p, 15)}
                            className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left active:bg-slate-50"
                          >
                            <MapPin className="h-4 w-4 shrink-0 text-slate-500" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-ink">{p.title}</p>
                              <p className="truncate text-sm text-slate-600">{p.address || `${p.city}${p.district}`}</p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => quickCheckToPlace(p)}
                            disabled={routeLoading}
                            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-brand/25 bg-brand-soft px-3 text-sm font-semibold text-brand transition active:scale-95"
                          >
                            <Route className="h-3.5 w-3.5" />
                            查顺路
                          </button>
                        </li>
                      ))}
                      {matchedCities.map((c) => (
                        <li key={`city:${c.city}`}>
                          <button
                            type="button"
                            onClick={() => onSelectPlace({ title: c.city, city: c.city, lat: c.lat, lng: c.lng }, 13)}
                            className="flex min-h-12 w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                          >
                            <Navigation className="h-4 w-4 shrink-0 text-brand" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-ink">{c.city}</p>
                              <p className="text-sm tabular-nums text-slate-600">已有 {c.count} 处无障碍记录</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {matchedIssues.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold tabular-nums text-slate-600">相关路障（{matchCount}）</p>
                    <ul className="divide-y divide-slate-100">
                      {matchedIssues.slice(0, 6).map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => onSelectIssue(item)}
                            className="flex min-h-12 w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                          >
                            <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: issueStatusColor(item) }} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
                              <p className="truncate text-sm text-slate-600">
                                {item.category} · {item.address || item.city}
                              </p>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {issueLoading && <p role="status" className="py-2 text-center text-sm text-slate-600">正在搜索路障…</p>}
                {issueError && <p role="alert" className="text-center text-sm text-rose-700">{issueError}</p>}
                {placeError && <p role="alert" className="text-center text-sm text-rose-700">{placeError}</p>}
                {!issueLoading && !issueError && !placeLoading && !placeError && matchedIssues.length === 0 && matchedCities.length === 0 && places.length === 0 && (
                  <p className="py-6 text-center text-sm text-slate-600">未找到相关路障或地点，换个关键词试试</p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
