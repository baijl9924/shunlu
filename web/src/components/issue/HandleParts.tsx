import { Building2, CalendarClock, Camera, RotateCcw, UserCheck } from 'lucide-react';
import { assetUrl, formatMonthDayCST, isWalkthroughCurrentlyValid, timeAgo, type IssueDetail } from '../../lib/api';

const CLOSED_LOOP_STEPS = [
  { key: 'discovered', label: '发现' },
  { key: 'reported', label: '已反映' },
  { key: 'processing', label: '受理中' },
  { key: 'photo_fixed', label: '照片初审' },
  { key: 'walkthrough', label: '实测走通' },
] as const;

function currentClosedLoopStage(
  issue: Pick<IssueDetail, 'status' | 'category' | 'userVerifiedAt' | 'userVerifiedProfile' | 'verifiedProfiles' | 'reportedAt' | 'handlerName' | 'handlerOrg'>,
): number {
  if (isWalkthroughCurrentlyValid(issue)) return 4;
  if (issue.status === 'fixed') return 3;
  if (issue.status === 'processing' || issue.handlerName || issue.handlerOrg) return 2;
  if (issue.status === 'reported' || issue.reportedAt) return 1;
  return 0;
}

/** 五阶段闭环进度条：明确区分「照片初审」与「实测走通」 */
export function HandleProgressStepper({
  issue,
}: {
  issue: Pick<IssueDetail, 'status' | 'category' | 'userVerifiedAt' | 'userVerifiedProfile' | 'verifiedProfiles' | 'reportedAt' | 'handlerName' | 'handlerOrg'>;
}) {
  const stepIndex = currentClosedLoopStage(issue);
  return (
    <ol className="mt-3.5 grid grid-cols-5 gap-1" aria-label="问题闭环处理五阶段">
      {CLOSED_LOOP_STEPS.map((st, idx) => {
        const active = idx <= stepIndex;
        const current = idx === stepIndex;
        const barColor = !active
          ? 'bg-slate-200'
          : st.key === 'walkthrough'
            ? 'bg-emerald-700'
            : st.key === 'photo_fixed'
              ? 'bg-slate-600'
              : st.key === 'processing'
                ? 'bg-brand'
                : st.key === 'reported'
                  ? 'bg-amber-700'
                  : 'bg-red-600';
        return (
          <li key={st.key} aria-current={current ? 'step' : undefined} className="text-center">
            <div aria-hidden className={`h-1.5 rounded-full transition-colors ${barColor}`} />
            <span
              className={`mt-1.5 block text-xs leading-tight sm:text-sm ${
                current ? 'font-bold text-ink' : active ? 'font-medium text-slate-700' : 'text-slate-500'
              }`}
            >
              {st.label}
              <span className="sr-only">（{current ? '当前阶段' : active ? '已完成' : '未开始'}）</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 当前处理人 / 责任单位与预计整改时限摘要 */
export function HandlerSummaryCard({ issue }: { issue: IssueDetail }) {
  if (!issue.handlerName && !issue.handlerOrg) return null;
  const isOverdueFix = issue.slaStatus === 'overdue_fix';
  return (
    <div className="mt-3.5 border-t border-slate-100 pt-3 text-sm text-slate-700">
      <div className="flex flex-wrap items-center gap-1.5">
        <UserCheck className="h-4 w-4 shrink-0 text-brand" />
        <span className="font-semibold text-ink">{issue.handlerName || '已受理'}</span>
        {issue.handlerRole && (
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-sm font-medium text-brand">
            {issue.handlerRole}
          </span>
        )}
        {issue.handledAt && <span className="ml-auto text-sm tabular-nums text-slate-600">{timeAgo(issue.handledAt)}更新</span>}
      </div>
      {(issue.handlerOrg || issue.expectedFixAt || isOverdueFix) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-slate-700">
          {issue.handlerOrg && (
            <span className="inline-flex items-center gap-1 font-medium text-ink">
              <Building2 className="h-3.5 w-3.5 text-slate-500" />
              责任单位：{issue.handlerOrg}
            </span>
          )}
          {issue.expectedFixAt && (
            <span className="inline-flex items-center gap-1 text-slate-700">
              <CalendarClock className="h-3.5 w-3.5 text-slate-500" />
              预计 {formatMonthDayCST(issue.expectedFixAt)} 前完成
            </span>
          )}
          {isOverdueFix && (
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-sm font-semibold text-rose-800">
              处理超期（已超 {issue.overdueDays || 1} 天）
            </span>
          )}
        </div>
      )}
      {issue.handlerNote && <p className="mt-1.5 leading-relaxed text-slate-700">{issue.handlerNote}</p>}
    </div>
  );
}

/** 整改前后照片初审对比卡片（诚实标明照片初审边界，支持放大查看大图） */
export function BeforeAfterCompareCard({
  beforePhoto,
  afterPhoto,
  aiVerifyNote,
  userVerified,
  onPreviewPhoto,
}: {
  beforePhoto: string;
  afterPhoto: string;
  aiVerifyNote?: string;
  userVerified?: boolean;
  onPreviewPhoto?: (src: string, caption?: string) => void;
}) {
  return (
    <div className="mt-3.5 border-t border-slate-100 pt-3.5">
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onPreviewPhoto?.(assetUrl(beforePhoto), '处理前原图')}
          className="text-left"
          aria-label="放大查看处理前原图"
        >
          <span className="mb-1.5 inline-block rounded-md bg-ink px-2 py-0.5 text-sm font-semibold text-white">
            处理前原图
          </span>
          <img
            src={assetUrl(beforePhoto)}
            alt="处理前原问题照"
            className="h-28 w-full rounded-xl bg-slate-100 object-cover"
            loading="lazy"
          />
        </button>
        <button
          type="button"
          onClick={() => onPreviewPhoto?.(assetUrl(afterPhoto), '处理后现场照')}
          className="text-left"
          aria-label="放大查看处理后现场照"
        >
          <span className="mb-1.5 inline-block rounded-md bg-slate-600 px-2 py-0.5 text-sm font-semibold text-white">
            处理后现场照
          </span>
          <img
            src={assetUrl(afterPhoto)}
            alt="处理后现场照"
            className="h-28 w-full rounded-xl bg-slate-100 object-cover"
            loading="lazy"
          />
        </button>
      </div>
      {aiVerifyNote && (
        <p className="mt-2.5 flex items-start gap-1.5 text-sm leading-relaxed text-slate-700">
          <Camera className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
          <span>
            照片核对结果：{aiVerifyNote}
            {!userVerified ? '（仅代表画面障碍物移除，请以实际使用者现场走通为准）' : ''}
          </span>
        </p>
      )}
    </div>
  );
}

/** 已整改状态下的问题复发重开面板 */
export function ReopenPanel({
  open,
  isGuest,
  needPhotoToReopen,
  busy,
  note,
  onNoteChange,
  onToggleOpen,
  onCancel,
  onUpgrade,
  onSubmitText,
  onPickPhoto,
}: {
  open: boolean;
  isGuest: boolean;
  needPhotoToReopen: boolean;
  busy: boolean;
  note: string;
  onNoteChange: (val: string) => void;
  onToggleOpen: () => void;
  onCancel: () => void;
  onUpgrade: () => void;
  onSubmitText: () => void;
  onPickPhoto: () => void;
}) {
  return (
    <div className="mt-3.5">
      {!open ? (
        <button
          type="button"
          disabled={busy}
          aria-expanded={false}
          onClick={onToggleOpen}
          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-4 w-4" />
          障碍复发了？重新开启处理
        </button>
      ) : (
        <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3">
          {isGuest ? (
            <div className="flex items-center justify-between gap-2 text-sm text-amber-950">
              <span>访客可先点上方「目前仍挡道」提醒视障朋友；正式账号可重新开启处理。</span>
              <button
                type="button"
                onClick={onUpgrade}
                className="min-h-10 shrink-0 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white"
              >
                去转正
              </button>
            </div>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-amber-950">
                {needPhotoToReopen
                  ? '该点此前已有人走通、照片核对清理或由管理员办结，请填写复发说明并上传最新现场照片后重新开启。'
                  : '共享单车等动态占压若反复出现，请简述复发情况（至少 4 字）或附现场照后重新开启。'}
              </p>
              <input
                value={note}
                disabled={busy}
                onChange={(e) => onNoteChange(e.target.value)}
                maxLength={200}
                aria-label="说明复发情况"
                placeholder="说明复发情况，如：今天早高峰盲道又停满单车"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink outline-none focus:border-brand"
              />
              <div className="flex gap-2">
                {needPhotoToReopen ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onPickPhoto}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand text-sm font-semibold text-white active:bg-brand-dark disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />
                    拍照凭证并重开处理
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onSubmitText}
                      className="min-h-11 flex-1 rounded-xl bg-brand text-sm font-semibold text-white active:bg-brand-dark disabled:opacity-50"
                    >
                      确认重开待处理
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onPickPhoto}
                      className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 text-sm font-semibold text-amber-900"
                    >
                      <Camera className="h-4 w-4" />
                      配图重开
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCancel}
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
                >
                  取消
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
