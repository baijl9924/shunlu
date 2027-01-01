import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Expand, Flag, HelpCircle, MapPin, Pencil, RotateCcw, Share2, ThumbsUp, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appHomePath } from '../App';
import CategoryIcon from '../components/CategoryIcon';
import ConfirmDialog from '../components/ConfirmDialog';
import { PassabilityPill, StatusBadge } from '../components/IssueCard';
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
  getValidVerifiedProfiles,
  hasExpiredWalkthrough,
  isPassFresh,
  isStaleDynamicIssue,
  isTrustedPassableForSafety,
  isWalkthroughCurrentlyValid,
  SEVERITY_TEXT,
  shouldShowPassPill,
  STATUS_TEXT,
  timeAgo,
  verifierProfileLabel,
  walkthroughValidMs,
  type HandlerRole,
  type IssueDetail,
} from '../lib/api';
import { useApp } from '../lib/store';
import { useQuickPassability } from '../lib/useQuickPassability';

export default function IssuePage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  const { config, loggedIn, isGuest, role, getFreshGeo, ensureSession, openAuth, toast } = useApp();
  const submitQuickPass = useQuickPassability();
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifyingFixed, setVerifyingFixed] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const actionParam = searchParams.get('action');
  const initialHandleMode = actionParam === 'resolve' ? 'resolve' : actionParam === 'claim' ? 'claim' : 'none';
  const initialWalkthroughOpen = loc.hash === '#walkthrough' || actionParam === 'walkthrough';

  const [editing, setEditing] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagReason, setFlagReason] = useState('');
  const [handleOpen, setHandleOpen] = useState(() => initialHandleMode !== 'none' || loc.hash === '#handle');
  const [reportOpen, setReportOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const [editForm, setEditForm] = useState<EditFormState>({ title: '', description: '', category: '', severity: 2 });
  const handleAnchorRef = useRef<HTMLDivElement>(null);
  const walkthroughAnchorRef = useRef<HTMLDivElement>(null);
  const reportPanelRef = useRef<HTMLDivElement>(null);
  const timelinePanelRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef(false);
  const busyRef = useRef(false);
  const loadCtrlRef = useRef<AbortController | null>(null);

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
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = prefersReduced ? 'auto' : 'smooth';
    if (loc.hash === '#walkthrough' || actionParam === 'walkthrough') {
      scrolledRef.current = true;
      window.setTimeout(() => {
        walkthroughAnchorRef.current?.scrollIntoView({ behavior, block: 'start' });
      }, 120);
    } else if (loc.hash === '#handle' || actionParam === 'resolve' || actionParam === 'claim') {
      scrolledRef.current = true;
      window.setTimeout(() => {
        handleAnchorRef.current?.scrollIntoView({ behavior, block: 'start' });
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
      // 严守 15 分钟 GPS 鲜度窗口，防止数小时前的缓存定位误盖「现场定位核验」高信用标签
      const geo = await getFreshGeo();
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
      if (actionParam === 'walkthrough') {
        const next = new URLSearchParams(searchParams);
        next.delete('action');
        setSearchParams(next, { replace: true });
      }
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
    if (busyRef.current || busy) return;
    if (!editForm.title.trim()) return toast('标题不能为空');
    busyRef.current = true;
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'PATCH', json: editForm });
      toast('已更新标记与反映文本');
      setEditing(false);
      load();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function removeIssue() {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'DELETE' });
      setDeleteDialogOpen(false);
      toast('已删除该标记');
      nav(appHomePath(), { replace: true });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function share() {
    const url = location.href;
    const text = `我在「顺路」发现一处无障碍问题：${issue?.title}（${issue?.address}）。路过可以顺手确认现在能不能走，一起让每条路都顺。`;
    const isCancel = (e: unknown) =>
      (e as Error)?.name === 'AbortError' || /cancel|abort/i.test(String((e as Error)?.message || e || ''));
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
      try {
        await Share.share({ title: '顺路', text, url, dialogTitle: '分享无障碍问题点' });
        return;
      } catch (e) {
        if (isCancel(e)) return;
      }
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: '顺路', text, url });
        return;
      } catch (e) {
        if (isCancel(e)) return;
      }
    }
    const payload = `${text} ${url}`;
    try {
      await navigator.clipboard.writeText(payload);
      toast('链接已复制，快分享给朋友');
      return;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = payload;
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand('copy');
      ta.remove();
      toast(copied ? '链接已复制，快分享给朋友' : '复制失败，请从浏览器地址栏手动复制链接');
    }
  }

  if (error) {
    return (
      <div className="safe-top flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-xs rounded-2xl bg-white p-5">
          <p className="text-base font-semibold text-ink">加载问题详情失败</p>
          <p className="mt-1.5 text-sm text-slate-600">{error}</p>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
            >
              <RotateCcw className="h-4 w-4" />
              重试加载
            </button>
            <button
              type="button"
              onClick={() => nav(appHomePath())}
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base font-semibold text-slate-700"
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
        <div className="mt-3.5 space-y-3 rounded-2xl bg-white p-4">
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
  const staleDynamic = isStaleDynamicIssue(issue);
  const walkthroughValid = isWalkthroughCurrentlyValid(issue);
  const expiredWalkthrough = issue.status === 'fixed' && hasExpiredWalkthrough(issue);
  const validProfiles = getValidVerifiedProfiles(issue);
  const validProfilesLabel =
    validProfiles.length > 0
      ? validProfiles.map((v) => verifierProfileLabel(v.profile)).join('、')
      : verifierProfileLabel(issue.userVerifiedProfile);
  const latestValidWalkthroughAt =
    validProfiles.length > 0 ? Math.max(...validProfiles.map((v) => v.at)) : issue.userVerifiedAt;
  const freshness = formatFreshnessLine(issue);
  const statusSpeech =
    issue.status === 'fixed'
      ? walkthroughValid
        ? `已由${validProfilesLabel}实测确认可通行`
        : expiredWalkthrough
          ? '此前虽有实测通过，但已超过有效期，请留意现场变化'
          : issue.aiVerifiedFixed
            ? '照片核对已清理，尚未经轮椅或视障使用者现场走通'
            : '已标记修好，待实际使用者现场走通'
      : staleDynamic
        ? `${STATUS_TEXT[issue.status]}，但已超过 48 小时未复核，现场可能已变化`
        : STATUS_TEXT[issue.status];
  const handleSpeech =
    issue.status === 'processing' && (issue.handlerOrg || issue.handlerName)
      ? `当前由${issue.handlerOrg || `${issue.handlerRole || ''}${issue.handlerName}`}处理中${issue.handlerNote ? `：${issue.handlerNote}` : ''}。`
      : '';
  const speechSummary = `无障碍路障提示：${issue.title}。${timeAgo(issue.createdAt)}发现，状态：${statusSpeech}，程度：${SEVERITY_TEXT[issue.severity]}。${freshPassSpeech}${handleSpeech}位置在${issue.address || '当前点位'}。现场说明：${issue.description}`;

  const freshPassOk = isTrustedPassableForSafety(issue);
  const freshPassBlocked = issue.passStatus === 'blocked' && isPassFresh(issue.passAt);
  const passVerdict = freshPassBlocked
    ? {
        go: false,
        tone: 'bg-red-700 text-white',
        icon: AlertCircle,
        headline: '目前走不通',
        detail: `${timeAgo(issue.passAt!)}${issue.passNearby ? '有人在现场' : '有人'}确认还挡着`,
      }
    : issue.status === 'fixed' && walkthroughValid
      ? {
          go: true,
          tone: 'bg-emerald-700 text-white',
          icon: CheckCircle2,
          headline: `${validProfilesLabel}走通确认`,
          detail: `${timeAgo(latestValidWalkthroughAt!)}${issue.userVerifiedNearby ? '在现场' : ''}走通`,
        }
      : freshPassOk && issue.passAt
        ? {
            go: true,
            tone: 'bg-emerald-700 text-white',
            icon: CheckCircle2,
            headline: '近期现场确认能走',
            detail: `${timeAgo(issue.passAt)}有人在现场确认已通畅`,
          }
        : issue.status === 'fixed' && expiredWalkthrough
          ? {
              go: false,
              tone: 'bg-slate-600 text-white',
              icon: HelpCircle,
              headline: '上次走通确认已过期',
              detail: `已超 ${Math.round(walkthroughValidMs(issue.category) / 86400_000)} 天，现场设施可能已变化，请重新确认`,
            }
          : issue.status === 'fixed'
            ? {
                go: false,
                tone: 'bg-slate-600 text-white',
                icon: HelpCircle,
                headline: '修好了，但还没人走过',
                detail: issue.aiVerifiedFixed ? '照片里已清理，坡度和宽度还没有人到现场确认' : '坡度和宽度还没有人到现场确认',
              }
            : {
                go: false,
                tone: 'bg-tactile text-ink',
                icon: AlertCircle,
                headline: '有路障，请提前绕行',
                detail: freshness.text,
              };
  const VerdictIcon = passVerdict.icon;

  async function submitFlag() {
    if (!issue) return;
    if (flagReason.trim().length < 2) return toast('请简要说明举报原因（至少 2 个字）');
    if (!(await ensureSession())) return;
    setBusy(true);
    try {
      const r = await api<{ message?: string }>(`/api/issues/${issue.id}/flag`, {
        method: 'POST',
        json: { reason: flagReason.trim() },
      });
      toast(r.message || '已收到举报，管理员将尽快核实');
      setFlagReason('');
      setFlagOpen(false);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
        <h1 className="whitespace-nowrap text-lg font-bold text-ink">路障详情</h1>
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
            className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-xl px-2 text-base font-semibold text-brand active:bg-brand-soft"
            aria-label="分享"
          >
            <Share2 className="h-4 w-4" />
            分享
          </button>
        </div>
      </header>

      <div className="space-y-3.5 p-4">
        {/* 第一屏最上方：先用一句话回答「现在能不能走」，附确认时间与语音朗读按钮 */}
        <section className={`-mx-4 -mt-4 ${passVerdict.tone}`} aria-label="当前通行结论">
          <div className="px-4 pb-4 pt-5">
            <div className="flex items-start gap-3">
              <VerdictIcon className="mt-0.5 h-8 w-8 shrink-0" strokeWidth={2.4} />
              <div className="min-w-0 flex-1">
                <p className="verdict-title text-2xl font-bold leading-tight">{passVerdict.headline}</p>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <p className="min-w-0 text-base leading-snug">
                    {/* 放不下时按「·」整段换行，不把词拆开 */}
                    {passVerdict.detail.split(' · ').map((part) => (
                      <span key={part} className="mr-2 inline-block">{part}</span>
                    ))}
                  </p>
                  <SpeakButton label="念给我听" className="shrink-0 whitespace-nowrap border-transparent! bg-white! text-ink!" text={speechSummary} />
                </div>
              </div>
            </div>
          </div>
          <div className={passVerdict.go ? 'tile-go' : 'tile-stop'} aria-hidden />
        </section>

        {/* 第二块：现场照片（最高占 28% 屏高，390x844 首屏不滚动即可同时看到结论、时间与照片）、说明与地址 */}
        <section className="overflow-hidden rounded-2xl bg-white">
          <button
            type="button"
            onClick={() => setLightbox({ src: assetUrl(issue.photo), caption: issue.title })}
            className="group relative block w-full bg-slate-100 focus-visible:outline-offset-[-2px]"
            aria-label="点击查看大图查看现场照片"
          >
            <img
              src={assetUrl(issue.photo)}
              alt={`现场照片：${issue.description}`}
              className="aspect-[16/10] max-h-[34svh] w-full object-cover"
            />
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-xs">
              <Expand className="h-3.5 w-3.5" />
              查看大图
            </span>
          </button>

          <div className="p-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={issue.status} verified={walkthroughValid} />
              {showHeaderPassPill ? (
                <PassabilityPill passStatus={issue.passStatus} passAt={issue.passAt} passNearby={issue.passNearby} />
              ) : null}
              <span className="text-sm font-medium text-slate-700">{SEVERITY_TEXT[issue.severity]}</span>
            </div>

            <h2 className="mt-2.5 flex items-start gap-2.5 text-xl font-bold leading-snug text-ink">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                <CategoryIcon category={issue.category} className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1 break-words">{issue.title}</span>
            </h2>

            <p className="mt-2 text-base leading-relaxed text-slate-700">{issue.description}</p>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className="font-medium text-slate-700">{issue.nickname}</span>
              {issue.isGuestAuthor && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">访客</span>
              )}
              <span className="tabular-nums">{timeAgo(issue.createdAt)}发现</span>
              {(issue.recurrenceCount ?? 0) >= 1 && <span>· 曾复发 {issue.recurrenceCount} 次</span>}
            </div>

            <a
              href={navUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 flex min-h-11 items-center gap-2 border-y border-slate-100 py-2.5 text-sm text-slate-700 transition hover:text-brand"
            >
              <MapPin className="h-4 w-4 shrink-0 text-brand" />
              <span className="flex-1 truncate">{issue.address || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </a>

            <button
              type="button"
              onClick={confirm}
              disabled={busy || issue.confirmed || issue.mine}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-brand bg-brand-soft/60 text-base font-semibold tabular-nums text-brand transition active:bg-brand-soft disabled:border-slate-200 disabled:bg-field disabled:text-slate-600"
            >
              {issue.confirmed ? <Check className="h-4 w-4" /> : <ThumbsUp className="h-4 w-4" />}
              {issue.mine ? `我发布的标记 · ${issue.confirmCount} 人也遇到` : issue.confirmed ? `已确认 · ${issue.confirmCount} 人也遇到` : `我也遇到（${issue.confirmCount}）`}
            </button>
          </div>
        </section>

        {/* 第三块：现场通行确认（「还挡着」常显，「能走了」到现场 300 米内可用） */}
        <PassabilityBar issue={issue} busy={busy} onSubmitPassability={submitPassability} />

        {/* 已修好点位：邀请轮椅/视障等实际使用者到现场走一遍确认 */}
        {issue.status === 'fixed' && (
          <div id="walkthrough" ref={walkthroughAnchorRef} className="scroll-mt-16">
            <WalkthroughVerifyCard
              key={`${issue.id}:${issue.status}:${issue.userVerifiedAt || 0}`}
              issue={issue}
              loggedIn={loggedIn}
              isGuest={isGuest}
              isAdmin={role === 'admin'}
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

        {/* 收起项 1：跟进与清理拍照 */}
        <div id="handle" ref={handleAnchorRef} tabIndex={-1} className="scroll-mt-16 outline-none">
          {handleOpen ? (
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
          ) : (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => {
                setHandleOpen(true);
                requestAnimationFrame(() => handleAnchorRef.current?.focus());
              }}
              className="flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left active:bg-slate-50"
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
              <ChevronDown className="h-5 w-5 shrink-0 text-slate-500" />
            </button>
          )}
        </div>

        {/* 收起项 2：12345 / 12315 反映文书与工单回执 */}
        <div ref={reportPanelRef} tabIndex={-1} className="outline-none">
          {reportOpen ? (
            <ReportTextCard
              text={issue.reportText}
              channel={issue.channel}
              issue={issue}
              loggedIn={loggedIn}
              isGuest={isGuest}
              reported={issue.reportedByMe}
              fixed={issue.status === 'fixed'}
              busy={busy}
              onLogin={() => openAuth('login')}
              onUpgrade={() => openAuth('upgrade')}
              onSubmitReceipt={submitReportReceipt}
              onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
            />
          ) : (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => {
                setReportOpen(true);
                requestAnimationFrame(() => reportPanelRef.current?.focus());
              }}
              className="flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left active:bg-slate-50"
            >
              <span className="min-w-0">
                <span className="block text-base font-semibold text-ink">{issue.channel} 反映文书与工单记录</span>
                <span className="block text-xs text-slate-600">
                  {issue.reportTicketNo ? `已登记工单：${issue.reportTicketNo}` : '一键复制带法条依据的反映文书、登记受理单号'}
                </span>
              </span>
              <ChevronDown className="h-5 w-5 shrink-0 text-slate-500" />
            </button>
          )}
        </div>

        {/* 收起项 3：处理记录时间线 */}
        <div ref={timelinePanelRef} tabIndex={-1} className="outline-none">
          {timelineOpen ? (
            <IssueTimeline issue={issue} onPreviewPhoto={(src, caption) => setLightbox({ src, caption })} />
          ) : (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => {
                setTimelineOpen(true);
                requestAnimationFrame(() => timelinePanelRef.current?.focus());
              }}
              className="flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left active:bg-slate-50"
            >
              <span className="min-w-0">
                <span className="block text-base font-semibold text-ink">查看处理记录（{issue.updates.length} 条）</span>
                <span className="block text-xs text-slate-600">展开查看历次反映、跟进、复查与走通记录</span>
              </span>
              <ChevronDown className="h-5 w-5 shrink-0 text-slate-500" />
            </button>
          )}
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
                placeholder="如：使用网络截图冒充实拍 / 包含广告引流"
                className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:bg-white"
              />
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={submitFlag}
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
