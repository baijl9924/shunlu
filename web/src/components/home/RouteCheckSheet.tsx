import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, HelpCircle, Route, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { assetUrl, formatFreshnessLine, isAiOnlyStructuralUnverified, isPassFresh, isStaleDynamicIssue, isTrustedPassableForSafety, isWalkthroughCurrentlyValid, PASSABILITY_ROUTE_MS } from '../../lib/api';
import {
  formatMetersZh,
  MOBILITY_PROFILES,
  type MobilityProfile,
  type RouteCheckResult,
  type RouteObstacle,
  type RoutePoint,
} from '../../lib/route';
import { useArrowNav } from '../../lib/useArrowNav';
import CategoryIcon from '../CategoryIcon';
import { PassabilityPill, StatusBadge } from '../IssueCard';
import SpeakButton from '../SpeakButton';

const PROFILE_IDS = MOBILITY_PROFILES.map((p) => p.id);

type Props = {
  origin: RoutePoint;
  destination: RoutePoint;
  report: RouteCheckResult;
  profile: MobilityProfile;
  onProfileChange: (p: MobilityProfile) => void;
  onFocusObstacle?: (o: RouteObstacle) => void;
  onEditRoute: () => void;
  onClose: () => void;
  inline?: boolean;
};

function numberClass(obs: RouteObstacle) {
  const color = obs.priority === 'critical' ? 'bg-red-600 ring-red-200' : 'bg-amber-700 ring-amber-200';
  return `grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums text-white ring-2 ${color}`;
}

function shortEndpoint(label: string) {
  const noProv = label.replace(/^(中国)?[^市区县]{1,6}省/, '');
  const noCity = noProv.replace(/^[^市区县]{2,6}市(?=.{3,})/, '');
  const noDist = noCity.replace(/^[^市区县]{1,5}[区县](?=.{3,})/, '');
  return noDist || noCity || noProv || label;
}

