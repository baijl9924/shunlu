import { Check, ChevronLeft, ChevronRight, Expand, MapPin, Pencil, RotateCcw, Share2, ThumbsUp, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appHomePath } from '../App';
import CategoryIcon from '../components/CategoryIcon';
import ConfirmDialog from '../components/ConfirmDialog';
import { AiVerifiedBadge, PassabilityPill, StatusBadge, UserVerifiedBadge } from '../components/IssueCard';
import HandleSection from '../components/issue/HandleSection';
import IssueEditModal, { type EditFormState } from '../components/issue/IssueEditModal';
import IssueTimeline from '../components/issue/IssueTimeline';
import PassabilityBar from '../components/issue/PassabilityBar';
import WalkthroughVerifyCard, { type WalkthroughPayload } from '../components/issue/WalkthroughVerifyCard';
import PhotoLightbox from '../components/PhotoLightbox';
import ReportTextCard, { type ReportReceiptPayload } from '../components/ReportTextCard';
import SpeakButton from '../components/SpeakButton';
import {
  api,
  assetUrl,
  formatFreshnessLine,
  isPassFresh,
  isStaleDynamicIssue,
  isTrustedPassableForSafety,
  SEVERITY_TEXT,
  shouldShowPassPill,
  STATUS_TEXT,
  timeAgo,
  verifierProfileLabel,
  type HandlerRole,
  type IssueDetail,
} from '../lib/api';
import { locate } from '../lib/geo';
import { useApp } from '../lib/store';
import { useQuickPassability } from '../lib/useQuickPassability';

