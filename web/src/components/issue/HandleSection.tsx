import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDateInputCST, formatElapsedZh, HANDLER_ROLES, isStructuralHazard, type HandlerRole, type IssueDetail } from '../../lib/api';
import { compressImage } from '../../lib/image';
import { useApp } from '../../lib/store';
import { BeforeAfterCompareCard, HandleProgressStepper, HandlerSummaryCard, ReopenPanel } from './HandleParts';

const CLAIM_PRESETS = [
  '已顺手将占道单车移至停车区',
  '已联系物业/校园后勤安排维修',
  '已通过 12345 持续跟进处理中',
  '正在现场协助清理与设置临时警示',
];

const RESOLVE_PRESETS = [
  '已将占道车辆全部清理，盲道恢复畅通',
  '物业/市政已完成坡道与盲道修复',
  '现场障碍已彻底清除，可安全通行',
];

type Mode = 'none' | 'claim' | 'resolve' | 'reopen';

type Props = {
  issue: IssueDetail;
  isGuest: boolean;
  busy: boolean;
  verifyingFixed: boolean;
  verifyError: string;
  initialMode?: Mode;
  onClearVerifyError: () => void;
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
  onPreviewPhoto?: (src: string, caption?: string) => void;
};

export default function HandleSection({
  issue,
  isGuest,
  busy,
  verifyingFixed,
  verifyError,
  initialMode = 'none',
  onClearVerifyError,
  onUpgrade,
  onEnsureSession,
  onClaimOrProgress,
  onResolveWithPhoto,
  onSubmitRecheckStillBlocked,
  onReopen,
  onPreviewPhoto,
}: Props) {
  const { toast } = useApp();
  const [mode, setMode] = useState<Mode>(issue.status === 'fixed' ? 'none' : initialMode);
  const [roleLabel, setRoleLabel] = useState<HandlerRole>('热心路人');
  const [handlerOrg, setHandlerOrg] = useState(issue.handlerOrg || '');
  const [expectedFixDate, setExpectedFixDate] = useState(formatDateInputCST(issue.expectedFixAt));
  const [note, setNote] = useState('');
  const [reopenNote, setReopenNote] = useState('');
  const resolveFileRef = useRef<HTMLInputElement>(null);
  const progressFileRef = useRef<HTMLInputElement>(null);
  const recheckFileRef = useRef<HTMLInputElement>(null);
  const reopenFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHandlerOrg(issue.handlerOrg || '');
    setExpectedFixDate(formatDateInputCST(issue.expectedFixAt));
  }, [issue.id, issue.handlerOrg, issue.expectedFixAt]);

  useEffect(() => {
    if (issue.status === 'fixed' && (mode === 'claim' || mode === 'resolve')) setMode('none');
    if (issue.status !== 'fixed' && mode === 'reopen') setMode('none');
  }, [issue.status, mode]);

  let lastReopenIdx = -1;
  for (let idx = issue.updates.length - 1; idx >= 0; idx--) {
    if (issue.updates[idx].type === 'reopened' || issue.updates[idx].type === 'walkthrough_failed') {
      lastReopenIdx = idx;
      break;
    }
  }
  const currentCycleUpdates = lastReopenIdx >= 0 ? issue.updates.slice(lastReopenIdx + 1) : issue.updates;
  const verifiedUpdate = [...currentCycleUpdates]
    .reverse()
    .find((u) => u.photo && (u.type === 'fixed' || (u.aiVerdict === 'fixed' && (u.aiConfidence ?? 0) >= 75)));

  const resolveElapsed =
    issue.status === 'fixed' && issue.resolvedAt && issue.resolvedAt > issue.createdAt
      ? formatElapsedZh(issue.resolvedAt - issue.createdAt)
      : '';

  const isAlreadyProcessing = issue.status === 'processing';
  const needPhotoToReopen = (!!issue.aiVerifiedFixed || !!issue.isAdminResolved) && !issue.canManage;

  async function submitClaim(photo?: Blob) {
    const action = isAlreadyProcessing ? 'progress' : 'claim';
    const ok = await onClaimOrProgress(action, roleLabel, note.trim(), photo, {
      handlerOrg: handlerOrg.trim() || undefined,
      expectedFixAt: expectedFixDate || undefined,
    });
    if (ok) {
      setNote('');
      setMode('none');
    }
  }

  async function submitReopen(photo?: Blob) {
    const ok = await onReopen(reopenNote.trim(), photo);
    if (ok) {
      setReopenNote('');
      setMode('none');
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="问题处理与照片初审">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-[15px] font-bold text-ink">
          <Wrench className="h-4 w-4 shrink-0 text-brand" />
          <span className="truncate">问题处理与照片初审</span>
        </h2>
        {issue.status === 'fixed' && issue.userVerifiedAt ? (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold text-emerald-900">
            <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
            实测可通行
          </span>
        ) : issue.aiVerifiedFixed && issue.status === 'fixed' ? (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[12px] font-semibold text-teal-900">
            <Camera className="h-3.5 w-3.5 shrink-0 text-teal-700" />
            AI初审·待实测
          </span>
        ) : resolveElapsed ? (
          <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-emerald-800">
            耗时 {resolveElapsed} 解决
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-0.5 text-[12px] font-semibold text-brand">
            +10~20 分
          </span>
        )}
      </div>

      <HandleProgressStepper issue={issue} />
      <HandlerSummaryCard issue={issue} />
      {issue.status === 'fixed' && verifiedUpdate?.photo && (
        <BeforeAfterCompareCard
          beforePhoto={issue.photo}
          afterPhoto={verifiedUpdate.photo}
          aiVerifyNote={issue.aiVerifyNote}
          userVerified={!!issue.userVerifiedAt}
          onPreviewPhoto={onPreviewPhoto}
        />
      )}

      {isGuest && issue.status !== 'fixed' && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-950">
          <span>访客可体验认领处理与提交现场照，但结案需升级正式账号。</span>
          <button type="button" onClick={onUpgrade} className="min-h-9 shrink-0 px-1 font-semibold text-brand underline">
            去转正
          </button>
        </div>
      )}

      {verifyingFixed && (
        <div
          className="mt-3 flex items-center gap-2 rounded-xl border border-brand/25 bg-brand-soft px-3 py-2.5 text-[13px] font-medium text-brand"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span>AI 正在对比原问题照与处理后新照，核验障碍是否已真正清理…</span>
        </div>
      )}

      {verifyError && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-red-900" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-red-950">AI 前后对比未通过</p>
            <p className="mt-0.5">{verifyError}</p>
          </div>
          <button type="button" onClick={onClearVerifyError} className="min-h-9 shrink-0 px-1 text-[12px] font-semibold text-red-700 underline">
            知道了
          </button>
        </div>
      )}

      <input
        ref={resolveFileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) {
            onClearVerifyError();
            try {
              const compressed = await compressImage(f);
              const ok = await onResolveWithPhoto(roleLabel, note.trim(), compressed, handlerOrg.trim() || undefined);
              if (ok) {
                setNote('');
                setMode('none');
              }
            } catch (err) {
              toast((err as Error).message || '图片处理失败，请重新选择常见格式照片');
            }
          }
        }}
      />
      <input
        ref={progressFileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) {
            try {
              await submitClaim(await compressImage(f));
            } catch (err) {
              toast((err as Error).message || '图片处理失败，请重新选择常见格式照片');
            }
          }
        }}
      />
      <input
        ref={recheckFileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) {
            try {
              await onSubmitRecheckStillBlocked(await compressImage(f));
            } catch (err) {
              toast((err as Error).message || '图片处理失败，请重新选择常见格式照片');
            }
          }
        }}
      />
      <input
        ref={reopenFileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) {
            try {
              await submitReopen(await compressImage(f));
            } catch (err) {
              toast((err as Error).message || '图片处理失败，请重新选择常见格式照片');
            }
          }
        }}
      />

      {issue.status !== 'fixed' ? (
        <>
          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              aria-expanded={mode === 'claim'}
              onClick={async () => {
                if (!(await onEnsureSession())) return;
                setMode((m) => (m === 'claim' ? 'none' : 'claim'));
              }}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[13.5px] font-semibold transition active:scale-[0.98] disabled:opacity-50 ${
                mode === 'claim' ? 'bg-brand-dark text-white' : 'bg-brand text-white active:bg-brand-dark'
              }`}
            >
              <ClipboardCheck className="h-4 w-4 shrink-0" />
              {isAlreadyProcessing ? (issue.isHandler ? '更新处理进展' : '补充处理进展') : '我来认领处理'}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-expanded={mode === 'resolve'}
              onClick={async () => {
                if (!(await onEnsureSession())) return;
                setMode((m) => (m === 'resolve' ? 'none' : 'resolve'));
              }}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[13.5px] font-semibold transition active:scale-[0.98] disabled:opacity-50 ${
                mode === 'resolve' ? 'bg-emerald-800 text-white' : 'bg-emerald-700 text-white active:bg-emerald-800'
              }`}
            >
              {verifyingFixed ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
              {verifyingFixed ? '照片初审中…' : '已清理·照片初审'}
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!(await onEnsureSession())) return;
              recheckFileRef.current?.click();
            }}
            className="mt-2.5 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <XCircle className="h-4 w-4 text-slate-500" />
            路过拍照复查：还是老样子（+20 分）
          </button>

          {mode === 'claim' && (
            <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
              <div>
                <p className="mb-1.5 text-[12.5px] font-semibold text-ink">选择你的处理身份</p>
                <div className="flex flex-wrap gap-1.5">
                  {HANDLER_ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={roleLabel === r}
                      onClick={() => setRoleLabel(r)}
                      className={`min-h-9 rounded-full border px-3 text-[12px] font-semibold transition ${
                        roleLabel === r ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-slate-700" htmlFor="handle-org-input">
                    责任 / 受理单位（可选）
                  </label>
                  <input
                    id="handle-org-input"
                    value={handlerOrg}
                    onChange={(e) => setHandlerOrg(e.target.value)}
                    maxLength={40}
                    placeholder="如：吉大后勤保障处 / 朝阳区市政"
                    className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-slate-700" htmlFor="handle-expected-date">
                    预计整改完成日期（可选）
                  </label>
                  <input
                    id="handle-expected-date"
                    type="date"
                    value={expectedFixDate}
                    onChange={(e) => setExpectedFixDate(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand focus:bg-white"
                  />
                </div>
              </div>
              <div>
                <p className="mb-1 text-[12.5px] font-semibold text-ink">处理措施 / 进度说明</p>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    isAlreadyProcessing
                      ? '填写最新处理进展说明（至少 4 字，或直接配图）'
                      : '写明你准备如何处理，或已对接了哪方（如物业/校园后勤/城管）'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-[13.5px] text-ink outline-none focus:border-brand focus:bg-white"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CLAIM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setNote(preset)}
                      className="min-h-8 rounded-full border border-slate-200 bg-white px-2.5 text-[12px] text-slate-700 active:bg-brand-soft active:text-brand"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submitClaim()}
                  className="min-h-11 flex-1 rounded-xl bg-brand text-[13.5px] font-semibold text-white active:bg-brand-dark disabled:opacity-50"
                >
                  {isAlreadyProcessing ? '提交处理进展' : '确认认领 · 标为处理中'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => progressFileRef.current?.click()}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-brand/30 bg-white px-3 text-[13px] font-semibold text-brand active:bg-brand-soft disabled:opacity-50"
                  title="附带处理现场照片"
                >
                  <Camera className="h-4 w-4" />
                  配图提交
                </button>
              </div>
            </div>
          )}

          {mode === 'resolve' && (
            <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
              <p className="text-[13px] leading-relaxed text-slate-700">
                上传处理后的现场照片，AI 会自动与<b>原问题照对比初审</b>并打码（+20 分）。
                {isStructuralHazard(issue.category)
                  ? '该类属于设施结构隐患，照片初审后仍会邀请轮椅/视障使用者实地走通验收，才会标为「实测可通行」。'
                  : '照片初审通过后，也欢迎轮椅/视障使用者实地走一遍确认畅通。'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {HANDLER_ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={roleLabel === r}
                    onClick={() => setRoleLabel(r)}
                    className={`min-h-9 rounded-full border px-3 text-[12px] font-semibold transition ${
                      roleLabel === r ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                value={handlerOrg}
                onChange={(e) => setHandlerOrg(e.target.value)}
                maxLength={40}
                placeholder="可选：完成整改的责任单位，如：校园后勤维修班"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-[13px] text-ink outline-none focus:border-emerald-700 focus:bg-white"
              />
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
                placeholder="简述处理结果（可选），如：已将单车移至划定停车框"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-[13.5px] text-ink outline-none focus:border-emerald-700 focus:bg-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {RESOLVE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNote(preset)}
                    className="min-h-8 rounded-full border border-slate-200 bg-white px-2.5 text-[12px] text-slate-700 active:bg-emerald-50 active:text-emerald-800"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => resolveFileRef.current?.click()}
                className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-[14px] font-semibold text-white active:bg-teal-800 disabled:opacity-50"
              >
                <Camera className="h-4 w-4" />
                上传整改后照片并提交 AI 照片初审
              </button>
            </div>
          )}
        </>
      ) : (
        <ReopenPanel
          open={mode === 'reopen'}
          isGuest={isGuest}
          needPhotoToReopen={needPhotoToReopen}
          busy={busy}
          note={reopenNote}
          onNoteChange={setReopenNote}
          onToggleOpen={async () => {
            if (!(await onEnsureSession())) return;
            setMode('reopen');
          }}
          onCancel={() => setMode('none')}
          onUpgrade={onUpgrade}
          onSubmitText={() => submitReopen()}
          onPickPhoto={() => reopenFileRef.current?.click()}
        />
      )}
    </section>
  );
}
