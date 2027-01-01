import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import IssueListView from '../components/home/IssueListView';
import { ClusterSheet, IssuePreviewCard, MapLegendAndLocate, MapTopBar, type HomeStats } from '../components/home/MapOverlays';
import MapSearchPanel, { type CitySummary } from '../components/home/MapSearchPanel';
import QuickConfirmDrawer from '../components/home/QuickConfirmDrawer';
import RouteCheckSheet from '../components/home/RouteCheckSheet';
import MapView, { type RouteMapOverlay } from '../components/MapView';
import { api, type ActionableResponse, type Issue } from '../lib/api';
import { DEFAULT_CENTER } from '../lib/geo';
import { recomputeRouteForProfile, type MobilityProfile, type RouteCheckResult, type RoutePoint } from '../lib/route';
import { useApp } from '../lib/store';
import { useIssueFeed } from '../lib/useIssueFeed';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useQuickPassability } from '../lib/useQuickPassability';

type RouteSession = {
  id: string;
  origin: RoutePoint;
  destination: RoutePoint;
  raw: RouteCheckResult;
  savedAt?: number;
};

const ROUTE_SESSION_KEY = 'shunlu.routeSession';
const ROUTE_PROFILE_KEY = 'shunlu.routeProfile';
const ROUTE_SESSION_TTL_MS = 30 * 60 * 1000;

