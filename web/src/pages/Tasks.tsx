import { ChevronRight, Flag, Footprints, Navigation, Wrench, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import TaskCard from '../components/tasks/TaskCard';
import { api, getPilotZone, type ActionableIssue, type ActionableResponse, type HandlerRole, type IssueStatus } from '../lib/api';
import { useApp } from '../lib/store';
import { useQuickPassability } from '../lib/useQuickPassability';

type TabFilter = '' | 'need_confirm' | 'awaiting_verify' | IssueStatus;

const VALID_TAB_FILTERS = new Set<TabFilter>(['', 'need_confirm', 'awaiting_verify', 'pending', 'reported', 'processing', 'fixed']);

const TABS: { id: TabFilter; label: string }[] = [
  { id: '', label: '全部' },
  { id: 'need_confirm', label: '急需回看' },
  { id: 'awaiting_verify', label: '待实测验收' },
  { id: 'pending', label: '待反映' },
  { id: 'reported', label: '已反映' },
  { id: 'processing', label: '处理中' },
  { id: 'fixed', label: '已整改' },
];

export default function Tasks() {
  const { userGeo, refreshGeo, ensureSession, toast } = useApp();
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
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [roleLabel, setRoleLabel] = useState<HandlerRole>('热心路人');
  const [claimNote, setClaimNote] = useState('');
  const [claimError, setClaimError] = useState('');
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
        if (onlyMyCity && userGeo.city) q.set('city', userGeo.city);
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

  useEffect(() => {
    setData(null);
    setClaimingId(null);
    setClaimNote('');
    setClaimError('');
    load();
    return () => loadCtrlRef.current?.abort();
  }, [load, revision]);

  async function quickPassability(item: ActionableIssue, status: 'passable' | 'blocked') {
    setBusyKey(`pass:${item.id}:${status}`);
    try {
      const r = await submitPassability(item.id, status);
      if (r) setRevision((v) => v + 1);
    } finally {
      setBusyKey('');
    }
  }

  async function submitQuickClaim(item: ActionableIssue) {
    setClaimError('');
    if (!(await ensureSession())) return;
    const isProgress = item.status === 'processing';
    if (isProgress && claimNote.trim().length < 4) {
      setClaimError('请填写至少 4 字的最新处理进展说明，或点选下方快捷进展');
      return;
    }
    setBusyKey(`claim:${item.id}`);
    try {
      const r = await api<{ message?: string }>(`/api/issues/${item.id}/handle`, {
        method: 'POST',
        json: {
          action: isProgress ? 'progress' : 'claim',
          roleLabel,
          note: claimNote.trim(),
        },
      });
      toast(r.message || (isProgress ? '已更新处理进展' : '已认领处理，状态已更新为「处理中」'));
      setClaimingId(null);
      setClaimNote('');
      setClaimError('');
      setRevision((v) => v + 1);
    } catch (e) {
      setClaimError((e as Error).message);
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
    <div className="min-h-full bg-surface pb-10">
      <header className="safe-top sticky top-0 z-20 border-b border-slate-200 bg-white/98 px-4 pb-2.5 backdrop-blur-sm [--st-pad:0.75rem]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-[18px] font-bold tracking-tight text-ink">
              <Wrench className="h-4 w-4 text-brand" />
              问题处理台
            </h1>
            <p className="mt-0.5 truncate text-[12px] text-slate-600">顺手确认路况 · 认领跟进整改</p>
          </div>
          <button
            type="button"
            onClick={toggleCityOrLocate}
            aria-pressed={onlyMyCity}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition ${
              onlyMyCity && userGeo?.city
                ? 'bg-brand text-white'
                : 'border border-brand/25 bg-brand-soft text-brand'
            }`}
          >
            <Navigation className="h-3.5 w-3.5" />
            {userGeo?.city ? (onlyMyCity ? `仅看${userGeo.city}` : '全国·近优先') : '定位排序'}
          </button>
        </div>

        {/* 单行合并筛选标签（带实时计数，替代重复的 4 格 KPI 与二级胶囊） */}
        <div className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-0.5" role="tablist" aria-label="按处理状态筛选">
          {TABS.map((t) => {
            const c = tabCount(t.id);
            const active = filter === t.id;
            return (
              <button
                key={t.id || 'all'}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectFilter(t.id)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[12.5px] font-semibold tabular-nums transition ${
                  active
                    ? 'border-brand bg-brand text-white'
                    : 'border-slate-200 bg-white text-slate-700 active:bg-slate-50'
                }`}
              >
                <span>{t.label}</span>
                {c !== null && (
                  <span className={active ? 'text-white/90' : 'text-slate-500'}>{c}</span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <div className="space-y-3 p-4">
        {/* 校园闭环试点筛选状态或快速入口 */}
        {activePilotZoneId ? (
          <div className="flex min-h-12 items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50/70 px-3.5 py-2 text-[12.5px]">
            <Flag className="h-4 w-4 shrink-0 text-emerald-700" />
            <span className="min-w-0 flex-1 truncate font-semibold text-emerald-950">
              当前仅看试点：{activePilotZone?.shortName || activePilotZoneId}
            </span>
            <button
              type="button"
              onClick={clearPilotFilter}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-[12px] font-semibold text-emerald-900"
            >
              <X className="h-3.5 w-3.5" />
              看全部区域
            </button>
          </div>
        ) : (
          <Link
            to="/pilot"
            className="flex min-h-12 items-center gap-2.5 rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5 text-[12.5px] transition active:bg-slate-50"
          >
            <Flag className="h-4 w-4 shrink-0 text-emerald-700" />
            <span className="min-w-0 flex-1 truncate font-semibold text-ink">校园闭环试点 · 吉林大学前卫南区</span>
            <span className="shrink-0 font-semibold text-emerald-800">五步追踪</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
        )}

        {/* 克制纸面提示条 */}
        <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[12.5px] leading-snug text-slate-700">
          <Footprints className="h-4 w-4 shrink-0 text-teal-700" />
          <p>路过现场免拍照确认能否通行；AI 照片初审通过的点位，欢迎轮椅/视障使用者前往「待实测验收」走通确认。</p>
        </div>

        {loading && !data && (
          <div className="space-y-3" aria-busy="true" aria-label="正在加载任务清单">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl border border-slate-200 bg-white p-3.5">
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
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <p className="text-[15px] font-semibold text-ink">
              {filter === 'need_confirm'
                ? '当前没有超期未回看的路障'
                : filter === 'awaiting_verify'
                  ? '当前没有等待实测验收的整改点位'
                  : '当前筛选下暂无问题记录'}
            </p>
            <p className="mt-1 text-[13px] text-slate-600">切换其他状态标签，或查看全国所有任务</p>
            <div className="mt-4 flex justify-center gap-2">
              {filter && (
                <button
                  type="button"
                  onClick={() => selectFilter('')}
                  className="min-h-11 rounded-xl bg-brand px-4 text-[13.5px] font-semibold text-white"
                >
                  查看全部任务
                </button>
              )}
              {activePilotZoneId && (
                <button
                  type="button"
                  onClick={clearPilotFilter}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-[13.5px] font-medium text-slate-700"
                >
                  取消试点筛选
                </button>
              )}
              {onlyMyCity && (
                <button
                  type="button"
                  onClick={() => setOnlyMyCity(false)}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-[13.5px] font-medium text-slate-700"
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
            isClaimOpen={claimingId === item.id}
            roleLabel={roleLabel}
            claimNote={claimNote}
            claimError={claimingId === item.id ? claimError : ''}
            onToggleClaim={() => {
              setClaimingId((prev) => (prev === item.id ? null : item.id));
              setClaimNote('');
              setClaimError('');
            }}
            onRoleChange={setRoleLabel}
            onClaimNoteChange={(note) => {
              setClaimNote(note);
              if (claimError) setClaimError('');
            }}
            onQuickPassability={(st) => quickPassability(item, st)}
            onSubmitClaim={() => submitQuickClaim(item)}
          />
        ))}
        {loadError && <p role="alert" className="text-center text-[13.5px] text-rose-700">{loadError}</p>}
        {(data?.nextOffset != null || loadError) && (
          <button
            type="button"
            disabled={loading}
            onClick={() => load(data?.nextOffset ?? 0)}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-[14px] font-semibold text-brand disabled:opacity-60"
          >
            {loading ? '加载中…' : loadError ? '重新加载' : '加载更多任务'}
          </button>
        )}
      </div>
    </div>
  );
}
