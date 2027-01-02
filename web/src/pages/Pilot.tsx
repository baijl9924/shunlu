import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Footprints,
  MapPin,
  ReceiptText,
  RotateCcw,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';
import { StatusBadge, UserVerifiedBadge } from '../components/IssueCard';
import {
  api,
  assetUrl,
  DEFAULT_PILOT_ZONE,
  formatFreshnessLine,
  isWalkthroughCurrentlyValid,
  timeAgo,
  verifierProfileLabel,
  type Issue,
  type PilotOverview,
} from '../lib/api';
import { useArrowNav } from '../lib/useArrowNav';

type PilotFilter = 'all' | 'verified' | 'awaiting' | 'active';
const PILOT_FILTERS: readonly PilotFilter[] = ['all', 'verified', 'awaiting', 'active'];

function closedLoopStage(item: Issue): number {
  if (isWalkthroughCurrentlyValid(item)) return 5;
  if (item.status === 'fixed') return 4;
  if (item.status === 'processing' || item.handlerName || item.handlerOrg) return 3;
  if (item.status === 'reported' || item.reportedAt || item.reportTicketNo) return 2;
  return 1;
}

const MINI_NODES = [
  { step: 1, label: '发现' },
  { step: 2, label: '反映' },
  { step: 3, label: '处理中' },
  { step: 4, label: '照片清理' },
  { step: 5, label: '有人走通' },
] as const;

