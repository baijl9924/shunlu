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
  verifierProfileLabel,
  type Issue,
} from '../lib/api';
import { distanceMeters, formatDistance } from '../lib/geo';
import { useApp } from '../lib/store';
import CategoryIcon from './CategoryIcon';

export function StatusBadge({ status }: { status: Issue['status'] }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold leading-tight text-white"
      style={{ background: STATUS_COLOR[status] }}
    >
      {STATUS_TEXT[status]}
    </span>
  );
}

/** 实测可通行最高信用徽章：仅当轮椅/视障/婴儿车/助行使用者实地走通验收后展示 */
export function UserVerifiedBadge({
  profile,
  compact = false,
}: {
  profile?: string;
  compact?: boolean;
}) {
  const shortRole = profile === 'wheelchair' ? '轮椅实测' : profile === 'blind' ? '视障实测' : profile === 'stroller' ? '推车实测' : '实测可通行';
  const fullRole = profile ? `${verifierProfileLabel(profile)}实测通过` : '实测可通行';
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50 font-semibold leading-tight text-emerald-900 ${
        compact ? 'px-2 py-0.5 text-[12px]' : 'px-2.5 py-0.5 text-[12px]'
      }`}
    >
      <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
      {compact ? shortRole : fullRole}
    </span>
  );
}

/** AI 照片初审徽章：诚实标明「仅照片确认移除，尚未实测」 */
export function AiVerifiedBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-teal-200 bg-teal-50/80 font-semibold leading-tight text-teal-900 ${
        compact ? 'px-2 py-0.5 text-[12px]' : 'px-2.5 py-0.5 text-[12px]'
      }`}
    >
      <Camera className="h-3.5 w-3.5 shrink-0 text-teal-700" />
      {compact ? 'AI初审·待实测' : 'AI 照片初审 · 待实测'}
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
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-semibold leading-tight text-[12px] ${
        compact ? 'px-2 py-0.5' : 'px-2.5 py-0.5'
      } ${
        isOk
          ? 'border-teal-200 bg-teal-50 text-teal-800'
          : 'border-rose-200 bg-rose-50 text-rose-800'
      }`}
    >
      {isOk ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
      {compact
        ? isOk
          ? '可通行'
          : '仍挡道'
        : `${timeAgo(passAt)}${passNearby ? '附近' : ''}确认：${isOk ? '现在可以走了' : '仍挡道'}`}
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
  if ((i.recurrenceCount ?? 0) >= 2) metaParts.push(`反复受阻 ${i.recurrenceCount} 次`);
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
        ? 'text-rose-700'
        : freshness.tone === 'stale'
          ? 'text-amber-800'
          : freshness.tone === 'ai_only'
            ? 'text-teal-800'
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
            <StatusBadge status={i.status} />
            {showPassPill ? (
              <PassabilityPill passStatus={i.passStatus} passAt={i.passAt} passNearby={i.passNearby} compact />
            ) : i.status === 'fixed' && i.userVerifiedAt ? (
              <UserVerifiedBadge profile={i.userVerifiedProfile} compact />
            ) : i.status === 'fixed' && i.aiVerifiedFixed ? (
              <AiVerifiedBadge compact />
            ) : staleDynamic ? (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[12px] font-semibold leading-tight text-slate-700">
                <Clock className="h-3 w-3 shrink-0" />
                待核实
              </span>
            ) : i.slaStatus === 'overdue_accept' || i.slaStatus === 'overdue_fix' ? (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[12px] font-semibold leading-tight text-amber-900">
                超期待督办
              </span>
            ) : null}
            <span className="ml-auto shrink-0 whitespace-nowrap text-[12px] tabular-nums text-slate-600">{timeAgo(i.createdAt)}</span>
          </div>

          <h3 className="mt-1.5 line-clamp-2 text-[15px] font-semibold leading-snug text-ink">{i.title}</h3>

          <p className="mt-1 flex items-center gap-1 truncate text-[12.5px] text-slate-600">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{i.address || `${i.lat.toFixed(5)}, ${i.lng.toFixed(5)}`}</span>
          </p>

          {/* 明确回答「什么时候发现、最近有没有人确认」 */}
          <p className={`mt-1 truncate text-[12px] font-medium tabular-nums ${freshnessColor}`}>{freshness.text}</p>
        </div>

        {/* 底部统一文字元数据行：始终保留分类，绝不被合并数或验真标签挤掉 */}
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[12px] tabular-nums text-slate-600">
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
