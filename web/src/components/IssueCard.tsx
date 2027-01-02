import { AlertCircle, BadgeCheck, CheckCircle2 } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  formatFreshnessLine,
  issueStatusColor,
  isPassFresh,
  isWalkthroughCurrentlyValid,
  PASSABILITY_FRESH_MS,
  SEVERITY_TEXT,
  shouldShowPassPill,
  STATUS_TEXT,
  timeAgo,
  VERIFIER_PROFILES,
  verifierProfileLabel,
  type Issue,
} from '../lib/api';
import { distanceMeters, formatDistance } from '../lib/geo';
import { useApp } from '../lib/store';

/** verified 必填：漏传时编译报错，避免「未走通」被画成绿色 */
export function StatusBadge({ status, verified }: { status: Issue['status']; verified: boolean }) {
  // 4 组 WCAG AA/AAA 高对比状态胶囊；绿色仅留给「已有人走通」，仅照片清理的已整改点位用石板灰蓝提示仍待实地走通
  const style =
    status === 'fixed'
      ? verified
        ? {
            cls: 'border-[#bce7d0] bg-[#e0f5ea] text-[#0b5d3b]',
            dot: 'bg-[#0b5d3b]',
            label: '已走通',
          }
        : {
            cls: 'border-[#cbd5e1] bg-[#eef2f7] text-[#334155]',
            dot: 'bg-[#475569]',
            label: '修好待走通',
          }
      : status === 'pending'
        ? {
            cls: 'border-[#f8d0d0] bg-[#fdecec] text-[#9b1c1c]',
            dot: 'bg-[#b91c1c]',
            label: STATUS_TEXT.pending,
          }
        : status === 'processing'
          ? {
              cls: 'border-[#c6d8fa] bg-[#eaf1fc] text-[#17479f]',
              dot: 'bg-[#1f5fd6]',
              label: STATUS_TEXT.processing,
            }
          : {
              cls: 'border-[#f6d7b6] bg-[#fff0e0] text-[#8f3d07]',
              dot: 'bg-[#b45309]',
              label: STATUS_TEXT[status],
            };
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-0.5 text-xs font-semibold leading-tight ${style.cls}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden="true" />
      {style.label}
    </span>
  );
}

/** 实测可通行最高信用徽章：仅当轮椅/视障/婴儿车/助行使用者实地走通后展示（全站绿色仅用于有人走通） */
export function UserVerifiedBadge({
  profile,
  compact = false,
}: {
  profile?: string;
  compact?: boolean;
}) {
  const shortRole = VERIFIER_PROFILES.find((p) => p.id === profile)?.shortLabel || '有人走通';
  const fullRole = profile ? `${verifierProfileLabel(profile)}走通` : '有人走通';
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50 font-semibold leading-tight text-emerald-900 ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-xs'
      }`}
    >
      <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
      {compact ? shortRole : fullRole}
    </span>
  );
}

export function PassabilityPill({
  passStatus,
  passAt,
  passNearby,
  compact = false,
  windowMs = PASSABILITY_FRESH_MS,
}: {
  passStatus?: Issue['passStatus'];
  passAt?: number | null;
  passNearby?: boolean;
  compact?: boolean;
  windowMs?: number;
}) {
  if (!passStatus || !passAt || !isPassFresh(passAt, windowMs)) return null;
  const isOk = passStatus === 'passable';
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-semibold leading-tight text-xs ${
        compact ? 'px-2 py-0.5' : 'px-2.5 py-0.5'
      } ${
        isOk
          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
          : 'border-red-200 bg-red-50 text-red-800'
      }`}
    >
      {isOk ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
      {compact
        ? isOk
          ? '现在能走'
          : '还挡着'
        : `${timeAgo(passAt)}${passNearby ? '现场' : ''}确认：${isOk ? '现在可以走了' : '还挡着'}`}
    </span>
  );
}