export default function Pilot() {
  const nav = useNavigate();
  const [data, setData] = useState<PilotOverview | null>(null);
  const [filter, setFilter] = useState<PilotFilter>('all');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const ctrlRef = useRef<AbortController | null>(null);
  const { getItemProps: getFilterTabProps } = useArrowNav(PILOT_FILTERS, filter, setFilter);

  const load = useCallback(() => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setLoading(true);
    setError('');
    api<PilotOverview>(`/api/pilots/${DEFAULT_PILOT_ZONE.id}`, { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) setData(res);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError((e as Error).message || '加载试点数据失败');
      })
      .finally(() => {
        if (ctrlRef.current === ctrl) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => ctrlRef.current?.abort();
  }, [load]);

  const filteredItems = useMemo(() => {
    const list = data?.items || [];
    if (filter === 'verified') return list.filter((i) => isWalkthroughCurrentlyValid(i));
    if (filter === 'awaiting') return list.filter((i) => i.status === 'fixed' && !isWalkthroughCurrentlyValid(i));
    if (filter === 'active') return list.filter((i) => i.status !== 'fixed');
    return list;
  }, [data?.items, filter]);

  const zone = data?.zone || DEFAULT_PILOT_ZONE;
  const funnel = data?.funnel;
  const maxStage = Math.max(1, funnel?.discovered || 1);

  const funnelRows = funnel
    ? [
        { label: '1. 发现并记录', count: funnel.discovered, color: 'bg-red-600' },
        { label: '2. 已反映提交', count: funnel.reported, color: 'bg-amber-700' },
        { label: '3. 单位受理中', count: funnel.processing, color: 'bg-brand' },
        { label: '4. 看照片已清理', count: funnel.photoFixed, color: 'bg-slate-600' },
        { label: '5. 有人走通确认', count: funnel.userVerified, color: 'bg-emerald-700' },
      ]
    : [];

  return (
    <div className="safe-bottom min-h-full bg-surface [--sb-pad:2.5rem]">
      <header className="safe-top sticky top-0 z-20 flex items-center gap-1 border-b border-slate-200 bg-white/98 px-2 pb-2 backdrop-blur-sm [--st-pad:0.5rem]">
        <button
          type="button"
          onClick={() => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(appHomePath()))}
          className="grid h-11 w-11 place-items-center rounded-full text-ink active:bg-slate-100"
          aria-label="返回"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-ink">校园闭环试点</h1>
        <Link
          to="/tasks"
          className="mr-1 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-ink active:bg-slate-50"
        >
          <Wrench className="h-3.5 w-3.5 text-brand" />
          处理台
        </Link>
      </header>

      {/* 试点示范区纸面抬头 */}
      <section className="border-b border-slate-200 bg-white px-4 pb-4 pt-5">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-sm font-semibold text-slate-700">
          <Flag className="h-3.5 w-3.5" />
          单点做通 · 真实闭环试点区
        </div>
        <h2 className="mt-2 text-xl font-bold leading-snug tracking-tight text-ink">
          {/* 按「·」分段换行，避免把「校园」拆成两行 */}
          {zone.name.split(' · ').map((part) => (
            <span key={part} className="block">{part}</span>
          ))}
        </h2>
        <p className="mt-1.5 text-base leading-relaxed text-ink">{zone.goal}</p>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{zone.description}</p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {zone.partners.map((partner) => (
            <span
              key={partner}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-surface px-2.5 py-0.5 text-sm font-medium text-slate-700"
            >
              <Building2 className="h-3 w-3 text-slate-500" />
              {partner}
            </span>
          ))}
        </div>
      </section>

      <div className="space-y-3.5 p-4">
        {error && (
          <div className="rounded-2xl border border-rose-200 bg-white p-5 text-center">
            <p className="text-base font-semibold text-rose-700">{error}</p>
            <button
              type="button"
              onClick={load}
              className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white"
            >
              <RotateCcw className="h-4 w-4" />
              重新加载
            </button>
          </div>
        )}

        {loading && !data && (
          <div className="space-y-3" aria-busy="true" aria-label="正在加载校园试点数据">
            <div className="h-48 rounded-2xl bg-white p-4" />
            <div className="h-32 rounded-2xl bg-white p-4" />
          </div>
        )}

        {/* 五步真实闭环漏斗 */}
        {funnel && (
          <section className="rounded-2xl bg-white p-4" aria-label="试点区五步闭环漏斗">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-ink">从发现到走通，走到了哪一步</h3>
              <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-slate-700">
                实测闭环 {funnel.discovered > 0 ? Math.round((funnel.userVerified / funnel.discovered) * 100) : 0}%
              </span>
            </div>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {data?.scopeNote || '有人上传不等于路真的好走了。试点区逐项追踪工单受理、照片初审与轮椅/视障使用者实测结果。'}
            </p>

            <ul className="mt-3.5 space-y-2.5">
              {funnelRows.map((row) => (
                <li key={row.label} className="flex items-center gap-2.5 text-sm">
                  <span className="w-32 shrink-0 font-medium text-slate-700">{row.label}</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <span
                      className={`block h-full rounded-full transition-all duration-500 ${row.color}`}
                      style={{ width: `${funnel.discovered > 0 ? Math.max(row.count > 0 ? 6 : 0, (row.count / maxStage) * 100) : 0}%` }}
                    />
                  </span>
                  <span className="w-8 text-right font-bold tabular-nums text-ink">{row.count}</span>
                </li>
              ))}
            </ul>

            <div className="mt-4 grid grid-cols-3 divide-x divide-slate-100 border-t border-slate-100 pt-3 text-center tabular-nums">
              <div>
                <p className="text-xl font-bold text-amber-800">{funnel.withTicket}</p>
                <p className="mt-0.5 text-xs text-slate-600">登记工单</p>
              </div>
              <div>
                <p className="text-xl font-bold text-slate-700">{funnel.awaitingVerify}</p>
                <p className="mt-0.5 text-xs text-slate-600">还没人走过</p>
              </div>
              <div>
                <p className="text-xl font-bold text-red-700">{funnel.overdue}</p>
                <p className="mt-0.5 text-xs text-slate-600">超过时限没回应</p>
              </div>
            </div>
          </section>
        )}

        {/* 试点案例列表与筛选 */}
        {data && (
          <section className="space-y-3" aria-label="试点区路障闭环清单">
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="按试点闭环阶段筛选">
              {(
                [
                  ['all', `全部 ${data.items.length}`],
                  ['verified', `已有人走通 ${funnel?.userVerified || 0}`],
                  ['awaiting', `还没人走过 ${funnel?.awaitingVerify || 0}`],
                  ['active', `推进中 ${data.items.filter((i) => i.status !== 'fixed').length}`],
                ] as const
              ).map(([id, label], idx) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={filter === id}
                  {...getFilterTabProps(id, idx)}
                  onClick={() => setFilter(id)}
                  className={`min-h-9 shrink-0 rounded-full border px-3 text-sm font-semibold tabular-nums transition ${
                    filter === id
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredItems.length === 0 ? (
              <div className="rounded-2xl bg-white p-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
                  <Flag className="h-6 w-6" />
                </div>
                <p className="mt-3 text-base font-semibold text-ink">
                  {data.items.length === 0 ? '试点区首批路障建档中' : '当前筛选下暂无试点点位'}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">
                  {data.items.length === 0
                    ? `在${zone.name}范围内拍下无障碍路障时，系统会自动纳入本试点并开启五步闭环追踪。`
                    : '切换到「全部」查看本试点所有闭环进展，或去随手拍补充新点位。'}
                </p>
                <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
                  <Link
                    to="/capture"
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white"
                  >
                    <Camera className="h-4 w-4" />
                    去试点区随手拍
                  </Link>
                  {filter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700"
                    >
                      查看试点全部记录
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((item) => {
                  const stage = closedLoopStage(item);
                  const freshness = formatFreshnessLine(item);
                  const walkthroughValid = isWalkthroughCurrentlyValid(item);
                  const needsWalkthrough = item.status === 'fixed' && !walkthroughValid;
                  return (
                    <article key={item.id} className="rounded-2xl bg-white p-3.5">
                      <Link to={`/issue/${item.id}`} className="flex gap-3">
                        <img
                          src={assetUrl(item.photo)}
                          alt={item.title}
                          width={76}
                          height={76}
                          className="h-[76px] w-[76px] shrink-0 rounded-xl bg-slate-100 object-cover"
                          loading="lazy"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={item.status} verified={walkthroughValid} />
                            {walkthroughValid ? (
                              <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
                            ) : item.slaStatus === 'overdue_accept' || item.slaStatus === 'overdue_fix' ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-sm font-semibold text-amber-900">
                                <AlertTriangle className="h-3 w-3 text-amber-700" />
                                {item.slaStatus === 'overdue_fix' ? '处理超期' : '超期未受理'}
                              </span>
                            ) : null}
                            <span className="ml-auto shrink-0 text-sm tabular-nums text-slate-600">{timeAgo(item.createdAt)}</span>
                          </div>
                          <h3 className="mt-1.5 line-clamp-2 text-base font-semibold leading-snug text-ink">{item.title}</h3>
                          <p className="mt-1 flex items-center gap-1 truncate text-sm text-slate-600">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <span className="truncate">{item.address || zone.name}</span>
                          </p>
                          <p className="mt-0.5 truncate text-sm tabular-nums text-slate-600">{freshness.text}</p>
                        </div>
                      </Link>

                      {/* 5 节点迷你证据链条 */}
                      <ol
                        aria-label={`五步闭环进度：已完成第 ${stage} 步（${MINI_NODES[stage - 1]?.label || ''}）`}
                        className="mt-3 grid grid-cols-5 gap-1 border-t border-slate-100 pt-2.5 text-center"
                      >
                        {MINI_NODES.map((node) => {
                          const done = node.step <= stage;
                          return (
                            <li key={node.step} className="flex flex-col items-center">
                              <span
                                aria-hidden
                                className={`grid h-5 w-5 place-items-center rounded-full text-sm font-bold ${
                                  done
                                    ? node.step === 5
                                      ? 'bg-emerald-700 text-white'
                                      : node.step === 4
                                        ? 'bg-slate-600 text-white'
                                        : 'bg-brand text-white'
                                    : 'border border-slate-300 bg-white text-slate-600'
                                }`}
                              >
                                {done ? <Check className="h-3 w-3" /> : node.step}
                              </span>
                              <span className={`mt-1 text-sm ${done ? 'font-semibold text-ink' : 'text-slate-600'}`}>
                                {node.label}
                                <span className="sr-only">{done ? '（已完成）' : '（未完成）'}</span>
                              </span>
                            </li>
                          );
                        })}
                      </ol>

                      {/* 关键责任与回执元数据 */}
                      {(item.reportTicketNo || item.handlerOrg || walkthroughValid) && (
                        <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums text-slate-700">
                          {item.reportTicketNo && (
                            <span className="inline-flex items-center gap-1">
                              <ReceiptText className="h-3.5 w-3.5 text-amber-700" />
                              工单 {item.reportTicketNo}
                            </span>
                          )}
                          {item.handlerOrg && (
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="h-3.5 w-3.5 text-brand" />
                              {item.handlerOrg}
                            </span>
                          )}
                          {walkthroughValid && (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                              <BadgeCheck className="h-3.5 w-3.5 text-emerald-700" />
                              {verifierProfileLabel(item.userVerifiedProfile)}实测通过
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-2.5 flex items-center justify-end border-t border-slate-100 pt-2">
                        {needsWalkthrough ? (
                          <Link
                            to={`/issue/${item.id}?action=walkthrough#walkthrough`}
                            className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white active:bg-brand-dark"
                          >
                            <Footprints className="h-4 w-4" />
                            去走一遍确认
                          </Link>
                        ) : (
                          <Link
                            to={`/issue/${item.id}`}
                            className="inline-flex min-h-10 items-center gap-0.5 text-sm font-semibold text-brand"
                          >
                            查看完整证据链
                            <ChevronRight className="h-4 w-4" />
                          </Link>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* 同区县历史参考点位（仅当校区半径内暂无记录时单独展示，绝不混入本校区闭环漏斗） */}
        {data && !data.matchedInRadius && data.nearbyReferenceItems && data.nearbyReferenceItems.length > 0 && (
          <section className="rounded-2xl bg-white p-4" aria-label="周边同区县参考点位">
            <h3 className="text-base font-bold text-ink">周边 {zone.city}{zone.district} 参考点位</h3>
            <p className="mt-0.5 text-sm text-slate-600">
              以下点位位于试点区 {(zone.radiusMeters / 1000).toFixed(1)} 公里半径外，仅作参考，不计入本校区闭环统计。
            </p>
            <ul className="mt-2.5 divide-y divide-slate-100">
              {data.nearbyReferenceItems.map((refItem) => (
                <li key={refItem.id}>
                  <Link to={`/issue/${refItem.id}`} className="flex items-center gap-3 py-2.5 active:bg-slate-50">
                    <img
                      src={assetUrl(refItem.photo)}
                      alt={refItem.title}
                      width={48}
                      height={48}
                      className="h-12 w-12 shrink-0 rounded-lg bg-slate-100 object-cover"
                      loading="lazy"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={refItem.status} verified={isWalkthroughCurrentlyValid(refItem)} />
                        <span className="truncate text-sm font-semibold text-ink">{refItem.title}</span>
                      </div>
                      <p className="mt-0.5 truncate text-sm text-slate-600">{refItem.address}</p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 底部试点行动入口 */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <Link
            to="/capture"
            className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
          >
            <Camera className="h-4 w-4" />
            试点区随手拍
          </Link>
          <Link
            to={`/tasks?status=awaiting_verify&pilotZone=${encodeURIComponent(zone.id)}`}
            className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-base font-semibold text-ink active:bg-slate-50"
          >
            <Footprints className="h-4 w-4 text-teal-700" />
            去实测验收
          </Link>
        </div>
      </div>
    </div>
  );
}
