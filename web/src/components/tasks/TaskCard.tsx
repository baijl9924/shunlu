import {
  AlertCircle,
  BadgeCheck,
  Building2,
  Camera,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Footprints,
  Loader2,
  ReceiptText,
  UserCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  assetUrl,
  formatFreshnessLine,
  HANDLER_ROLES,
  shouldShowPassPill,
  timeAgo,
  verifierProfileLabel,
  type ActionableIssue,
  type HandlerRole,
} from '../../lib/api';
import { formatDistance } from '../../lib/geo';
import { AiVerifiedBadge, PassabilityPill, StatusBadge, UserVerifiedBadge } from '../IssueCard';

const QUICK_CLAIM_NOTES = [
  '已顺手将占道单车挪至停车区',
  '已联系物业/校园后勤跟进处理',
  '正在现场核实与清理障碍',
];

type Props = {
  item: ActionableIssue;
  busyKey: string;
  isClaimOpen: boolean;
  roleLabel: HandlerRole;
  claimNote: string;
  claimError?: string;
  onToggleClaim: () => void;
  onRoleChange: (role: HandlerRole) => void;
  onClaimNoteChange: (note: string) => void;
  onQuickPassability: (status: 'passable' | 'blocked') => void;
  onSubmitClaim: () => void;
};