export default function IssuePage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  const { config, loggedIn, isGuest, userGeo, ensureSession, openAuth, toast } = useApp();
  const submitQuickPass = useQuickPassability();
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifyingFixed, setVerifyingFixed] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const [editForm, setEditForm] = useState<EditFormState>({ title: '', description: '', category: '', severity: 2 });
  const handleAnchorRef = useRef<HTMLDivElement>(null);
  const walkthroughAnchorRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef(false);
  const busyRef = useRef(false);
  const loadCtrlRef = useRef<AbortController | null>(null);

  const actionParam = searchParams.get('action');
  const initialHandleMode = actionParam === 'resolve' ? 'resolve' : actionParam === 'claim' ? 'claim' : 'none';
  const initialWalkthroughOpen = loc.hash === '#walkthrough' || actionParam === 'walkthrough';

  const load = useCallback(() => {
    loadCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadCtrlRef.current = ctrl;
    setError('');
    api<IssueDetail>(`/api/issues/${id}`, { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) setIssue(res);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
  }, [id]);

  useEffect(() => {
    scrolledRef.current = false;
    setIssue(null);
    setError('');
    setVerifyError('');
    setEditing(false);
    setDeleteDialogOpen(false);
    setLightbox(null);
  }, [id]);

  useEffect(() => {
    load();
    return () => loadCtrlRef.current?.abort();
  }, [load, loggedIn, isGuest]);

  useEffect(() => {
    if (!issue || scrolledRef.current) return;
    if (loc.hash === '#walkthrough' || actionParam === 'walkthrough') {
      scrolledRef.current = true;
      window.setTimeout(() => {
        walkthroughAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } else if (loc.hash === '#handle' || actionParam === 'resolve' || actionParam === 'claim') {
      scrolledRef.current = true;
      window.setTimeout(() => {
        handleAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  }, [issue, loc.hash, actionParam]);

  async function confirm() {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return;
      await api(`/api/issues/${id}/confirm`, { method: 'POST' });
      toast('感谢确认，这会让问题更受重视');
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitPassability(status: 'passable' | 'blocked', note?: string): Promise<boolean> {
    if (!id || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await submitQuickPass(id, status, note);
      if (!r) return false;
      load();
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitClaimOrProgress(
    action: 'claim' | 'progress',
    roleLabel: HandlerRole,
    note: string,
    photo?: Blob,
    extra?: { handlerOrg?: string; expectedFixAt?: string },
  ): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return false;
      let r: { message?: string };
      if (photo) {
        const fd = new FormData();
        fd.append('action', action);
        fd.append('roleLabel', roleLabel);
        fd.append('note', note);
        if (extra?.handlerOrg) fd.append('handlerOrg', extra.handlerOrg);
        if (extra?.expectedFixAt) fd.append('expectedFixAt', extra.expectedFixAt);
        fd.append('photo', photo, 'progress.jpg');
        r = await api(`/api/issues/${id}/handle`, { method: 'POST', body: fd });
      } else {
        r = await api(`/api/issues/${id}/handle`, {
          method: 'POST',
          json: {
            action,
            roleLabel,
            note,
            handlerOrg: extra?.handlerOrg || '',
            expectedFixAt: extra?.expectedFixAt || '',
          },
        });
      }
      toast(r.message || '已更新处理进展');
      load();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitResolve(roleLabel: HandlerRole, note: string, photo: Blob, handlerOrg?: string): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setVerifyingFixed(true);
    setVerifyError('');
    try {
      if (!(await ensureSession())) return false;
      const fd = new FormData();
      fd.append('action', 'resolve');
      fd.append('roleLabel', roleLabel);
      fd.append('note', note);
      if (handlerOrg) fd.append('handlerOrg', handlerOrg);
      fd.append('photo', photo, 'resolved.jpg');
      const r = await api<{ message?: string }>(`/api/issues/${id}/handle`, { method: 'POST', body: fd });
      toast(r.message || '已提交整改后照片');
      load();
      return true;
    } catch (e) {
      const msg = (e as Error).message;
      setVerifyError(msg);
      toast(msg);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
      setVerifyingFixed(false);
    }
  }

  async function submitWalkthrough(payload: WalkthroughPayload): Promise<boolean> {
    if (busyRef.current || !loggedIn || isGuest) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const geo = await locate(3500).catch(() => userGeo || null);
      let r: { message?: string };
      if (payload.photo) {
        const fd = new FormData();
        fd.append('profile', payload.profile);
        fd.append('passed', payload.passed ? 'true' : 'false');
        fd.append('checks', JSON.stringify(payload.checks));
        fd.append('note', payload.note);
        if (geo) {
          fd.append('lat', String(geo.lat));
          fd.append('lng', String(geo.lng));
        }
        fd.append('photo', payload.photo, 'walkthrough.jpg');
        r = await api(`/api/issues/${id}/verify-walkthrough`, { method: 'POST', body: fd });
      } else {
        r = await api(`/api/issues/${id}/verify-walkthrough`, {
          method: 'POST',
          json: {
            profile: payload.profile,
            passed: payload.passed,
            checks: payload.checks,
            note: payload.note,
            lat: geo?.lat,
            lng: geo?.lng,
          },
        });
      }
      toast(r.message || (payload.passed ? '实测通过，感谢验收' : '已退回继续整改'));
      load();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitReportReceipt(payload: ReportReceiptPayload): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return false;
      let r: { message?: string };
      if (payload.photo) {
        const fd = new FormData();
        fd.append('type', 'reported');
        fd.append('channelUsed', payload.channelUsed);
        fd.append('ticketNo', payload.ticketNo);
        fd.append('note', payload.note);
        fd.append('photo', payload.photo, 'receipt.jpg');
        r = await api(`/api/issues/${id}/updates`, { method: 'POST', body: fd });
      } else {
        r = await api(`/api/issues/${id}/updates`, {
          method: 'POST',
          json: {
            type: 'reported',
            channelUsed: payload.channelUsed,
            ticketNo: payload.ticketNo,
            note: payload.note,
          },
        });
      }
      toast(r.message || '已登记反映回执，积分 +5');
      load();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitReopen(note: string, photo?: Blob): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return false;
      let r: { message?: string };
      if (photo) {
        const fd = new FormData();
        fd.append('action', 'reopen');
        fd.append('note', note);
        fd.append('photo', photo, 'reopen.jpg');
        r = await api(`/api/issues/${id}/handle`, { method: 'POST', body: fd });
      } else {
        r = await api(`/api/issues/${id}/handle`, { method: 'POST', json: { action: 'reopen', note } });
      }
      toast(r.message || '已重新开启处理');
      load();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function addUpdate(type: 'reported' | 'recheck', photo?: Blob): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return false;
      const fd = new FormData();
      fd.append('type', type);
      if (photo) fd.append('photo', photo, 'photo.jpg');
      const r = await api<{ message?: string }>(`/api/issues/${id}/updates`, { method: 'POST', body: fd });
      toast(r.message || (type === 'reported' ? '已记录，积分 +5' : '感谢复查，积分 +20'));
      load();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function openEdit() {
    if (!issue) return;
    setEditForm({
      title: issue.title,
      description: issue.description,
      category: issue.category,
      severity: issue.severity,
    });
    setEditing(true);
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editForm.title.trim()) return toast('标题不能为空');
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'PATCH', json: editForm });
      toast('已更新标记与反映文本');
      setEditing(false);
      load();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeIssue() {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'DELETE' });
      setDeleteDialogOpen(false);
      toast('已删除该标记');
      nav(appHomePath(), { replace: true });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    const url = location.href;
    const text = `我在「顺路」发现一处无障碍问题：${issue?.title}（${issue?.address}）。路过可以顺手确认现在能不能走，一起让每条路都顺。`;
    if (navigator.share) navigator.share({ title: '顺路', text, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(`${text} ${url}`).catch(() => {});
      toast('链接已复制，快分享给朋友');
    }
  }

  if (error) {
    return (
      <div className="safe-top flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-xs rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-[15px] font-semibold text-ink">加载问题详情失败</p>
          <p className="mt-1.5 text-[13.5px] text-slate-600">{error}</p>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-[14px] font-semibold text-white active:bg-brand-dark"
            >
              <RotateCcw className="h-4 w-4" />
              重试加载
            </button>
            <button
              type="button"
              onClick={() => nav(appHomePath())}
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-[14px] font-semibold text-slate-700"
            >
              返回地图
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!issue) {
    return (
      <div className="min-h-full bg-surface p-4" aria-busy="true" aria-label="正在加载问题详情">
        <div className="h-56 w-full rounded-2xl bg-slate-200/70" />
        <div className="mt-3.5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="h-5 w-32 rounded bg-slate-100" />
          <div className="h-6 w-3/4 rounded bg-slate-100" />
          <div className="h-4 w-full rounded bg-slate-100" />
          <div className="h-11 w-full rounded-xl bg-slate-100" />
        </div>
      </div>
    );
  }

  const navUrl = `https://apis.map.qq.com/uri/v1/marker?marker=coord:${issue.lat},${issue.lng};title:${encodeURIComponent(issue.title)};addr:${encodeURIComponent(issue.address)}&referer=shunlu`;
  const hasFreshPass = !!issue.passStatus && !!issue.passAt && isPassFresh(issue.passAt);
  const showHeaderPassPill = shouldShowPassPill(issue);
  const trustedPassable = hasFreshPass && isTrustedPassableForSafety(issue);
  const passNoteText =
    issue.passNote && !(issue.passStatus === 'passable' && issue.passNote.includes('现在可以走了'))
      ? `，备注：${issue.passNote}`
      : '';
  const freshPassSpeech =
    hasFreshPass && issue.passAt
      ? issue.passStatus === 'passable'
        ? trustedPassable
          ? issue.status === 'fixed'
            ? '目前可正常通行。'
            : `最新通行提示：${timeAgo(issue.passAt)}${issue.passNearby ? '附近路人' : '路人'}确认现在可以走了${passNoteText}。`
          : `最新通行提示：${timeAgo(issue.passAt)}有远程访客反馈可通行，但该处属于高危或设施破损隐患且未经现场定位核验，仍建议谨慎绕行。`
        : `最新通行提示：${timeAgo(issue.passAt)}${issue.passNearby ? '附近路人' : '路人'}确认目前仍挡道，请注意绕行${passNoteText}。`
      : issue.status !== 'fixed'
        ? '近期暂无人确认实时通行状况，出行请谨慎留意。'
        : '';
  const freshness = formatFreshnessLine(issue);
  const staleDynamic = isStaleDynamicIssue(issue);
  const statusSpeech =
    issue.status === 'fixed'
      ? issue.userVerifiedAt
        ? `已由${verifierProfileLabel(issue.userVerifiedProfile)}实测确认可通行`
        : issue.aiVerifiedFixed
          ? 'AI 照片初审通过，尚未经轮椅或视障使用者实测验收'
          : '已标记整改，待实际使用者实测验收'
      : staleDynamic
        ? `${STATUS_TEXT[issue.status]}，但已超过 48 小时未复核，现场可能已变化`
        : STATUS_TEXT[issue.status];
  const handleSpeech =
    issue.status === 'processing' && (issue.handlerOrg || issue.handlerName)
      ? `当前由${issue.handlerOrg || `${issue.handlerRole || ''}${issue.handlerName}`}处理中${issue.handlerNote ? `：${issue.handlerNote}` : ''}。`
      : '';
  const speechSummary = `无障碍路障提示：${issue.title}。${timeAgo(issue.createdAt)}发现，状态：${statusSpeech}，程度：${SEVERITY_TEXT[issue.severity]}。${freshPassSpeech}${handleSpeech}位置在${issue.address || '当前点位'}。现场说明：${issue.description}`;

  return (
    <div className="safe-bottom min-h-full bg-surface [--sb-pad:2.5rem]">
      <header className="safe-top sticky top-0 z-20 flex items-center gap-1 border-b border-slate-200 bg-white/98 px-2 pb-2 backdrop-blur-sm [--st-pad:0.5rem]">
        <button
          type="button"
          onClick={() => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(appHomePath()))}
          className="grid h-11 w-11 place-items-center rounded-full text-ink active:bg-slate-100"
          aria-label="返回"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <h1 className="text-[17px] font-bold text-ink">问题详情与处理</h1>
        <div className="ml-auto flex items-center gap-0.5 pr-1">
          {issue.canManage && (
            <>
              <button
                type="button"
                onClick={openEdit}
                className="grid h-11 w-11 place-items-center rounded-full text-slate-700 hover:bg-slate-100"
                aria-label="编辑标记"
                title="编辑标记"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteDialogOpen(true)}
                className="grid h-11 w-11 place-items-center rounded-full text-red-600 hover:bg-red-50"
                aria-label="删除我的标记"
                title="删除标记"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={share}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-[14px] font-semibold text-brand active:bg-brand-soft"
            aria-label="分享"
          >
            <Share2 className="h-4 w-4" />
            分享
          </button>
        </div>
      </header>

      <button
        type="button"
        onClick={() => setLightbox({ src: assetUrl(issue.photo), caption: issue.title })}
        className="group relative block w-full bg-slate-950 focus-visible:outline-offset-[-2px]"
        aria-label="点击查看大图查看现场照片"
      >
        <img
          src={assetUrl(issue.photo)}
          alt={`现场照片：${issue.description}`}
          className="max-h-[44vh] w-full object-contain"
        />
        <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2.5 py-1 text-[12px] font-medium text-white backdrop-blur-xs">
          <Expand className="h-3.5 w-3.5" />
          查看大图
        </span>
      </button>

      <div className="space-y-3.5 p-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={issue.status} />
            {showHeaderPassPill ? (
              <PassabilityPill passStatus={issue.passStatus} passAt={issue.passAt} passNearby={issue.passNearby} />
            ) : issue.status === 'fixed' && issue.userVerifiedAt ? (
              <UserVerifiedBadge profile={issue.userVerifiedProfile} />
            ) : issue.aiVerifiedFixed && issue.status === 'fixed' ? (
              <AiVerifiedBadge />
            ) : null}
            <span className="text-[12px] font-medium text-slate-600">· {SEVERITY_TEXT[issue.severity]}</span>
          </div>

          <h2 className="mt-2.5 flex items-start gap-2.5 text-[19px] font-bold leading-snug text-ink">
            <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
              <CategoryIcon category={issue.category} className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1 break-words">{issue.title}</span>
          </h2>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px] text-slate-600">
              <span className="truncate font-medium text-slate-700">{issue.nickname}</span>
              {issue.isGuestAuthor && (
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-medium text-slate-600">访客</span>
              )}
              <span className="shrink-0 tabular-nums">· {timeAgo(issue.createdAt)}</span>
            </span>
            <SpeakButton className="shrink-0" text={speechSummary} />
          </div>

          {/* 明确告知「什么时候发现、最近有没有人确认」 */}
          <p
            className={`mt-2 text-[12.5px] font-medium tabular-nums ${
              freshness.tone === 'verified'
                ? 'text-emerald-800'
                : freshness.tone === 'danger'
                  ? 'text-rose-700'
                  : freshness.tone === 'stale'
                    ? 'text-amber-800'
                    : freshness.tone === 'ai_only'
                      ? 'text-teal-800'
                      : 'text-slate-600'
            }`}
          >
            {freshness.text}
            {(issue.recurrenceCount ?? 0) >= 1 ? ` · 曾复发重开 ${issue.recurrenceCount} 次` : ''}
          </p>

          <p className="mt-3 text-[14.5px] leading-relaxed text-slate-700">{issue.description}</p>

          <a
            href={navUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-3.5 flex min-h-11 items-center gap-2 border-y border-slate-100 py-2.5 text-[13.5px] text-slate-700 transition hover:text-brand"
          >
            <MapPin className="h-4 w-4 shrink-0 text-brand" />
            <span className="flex-1 truncate">{issue.address || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </a>

          <button
            type="button"
            onClick={confirm}
            disabled={busy || issue.confirmed || issue.mine}
            className="mt-3.5 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-brand bg-brand-soft/60 text-[14.5px] font-semibold tabular-nums text-brand transition active:bg-brand-soft disabled:border-slate-200 disabled:bg-surface disabled:text-slate-600"
          >
            {issue.confirmed ? <Check className="h-4 w-4" /> : <ThumbsUp className="h-4 w-4" />}
            {issue.mine ? `我发布的标记 · ${issue.confirmCount} 人也遇到` : issue.confirmed ? `已确认 · ${issue.confirmCount} 人也遇到` : `我也遇到（${issue.confirmCount}）`}
          </button>
        </section>

        {/* 1. 附近路人 1 秒顺手确认通行 */}
        <PassabilityBar issue={issue} busy={busy} onSubmitPassability={submitPassability} />

        {/* 2. 仅对已整改点位开放「实际使用者实测验收」，防止未整改高危隐患被无图直接关单 */}
        {issue.status === 'fixed' && (
          <div id="walkthrough" ref={walkthroughAnchorRef} className="scroll-mt-16">
            <WalkthroughVerifyCard
              key={`${issue.id}:${issue.status}:${issue.userVerifiedAt || 0}`}
              issue={issue}
              loggedIn={loggedIn}
              isGuest={isGuest}
              busy={busy}
              initialOpen={initialWalkthroughOpen}
              onLogin={() => openAuth('login')}
              onRegister={() => openAuth('register')}
              onUpgrade={() => openAuth('upgrade')}
              onSubmitWalkthrough={submitWalkthrough}
              onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
            />
          </div>
        )}

        {/* 3. 问题处理与照片初审闭环 */}
        <div id="handle" ref={handleAnchorRef} className="scroll-mt-16">
          <HandleSection
            issue={issue}
            isGuest={isGuest}
            busy={busy}
            verifyingFixed={verifyingFixed}
            verifyError={verifyError}
            initialMode={initialHandleMode}
            onClearVerifyError={() => setVerifyError('')}
            onUpgrade={() => openAuth('upgrade')}
            onEnsureSession={ensureSession}
            onClaimOrProgress={submitClaimOrProgress}
            onResolveWithPhoto={submitResolve}
            onSubmitRecheckStillBlocked={(photo) => addUpdate('recheck', photo)}
            onReopen={submitReopen}
            onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
          />
        </div>

        {/* 4. 12345 / 12315 规范反映文书、工单回执台账与超期催办 */}
        <ReportTextCard
          text={issue.reportText}
          channel={issue.channel}
          issue={issue}
          isGuest={isGuest}
          reported={issue.reportedByMe}
          fixed={issue.status === 'fixed'}
          busy={busy}
          onSubmitReceipt={submitReportReceipt}
          onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
        />

        {/* 5. 完整处理与复查时间线 */}
        <IssueTimeline issue={issue} onPreviewPhoto={(src, caption) => setLightbox({ src, caption })} />
      </div>

      {editing && (
        <IssueEditModal
          form={editForm}
          categories={config?.categories || [issue.category]}
          busy={busy}
          onChange={setEditForm}
          onSubmit={saveEdit}
          onClose={() => setEditing(false)}
        />
      )}

      <ConfirmDialog
        open={deleteDialogOpen}
        title="删除这条路障标记？"
        description="删除后将不再在顺路地图与报告中展示，此操作无法撤销。"
        confirmLabel="确认删除"
        cancelLabel="取消"
        danger
        busy={busy}
        onConfirm={removeIssue}
        onCancel={() => setDeleteDialogOpen(false)}
      />

      <PhotoLightbox
        src={lightbox?.src || null}
        caption={lightbox?.caption}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
