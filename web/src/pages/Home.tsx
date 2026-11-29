import { Camera, ChevronRight, List, Loader2, LocateFixed, Map as MapIcon, MapPin, Navigation, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import CategoryIcon from '../components/CategoryIcon';
import IssueCard, { StatusBadge } from '../components/IssueCard';
import MapView from '../components/MapView';
import { api, assetUrl, STATUS_COLOR, STATUS_TEXT, type Issue } from '../lib/api';
import { DEFAULT_CENTER, distanceMeters } from '../lib/geo';
import { useApp } from '../lib/store';

type Stats = { issues: number; fixed: number; confirmations: number; cities: number; users: number };
type PlaceItem = { title: string; address: string; city: string; district: string; lat: number; lng: number };

function matchesQuery(i: Issue, kw: string) {
  const q = kw.trim().toLowerCase();
  if (!q) return true;
  return (
    i.title.toLowerCase().includes(q) ||
    i.description.toLowerCase().includes(q) ||
    i.address.toLowerCase().includes(q) ||
    i.city.toLowerCase().includes(q) ||
    i.district.toLowerCase().includes(q) ||
    i.category.toLowerCase().includes(q) ||
    i.nickname.toLowerCase().includes(q)
  );
}

export default function Home() {
  const { config, userGeo, refreshGeo, toast } = useApp();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [category, setCategory] = useState('');
  const [sortBy, setSortBy] = useState<'latest' | 'nearest'>('latest');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [places, setPlaces] = useState<PlaceItem[]>([]);
  const [placeLoading, setPlaceLoading] = useState(false);
  const [focusLabel, setFocusLabel] = useState('');
  const [zoom, setZoom] = useState(15);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const autoCenteredRef = useRef(false);
  const [center, setCenter] = useState(() => {
    if (userGeo) return { lat: userGeo.lat, lng: userGeo.lng };
    const s = sessionStorage.getItem('shunlu.center');
    return s ? (JSON.parse(s) as { lat: number; lng: number }) : DEFAULT_CENTER;
  });

  useEffect(() => {
    api<Issue[]>('/api/issues').then(setIssues).catch((e) => toast(e.message));
    api<Stats>('/api/stats').then(setStats).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (userGeo) {
      autoCenteredRef.current = true;
      setCenter({ lat: userGeo.lat, lng: userGeo.lng });
    }
  }, [userGeo?.lat, userGeo?.lng]);

  // 未授权浏览器定位且无历史视口时，默认聚焦到最新有数据的活跃点位，避免落在空白区域
  useEffect(() => {
    if (autoCenteredRef.current || userGeo || sessionStorage.getItem('shunlu.center') || issues.length === 0) return;
    autoCenteredRef.current = true;
    const first = issues[0];
    setCenter({ lat: first.lat, lng: first.lng });
    setZoom(13);
    if (first.city) setFocusLabel(first.city);
  }, [issues, userGeo]);

  useEffect(() => {
    if (!selectedId && !searchOpen) return;
    const onBack = (e: Event) => {
      e.preventDefault();
      if (searchOpen) setSearchOpen(false);
      else setSelectedId(null);
    };
    window.addEventListener('shunlu:back', onBack);
    return () => window.removeEventListener('shunlu:back', onBack);
  }, [selectedId, searchOpen]);

  useEffect(() => {
    if (searchOpen) window.setTimeout(() => searchInputRef.current?.focus(), 60);
  }, [searchOpen]);

  useEffect(() => {
    const kw = query.trim();
    if (!searchOpen || !kw) {
      setPlaces([]);
      setPlaceLoading(false);
      return;
    }
    let cancelled = false;
    setPlaceLoading(true);
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({ q: kw });
      if (userGeo?.city) qs.set('region', userGeo.city);
      api<{ items: PlaceItem[] }>(`/api/place-search?${qs}`)
        .then((r) => !cancelled && setPlaces(r.items || []))
        .catch(() => !cancelled && setPlaces([]))
        .finally(() => !cancelled && setPlaceLoading(false));
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query, searchOpen, userGeo?.city]);

  async function locateMe() {
    const g = await refreshGeo(false);
    if (g) {
      setCenter({ lat: g.lat, lng: g.lng });
      setZoom(15);
      setFocusLabel('');
    }
  }

  function jumpToIssue(item: Issue) {
    setCenter({ lat: item.lat, lng: item.lng });
    setZoom(16);
    setSelectedId(item.id);
    if (item.city) setFocusLabel(item.city);
    setSearchOpen(false);
  }

  function jumpToPlace(p: { title: string; city?: string; lat: number; lng: number }, nextZoom = 14) {
    setCenter({ lat: p.lat, lng: p.lng });
    setZoom(nextZoom);
    setSelectedId(null);
    setFocusLabel(p.city || p.title);
    setQuery('');
    setSearchOpen(false);
  }

  const dataCities = useMemo(() => {
    const map = new Map<string, { city: string; count: number; lat: number; lng: number }>();
    for (const i of issues) {
      if (!i.city) continue;
      const cur = map.get(i.city);
      if (cur) cur.count++;
      else map.set(i.city, { city: i.city, count: 1, lat: i.lat, lng: i.lng });
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [issues]);

  const kw = query.trim();
  const matchedIssues = useMemo(() => (kw ? issues.filter((i) => matchesQuery(i, kw)) : []), [issues, kw]);
  const matchedCities = useMemo(
    () => (kw ? dataCities.filter((c) => c.city.toLowerCase().includes(kw.toLowerCase())) : dataCities),
    [dataCities, kw],
  );

  const shown = useMemo(() => {
    const byCat = category ? issues.filter((i) => i.category === category) : issues;
    const filtered = kw ? byCat.filter((i) => matchesQuery(i, kw)) : byCat;
    if (sortBy === 'nearest' && userGeo) {
      return [...filtered].sort((a, b) => distanceMeters(userGeo, a) - distanceMeters(userGeo, b));
    }
    return filtered;
  }, [issues, category, kw, sortBy, userGeo]);

  const selected = useMemo(() => issues.find((i) => i.id === selectedId) || null, [issues, selectedId]);
  const hasMap = !!config?.tmapKey;
  const effectiveView = hasMap ? view : 'list';
  const me = userGeo ? { lat: userGeo.lat, lng: userGeo.lng } : null;
  const cityTag = focusLabel || userGeo?.city || '';

  if (effectiveView === 'map' && config) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        <MapView
          className="h-full w-full"
          tmapKey={config.tmapKey}
          center={center}
          zoom={zoom}
          issues={shown}
          me={me}
          onSelect={(id) => {
            setSearchOpen(false);
            setSelectedId(id);
          }}
        />

        {/* 搜索面板背景点击关闭遮罩 */}
        {searchOpen && <div className="absolute inset-0 z-10 bg-slate-950/20 backdrop-blur-[1px]" onClick={() => setSearchOpen(false)} />}

        {/* 悬浮顶栏与筛选胶囊 */}
        <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 px-3.5 [--st-pad:0.625rem]">
          {searchOpen ? (
            <div className="pointer-events-auto overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,23,42,0.16)] ring-1 ring-slate-900/5">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2.5">
                <Search className="h-4 w-4 shrink-0 text-brand" />
                <input
                  ref={searchInputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSearchOpen(false);
                    if (e.key === 'Enter' && kw) {
                      if (matchedIssues.length > 0) jumpToIssue(matchedIssues[0]);
                      else if (matchedCities.length > 0) jumpToPlace({ title: matchedCities[0].city, city: matchedCities[0].city, lat: matchedCities[0].lat, lng: matchedCities[0].lng }, 13);
                      else if (places.length > 0) jumpToPlace(places[0], 14);
                    }
                  }}
                  placeholder="搜索地点、城市或路障关键词…"
                  className="min-w-0 flex-1 bg-transparent text-[14px] text-slate-900 outline-none placeholder:text-slate-400"
                  aria-label="搜索地点、城市或路障"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-500"
                    aria-label="清空搜索"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="shrink-0 px-1 text-[13px] font-medium text-slate-500 active:text-slate-800"
                >
                  取消
                </button>
              </div>

              <div className="max-h-[55vh] overflow-y-auto p-3">
                {!kw ? (
                  <div className="space-y-3">
                    {dataCities.length > 0 && (
                      <div>
                        <p className="mb-2 text-[11px] font-semibold text-slate-400">已有记录的城市</p>
                        <div className="flex flex-wrap gap-1.5">
                          {dataCities.map((c) => (
                            <button
                              key={c.city}
                              type="button"
                              onClick={() => jumpToPlace({ title: c.city, city: c.city, lat: c.lat, lng: c.lng }, 13)}
                              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 text-[12px] font-medium text-slate-700 active:bg-brand-soft active:text-brand"
                            >
                              <MapPin className="h-3 w-3 text-brand" />
                              {c.city}
                              <span className="text-[11px] text-slate-400">{c.count}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {issues.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold text-slate-400">最新路障记录</p>
                        <ul className="divide-y divide-slate-100">
                          {issues.slice(0, 4).map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => jumpToIssue(item)}
                                className="flex w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                              >
                                <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[item.status] }} />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13px] font-medium text-slate-800">{item.title}</p>
                                  <p className="truncate text-[11px] text-slate-400">{item.address || item.city}</p>
                                </div>
                                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {matchedIssues.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold text-slate-400">相关路障（{matchedIssues.length}）</p>
                        <ul className="divide-y divide-slate-100">
                          {matchedIssues.slice(0, 6).map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => jumpToIssue(item)}
                                className="flex w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                              >
                                <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[item.status] }} />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13px] font-semibold text-slate-900">{item.title}</p>
                                  <p className="truncate text-[11px] text-slate-500">
                                    {item.category} · {item.address || item.city}
                                  </p>
                                </div>
                                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(matchedCities.length > 0 || places.length > 0 || placeLoading) && (
                      <div>
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                          地点与城市
                          {placeLoading && <Loader2 className="h-3 w-3 animate-spin text-brand" />}
                        </p>
                        <ul className="divide-y divide-slate-100">
                          {matchedCities.map((c) => (
                            <li key={`city:${c.city}`}>
                              <button
                                type="button"
                                onClick={() => jumpToPlace({ title: c.city, city: c.city, lat: c.lat, lng: c.lng }, 13)}
                                className="flex w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                              >
                                <Navigation className="h-4 w-4 shrink-0 text-brand" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13px] font-semibold text-slate-900">{c.city}</p>
                                  <p className="text-[11px] text-slate-500">已有 {c.count} 处无障碍记录</p>
                                </div>
                              </button>
                            </li>
                          ))}
                          {places.map((p, idx) => (
                            <li key={`place:${idx}:${p.title}`}>
                              <button
                                type="button"
                                onClick={() => jumpToPlace(p, 15)}
                                className="flex w-full items-center gap-2.5 py-2 text-left active:bg-slate-50"
                              >
                                <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13px] font-medium text-slate-800">{p.title}</p>
                                  <p className="truncate text-[11px] text-slate-400">{p.address || `${p.city}${p.district}`}</p>
                                </div>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {!placeLoading && matchedIssues.length === 0 && matchedCities.length === 0 && places.length === 0 && (
                      <p className="py-6 text-center text-[13px] text-slate-400">未找到相关路障或地点，换个关键词试试</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="pointer-events-auto flex items-center gap-2 rounded-2xl bg-white/92 px-3 py-2 shadow-[0_6px_24px_rgba(15,23,42,0.1)] ring-1 ring-slate-900/5 backdrop-blur-md">
                <img src="/logo.svg" width={28} height={28} alt="" className="rounded-lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[15px] font-bold tracking-tight text-slate-900">顺路</span>
                    {cityTag && (
                      <button
                        type="button"
                        onClick={() => setSearchOpen(true)}
                        className="max-w-[96px] truncate rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand"
                      >
                        {cityTag}
                      </button>
                    )}
                  </div>
                  {stats && (
                    <p className="truncate text-[11px] text-slate-500">
                      {stats.issues} 处记录 · {stats.fixed} 处已整改
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl transition active:scale-95 ${
                    kw ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-600'
                  }`}
                  aria-label="搜索地点或路障"
                  title="搜索地点或路障"
                >
                  <Search className="h-4 w-4" />
                </button>
                <div className="relative grid shrink-0 grid-cols-2 rounded-xl bg-slate-100 p-0.5 text-[12px]" role="tablist" aria-label="视图切换">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
                    style={{ transform: view === 'map' ? 'translateX(0%)' : 'translateX(100%)' }}
                  />
                  <button
                    role="tab"
                    aria-selected={view === 'map'}
                    onClick={() => setView('map')}
                    className={`relative z-10 flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-200 ${view === 'map' ? 'text-brand' : 'text-slate-500'}`}
                  >
                    <MapIcon className="h-3.5 w-3.5" />
                    地图
                  </button>
                  <button
                    role="tab"
                    aria-selected={view === 'list'}
                    onClick={() => setView('list')}
                    className={`relative z-10 flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-200 ${view === 'list' ? 'text-brand' : 'text-slate-500'}`}
                  >
                    <List className="h-3.5 w-3.5" />
                    列表
                  </button>
                </div>
              </div>

              <div className="no-scrollbar pointer-events-auto mt-2 flex gap-1.5 overflow-x-auto pb-1" aria-label="按类型筛选">
                {kw && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-slate-900/85 px-3 py-1.5 text-[12px] font-medium text-white shadow-sm backdrop-blur-md"
                  >
                    <Search className="h-3 w-3" />
                    {kw}
                    <X className="h-3 w-3" />
                  </button>
                )}
                <Chip active={!category} onClick={() => setCategory('')} floating>
                  全部
                </Chip>
                {(config.categories || []).map((c) => (
                  <Chip key={c} active={category === c} onClick={() => setCategory(c)} floating>
                    <CategoryIcon category={c} className="h-3.5 w-3.5" />
                    {c}
                  </Chip>
                ))}
              </div>
            </>
          )}
        </div>

        {/* 底部定位按钮与图例（未选中点位时显示，避开底部地图版权与审图号） */}
        {!selected && (
          <>
            <div
              className="absolute bottom-8 left-3.5 z-10 flex items-center gap-3 rounded-full bg-white/92 px-3 py-1.5 text-[11px] font-medium text-slate-600 shadow-md ring-1 ring-slate-900/5 backdrop-blur-md"
              aria-label="状态图例"
            >
              {Object.entries(STATUS_TEXT).map(([k, t]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <i className="inline-block h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[k as Issue['status']] }} />
                  {t}
                </span>
              ))}
            </div>
            <button
              onClick={locateMe}
              className="absolute bottom-8 right-3.5 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/95 text-slate-700 shadow-md ring-1 ring-slate-900/5 backdrop-blur-md transition active:scale-95"
              aria-label="定位到当前位置"
            >
              <LocateFixed className="h-5 w-5" />
            </button>
          </>
        )}

        {/* 选中地图点位后的底部预览卡片 */}
        {selected && (
          <div className="sheet-up absolute inset-x-3.5 bottom-4 z-20 rounded-2xl bg-white p-3 shadow-xl ring-1 ring-slate-900/5">
            <button
              onClick={() => setSelectedId(null)}
              className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full bg-slate-100 text-slate-500"
              aria-label="关闭预览"
            >
              <X className="h-4 w-4" />
            </button>
            <Link to={`/issue/${selected.id}`} className="flex gap-3 pr-7">
              <img src={assetUrl(selected.photo)} alt={selected.title} className="h-20 w-20 shrink-0 rounded-xl bg-slate-100 object-cover" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <StatusBadge status={selected.status} />
                  <span className="truncate text-[11px] text-slate-500">{selected.category}</span>
                </div>
                <h3 className="mt-1 truncate text-[15px] font-semibold text-slate-900">{selected.title}</h3>
                <p className="mt-0.5 flex items-center gap-1 truncate text-[12px] text-slate-500">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate">{selected.address || `${selected.lat.toFixed(5)}, ${selected.lng.toFixed(5)}`}</span>
                </p>
                <span className="mt-1 inline-flex items-center text-[12px] font-medium text-brand">
                  查看详情与反映文本
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-surface">
      <header className="safe-top sticky top-0 z-10 border-b border-slate-200/70 bg-white/95 px-4 pb-2.5 backdrop-blur-md [--st-pad:0.75rem]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" width={30} height={30} alt="" className="rounded-lg" />
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-[17px] font-bold tracking-tight text-slate-900">顺路</h1>
                {userGeo?.city && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">{userGeo.city}</span>}
              </div>
              {stats && (
                <p className="text-[11px] text-slate-500">
                  {stats.issues} 处记录 · {stats.fixed} 处已整改
                </p>
              )}
            </div>
          </div>
          {hasMap && (
            <div className="relative grid grid-cols-2 rounded-xl bg-slate-100 p-0.5 text-[12px]" role="tablist">
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
                style={{ transform: view === 'map' ? 'translateX(0%)' : 'translateX(100%)' }}
              />
              <button
                role="tab"
                aria-selected={view === 'map'}
                onClick={() => setView('map')}
                className={`relative z-10 flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-200 ${view === 'map' ? 'text-brand' : 'text-slate-500'}`}
              >
                <MapIcon className="h-3.5 w-3.5" />
                地图
              </button>
              <button
                role="tab"
                aria-selected={view === 'list'}
                onClick={() => setView('list')}
                className={`relative z-10 flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-200 ${view === 'list' ? 'text-brand' : 'text-slate-500'}`}
              >
                <List className="h-3.5 w-3.5" />
                列表
              </button>
            </div>
          )}
        </div>
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索路障标题、地址、城市或分类…"
            className="w-full rounded-xl border border-slate-200/90 bg-slate-50 py-2 pl-9 pr-8 text-[13.5px] text-slate-900 outline-none transition focus:border-brand focus:bg-white"
            aria-label="搜索路障"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full bg-slate-200 text-slate-500"
              aria-label="清空搜索"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="no-scrollbar -mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-0.5" aria-label="按类型筛选">
          <Chip active={!category} onClick={() => setCategory('')}>
            全部
          </Chip>
          {(config?.categories || []).map((c) => (
            <Chip key={c} active={category === c} onClick={() => setCategory(c)}>
              <CategoryIcon category={c} className="h-3.5 w-3.5" />
              {c}
            </Chip>
          ))}
        </div>
      </header>

      <div className="flex-1 space-y-2.5 p-4">
        {shown.length > 0 && (
          <div className="flex items-center justify-between px-0.5 text-[12px]">
            <span className="text-slate-500">共 {shown.length} 处记录</span>
            <div className="inline-flex rounded-full bg-slate-200/70 p-0.5 font-medium">
              <button
                onClick={() => setSortBy('latest')}
                className={`rounded-full px-2.5 py-1 transition ${sortBy === 'latest' ? 'bg-white text-brand shadow-2xs' : 'text-slate-500'}`}
              >
                最新发布
              </button>
              <button
                onClick={async () => {
                  if (!userGeo) await locateMe();
                  setSortBy('nearest');
                }}
                className={`rounded-full px-2.5 py-1 transition ${sortBy === 'nearest' ? 'bg-white text-brand shadow-2xs' : 'text-slate-500'}`}
              >
                离我最近
              </button>
            </div>
          </div>
        )}
        {shown.length === 0 && (
          <div className="flex flex-col items-center py-20 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-soft text-brand">
              {kw ? <Search className="h-7 w-7" /> : <MapPin className="h-7 w-7" />}
            </div>
            <p className="mt-4 text-[16px] font-semibold text-slate-800">{kw ? `没有找到包含「${kw}」的路障记录` : '附近还没有路障记录'}</p>
            <p className="mt-1 text-[13px] text-slate-500">{kw ? '试试其他城市、路名或分类关键词' : '路过盲道被占或坡道破损时，顺手拍一张'}</p>
            {kw ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-[14px] font-semibold text-slate-700"
              >
                清空搜索条件
              </button>
            ) : (
              <Link to="/capture" className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-brand px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm shadow-brand/25">
                <Camera className="h-4 w-4" />
                拍下第一条
              </Link>
            )}
          </div>
        )}
        {shown.map((i) => (
          <IssueCard key={i.id} issue={i} />
        ))}
      </div>
    </div>
  );
}

function Chip({ active, onClick, floating, children }: { active: boolean; onClick: () => void; floating?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium transition-all duration-200 active:scale-95 ${
        active
          ? 'bg-brand text-white shadow-sm'
          : floating
            ? 'bg-white/92 text-slate-700 shadow-sm ring-1 ring-slate-900/5 backdrop-blur-md'
            : 'border border-slate-200 bg-white text-slate-600'
      }`}
    >
      {children}
    </button>
  );
}