/** 处理台单条任务卡片：聚焦 2 个核心通行确认动作 + 轻量化认领与拍照验真底栏 */
export default function TaskCard({
  item,
  busyKey,
  isClaimOpen,
  roleLabel,
  claimNote,
  claimError,
  onToggleClaim,
  onRoleChange,
  onClaimNoteChange,
  onQuickPassability,
  onSubmitClaim,
}: Props) {
  const showPassPill = shouldShowPassPill(item);
  const isProgress = item.status === 'processing';
  const isStructuralHazard = item.severity >= 3 || /坡道|台阶|电梯|塌陷|破损|坑洼/.test(`${item.category}${item.title}`);
  const freshness = formatFreshnessLine(item);
  const awaitingWalkthrough = item.status === 'fixed' && !item.userVerifiedAt;

  const metaParts: string[] = [];
  if (item.distanceMeters !== null) metaParts.push(formatDistance(item.distanceMeters));
  if ((item.recurrenceCount ?? 0) >= 2) metaParts.push(`反复受阻 ${item.recurrenceCount} 次`);
  if (item.status !== 'fixed' && item.daysSinceReported !== null) {
    metaParts.push(item.daysSinceReported >= 1 ? `已反映 ${item.daysSinceReported} 天` : '今日已反映');
    if (item.slaStatus === 'overdue_accept') metaParts.push('超期未受理');
    else if (!showPassPill) metaParts.push('待回看');
  } else {
    if (item.status !== 'fixed' && !showPassPill) metaParts.push('待路人确认');
    metaParts.push(timeAgo(item.createdAt));
  }

  return (
    <article className="rounded-2xl border border-slate-200/90 bg-white p-3.5">
      <div className="flex gap-3">
        <Link to={`/issue/${item.id}`} className="shrink-0">
          <img
            src={assetUrl(item.photo)}
            alt={item.title}
            width={80}
            height={80}
            className="h-20 w-20 rounded-xl bg-slate-100 object-cover"
            loading="lazy"
          />
        </Link>
        <div className="min-w-0 flex-1">
          {/* 最多 2 枚核心胶囊 */}
          <div className="flex items-center gap-1.5">
            <StatusBadge status={item.status} />
            {showPassPill ? (
              <PassabilityPill passStatus={item.passStatus} passAt={item.passAt} passNearby={item.passNearby} compact />
            ) : item.status === 'fixed' && item.userVerifiedAt ? (
              <UserVerifiedBadge profile={item.userVerifiedProfile} compact />
            ) : item.aiVerifiedFixed && item.status === 'fixed' ? (
              <AiVerifiedBadge compact />
            ) : null}
          </div>

          <Link to={`/issue/${item.id}`} className="mt-1.5 line-clamp-2 text-[15px] font-semibold leading-snug text-ink">
            {item.title}
          </Link>

          <p className="mt-1 truncate text-[12px] text-slate-600">{item.address || item.city || '查看位置详情'}</p>
          <p className="mt-0.5 truncate text-[12px] tabular-nums text-slate-600">{freshness.text}</p>
          <p className="mt-0.5 truncate text-[12px] tabular-nums text-slate-600">{metaParts.join(' · ')}</p>
        </div>
      </div>

      {/* 若已登记工单或有人认领处理，展示责任摘要 */}
      {(item.handlerName || item.handlerOrg || item.reportTicketNo) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2.5 text-[12.5px] text-slate-700">
          {item.reportTicketNo && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <ReceiptText className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              工单 {item.reportTicketNo}
            </span>
          )}
          {item.handlerOrg && (
            <span className="inline-flex items-center gap-1 font-medium text-ink">
              <Building2 className="h-3.5 w-3.5 shrink-0 text-brand" />
              {item.handlerOrg}
            </span>
          )}
          {item.handlerName && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <UserCheck className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="font-semibold text-ink">{item.handlerName}</span>
              {item.handlerRole && <span className="text-brand">（{item.handlerRole}）</span>}
            </span>
          )}
        </div>
      )}

      {item.status !== 'fixed' ? (
        <>
          {/* 主操作行：仅保留 2 枚清晰通行确认按钮；设施破损/严重隐患克制弱化「可通行」视觉权重，避免与塌陷现场冲突 */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!!busyKey}
              onClick={() => onQuickPassability('passable')}
              aria-label={`确认「${item.title}」现在可以走了`}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold transition active:scale-[0.98] disabled:opacity-50 ${
                isStructuralHazard
                  ? 'border border-teal-700/35 bg-teal-50 text-teal-900 active:bg-teal-100'
                  : 'bg-teal-700 text-white active:bg-teal-800'
              }`}
            >
              {busyKey === `pass:${item.id}:passable` ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              )}
              现在可以走了
            </button>
            <button
              type="button"
              disabled={!!busyKey}
              onClick={() => onQuickPassability('blocked')}
              aria-label={`确认「${item.title}」目前仍挡道`}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[13px] font-semibold text-rose-800 transition active:scale-[0.98] active:bg-rose-100 disabled:opacity-50"
            >
              {busyKey === `pass:${item.id}:blocked` ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              目前仍挡道
            </button>
          </div>

          {/* 轻量化二级操作栏（去重块面按钮，仅保留克制文字链接与 44px 触控高度） */}
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
            <button
              type="button"
              disabled={!!busyKey}
              aria-expanded={isClaimOpen}
              aria-label={`${isProgress ? '更新处理进展' : '认领处理'}「${item.title}」`}
              onClick={onToggleClaim}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold transition disabled:opacity-50 ${
                isClaimOpen ? 'bg-brand-soft text-brand' : 'text-brand hover:bg-brand-soft/50'
              }`}
            >
              <ClipboardCheck className="h-4 w-4 shrink-0" />
              {isProgress ? '更新处理进展' : '认领处理'}
            </button>
            <Link
              to={`/issue/${item.id}?action=resolve#handle`}
              aria-label={`上传现场照并办结「${item.title}」`}
              className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Camera className="h-3.5 w-3.5 text-slate-500" />
              上传整改照初审
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>
          </div>

          {isClaimOpen && (
            <div className="mt-2 space-y-2.5 rounded-xl border border-slate-200 bg-surface p-3">
              <div className="flex flex-wrap gap-1.5">
                {HANDLER_ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={roleLabel === r}
                    onClick={() => onRoleChange(r)}
                    className={`min-h-9 rounded-full border px-3 text-[12px] font-semibold transition ${
                      roleLabel === r
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                value={claimNote}
                onChange={(e) => onClaimNoteChange(e.target.value)}
                maxLength={200}
                placeholder={isProgress ? '填写最新处理进展说明（至少 4 字）' : '写一句处理计划或措施（可选）'}
                aria-invalid={!!claimError}
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13.5px] text-ink outline-none focus:border-brand"
              />
              {claimError && (
                <p role="alert" className="text-[12.5px] font-medium text-rose-700">
                  {claimError}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_CLAIM_NOTES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onClaimNoteChange(preset)}
                    className="min-h-8 rounded-full border border-slate-200 bg-white px-2.5 text-[12px] text-slate-700 active:bg-slate-100"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={!!busyKey}
                onClick={onSubmitClaim}
                className="min-h-11 w-full rounded-xl bg-brand text-[13.5px] font-semibold text-white active:bg-brand-dark disabled:opacity-50"
              >
                {busyKey === `claim:${item.id}` ? '提交中…' : isProgress ? '提交处理进展' : '确认认领 · 标为处理中'}
              </button>
            </div>
          )}
        </>
      ) : awaitingWalkthrough ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[12.5px]">
          <span className="min-w-0 flex-1 truncate font-medium text-teal-800">
            仅照片初审通过 · 缺轮椅/视障实测
          </span>
          <Link
            to={`/issue/${item.id}?action=walkthrough#walkthrough`}
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl bg-teal-700 px-3 text-[12.5px] font-semibold text-white active:bg-teal-800"
          >
            <Footprints className="h-3.5 w-3.5" />
            去实测验收 (+25)
          </Link>
        </div>
      ) : (
        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[12.5px]">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
            <BadgeCheck className="h-4 w-4 text-emerald-700" />
            {verifierProfileLabel(item.userVerifiedProfile)}实测确认可通行
          </span>
          <Link to={`/issue/${item.id}`} className="inline-flex min-h-10 items-center gap-0.5 font-semibold text-brand">
            查看证据链
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      )}
    </article>
  );
}
