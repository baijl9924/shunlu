import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Phone,
  ReceiptText,
  UserPen,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { assetUrl, formatMonthDayCST, REPORT_CHANNELS, timeAgo, type IssueDetail } from '../lib/api';
import { compressImage } from '../lib/image';
import { useApp } from '../lib/store';
import { useArrowNav } from '../lib/useArrowNav';

const SCRIPT_MODES = ['initial', 'followup'] as const;

export type ReportReceiptPayload = {
  channelUsed: string;
  ticketNo: string;
  note: string;
  photo?: Blob;
};

type IssueTrackInfo = Pick<
  IssueDetail,
  | 'title'
  | 'address'
  | 'category'
  | 'createdAt'
  | 'reportedAt'
  | 'reportChannelUsed'
  | 'reportTicketNo'
  | 'reportReceiptPhoto'
  | 'reportSubmittedBy'
  | 'handlerOrg'
  | 'expectedFixAt'
  | 'slaStatus'
  | 'overdueDays'
  | 'status'
  | 'canEditReportReceipt'
>;

function buildFollowupText(issue: IssueTrackInfo, channel: string, name: string, phone: string): string {
  const submitDate = issue.reportedAt
    ? new Date(issue.reportedAt).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
    : '近期';
  const elapsedDays = issue.reportedAt ? Math.max(1, Math.floor((Date.now() - issue.reportedAt) / 86400_000)) : 1;
  const ch = issue.reportChannelUsed || `${channel} 热线`;
  const ticketPart = issue.reportTicketNo ? `（工单编号：${issue.reportTicketNo}）` : '';
  const orgPart = issue.handlerOrg ? `，此前显示由「${issue.handlerOrg}」跟进` : '';
  const deadlinePart =
    issue.slaStatus === 'overdue_fix' && issue.expectedFixAt
      ? `（原预计 ${formatMonthDayCST(issue.expectedFixAt)} 前办结，现已超期）`
      : '';
  const contactName = name || '【姓名】';
  const contactPhone = phone || '【电话】';
  return `您好，我于${submitDate}通过${ch}${ticketPart}反映「${issue.address || '该处'}」存在的无障碍隐患（${issue.category}：${issue.title}）${orgPart}${deadlinePart}。截至目前已过去约 ${elapsedDays} 天，问题仍影响轮椅和视障人士安全通行，恳请核查当前具体受理责任单位、整改方案及最新办结时限，并及时回复进展。反映人：${contactName}，联系电话：${contactPhone}。`;
}

