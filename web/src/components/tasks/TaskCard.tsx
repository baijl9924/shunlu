import { AlertCircle, BadgeCheck, ChevronRight, Footprints, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  shouldShowPassPill,
  timeAgo,
  type ActionableIssue,
  type HandlerRole,
} from '../../lib/api';
import { formatDistance } from '../../lib/geo';
import { AiVerifiedBadge, PassabilityPill, StatusBadge, UserVerifiedBadge } from '../IssueCard';

type Props = {
  item: ActionableIssue;
  busyKey: string;
  isClaimOpen?: boolean;
  roleLabel?: HandlerRole;
  claimNote?: string;
  claimError?: string;
  onToggleClaim?: () => void;
  onRoleChange?: (role: HandlerRole) => void;
  onClaimNoteChange?: (note: string) => void;
  onQuickPassability: (status: 'passable' | 'blocked') => void;
  onSubmitClaim?: () => void;
};

/** 精简任务卡片（约 120px 高）：照片、标题、距离、单条时间/状态与核心入口，其余操作统一放在详情页 */
export default function TaskCard({ item, busyKey, onQuickPassability }: Props) {
  const showPassPill = shouldShowPassPill(item);
  const awaitingWalkthrough = item.status === 'fixed' && !item.userVerifiedAt;

  // 避免同时出现“19 天前发现”和“已反映 19 天”两句重复时间：只保留最具参考价值的 1 条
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
    <article className="flex items-center gap-3 rounded-2xl border border-slate-200/90 bg-white p-3">
      <Link to={`/issue/${item.id}`} className="shrink-0">
        <img
          src={assetUrl(item.photo)}
          alt={item.title}
          width={76}
          height={76}
          className="h-[76px] w-[76px] rounded-xl bg-slate-100 object-cover"
          loading="lazy"
        />
      </Link>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <StatusBadge status={item.status} verified={!!item.userVerifiedAt} />
          {showPassPill ? (
            <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
          ) : item.status === 'fixed' && item.userVerifiedAt ? (
            <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
          ) : awaitingWalkthrough ? (
            <AiVerifiedBadge compact />
          ) : null}
        </div>

        <Link to={`/issue/${item.id}`} className="mt-1 line-clamp-1 block text-lg font-semibold leading-snug text-ink">
          {item.title}
        </Link>

        <p className="mt-0.5 truncate text-xs tabular-nums text-slate-600">{metaParts.join(' · ')}</p>

        <div className="mt-2 flex items-center gap-2">
          {awaitingWalkthrough ? (
            <Link
              to={`/issue/${item.id}?action=walkthrough#walkthrough`}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white active:bg-emerald-800"
            >
              <Footprints className="h-4 w-4 shrink-0" />
              去走一遍确认
            </Link>
          ) : item.status === 'fixed' ? (
            <Link
              to={`/issue/${item.id}`}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-surface px-3 text-sm font-medium text-ink"
            >
              <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              查看处理记录
            </Link>
          ) : (
            <>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={() => onQuickPassability('blocked')}
                aria-label={`标记「${item.title}」还挡着`}
                className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-sm font-medium text-red-800 active:bg-red-100 disabled:opacity-50"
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
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-brand px-3 text-sm font-semibold text-white active:bg-brand-dark"
              >
                查看与跟进
                <ChevronRight className="h-4 w-4 shrink-0" />
              </Link>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
