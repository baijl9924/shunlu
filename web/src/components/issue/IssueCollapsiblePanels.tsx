import { Check, ChevronDown, Flag } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { isWalkthroughCurrentlyValid, type HandlerRole, type IssueDetail } from '../../lib/api';
import ReportTextCard, { type ReportReceiptPayload } from '../ReportTextCard';
import HandleSection from './HandleSection';
import IssueTimeline from './IssueTimeline';

type Props = {
  issue: IssueDetail;
  loggedIn: boolean;
  isGuest: boolean;
  busy: boolean;
  verifyingFixed: boolean;
  verifyError: string;
  initialHandleMode: 'none' | 'claim' | 'resolve';
  initialHandleOpen: boolean;
  handleAnchorRef: RefObject<HTMLDivElement | null>;
  onClearVerifyError: () => void;
  onLogin: () => void;
  onUpgrade: () => void;
  onEnsureSession: () => Promise<boolean>;
  onClaimOrProgress: (
    action: 'claim' | 'progress',
    roleLabel: HandlerRole,
    note: string,
    photo?: Blob,
    extra?: { handlerOrg?: string; expectedFixAt?: string },
  ) => Promise<boolean>;
  onResolveWithPhoto: (roleLabel: HandlerRole, note: string, photo: Blob, handlerOrg?: string) => Promise<boolean>;
  onSubmitRecheckStillBlocked: (photo: Blob) => Promise<boolean>;
  onReopen: (note: string, photo?: Blob) => Promise<boolean>;
  onSubmitReceipt: (payload: ReportReceiptPayload) => Promise<boolean>;
  onSubmitFlag: (reason: string) => Promise<boolean>;
  onPreviewPhoto: (src: string, caption?: string) => void;
};