export default function RouteCheckSheet({
  origin,
  destination,
  report,
  profile,
  onProfileChange,
  onFocusObstacle,
  onEditRoute,
  onClose,
  inline = false,
}: Props) {
  const [expanded, setExpanded] = useState(inline || (report.totalCount > 0 && report.totalCount <= 2));
  const summaryRef = useRef<HTMLDivElement>(null);
  const { getItemProps: getProfileProps } = useArrowNav(PROFILE_IDS, profile, onProfileChange);
  const rawCount = report.rawReportCount ?? report.totalCount;
  const mergedDupCount = Math.max(0, rawCount - report.totalCount);

  // 仅在独立浮层首次展示路线排查结论时聚焦摘要，避免列表/地图视图切换或恢复缓存时抢焦点
  useEffect(() => {
    if (!inline) summaryRef.current?.focus();
  }, [inline]);

  const tone =
    report.rating === 'smooth'
      ? { box: 'bg-emerald-50 border-emerald-200 text-emerald-950', icon: CheckCircle2, iconCls: 'text-emerald-700' }
      : report.rating === 'unknown'
        ? { box: 'bg-slate-100 border-slate-300 text-slate-800', icon: HelpCircle, iconCls: 'text-slate-600' }
        : report.rating === 'warning'
          ? { box: 'bg-red-50 border-red-200 text-red-950', icon: AlertTriangle, iconCls: 'text-red-700' }
          : { box: 'bg-amber-50 border-amber-200 text-amber-950', icon: AlertTriangle, iconCls: 'text-amber-700' };
  const StatusIcon = tone.icon;

  return (
    <section
      className={
        inline
          ? 'overflow-hidden rounded-2xl bg-white'
          : 'sheet-up absolute inset-x-3.5 bottom-8 z-20 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl'
      }
      aria-label="沿途无障碍路况总结"
    >
      {!inline && report.obstacles.length > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-h-10 w-full items-center justify-center"
          aria-label={expanded ? '收起沿途路障清单' : '展开沿途路障清单'}
        >
          <span className="h-1 w-9 rounded-full bg-slate-300" />
        </button>
      )}

      {/* 顶栏：起终点 + 距离时长 + 换路线 / 关闭 */}
      <div className="flex items-center gap-2 border-b border-slate-100 pl-3.5 pr-1.5 py-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
          <Route className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1 text-sm font-semibold text-ink">
            <span className="max-w-[44%] truncate">{shortEndpoint(origin.label)}</span>
            <span className="shrink-0 text-slate-500">→</span>
            <span className="min-w-0 flex-1 truncate">{shortEndpoint(destination.label)}</span>
          </div>
          <p className="mt-0.5 text-sm tabular-nums text-slate-600">
            {report.estimated ? '直线估算' : '步行约'} {formatMetersZh(report.distanceMeters)} · 约 {report.durationMinutes} 分钟
          </p>
        </div>
        <button
          type="button"
          onClick={onEditRoute}
          className="min-h-10 shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition active:bg-slate-100"
        >
          换路线
        </button>
        <button
          type="button"
          onClick={onClose}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-600 transition hover:bg-slate-100"
          aria-label="退出路线排查"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* 出行需求切换 + 语音播报（44px 舒适触控） */}
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
        <div
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
          role="radiogroup"
          aria-label="按出行需求区分提醒"
        >
          {MOBILITY_PROFILES.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={profile === item.id}
              {...getProfileProps(item.id, idx)}
              onClick={() => onProfileChange(item.id)}
              className={`min-h-10 shrink-0 whitespace-nowrap rounded-full px-3 text-sm font-semibold transition ${
                profile === item.id ? 'bg-brand text-white' : 'border border-slate-200 bg-white text-slate-700 active:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="shrink-0">
          <SpeakButton text={report.speechText} label="播报" className="min-h-10 px-3 text-sm" />
        </div>
      </div>

      {/* 一句话核心总结 */}
      <div className="px-3.5 py-3">
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm leading-relaxed outline-none ${tone.box}`}
        >
          <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.iconCls}`} />
          <p className="font-medium">{report.summary}</p>
        </div>

        {/* 沿途路障明细开关与去重后列表 */}
        {report.obstacles.length > 0 && (
          <div className="mt-2.5">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="flex min-h-10 w-full items-center justify-between text-sm font-semibold tabular-nums text-ink"
            >
              <span className="truncate">
                沿途 {report.totalCount} 处提醒
                {mergedDupCount > 0 ? `（已合并 ${mergedDupCount} 条重复上报）` : report.criticalCount > 0 ? `（${report.criticalCount} 处重点提醒）` : ''}
              </span>
              {expanded ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-600" /> : <ChevronUp className="h-4 w-4 shrink-0 text-slate-600" />}
            </button>

            {expanded && (
              <ul className="mt-1 max-h-[42vh] divide-y divide-slate-100 overflow-y-auto pr-0.5">
                {report.obstacles.map((obs, idx) => {
                  const freshBlocked = obs.passStatus === 'blocked' && isPassFresh(obs.passAt, PASSABILITY_ROUTE_MS);
                  const trustedPass = freshBlocked
                    ? 'blocked'
                    : obs.passStatus === 'passable' && isTrustedPassableForSafety(obs, PASSABILITY_ROUTE_MS)
                      ? 'passable'
                      : '';
                  const freshBlockedRecurrence = obs.status === 'fixed' && freshBlocked;
                  const aiOnlyStructural = obs.status === 'fixed' && !freshBlockedRecurrence && isAiOnlyStructuralUnverified(obs, profile);
                  const staleDynamic = isStaleDynamicIssue(obs);
                  const freshness = formatFreshnessLine(obs);
                  return (
                    <li key={obs.id} className="flex items-center gap-2 py-2.5">
                      {onFocusObstacle ? (
                        <button
                          type="button"
                          onClick={() => onFocusObstacle(obs)}
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl hover:bg-slate-100"
                          aria-label={`在地图上定位第 ${idx + 1} 处路障：${obs.title}`}
                        >
                          <span className={numberClass(obs)} aria-hidden>{idx + 1}</span>
                        </button>
                      ) : (
                        <span className={numberClass(obs)} aria-hidden>{idx + 1}</span>
                      )}
                      <Link to={`/issue/${obs.id}`} className="flex min-w-0 flex-1 items-center gap-2.5 active:opacity-80">
                        <img
                          src={assetUrl(obs.photo)}
                          alt={obs.title}
                          width={48}
                          height={48}
                          className="h-12 w-12 shrink-0 rounded-lg bg-slate-100 object-cover"
                          loading="lazy"
                        />
                        <div className="min-w-0 flex-1">
                          {/* 每行最多 2 枚核心胶囊：距离 + 重点/实时/实测状态 */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-ink px-2 py-0.5 text-sm font-semibold tabular-nums text-white">
                              {formatMetersZh(obs.alongMeters)}处
                            </span>
                            {freshBlockedRecurrence ? (
                              <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-sm font-semibold text-rose-800">
                                再次受阻
                              </span>
                            ) : aiOnlyStructural ? (
                              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-700">
                                修好待走通
                              </span>
                            ) : obs.status === 'fixed' ? (
                              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-700">
                                部分人群已走通
                              </span>
                            ) : trustedPass ? (
                              <PassabilityPill
                                passStatus={trustedPass}
                                passAt={obs.passAt}
                                passNearby={obs.passNearby}
                                windowMs={PASSABILITY_ROUTE_MS}
                                compact
                              />
                            ) : staleDynamic ? (
                              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-700">
                                超48h待核实
                              </span>
                            ) : obs.priority === 'critical' ? (
                              <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-sm font-semibold text-red-700">
                                重点提醒
                              </span>
                            ) : (
                              <StatusBadge status={obs.status} verified={isWalkthroughCurrentlyValid(obs)} />
                            )}
                          </div>
                          <p className="mt-1 line-clamp-1 text-base font-semibold text-ink">{obs.title}</p>
                          <p className="mt-0.5 flex items-center gap-1 truncate text-sm tabular-nums text-slate-600">
                            <CategoryIcon category={obs.category} className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <span className="truncate">
                              {obs.focusReason}
                              {(obs.reportCount || 1) > 1 ? ` · 同处 ${obs.reportCount} 次` : ''}
                            </span>
                          </p>
                          <p className="mt-0.5 truncate text-sm tabular-nums text-slate-600">{freshness.text}</p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