function loadSavedRouteSession(): RouteSession | null {
  try {
    const raw = sessionStorage.getItem(ROUTE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RouteSession;
    const valid = !!(parsed?.id && parsed?.origin && parsed?.destination && parsed?.raw);
    const fresh = typeof parsed?.savedAt === 'number' && Date.now() - parsed.savedAt <= ROUTE_SESSION_TTL_MS;
    if (!valid || !fresh) {
      sessionStorage.removeItem(ROUTE_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function loadSavedProfile(): MobilityProfile {
  try {
    const v = sessionStorage.getItem(ROUTE_PROFILE_KEY);
    if (v === 'all' || v === 'wheelchair' || v === 'blind' || v === 'stroller') return v;
  } catch {
    // 忽略隐私模式读取异常
  }
  return 'all';
}

export default function Home() {
  const { config, userGeo, refreshGeo, toast } = useApp();
  const submitPassability = useQuickPassability();
  const nav = useNavigate();
  const [dataCities, setDataCities] = useState<CitySummary[]>([]);
  const [stats, setStats] = useState<HomeStats | null>(null);
  const [actionable, setActionable] = useState<ActionableResponse | null>(null);
  const [quickConfirmOpen, setQuickConfirmOpen] = useState(false);
  const [category, setCategory] = useState('');
  const [sortBy, setSortBy] = useState<'latest' | 'nearest'>('latest');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clusterIssues, setClusterIssues] = useState<Issue[] | null>(null);
  const [query, setQuery] = useState('');
  const kw = query.trim();
  const [searchMode, setSearchMode] = useState<'search' | 'route' | null>(null);
  const [focusLabel, setFocusLabel] = useState('');
  const [zoom, setZoom] = useState(15);
  const [cameraSeq, setCameraSeq] = useState(0);
  const [profile, setProfile] = useState<MobilityProfile>(loadSavedProfile);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeSession, setRouteSession] = useState<RouteSession | null>(loadSavedRouteSession);
  const routeCtrlRef = useRef<AbortController | null>(null);
  const actionableCtrlRef = useRef<AbortController | null>(null);
  const routeSessionRef = useRef<RouteSession | null>(null);
  routeSessionRef.current = routeSession;
  const profileRef = useRef<MobilityProfile>(profile);
  profileRef.current = profile;

  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(() => {
    if (userGeo) return { lat: userGeo.lat, lng: userGeo.lng };
    try {
      const s = sessionStorage.getItem('shunlu.center');
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  });

  const hasMap = !!config?.tmapKey;
  // 电脑端同时显示列表和地图；手机端仍是二选一
  const split = useMediaQuery('(min-width: 1024px)') && hasMap;
  const effectiveView = hasMap ? (split ? 'map' : view) : 'list';
  const origin = effectiveView === 'map'
    ? center
    : sortBy === 'nearest' ? userGeo : null;
  const { issues, setIssues, total, loading, error, hasMore, loadMore } = useIssueFeed(
    kw, category, effectiveView === 'map', origin,
  );

  const fetchActionable = useCallback(
    (signal?: AbortSignal) => {
      let ctrl: AbortController | null = null;
      if (!signal) {
        actionableCtrlRef.current?.abort();
        ctrl = new AbortController();
        actionableCtrlRef.current = ctrl;
      }
      const activeSignal = signal || ctrl!.signal;
      const q = new URLSearchParams({ limit: '15' });
      if (userGeo) {
        q.set('lat', String(userGeo.lat));
        q.set('lng', String(userGeo.lng));
      }
      return api<ActionableResponse>(`/api/issues/actionable?${q}`, { signal: activeSignal })
        .then(setActionable)
        .catch(() => {});
    },
    [userGeo?.lat, userGeo?.lng],
  );

  // 城市导航与总览独立加载，避免受当前页大小影响。
  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([
      api<CitySummary[]>('/api/issues/cities', { signal: ctrl.signal }).then(setDataCities).catch(() => {}),
      api<HomeStats>('/api/stats', { signal: ctrl.signal }).then(setStats).catch(() => {}),
    ]);
    return () => {
      ctrl.abort();
      routeCtrlRef.current?.abort();
      actionableCtrlRef.current?.abort();
    };
  }, []);

  // 定位变化时仅按需刷新轻量的附近待确认清单
  useEffect(() => {
    const ctrl = new AbortController();
    fetchActionable(ctrl.signal);
    return () => ctrl.abort();
  }, [fetchActionable]);

  useEffect(() => {
    try {
      sessionStorage.setItem(ROUTE_PROFILE_KEY, profile);
    } catch {
      // 忽略存储限制
    }
  }, [profile]);

  useEffect(() => {
    try {
      if (routeSession) sessionStorage.setItem(ROUTE_SESSION_KEY, JSON.stringify(routeSession));
      else sessionStorage.removeItem(ROUTE_SESSION_KEY);
    } catch {
      // 忽略超出配额异常
    }
  }, [routeSession]);

  // 从 sessionStorage 恢复路线后，后台静默重查最新沿途路况（避免从详情页更新状态返回后显示旧快照）
  useEffect(() => {
    const restored = routeSessionRef.current;
    if (!restored) return;
    const ctrl = new AbortController();
    api<RouteCheckResult>('/api/route/check', {
      method: 'POST',
      signal: ctrl.signal,
      json: {
        from: { lat: restored.origin.lat, lng: restored.origin.lng },
        to: { lat: restored.destination.lat, lng: restored.destination.lng },
        profile: profileRef.current,
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setRouteSession((prev) => (prev && prev.id === restored.id ? { ...prev, raw: res, savedAt: Date.now() } : prev));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const checkRoute = useCallback(
    async (origin: RoutePoint, destination: RoutePoint, nextProfile: MobilityProfile) => {
      routeCtrlRef.current?.abort();
      const ctrl = new AbortController();
      routeCtrlRef.current = ctrl;
      setRouteLoading(true);
      setProfile(nextProfile);
      try {
        const res = await api<RouteCheckResult>('/api/route/check', {
          method: 'POST',
          signal: ctrl.signal,
          json: {
            from: { lat: origin.lat, lng: origin.lng },
            to: { lat: destination.lat, lng: destination.lng },
            profile: nextProfile,
          },
        });
        if (ctrl.signal.aborted) return;
        setRouteSession({
          id: `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}:${Date.now()}`,
          origin,
          destination,
          raw: res,
          savedAt: Date.now(),
        });
        setSearchMode(null);
        setQuickConfirmOpen(false);
        setSelectedId(null);
        setClusterIssues(null);
        setQuery('');
      } catch (e) {
        if (!ctrl.signal.aborted) toast((e as Error).message);
      } finally {
        if (routeCtrlRef.current === ctrl) setRouteLoading(false);
      }
    },
    [toast],
  );

  // 关闭面板或路线后，迟到的响应不能再次打开已取消的排查。
  const closeSearch = useCallback(() => {
    routeCtrlRef.current?.abort();
    setRouteLoading(false);
    setSearchMode(null);
  }, []);

  const clearRoute = useCallback(() => {
    closeSearch();
    setRouteSession(null);
  }, [closeSearch]);

  const handleQuickPassability = useCallback(
    async (issueId: string, status: 'passable' | 'blocked') => {
      const r = await submitPassability(issueId, status);
      if (!r) return;
      setIssues((prev) =>
        prev.map((it) =>
          it.id === issueId
            ? {
                ...it,
                passStatus: r.passStatus,
                passAt: r.passAt,
                passBy: r.passBy,
                passNearby: r.passNearby,
                passIsGuest: r.passIsGuest,
                passDistance: r.passDistance,
                passNote: r.passNote ?? '',
              }
            : it,
        ),
      );
      // 同步更新沿途排查路线：同时更新 obstacles 与 corridorCandidates，确保切换轮椅/视障模式不丢失最新现场确认
      const curRoute = routeSessionRef.current;
      if (curRoute) {
        const pool = curRoute.raw.corridorCandidates ?? curRoute.raw.obstacles;
        const hit = pool.find((o) => o.id === issueId);
        if (hit && r.passStatus === 'passable' && hit.reportCount > 1) {
          checkRoute(curRoute.origin, curRoute.destination, profileRef.current);
        } else if (hit) {
          const patchObs = (obs: (typeof pool)[number]) =>
            obs.id === issueId
              ? {
                  ...obs,
                  passStatus: r.passStatus,
                  passAt: r.passAt,
                  passBy: r.passBy,
                  passNearby: r.passNearby,
                  passIsGuest: r.passIsGuest,
                }
              : obs;
          setRouteSession((prev) =>
            prev
              ? {
                  ...prev,
                  savedAt: Date.now(),
                  raw: {
                    ...prev.raw,
                    obstacles: prev.raw.obstacles.map(patchObs),
                    corridorCandidates: prev.raw.corridorCandidates?.map(patchObs),
                  },
                }
              : null,
          );
        }
      }
      fetchActionable();
    },
    [submitPassability, fetchActionable, checkRoute, setIssues],
  );

  useEffect(() => {
    if (userGeo) {
      setCenter({ lat: userGeo.lat, lng: userGeo.lng });
    }
  }, [userGeo?.lat, userGeo?.lng]);

  useEffect(() => {
    if (center || userGeo || issues.length === 0) return;
    const first = issues[0];
    setCenter({ lat: first.lat, lng: first.lng });
    setZoom(13);
    if (first.city) setFocusLabel(first.city);
  }, [issues, userGeo, center]);

  useEffect(() => {
    if (!selectedId && !clusterIssues && !searchMode && !routeSession && !quickConfirmOpen) return;
    const dismissTop = () => {
      if (searchMode) closeSearch();
      else if (quickConfirmOpen) setQuickConfirmOpen(false);
      else if (selectedId) setSelectedId(null);
      else if (clusterIssues) setClusterIssues(null);
      else if (routeSession) clearRoute();
    };
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dismissTop();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      dismissTop();
    };
    window.addEventListener('shunlu:back', onBack);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('shunlu:back', onBack);
      window.removeEventListener('keydown', onKey);
    };
  }, [selectedId, clusterIssues, searchMode, routeSession, quickConfirmOpen, closeSearch, clearRoute]);

  const closeQuickConfirm = useCallback(() => setQuickConfirmOpen(false), []);

  const locateMe = useCallback(async () => {
    const g = await refreshGeo(false);
    if (g) {
      setCenter({ lat: g.lat, lng: g.lng });
      setZoom(15);
      setCameraSeq((n) => n + 1);
      setFocusLabel('');
    }
  }, [refreshGeo]);

  const locateOriginPoint = useCallback(async (): Promise<RoutePoint | null> => {
    const g = await refreshGeo(false);
    if (!g) return null;
    return { lat: g.lat, lng: g.lng, label: g.address || '我的位置' };
  }, [refreshGeo]);

  const jumpToIssue = useCallback(
    (item: Issue) => {
      setSearchMode(null);
      setQuickConfirmOpen(false);
      setClusterIssues(null);
      if (!config?.tmapKey) {
        nav(`/issue/${item.id}`);
        return;
      }
      setView('map');
      setCenter({ lat: item.lat, lng: item.lng });
      setZoom(16);
      setCameraSeq((n) => n + 1);
      setSelectedId(item.id);
      if (item.city) setFocusLabel(item.city);
    },
    [config?.tmapKey, nav],
  );

  const jumpToPlace = useCallback(
    (p: { title: string; city?: string; lat: number; lng: number }, nextZoom = 14) => {
      setSearchMode(null);
      setQuickConfirmOpen(false);
      setClusterIssues(null);
      setSelectedId(null);
      if (!config?.tmapKey) {
        setQuery(p.city || p.title);
        return;
      }
      setView('map');
      setCenter({ lat: p.lat, lng: p.lng });
      setZoom(nextZoom);
      setCameraSeq((n) => n + 1);
      setFocusLabel(p.city || p.title);
      setQuery('');
    },
    [config?.tmapKey],
  );

  // 根据当前出行方式零延迟重算路线摘要、语音播报与重点路障优先级
  const activeRouteReport = useMemo(
    () => (routeSession ? recomputeRouteForProfile(routeSession.raw, profile) : null),
    [routeSession, profile],
  );

  const mapRouteOverlay = useMemo<RouteMapOverlay | null>(() => {
    if (!routeSession || !activeRouteReport) return null;
    return {
      id: routeSession.id,
      polyline: activeRouteReport.polyline,
      origin: routeSession.origin,
      destination: routeSession.destination,
      obstacles: activeRouteReport.obstacles,
      rating: activeRouteReport.rating,
    };
  }, [routeSession, activeRouteReport]);

  // O(1) ID 索引表（js-index-maps）
  const issueById = useMemo(() => {
    const map = new Map<string, Issue>();
    for (const i of issues) map.set(i.id, i);
    return map;
  }, [issues]);

  const matchedIssues = kw ? issues : [];
  const matchedCities = useMemo(
    () => (kw ? dataCities.filter((c) => c.city.toLowerCase().includes(kw.toLowerCase())) : dataCities),
    [dataCities, kw],
  );

  const selected = selectedId ? issueById.get(selectedId) || null : null;

  useEffect(() => {
    setClusterIssues(null);
  }, [category, kw]);

  const handleSelectIssue = useCallback((id: string) => {
    // 路线可能包含首页当前页之外的点位，直接打开详情，避免点击无响应。
    if (!issueById.has(id)) {
      nav('/issue/' + id);
      return;
    }
    setSearchMode(null);
    setQuickConfirmOpen(false);
    setClusterIssues(null);
    setSelectedId(id);
  }, [issueById, nav]);

  const handleSelectCluster = useCallback((list: Issue[]) => {
    const rank: Record<Issue['status'], number> = { pending: 0, reported: 1, processing: 2, fixed: 3 };
    const sorted = [...list].sort((a, b) => rank[a.status] - rank[b.status] || b.severity - a.severity || b.createdAt - a.createdAt);
    setSearchMode(null);
    setQuickConfirmOpen(false);
    setSelectedId(null);
    setClusterIssues(sorted);
  }, []);

  const defaultOrigin = useMemo<RoutePoint | null>(
    () =>
      userGeo
        ? { lat: userGeo.lat, lng: userGeo.lng, label: userGeo.address || '我的位置' }
        : effectiveView === 'map' && center ? { ...center, label: '当前地图中心' } : null,
    [userGeo, center, effectiveView],
  );

  const me = useMemo(() => (userGeo ? { lat: userGeo.lat, lng: userGeo.lng } : null), [userGeo?.lat, userGeo?.lng]);
  const cityTag = focusLabel || userGeo?.city || '';
  const categories = config?.categories || [];

  const listView = (
    <IssueListView
      city={userGeo?.city}
      stats={stats}
      hasMap={hasMap}
      split={split}
      view={view}
      query={query}
      kw={kw}
      category={category}
      categories={categories}
      sortBy={sortBy}
      shown={issues}
      total={total}
      loading={loading}
      error={error}
      hasMore={hasMore}
      onLoadMore={loadMore}
      routeSession={
        !split && routeSession && activeRouteReport
          ? { id: routeSession.id, origin: routeSession.origin, destination: routeSession.destination, report: activeRouteReport }
          : null
      }
      profile={profile}
      onViewChange={setView}
      onQueryChange={setQuery}
      onCategoryChange={setCategory}
      onSortLatest={() => setSortBy('latest')}
      onSortNearest={async () => {
        if (userGeo) {
          setSortBy('nearest');
          return;
        }
        const g = await refreshGeo(false);
        if (g) {
          setCenter({ lat: g.lat, lng: g.lng });
          setZoom(15);
          setFocusLabel('');
          setSortBy('nearest');
        }
      }}
      onOpenRoutePlanner={() => setSearchMode('route')}
      onProfileChange={setProfile}
      onClearRoute={clearRoute}
      needConfirmCount={actionable?.counts.needConfirm ?? 0}
      processingCount={actionable?.counts.processing ?? stats?.processing ?? 0}
    />
  );

  if (effectiveView === 'map' && config) {
    const mapPane = (
      <div className="relative h-full w-full overflow-hidden">
        {/* 顶栏搜索与查顺路在 DOM 上先于地图画布，读屏用户打开首页即可直达「查顺路」与筛选 */}
        {!searchMode && !split && (
          <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 px-3.5 [--st-pad:0.5rem]">
            <MapTopBar
              cityTag={cityTag}
              stats={stats}
              kw={kw}
              visibleCount={issues.length}
              matchCount={total}
              view={view}
              category={category}
              categories={categories}
              routeActive={!!routeSession}
              onOpenSearch={() => {
                setQuickConfirmOpen(false);
                setSearchMode('search');
              }}
              onOpenRoute={() => {
                setQuickConfirmOpen(false);
                setSearchMode('route');
              }}
              onClearQuery={() => setQuery('')}
              onViewChange={setView}
              onCategoryChange={setCategory}
            />
          </div>
        )}

        <MapView
          className="h-full w-full"
          tmapKey={config.tmapKey}
          center={center ?? DEFAULT_CENTER}
          zoom={zoom}
          cameraSeq={cameraSeq}
          issues={issues}
          onViewportChange={setCenter}
          onFallbackToList={split ? undefined : () => setView('list')}
          route={mapRouteOverlay}
          me={me}
          onSelect={handleSelectIssue}
          onSelectCluster={handleSelectCluster}
        />

        {/* 顶部柔光渐隐遮罩：让状态栏时间/电量图标与浮层卡片在浅色底图上清晰利落 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-28 bg-gradient-to-b from-white/75 via-white/30 to-transparent" aria-hidden />

        {error && !searchMode && (
          <button onClick={loadMore} className="absolute inset-x-6 top-36 z-20 min-h-11 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-sm font-medium text-rose-700 shadow-sm">
            {error}，点此重试
          </button>
        )}

        {/* 搜索/查顺路浮层覆盖在底栏之上（z-40），避免手机弹起输入法时底栏顶上来挤压视野 */}
        {searchMode && (
          <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-950/30 backdrop-blur-[2px]" onClick={closeSearch}>
            <div
              className="safe-top mx-auto max-w-md px-3.5 [--st-pad:0.5rem]"
              onClick={(e) => e.stopPropagation()}
            >
              <MapSearchPanel
                initialMode={searchMode}
                query={query}
                onQueryChange={setQuery}
                userCity={userGeo?.city}
                defaultOrigin={defaultOrigin}
                initialOrigin={routeSession?.origin || null}
                initialDestination={routeSession?.destination || null}
                profile={profile}
                onProfileChange={setProfile}
                routeLoading={routeLoading}
                dataCities={dataCities}
                recentIssues={issues}
                matchedIssues={matchedIssues}
                issueLoading={loading}
                issueError={error}
                matchCount={total}
                matchedCities={matchedCities}
                onClose={closeSearch}
                onSelectIssue={jumpToIssue}
                onSelectPlace={jumpToPlace}
                onCheckRoute={checkRoute}
                onLocateOrigin={locateOriginPoint}
              />
            </div>
          </div>
        )}

        {!selected && !clusterIssues && !activeRouteReport && !quickConfirmOpen && (
          <MapLegendAndLocate
            onLocate={locateMe}
            needConfirmCount={actionable?.counts.needConfirm ?? 0}
            processingCount={actionable?.counts.processing ?? stats?.processing ?? 0}
            onOpenQuickConfirm={
              (actionable?.needConfirm.length ?? 0) > 0 ? () => setQuickConfirmOpen(true) : undefined
            }
          />
        )}

        {!selected && !clusterIssues && !activeRouteReport && quickConfirmOpen && (
          <QuickConfirmDrawer
            items={actionable?.needConfirm || []}
            counts={actionable?.counts || null}
            onQuickPassability={handleQuickPassability}
            onClose={closeQuickConfirm}
          />
        )}

        {!selected && !clusterIssues && routeSession && activeRouteReport && (
          <RouteCheckSheet
            key={routeSession.id}
            origin={routeSession.origin}
            destination={routeSession.destination}
            report={activeRouteReport}
            profile={profile}
            onProfileChange={setProfile}
            onFocusObstacle={(obs) => {
              setCenter({ lat: obs.lat, lng: obs.lng });
              setZoom(17);
              setCameraSeq((n) => n + 1);
              handleSelectIssue(obs.id);
            }}
            onEditRoute={() => setSearchMode('route')}
            onClose={clearRoute}
          />
        )}

        {!selected && clusterIssues && clusterIssues.length > 0 && (
          <ClusterSheet items={clusterIssues} onClose={() => setClusterIssues(null)} />
        )}

        {selected && (
          <IssuePreviewCard
            key={selected.id}
            issue={selected}
            onClose={() => setSelectedId(null)}
            onQuickPassability={handleQuickPassability}
          />
        )}
      </div>
    );
    if (!split) return mapPane;
    return (
      <div className="flex h-full">
        <aside className="h-full w-[420px] shrink-0 overflow-y-auto border-r border-slate-200" aria-label="附近路障列表">{listView}</aside>
        <div className="relative min-w-0 flex-1">{mapPane}</div>
      </div>
    );
  }

  return (
    <div className="relative min-h-full lg:mx-auto lg:max-w-5xl">
      {searchMode && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-950/35 p-3.5 pt-12 backdrop-blur-[1px]" onClick={closeSearch}>
          <div className="mx-auto max-w-md" onClick={(e) => e.stopPropagation()}>
            <MapSearchPanel
              initialMode={searchMode}
              query={query}
              onQueryChange={setQuery}
              userCity={userGeo?.city}
              defaultOrigin={defaultOrigin}
              initialOrigin={routeSession?.origin || null}
              initialDestination={routeSession?.destination || null}
              profile={profile}
              onProfileChange={setProfile}
              routeLoading={routeLoading}
              dataCities={dataCities}
              recentIssues={issues}
              matchedIssues={matchedIssues}
              issueLoading={loading}
              issueError={error}
              matchCount={total}
              matchedCities={matchedCities}
              onClose={closeSearch}
              onSelectIssue={jumpToIssue}
              onSelectPlace={jumpToPlace}
              onCheckRoute={checkRoute}
              onLocateOrigin={locateOriginPoint}
            />
          </div>
        </div>
      )}
      {listView}
    </div>
  );
}