/** 详情页折叠扩展区：处理进度与清理拍照、12345 反映文书与工单、处理时间线及不当内容举报 */
export default function IssueCollapsiblePanels({
  issue,
  loggedIn,
  isGuest,
  busy,
  verifyingFixed,
  verifyError,
  initialHandleMode,
  initialHandleOpen,
  handleAnchorRef,
  onClearVerifyError,
  onLogin,
  onUpgrade,
  onEnsureSession,
  onClaimOrProgress,
  onResolveWithPhoto,
  onSubmitRecheckStillBlocked,
  onReopen,
  onSubmitReceipt,
  onSubmitFlag,
  onPreviewPhoto,
}: Props) {
  const [handleOpen, setHandleOpen] = useState(initialHandleOpen);
  const [reportOpen, setReportOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagReason, setFlagReason] = useState('');

  async function handleFlagSubmit() {
    const ok = await onSubmitFlag(flagReason);
    if (ok) {
      setFlagReason('');
      setFlagOpen(false);
    }
  }

  const walkthroughValid = isWalkthroughCurrentlyValid(issue);
  const loopStep = walkthroughValid
    ? 5
    : issue.status === 'fixed'
      ? 4
      : issue.status === 'processing' || !!issue.reportTicketNo
        ? 3
        : issue.status === 'reported'
          ? 2
          : 1;
  const loopLabels = ['发现', '反映', '受理', '修好', '走通'];

  return (
    <>
      {/* 5 步整改闭环可视化进度条 */}
      <section className="card-3a p-4" aria-label="整改闭环进度">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">整改闭环与 {issue.channel} 反映</h2>
          <span className="text-xs font-bold tabular-nums text-brand">第 {loopStep} / 5 步</span>
        </div>
        <ol className="flex items-center justify-between rounded-[14px] bg-surface px-3 py-3">
          {loopLabels.map((label, idx) => {
            const stepNum = idx + 1;
            const done = stepNum <= loopStep;
            const nextCurrent = stepNum === loopStep + 1;
            return (
              <li key={label} className="contents">
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className={`mb-5 h-0.5 flex-1 ${stepNum <= loopStep ? 'bg-brand' : 'bg-[#e2e8f2]'}`}
                  />
                )}
                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold ${
                      done
                        ? 'bg-brand text-white'
                        : nextCurrent
                          ? 'border-2 border-brand bg-white text-brand'
                          : 'bg-[#e2e8f2] text-muted'
                    }`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> : stepNum}
                  </span>
                  <span className={`text-[11px] ${done ? 'font-bold text-brand-dark' : nextCurrent ? 'font-bold text-ink' : 'font-medium text-muted'}`}>
                    {label}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* 收起项 1：跟进与清理拍照 */}
      <div id="handle" ref={handleAnchorRef} tabIndex={-1} className="scroll-mt-16 space-y-2 outline-none">
        <button
          type="button"
          aria-expanded={handleOpen}
          onClick={() => setHandleOpen((v) => !v)}
          className="card-3a flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-left active:bg-slate-50"
        >
          <span className="min-w-0">
            <span className="block text-base font-semibold text-ink">处理进度与清理拍照</span>
            <span className="block text-xs text-slate-600">
              {issue.handlerOrg
                ? `${issue.handlerOrg}处理中`
                : issue.handlerName
                  ? `${issue.handlerName}正在跟进`
                  : '我来跟进 / 上传清理后照片'}
            </span>
          </span>
          <ChevronDown className={`h-5 w-5 shrink-0 text-slate-500 transition-transform ${handleOpen ? 'rotate-180' : ''}`} />
        </button>
        {handleOpen && (
          <HandleSection
            issue={issue}
            isGuest={isGuest}
            busy={busy}
            verifyingFixed={verifyingFixed}
            verifyError={verifyError}
            initialMode={initialHandleMode}
            onClearVerifyError={onClearVerifyError}
            onUpgrade={onUpgrade}
            onEnsureSession={onEnsureSession}
            onClaimOrProgress={onClaimOrProgress}
            onResolveWithPhoto={onResolveWithPhoto}
            onSubmitRecheckStillBlocked={onSubmitRecheckStillBlocked}
            onReopen={onReopen}
            onPreviewPhoto={onPreviewPhoto}
          />
        )}
      </div>

      {/* 收起项 2：12345 / 12315 反映文书与工单回执 */}
      <div tabIndex={-1} className="space-y-2 outline-none">
        <button
          type="button"
          aria-expanded={reportOpen}
          onClick={() => setReportOpen((v) => !v)}
          className="card-3a flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-left active:bg-slate-50"
        >
          <span className="min-w-0">
            <span className="block text-base font-semibold text-ink">{issue.channel} 反映文书与工单记录</span>
            <span className="block text-xs text-slate-600">
              {issue.reportTicketNo ? `已登记工单：${issue.reportTicketNo}` : '一键复制带法条依据的反映文书、登记受理单号'}
            </span>
          </span>
          <ChevronDown className={`h-5 w-5 shrink-0 text-slate-500 transition-transform ${reportOpen ? 'rotate-180' : ''}`} />
        </button>
        {reportOpen && (
          <ReportTextCard
            text={issue.reportText}
            channel={issue.channel}
            issue={issue}
            loggedIn={loggedIn}
            isGuest={isGuest}
            reported={issue.reportedByMe}
            fixed={issue.status === 'fixed'}
            busy={busy}
            onLogin={onLogin}
            onUpgrade={onUpgrade}
            onSubmitReceipt={onSubmitReceipt}
            onPreviewPhoto={onPreviewPhoto}
          />
        )}
      </div>

      {/* 收起项 3：处理记录时间线 */}
      <div tabIndex={-1} className="space-y-2 outline-none">
        <button
          type="button"
          aria-expanded={timelineOpen}
          onClick={() => setTimelineOpen((v) => !v)}
          className="flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left active:bg-slate-50"
        >
          <span className="min-w-0">
            <span className="block text-base font-semibold text-ink">查看处理记录（{issue.updates.length} 条）</span>
            <span className="block text-xs text-slate-600">展开查看历次反映、跟进、复查与走通记录</span>
          </span>
          <ChevronDown className={`h-5 w-5 shrink-0 text-slate-500 transition-transform ${timelineOpen ? 'rotate-180' : ''}`} />
        </button>
        {timelineOpen && <IssueTimeline issue={issue} onPreviewPhoto={onPreviewPhoto} />}
      </div>

      {/* 不当内容举报入口 */}
      <div className="pt-1 text-center">
        {!flagOpen ? (
          <button
            type="button"
            onClick={() => setFlagOpen(true)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-slate-600 hover:text-red-700"
          >
            <Flag className="h-3.5 w-3.5" />
            举报虚假网图或不当内容
          </button>
        ) : (
          <div className="rounded-2xl bg-white p-3.5 text-left">
            <p className="text-sm font-semibold text-ink">举报这条记录</p>
            <p className="mt-0.5 text-xs text-slate-600">如发现网络盗图、广告引流或辱骂内容，请说明情况以便管理员核查下架。</p>
            <input
              value={flagReason}
              onChange={(e) => setFlagReason(e.target.value)}
              maxLength={120}
              aria-label="举报原因"
              placeholder="如：使用网络截图冒充实拍 / 包含广告引流"
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm text-ink outline-none focus:border-brand focus:bg-white"
            />
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleFlagSubmit}
                className="min-h-10 flex-1 rounded-xl bg-red-600 text-sm font-semibold text-white disabled:opacity-50"
              >
                提交举报
              </button>
              <button
                type="button"
                onClick={() => {
                  setFlagOpen(false);
                  setFlagReason('');
                }}
                className="min-h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700"
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
