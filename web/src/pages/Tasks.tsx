import { Flag, Footprints, Navigation, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import TaskCard from '../components/tasks/TaskCard';
import { api, getPilotZone, type ActionableIssue, type ActionableResponse, type IssueStatus } from '../lib/api';
import { useApp } from '../lib/store';
import { useArrowNav } from '../lib/useArrowNav';
import { useQuickPassability } from '../lib/useQuickPassability';

type TabFilter = '' | 'need_confirm' | 'awaiting_verify' | IssueStatus;

const VALID_TAB_FILTERS = new Set<TabFilter>(['', 'need_confirm', 'awaiting_verify', 'pending', 'reported', 'processing', 'fixed']);

const TABS: { id: TabFilter; label: string }[] = [
  { id: '', label: '全部' },
  { id: 'need_confirm', label: '附近待看' },
  { id: 'awaiting_verify', label: '待走通' },
  { id: 'pending', label: '待反映' },
  { id: 'reported', label: '已反映' },
  { id: 'processing', label: '处理中' },
  { id: 'fixed', label: '已修好' },
];
const TAB_IDS = TABS.map((t) => t.id);

export default function Tasks() {
  const { userGeo, refreshGeo } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlStatus = (searchParams.get('status') || '') as TabFilter;
  const initialFilter: TabFilter = VALID_TAB_FILTERS.has(urlStatus) ? urlStatus : '';
  const activePilotZoneId = searchParams.get('pilotZone') || '';
  const activePilotZone = getPilotZone(activePilotZoneId);
  const submitPassability = useQuickPassability();
  const [filter, setFilter] = useState<TabFilter>(initialFilter);
  const [onlyMyCity, setOnlyMyCity] = useState(false);

  useEffect(() => {
    const next = (searchParams.get('status') || '') as TabFilter;
    if (VALID_TAB_FILTERS.has(next)) setFilter(next);
  }, [searchParams]);

  function selectFilter(next: TabFilter) {
    setFilter(next);
    const p = new URLSearchParams(searchParams);
    if (next) p.set('status', next);
    else p.delete('status');
    setSearchParams(p, { replace: true });
  }

  const { getItemProps: getTabProps } = useArrowNav(TAB_IDS, filter, selectFilter);

  function clearPilotFilter() {
    const p = new URLSearchParams(searchParams);
    p.delete('pilotZone');
    setSearchParams(p, { replace: true });
  }
  const [data, setData] = useState<ActionableResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busyKey, setBusyKey] = useState('');
  const loadCtrlRef = useRef<AbortController | null>(null);

  const load = useCallback(
    (offset = 0) => {
      loadCtrlRef.current?.abort();
      const ctrl = new AbortController();
      loadCtrlRef.current = ctrl;
      const q = new URLSearchParams();
      if (userGeo) {
        q.set('lat', String(userGeo.lat));
        q.set('lng', String(userGeo.lng));
        if (onlyMyCity && userGeo.city && !activePilotZoneId) q.set('city', userGeo.city);
      }
      if (activePilotZoneId) q.set('pilotZone', activePilotZoneId);
      if (filter) q.set('status', filter);
      q.set('limit', '60');
      if (offset) q.set('offset', String(offset));
      setLoadError('');
      setLoading(true);
      api<ActionableResponse>(`/api/issues/actionable?${q}`, { signal: ctrl.signal })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setData((prev) => {
            if (!offset || !prev) return res;
            const seen = new Map(prev.items.map((i) => [i.id, i]));
            for (const item of res.items) seen.set(item.id, item);
            return { ...res, items: [...seen.values()] };
          });
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setLoadError(e.message || '加载失败，请重试');
        })
        .finally(() => {
          if (loadCtrlRef.current === ctrl) setLoading(false);
        });
    },
    [userGeo?.lat, userGeo?.lng, userGeo?.city, onlyMyCity, activePilotZoneId, filter],
  );

  const queryScopeKey = `${onlyMyCity ? userGeo?.city || '' : ''}|${activePilotZoneId}|${filter}`;
  const prevScopeKeyRef = useRef(queryScopeKey);

  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== queryScopeKey;
    prevScopeKeyRef.current = queryScopeKey;
    // 仅在切换筛选标签/城市/试点范围时清空旧列表，避免点选「现在可以走了」或认领后闪烁白屏并破坏滚动位置与焦点
    if (scopeChanged) {
      setData(null);
    }
    load();
    return () => loadCtrlRef.current?.abort();
  }, [load, revision, queryScopeKey]);

  async function quickPassability(item: ActionableIssue, status: 'passable' | 'blocked') {
    setBusyKey(`pass:${item.id}:${status}`);
    try {
      const r = await submitPassability(item.id, status);
      if (r) setRevision((v) => v + 1);
    } finally {
      setBusyKey('');
    }
  }

  async function toggleCityOrLocate() {
    if (!userGeo) {
      const g = await refreshGeo(false);
      if (g?.city) setOnlyMyCity(true);
      return;
    }
    if (userGeo.city) setOnlyMyCity((v) => !v);
    else await refreshGeo(false);
  }

  const counts = data?.counts;
  const tabCount = (id: TabFilter): number | null => {
    if (!counts) return null;
    if (id === '') return counts.pending + counts.reported + counts.processing + counts.fixed;
    if (id === 'need_confirm') return counts.needConfirm;
    if (id === 'awaiting_verify') return counts.awaitingVerify ?? 0;
    return counts[id];
  };

  return (
    <div className="min-h-full bg-surface pb-11">
      <header className="safe-top sticky top-0 z-20 border-b border-[#e2e8f2] bg-white/98 px-4 pb-3 backdrop-blur-sm [--st-pad:0.75rem]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-ink">处理台</h1>
            <p className="mt-0.5 truncate text-xs text-muted">顺手确认路况 · 跟进整改闭环</p>
          </div>
          {!activePilotZoneId && (
            <button
              type="button"
              onClick={toggleCityOrLocate}
              aria-pressed={onlyMyCity}
              className="inline-flex min-h-11 shrink-0 items-center justify-end"
            >
              <span
                className={`inline-flex h-[34px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition ${
                  onlyMyCity && userGeo?.city
                    ? 'border-brand bg-brand text-white'
                    : 'border-[#c6d8fa] bg-brand-soft text-brand-dark'
                }`}
              >
                <Navigation className="h-3.5 w-3.5" />
                {userGeo?.city ? (onlyMyCity ? `仅看${userGeo.city}` : '全国·近优先') : '定位排序'}
              </span>
            </button>
          )}
        </div>

        {/* 单行合并筛选标签（带实时计数） */}
        <div className="no-scrollbar -mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-0.5" role="tablist" aria-label="按处理状态筛选">
          {TABS.map((t, idx) => {
            const c = tabCount(t.id);
            const active = filter === t.id;
            return (
              <button
                key={t.id || 'all'}
                type="button"
                role="tab"
                aria-selected={active}
                {...getTabProps(t.id, idx)}
                onClick={() => selectFilter(t.id)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-semibold tabular-nums transition ${
                  active
                    ? 'border-brand bg-brand text-white shadow-[0_2px_6px_rgba(31,95,214,0.22)]'
                    : 'border-[#e2e8f2] bg-[#f8fafe] text-ink active:bg-slate-100'
                }`}
              >
                <span>{t.label}</span>
                {c !== null && (
                  <span className={active ? 'text-[#dce8fc]' : 'text-muted'}>{c}</span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <div className="space-y-3 p-4">
        {/* 仅在试点过滤态展示试点条，避免 5 处重复挂试点入口 */}
        {activePilotZoneId && (
          <div className="flex min-h-12 items-center gap-2 rounded-2xl border border-[#bce7d0] bg-[#e0f5ea]/75 px-3.5 py-2 text-sm">
            <Flag className="h-4 w-4 shrink-0 text-[#0b5d3b]" />
            <span className="min-w-0 flex-1 truncate font-semibold text-[#0b5d3b]">
              当前仅看试点：{activePilotZone?.shortName || activePilotZoneId}
            </span>
            <button
              type="button"
              onClick={clearPilotFilter}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-[#bce7d0] bg-white px-2.5 text-xs font-semibold text-[#0b5d3b]"
            >
              <X className="h-3.5 w-3.5" />
              看全部区域
            </button>
          </div>
        )}

        {/* 单行轻量提示条 */}
        <div className="card-3a flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs leading-snug text-muted">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-[#e0f5ea] text-[#0b5d3b]" aria-hidden="true">
            <Footprints className="h-4 w-4" />
          </span>
          <p>路过可 1 秒提醒挡道；已修好点位欢迎现场走一遍确认。</p>
        </div>

        {loading && !data && (
          <div className="space-y-3" aria-busy="true" aria-label="正在加载任务清单">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl bg-white p-3.5">
                <div className="flex gap-3">
                  <div className="h-20 w-20 shrink-0 rounded-xl bg-slate-100" />
                  <div className="flex-1 space-y-2 py-1">
                    <div className="h-4 w-28 rounded bg-slate-100" />
                    <div className="h-4 w-4/5 rounded bg-slate-100" />
                    <div className="h-3.5 w-3/5 rounded bg-slate-100" />
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="h-11 rounded-xl bg-slate-100" />
                  <div className="h-11 rounded-xl bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        )}

        {data && data.items.length === 0 && (
          <div className="rounded-2xl bg-white p-8 text-center">
            <p className="text-base font-semibold text-ink">
              {filter === 'need_confirm'
                ? '附近暂时没有需要去看看的点位'
                : filter === 'awaiting_verify'
                  ? '暂时没有还没人走过的点位'
                  : '当前筛选下暂无问题记录'}
            </p>
            <p className="mt-1 text-sm text-slate-600">切换其他状态标签，或查看全国所有任务</p>
            <div className="mt-4 flex justify-center gap-2">
              {filter && (
                <button
                  type="button"
                  onClick={() => selectFilter('')}
                  className="min-h-11 rounded-xl bg-brand px-4 text-sm font-semibold text-white"
                >
                  查看全部任务
                </button>
              )}
              {activePilotZoneId && (
                <button
                  type="button"
                  onClick={clearPilotFilter}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
                >
                  取消试点筛选
                </button>
              )}
              {onlyMyCity && (
                <button
                  type="button"
                  onClick={() => setOnlyMyCity(false)}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
                >
                  切换查看全国
                </button>
              )}
            </div>
          </div>
        )}

        {data?.items.map((item) => (
          <TaskCard
            key={item.id}
            item={item}
            busyKey={busyKey}
            onQuickPassability={(st) => quickPassability(item, st)}
          />
        ))}
        {loadError && <p role="alert" className="text-center text-sm text-rose-700">{loadError}</p>}
        {(data?.nextOffset != null || loadError) && (
          <button
            type="button"
            disabled={loading}
            onClick={() => load(data?.nextOffset ?? 0)}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base font-semibold text-brand disabled:opacity-60"
          >
            {loading ? '加载中…' : loadError ? '重新加载' : '加载更多任务'}
          </button>
        )}
      </div>
    </div>
  );
}