function IssueCardInner({ issue: i, reportCount = 1 }: { issue: Issue; reportCount?: number }) {
  const { userGeo } = useApp();
  const dist = userGeo ? formatDistance(distanceMeters(userGeo, { lat: i.lat, lng: i.lng })) : '';
  const showPassPill = shouldShowPassPill(i);
  const freshness = formatFreshnessLine(i);
  const overdueDays =
    i.status === 'reported' && !showPassPill && i.reportedAt
      ? Math.floor((Date.now() - i.reportedAt) / 86400_000)
      : -1;

  const metaParts: string[] = [i.category];
  if (i.confirmCount > 0) metaParts.push(`${i.confirmCount} 人遇到`);
  if ((i.recurrenceCount ?? 0) >= 1) metaParts.push(`复发重开 ${i.recurrenceCount} 次`);
  else if (reportCount > 1) metaParts.push(`同处 ${reportCount} 次`);
  if (i.handlerOrg) metaParts.push(i.handlerOrg);
  else if (i.reportTicketNo) metaParts.push(`工单 ${i.reportTicketNo}`);
  else if (overdueDays >= 1) metaParts.push(`已反映 ${overdueDays} 天`);
  else if (i.status === 'processing' && i.handlerName) {
    metaParts.push(i.handlerRole ? `${i.handlerRole}处理中` : `${i.handlerName}处理中`);
  }
  if (dist) metaParts.push(dist);

  const freshnessColor =
    freshness.tone === 'verified'
      ? 'text-emerald-800'
      : freshness.tone === 'danger'
        ? 'text-red-700'
        : freshness.tone === 'stale'
          ? 'text-amber-800'
          : freshness.tone === 'ai_only'
            ? 'text-slate-700'
            : 'text-slate-600';

  const walkthroughValid = isWalkthroughCurrentlyValid(i);
  const statusLabel = i.status === 'fixed' ? (walkthroughValid ? '有人走通' : '修好待走通') : STATUS_TEXT[i.status];
  // 发现时间已在右上角，这里只说「最近怎么样了」
  const latest = freshness.text.split(' · ').slice(1).join(' · ');

  return (
    <Link
      to={`/issue/${i.id}`}
      className="card-3a flex min-h-[124px] overflow-hidden transition active:scale-[0.99] active:bg-slate-50"
    >
      <img
        src={assetUrl(i.photo)}
        alt=""
        width={104}
        height={124}
        className="w-[104px] shrink-0 self-stretch bg-slate-100 object-cover"
        loading="lazy"
      />
      <div className="flex min-w-0 flex-1 flex-col justify-center px-3.5 py-3">
        <div className="flex items-center gap-1.5 text-sm">
          <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: issueStatusColor(i) }} aria-hidden />
          <span className="shrink-0 font-bold" style={{ color: issueStatusColor(i) }}>{statusLabel}</span>
          {showPassPill && <span className={`truncate font-medium ${i.passStatus === 'passable' ? 'text-emerald-800' : 'text-red-700'}`}>{i.passStatus === 'passable' ? '现在能走' : '还挡着'}</span>}
          {i.severity === 3 && i.status !== 'fixed' && !showPassPill && <span className="truncate font-medium text-red-700">{SEVERITY_TEXT[3]}</span>}
          <span className="ml-auto shrink-0 whitespace-nowrap pl-1 tabular-nums text-slate-600">{timeAgo(i.createdAt)}</span>
        </div>
        <h3 className="mt-1 line-clamp-2 text-lg font-bold leading-snug text-ink">{i.title}</h3>
        <p className="mt-0.5 truncate text-sm text-slate-600">{i.address || `${i.lat.toFixed(5)}, ${i.lng.toFixed(5)}`}</p>
        {latest && <p className={`mt-0.5 truncate text-sm tabular-nums ${freshnessColor}`}>{latest}</p>}
        <p className="mt-1.5 truncate text-sm tabular-nums text-slate-600">{metaParts.join('，')}</p>
      </div>
    </Link>
  );
}

const IssueCard = memo(IssueCardInner);
export default IssueCard;
