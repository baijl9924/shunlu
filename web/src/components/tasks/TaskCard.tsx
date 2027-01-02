import { AlertCircle, BadgeCheck, ChevronRight, Footprints, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  isWalkthroughCurrentlyValid,
  shouldShowPassPill,
  timeAgo,
  type ActionableIssue,
} from '../../lib/api';
import { formatDistance } from '../../lib/geo';
import { PassabilityPill, StatusBadge, UserVerifiedBadge } from '../IssueCard';

type Props = {
  item: ActionableIssue;
  busyKey: string;
  onQuickPassability: (status: 'passable' | 'blocked') => void;
};

/** 3A 精修任务卡片：照片 + WCAG 状态胶囊 + 单条高价值元信息 + 实体按压行动条 */
export default function TaskCard({ item, busyKey, onQuickPassability }: Props) {
  const showPassPill = shouldShowPassPill(item);
  const walkthroughValid = isWalkthroughCurrentlyValid(item);
  const awaitingWalkthrough = item.status === 'fixed' && !walkthroughValid;

  const primaryTime =
    item.status !== 'fixed' && item.daysSinceReported !== null
      ? item.daysSinceReported >= 1
        ? `已反映 ${item.daysSinceReported} 天`
        : '今日已反映'
      : timeAgo(item.createdAt);

  const metaParts: string[] = [];
  if (item.distanceMeters !== null) metaParts.push(formatDistance(item.distanceMeters));
  metaParts.push(primaryTime);
  if (item.slaStatus === 'overdue_accept' || item.slaStatus === 'overdue_fix') {
    metaParts.push('超过时限没回应');
  } else if (item.handlerOrg) {
    metaParts.push(item.handlerOrg);
  } else if (item.handlerName) {
    metaParts.push('有人在跟进');
  }

  return (
    <article
      className={`card-3a flex flex-col gap-3 p-3.5 ${
        awaitingWalkthrough ? 'border-[#c6d8fa]! shadow-[0_2px_10px_rgba(31,95,214,0.06)]!' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        <Link to={`/issue/${item.id}`} tabIndex={-1} aria-hidden="true" className="shrink-0">
          <img
            src={assetUrl(item.photo)}
            alt=""
            width={74}
            height={74}
            className="h-[74px] w-[74px] rounded-xl border border-[#e2e8f2] bg-slate-100 object-cover"
            loading="lazy"
          />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={item.status} verified={walkthroughValid} />
            {showPassPill ? (
              <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
            ) : walkthroughValid ? (
              <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
            ) : null}
          </div>

          <Link
            to={`/issue/${item.id}`}
            className="mt-1 line-clamp-1 block text-base font-bold leading-snug text-ink"
          >
            {item.title}
          </Link>

          <p className="mt-0.5 truncate text-xs tabular-nums text-muted">{metaParts.join(' · ')}</p>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-[#e2e8f2] pt-2.5">
        {awaitingWalkthrough ? (
          <Link
            to={`/issue/${item.id}?action=walkthrough#walkthrough`}
            className="btn-tactile-cobalt inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold"
          >
            <Footprints className="h-4 w-4 shrink-0" />
            去现场走一遍确认
          </Link>
        ) : item.status === 'fixed' ? (
          <Link
            to={`/issue/${item.id}`}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#e2e8f2] bg-surface px-3 text-sm font-semibold text-ink active:bg-slate-100"
          >
            <BadgeCheck className="h-4 w-4 shrink-0 text-[#0b5d3b]" />
            查看处理记录
          </Link>
        ) : (
          <>
            <button
              type="button"
              disabled={!!busyKey}
              onClick={() => onQuickPassability('blocked')}
              aria-label={`标记「${item.title}」还挡着`}
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-xl border border-[#f8d0d0] bg-[#fdecec] px-3.5 text-sm font-bold text-[#9b1c1c] active:bg-red-100 disabled:opacity-50"
            >
              {busyKey === `pass:${item.id}:blocked` ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              还挡着
            </button>
            <Link
              to={`/issue/${item.id}`}
              className={`inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl px-3 text-sm font-semibold ${
                item.status === 'processing'
                  ? 'border border-[#c6d8fa] bg-brand-soft font-bold text-brand-dark'
                  : 'btn-tactile-cobalt'
              }`}
            >
              {item.status === 'processing' ? '查看工单进度' : '查看与跟进'}
              <ChevronRight className="h-4 w-4 shrink-0" />
            </Link>
          </>
        )}
      </div>
    </article>
  );
}
