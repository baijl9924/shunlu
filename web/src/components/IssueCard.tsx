import { AlertCircle, BadgeCheck, Camera, CheckCircle2, Clock, MapPin, Users } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  formatFreshnessLine,
  isPassFresh,
  isStaleDynamicIssue,
  PASSABILITY_FRESH_MS,
  SEVERITY_TEXT,
  shouldShowPassPill,
  STATUS_COLOR,
  STATUS_TEXT,
  timeAgo,
  VERIFIER_PROFILES,
  verifierProfileLabel,
  type Issue,
} from '../lib/api';
import { distanceMeters, formatDistance } from '../lib/geo';
import { useApp } from '../lib/store';
import CategoryIcon from './CategoryIcon';

export function StatusBadge({ status, verified }: { status: Issue['status']; verified?: boolean }) {
  // 绿色仅留给「已有人走通」的点位；仅照片清理的已整改点位改用灰蓝色，避免被误当成可直接放心通过
  const bg = status === 'fixed' && verified === false ? '#475569' : STATUS_COLOR[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-tight text-white"
      style={{ background: bg }}
    >
      {status === 'fixed' && verified === false ? '看照片已清理' : STATUS_TEXT[status]}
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

/** 看照片已清理徽章：用灰蓝色清晰区分「看照片已清理，还没人走过」，避免误导为绿色已走通 */
export function AiVerifiedBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-300 bg-slate-100 font-semibold leading-tight text-slate-700 ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-xs'
      }`}
    >
      <Camera className="h-3.5 w-3.5 shrink-0 text-slate-600" />
      {compact ? '还没人走过' : '看照片已清理 · 还没人走过'}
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
  const staleDynamic = isStaleDynamicIssue(i);
  const freshness = formatFreshnessLine(i);
  const overdueDays =
    i.status === 'reported' && !showPassPill && i.reportedAt
      ? Math.floor((Date.now() - i.reportedAt) / 86400_000)
      : -1;

  const metaParts: string[] = [i.category, SEVERITY_TEXT[i.severity]];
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

  return (
    <Link
      to={`/issue/${i.id}`}
      className="flex gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 transition hover:border-slate-300 active:scale-[0.99] active:bg-slate-50"
    >
      <img
        src={assetUrl(i.photo)}
        alt={`${i.title}的现场照片`}
        width={88}
        height={88}
        className="h-[88px] w-[88px] shrink-0 rounded-xl bg-slate-100 object-cover"
        loading="lazy"
      />
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          {/* 顶行严格限制最多 2 枚状态胶囊，保持清晰扫视节奏 */}
          <div className="flex items-center gap-1.5">
            <StatusBadge status={i.status} verified={!!i.userVerifiedAt} />
            {showPassPill ? (
              <PassabilityPill passStatus={i.passStatus} passAt={i.passAt} passNearby={i.passNearby} compact />
            ) : i.status === 'fixed' && i.userVerifiedAt ? (
              <UserVerifiedBadge profile={i.userVerifiedProfile} compact />
            ) : i.status === 'fixed' && i.aiVerifiedFixed ? (
              <AiVerifiedBadge compact />
            ) : staleDynamic ? (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium leading-tight text-slate-700">
                <Clock className="h-3 w-3 shrink-0" />
                需核实
              </span>
            ) : i.slaStatus === 'overdue_accept' || i.slaStatus === 'overdue_fix' ? (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium leading-tight text-amber-900">
                超过时限没回应
              </span>
            ) : null}
            <span className="ml-auto shrink-0 whitespace-nowrap text-xs tabular-nums text-slate-600">{timeAgo(i.createdAt)}</span>
          </div>

          <h3 className="mt-1.5 line-clamp-2 text-lg font-semibold leading-snug text-ink">{i.title}</h3>

          <p className="mt-1 flex items-center gap-1 truncate text-sm text-slate-600">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{i.address || `${i.lat.toFixed(5)}, ${i.lng.toFixed(5)}`}</span>
          </p>

          {/* 明确回答「什么时候发现、最近有没有人确认」 */}
          <p className={`mt-1 truncate text-sm font-medium tabular-nums ${freshnessColor}`}>{freshness.text}</p>
        </div>

        {/* 底部统一文字元数据行：始终保留分类，绝不被合并数或验真标签挤掉 */}
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-sm tabular-nums text-slate-600">
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <CategoryIcon category={i.category} className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{metaParts.join(' · ')}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium text-slate-700">
            <Users className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            {i.confirmCount}
          </span>
        </div>
      </div>
    </Link>
  );
}

const IssueCard = memo(IssueCardInner);
export default IssueCard;