/** 反映文本与受理追踪台账卡片：写好文书 -> 登记渠道/工单回执 -> 超期一键催办 */
export default function ReportTextCard({
  text,
  channel,
  issue,
  loggedIn = false,
  isGuest = false,
  onLogin,
  onUpgrade,
  onReported,
  onSubmitReceipt,
  onPreviewPhoto,
  reported,
  fixed = false,
  busy = false,
  previewMode = false,
}: {
  text: string;
  channel: string;
  issue?: IssueTrackInfo;
  loggedIn?: boolean;
  isGuest?: boolean;
  onLogin?: () => void;
  onUpgrade?: () => void;
  onReported?: () => void;
  onSubmitReceipt?: (payload: ReportReceiptPayload) => Promise<boolean>;
  onPreviewPhoto?: (src: string, caption?: string) => void;
  reported?: boolean;
  fixed?: boolean;
  busy?: boolean;
  previewMode?: boolean;
}) {
  const { profile, saveProfile, toast } = useApp();
  const [editing, setEditing] = useState(false);
  const [scriptMode, setScriptMode] = useState<'initial' | 'followup'>('initial');
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const defaultChannel = channel === '12315' ? '12315 平台' : '12345 热线/小程序';
  const canEditReceipt = issue?.canEditReportReceipt ?? true;
  const [channelUsed, setChannelUsed] = useState<string>(issue?.reportChannelUsed || defaultChannel);
  const [ticketNo, setTicketNo] = useState(canEditReceipt ? issue?.reportTicketNo || '' : '');
  const [receiptNote, setReceiptNote] = useState('');
  const [receiptPhoto, setReceiptPhoto] = useState<Blob | null>(null);
  const [receiptPreview, setReceiptPreview] = useState('');
  const [name, setName] = useState(profile.name);
  const [phone, setPhone] = useState(profile.phone);
  const fileRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (receiptPreview) URL.revokeObjectURL(receiptPreview);
    };
  }, [receiptPreview]);

  useEffect(() => {
    setName(profile.name);
    setPhone(profile.phone);
  }, [profile.name, profile.phone]);

  const canFollowup = !!(issue?.reportedAt || issue?.slaStatus === 'overdue_fix') && !fixed;

  useEffect(() => {
    setChannelUsed(issue?.reportChannelUsed || defaultChannel);
    setTicketNo(canEditReceipt ? issue?.reportTicketNo || '' : '');
  }, [issue?.reportChannelUsed, issue?.reportTicketNo, defaultChannel, canEditReceipt]);

  useEffect(() => {
    if (!canFollowup && scriptMode === 'followup') {
      setScriptMode('initial');
    }
  }, [canFollowup, scriptMode]);

  const initialFilled = text
    .replaceAll('【姓名】', profile.name || '【姓名】')
    .replaceAll('【电话】', profile.phone || '【电话】');
  const effectiveMode = scriptMode === 'followup' && issue && canFollowup ? 'followup' : 'initial';
  const { getItemProps: getScriptTabProps } = useArrowNav(SCRIPT_MODES, effectiveMode, setScriptMode);
  const displayScript =
    effectiveMode === 'followup' && issue
      ? buildFollowupText(issue, channel, profile.name, profile.phone)
      : initialFilled;

  const hasLedger = !!(issue?.reportedAt || issue?.reportTicketNo || issue?.reportChannelUsed);
  const overdueAccept = issue?.slaStatus === 'overdue_accept';
  const overdueFix = issue?.slaStatus === 'overdue_fix';

  function closeReceiptDrawer() {
    setReceiptOpen(false);
    setReceiptNote('');
    setReceiptPhoto(null);
    setReceiptPreview('');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(displayScript);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = displayScript;
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand('copy');
      ta.remove();
      if (!copied) {
        toast('复制失败，请长按上方文本手动复制');
        return;
      }
    }
    toast(
      effectiveMode === 'followup'
        ? '已复制二次催办文本，可发给 12345 / 责任单位跟进'
        : `已复制，可粘贴到 ${channel} 平台或念给接线员`,
    );
  }

  async function handleReceiptSubmit() {
    if (submitting || busy) return;
    setSubmitting(true);
    try {
      if (onSubmitReceipt) {
        const ok = await onSubmitReceipt({
          channelUsed: canEditReceipt ? channelUsed.trim() : '',
          ticketNo: canEditReceipt ? ticketNo.trim() : '',
          note: receiptNote.trim(),
          photo: canEditReceipt ? receiptPhoto || undefined : undefined,
        });
        if (ok && mountedRef.current) {
          closeReceiptDrawer();
        }
      } else {
        onReported?.();
        closeReceiptDrawer();
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }

  const isDisabled = busy || submitting;

  return (
    <section className="rounded-2xl bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
          <FileText className="h-4 w-4 text-brand" />
          {channel} 反映与工单追踪
        </h2>
        <button
          type="button"
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
          className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-soft"
        >
          <UserPen className="h-3.5 w-3.5" />
          {editing ? '收起资料' : profile.name ? '修改联系人' : '填入姓名电话'}
        </button>
      </div>

      {/* 反映受理台账：回答「是否真提交了、谁受理、有没有超期」 */}
      {!previewMode && hasLedger && issue && (
        <div
          className={`mt-3 rounded-xl border p-3 text-sm ${
            overdueAccept || overdueFix
              ? 'border-amber-300 bg-amber-50/80 text-amber-950'
              : 'border-slate-200 bg-surface text-slate-700'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <ReceiptText className="h-4 w-4 text-amber-700" />
              反映受理台账
            </span>
            {overdueAccept ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2 py-0.5 text-sm font-semibold text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                已超 {issue.overdueDays || 3} 天未受理
              </span>
            ) : overdueFix ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-white px-2 py-0.5 text-sm font-semibold text-rose-800">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-700" />
                处理已超期 {issue.overdueDays || 1} 天
              </span>
            ) : issue.reportedAt ? (
              <span className="tabular-nums text-sm text-slate-600">{timeAgo(issue.reportedAt)}提交</span>
            ) : null}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums">
            <span>渠道：{issue.reportChannelUsed || `${channel} 平台`}</span>
            <span>工单号：{issue.reportTicketNo || '暂未填写'}</span>
            {issue.reportSubmittedBy && <span>提交人：{issue.reportSubmittedBy}</span>}
          </div>
          {issue.reportReceiptPhoto && (
            <button
              type="button"
              onClick={() => onPreviewPhoto?.(assetUrl(issue.reportReceiptPhoto!), '工单受理回执截图')}
              className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-sm font-semibold text-brand"
            >
              <Camera className="h-3.5 w-3.5" />
              查看工单回执截图
            </button>
          )}
        </div>
      )}

      {editing && (
        <div className="mt-3 space-y-2.5 border-y border-slate-100 py-3">
          <p className="text-sm text-slate-600">下方填入的姓名电话仅保存在当前手机本地用于生成反映文本，不会上传服务器</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="姓名"
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white sm:col-span-1"
              aria-label="姓名"
            />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="联系电话"
              inputMode="tel"
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white sm:col-span-2"
              aria-label="联系电话"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              saveProfile({ name: name.trim(), phone: phone.trim() });
              setEditing(false);
              toast('已保存到本机');
            }}
            className="min-h-11 w-full rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
          >
            保存到本机
          </button>
        </div>
      )}

      {canFollowup && (
        <div className="mt-3 grid grid-cols-2 rounded-xl bg-slate-100 p-0.5 text-sm font-semibold" role="tablist" aria-label="反映与催办文书切换">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveMode === 'initial'}
            {...getScriptTabProps('initial', 0)}
            onClick={() => setScriptMode('initial')}
            className={`min-h-9 rounded-lg transition ${effectiveMode === 'initial' ? 'bg-white text-brand shadow-xs' : 'text-slate-600'}`}
          >
            首次反映文本
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveMode === 'followup'}
            {...getScriptTabProps('followup', 1)}
            onClick={() => setScriptMode('followup')}
            className={`min-h-9 rounded-lg transition ${effectiveMode === 'followup' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600'}`}
          >
            二次催办文本
          </button>
        </div>
      )}

      <p className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-200/80 bg-surface p-3.5 text-base leading-relaxed text-ink">
        {displayScript}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2.5 text-base">
        <button
          type="button"
          onClick={copy}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand font-semibold text-white active:bg-brand-dark"
        >
          <Copy className="h-4 w-4" />
          {effectiveMode === 'followup' ? '复制催办文本' : '复制文本'}
        </button>
        {channel === '12315' ? (
          <a
            href="https://www.12315.cn/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-brand bg-white font-semibold text-brand active:bg-brand-soft"
          >
            <ExternalLink className="h-4 w-4" />
            打开 12315
          </a>
        ) : (
          <a
            href="tel:12345"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-brand bg-white font-semibold text-brand active:bg-brand-soft"
          >
            <Phone className="h-4 w-4" />
            拨打 12345
          </a>
        )}
      </div>

      <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
        也可在微信搜索「{channel === '12315' ? '全国12315平台' : '12345'}」小程序提交，或联系校园后勤/社区网格并在此登记回执工单。
      </p>

      {previewMode ? (
        <p className="mt-3 rounded-xl border border-brand/20 bg-brand-soft px-3 py-2 text-center text-sm font-medium text-brand">
          示例图试玩预览：已完整走通 AI 识别、打码与文书生成，不会写入公共地图
        </p>
      ) : fixed ? (
        <div className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-sm font-semibold text-slate-600">
          <Check className="h-4 w-4" />
          该问题已整改完成，无需再反映
        </div>
      ) : reported && !receiptOpen ? (
        <div className="mt-3 space-y-2">
          <div className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-sm font-semibold text-slate-600">
            <Check className="h-4 w-4 shrink-0" />
            <span>你已登记反映回执（可切换上方「二次催办文本」跟进）</span>
          </div>
          {canEditReceipt && (!issue?.reportTicketNo || (!issue?.reportReceiptPhoto && loggedIn && !isGuest)) && (
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => setReceiptOpen(true)}
              className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-3 text-sm font-semibold text-amber-900 active:bg-amber-100 disabled:opacity-50"
            >
              <ReceiptText className="h-4 w-4" />
              补充工单编号或回执截图
            </button>
          )}
        </div>
      ) : !receiptOpen ? (
        <button
          type="button"
          disabled={isDisabled}
          onClick={() => setReceiptOpen(true)}
          className={`mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-base font-semibold transition ${
            isDisabled ? 'bg-slate-200 text-slate-500' : 'bg-brand text-white active:bg-brand-dark'
          }`}
        >
          <ReceiptText className="h-4 w-4" />
          {canEditReceipt ? '我已提交反映 · 登记渠道与工单号' : '我也提交了反映 · 登记进展'}
        </button>
      ) : (
        <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
          {canEditReceipt ? (
            <>
              <p className="text-sm font-semibold text-ink">登记实际提交渠道与工单回执（工单号与截图可选）</p>
              <div className="flex flex-wrap gap-1.5">
                {REPORT_CHANNELS.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={channelUsed === ch}
                    onClick={() => setChannelUsed(ch)}
                    className={`min-h-9 rounded-full border px-3 text-sm font-semibold transition ${
                      channelUsed === ch
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>
              <input
                value={ticketNo}
                onChange={(e) => setTicketNo(e.target.value)}
                maxLength={48}
                aria-label="工单编号或对接人"
                placeholder="可选：工单编号或对接人，如 202604120089 / 后勤李老师"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm text-ink outline-none focus:border-amber-700 focus:bg-white"
              />
            </>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm leading-relaxed text-slate-700">
              该点位已由原提交人登记工单回执，你仍可留下补充说明并登记「我也已反映」，原工单号不会被覆盖。
            </p>
          )}
          <input
            value={receiptNote}
            onChange={(e) => setReceiptNote(e.target.value)}
            maxLength={120}
            aria-label="补充受理说明"
            placeholder="可选：补充受理说明，如：已转派朝阳区市政养护队"
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm text-ink outline-none focus:border-amber-700 focus:bg-white"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const blob = await compressImage(f);
                if (!mountedRef.current) return;
                const nextUrl = URL.createObjectURL(blob);
                setReceiptPhoto(blob);
                setReceiptPreview(nextUrl);
              } catch (err) {
                toast((err as Error).message || '回执图片处理失败，请重新选择常见格式截图');
              }
            }}
          />
          {canEditReceipt && (loggedIn && !isGuest ? (
            <p className="text-sm leading-relaxed text-slate-600">
              提示：若上传工单回执截图，请先遮挡个人完整手机号与姓名（服务端也会自动识别隐私并打码）。
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm leading-relaxed text-slate-600">
              <span>可直接登记渠道与工单号；上传工单回执截图需登录正式账号。</span>
              {loggedIn && isGuest && onUpgrade ? (
                <button type="button" onClick={onUpgrade} className="font-semibold text-brand underline">
                  去转正
                </button>
              ) : !loggedIn && onLogin ? (
                <button type="button" onClick={onLogin} className="font-semibold text-brand underline">
                  去登录
                </button>
              ) : null}
            </div>
          ))}
          {canEditReceipt && receiptPreview && (
            <div className="relative inline-block">
              <img src={receiptPreview} alt="待上传回执截图" className="h-20 rounded-xl border border-slate-200 object-cover" />
              <button
                type="button"
                onClick={() => {
                  setReceiptPhoto(null);
                  setReceiptPreview('');
                }}
                className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center"
                aria-label="移除回执截图"
              >
                <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-white shadow-xs">
                  <X className="h-4 w-4" />
                </span>
              </button>
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={isDisabled}
              onClick={handleReceiptSubmit}
              className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-semibold transition ${
                isDisabled ? 'bg-slate-200 text-slate-500' : 'bg-brand text-white active:bg-brand-dark'
              }`}
            >
              {reported ? '保存补充回执' : '确认登记已反映（+5 分）'}
            </button>
            {canEditReceipt && loggedIn && !isGuest && (
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => fileRef.current?.click()}
                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700"
              >
                <Camera className="h-4 w-4" />
                回执图
              </button>
            )}
            <button
              type="button"
              onClick={closeReceiptDrawer}
              className="min-h-11 shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
