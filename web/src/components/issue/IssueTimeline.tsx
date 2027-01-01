import { AlertCircle, BadgeCheck, Camera, Check, Clock, MapPin } from 'lucide-react';
import { assetUrl, formatElapsedZh, verifierProfileLabel, type IssueDetail, type IssueUpdateType } from '../../lib/api';

const UPDATE_TEXT: Record<IssueUpdateType, string> = {
  reported: '登记了向责任部门的反映回执',
  claimed: '认领了这个问题，开始处理',
  processing: '更新了处理进展',
  passable: '顺手确认：现在可以走了',
  still_blocked: '顺手确认：目前仍挡道',
  fixed: '提交整改后现场照（照片初审通过）',
  fixed_claim: '提交了整改处理凭证（待二次确认）',
  recheck: '拍照复查：问题仍存在',
  reopened: '发现问题复发，已重新开启处理',
  user_verified: '实地走通验收，确认可安全通行',
  walkthrough_failed: '实测仍不便通行，已退回继续整改',
  reset: '将问题状态重置为待反映',
  note: '补充了处置备注',
};

function dotColor(type: IssueUpdateType) {
  switch (type) {
    case 'user_verified':
      return 'bg-emerald-700';
    case 'fixed':
    case 'passable':
      return 'bg-teal-700';
    case 'claimed':
    case 'processing':
      return 'bg-brand';
    case 'reported':
    case 'fixed_claim':
      return 'bg-amber-700';
    case 'still_blocked':
    case 'reopened':
    case 'walkthrough_failed':
      return 'bg-rose-700';
    default:
      return 'bg-slate-500';
  }
}

function shortDateTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export default function IssueTimeline({
  issue,
  onPreviewPhoto,
}: {
  issue: IssueDetail;
  onPreviewPhoto?: (src: string, caption?: string) => void;
}) {
  let lastReopenIdx = -1;
  for (let idx = issue.updates.length - 1; idx >= 0; idx--) {
    if (
      issue.updates[idx].type === 'reopened' ||
      issue.updates[idx].type === 'walkthrough_failed' ||
      issue.updates[idx].type === 'reset'
    ) {
      lastReopenIdx = idx;
      break;
    }
  }
  const cycleUpdates = lastReopenIdx >= 0 ? issue.updates.slice(lastReopenIdx) : issue.updates;
  const latestRecheckTs =
    cycleUpdates
      .filter((u) =>
        ['passable', 'still_blocked', 'fixed', 'fixed_claim', 'recheck', 'reopened', 'user_verified', 'walkthrough_failed'].includes(u.type),
      )
      .at(-1)?.createdAt || null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">处理与复查时间线</h2>
        {issue.status === 'fixed' && issue.resolvedAt && issue.resolvedAt > issue.createdAt && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-sm font-semibold tabular-nums text-emerald-800">
            <Clock className="h-3.5 w-3.5" />
            全程 {formatElapsedZh(issue.resolvedAt - issue.createdAt)}
          </span>
        )}
      </div>

      {/* 关键时间速览行：使用细分割线而非白卡套灰框 */}
      <div className="mb-4 grid grid-cols-3 border-y border-slate-100 py-2.5 text-center tabular-nums">
        <div>
          <span className="block text-sm text-slate-600">发现标记</span>
          <span className="mt-0.5 block text-sm font-semibold text-ink">{shortDateTime(issue.createdAt)}</span>
        </div>
        <div className="border-x border-slate-100">
          <span className="block text-sm text-slate-600">反映 / 受理</span>
          <span className="mt-0.5 block text-sm font-semibold text-ink">
            {issue.reportedAt ? shortDateTime(issue.reportedAt) : issue.handledAt ? shortDateTime(issue.handledAt) : '待反映'}
          </span>
        </div>
        <div>
          <span className="block text-sm text-slate-600">实测 / 复查</span>
          <span className="mt-0.5 block text-sm font-semibold text-ink">
            {issue.userVerifiedAt
              ? shortDateTime(issue.userVerifiedAt)
              : latestRecheckTs
                ? shortDateTime(latestRecheckTs)
                : '待回看'}
          </span>
        </div>
      </div>

      <ol className="relative space-y-4 border-l-2 border-slate-200 pl-5">
        <li>
          <span className="absolute -left-[6px] mt-1.5 h-2.5 w-2.5 rounded-full bg-red-600 ring-4 ring-white" aria-hidden />
          <p className="text-base font-medium text-ink">{issue.nickname} 标记了这个问题</p>
          <p className="mt-0.5 text-sm tabular-nums text-slate-600">{shortDateTime(issue.createdAt)}</p>
        </li>
        {issue.updates.map((u) => (
          <li key={u.id}>
            <span className={`absolute -left-[6px] mt-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white ${dotColor(u.type)}`} aria-hidden />
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-base font-medium text-ink">
                {u.nickname} {UPDATE_TEXT[u.type] || '更新了进展'}
              </p>
              {u.verifierProfile && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-sm font-semibold text-emerald-900">
                  <BadgeCheck className="h-3.5 w-3.5 text-emerald-700" />
                  {verifierProfileLabel(u.verifierProfile)}实测
                </span>
              )}
              {u.roleLabel && (
                <span className="rounded-full bg-brand-soft px-2 py-0.5 text-sm font-medium text-brand">{u.roleLabel}</span>
              )}
              {u.channelUsed && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-sm font-medium text-amber-900">{u.channelUsed}</span>
              )}
              {u.ticketNo && (
                <span className="rounded-full border border-slate-200 bg-surface px-2 py-0.5 text-sm font-medium tabular-nums text-slate-700">
                  工单 {u.ticketNo}
                </span>
              )}
              {u.handlerOrg && (
                <span className="rounded-full border border-brand/20 bg-white px-2 py-0.5 text-sm font-medium text-brand">
                  {u.handlerOrg}
                </span>
              )}
              {u.nearby && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-sm font-medium tabular-nums text-teal-800">
                  <MapPin className="h-3 w-3" />
                  附近现场{u.distanceMeters ? `约 ${u.distanceMeters}m` : ''}
                </span>
              )}
              {u.aiVerdict === 'fixed' && (u.aiConfidence ?? 0) >= 75 && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-sm font-semibold text-teal-900">
                  <Camera className="h-3.5 w-3.5" />
                  AI 照片初审通过
                </span>
              )}
              {(u.aiVerdict === 'uncertain' || (u.aiVerdict === 'fixed' && (u.aiConfidence ?? 0) < 75)) && u.aiReason && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-sm font-medium text-amber-900">
                  <AlertCircle className="h-3.5 w-3.5" />
                  AI 建议人工复核
                </span>
              )}
            </div>
            {u.verifyChecks && u.verifyChecks.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {u.verifyChecks.map((ck) => (
                  <span key={ck} className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-sm text-emerald-900">
                    <Check className="h-3 w-3 text-emerald-700" />
                    {ck}
                  </span>
                ))}
              </div>
            )}
            {u.aiReason && <p className="mt-1 text-sm text-slate-700">AI 照片初审：{u.aiReason}</p>}
            {u.note && <p className="mt-1 text-sm text-slate-700">{u.note}</p>}
            {u.photo && (
              <button
                type="button"
                onClick={() => onPreviewPhoto?.(assetUrl(u.photo!), `${u.nickname} 上传的现场照`)}
                className="mt-2 block"
                aria-label="点击放大查看进展照片"
              >
                <img src={assetUrl(u.photo)} alt="现场进展照片" className="h-28 rounded-xl bg-slate-100 object-cover" loading="lazy" />
              </button>
            )}
            <p className="mt-1 text-sm tabular-nums text-slate-600">{shortDateTime(u.createdAt)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
