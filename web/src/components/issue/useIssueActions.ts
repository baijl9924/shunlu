import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { useRef, useState } from 'react';
import { api, type HandlerRole, type IssueDetail } from '../../lib/api';
import { useApp } from '../../lib/store';
import { useQuickPassability } from '../../lib/useQuickPassability';
import type { ReportReceiptPayload } from '../ReportTextCard';
import type { EditFormState } from './IssueEditModal';
import type { WalkthroughPayload } from './WalkthroughVerifyCard';

type UseIssueActionsParams = {
  id: string | undefined;
  issue: IssueDetail | null;
  onReload: () => void;
  onDeleted: () => void;
  onWalkthroughSaved: () => void;
};

/** 封装路障详情页的全部业务写操作、并发互斥锁与分享逻辑 */
export function useIssueActions({ id, issue, onReload, onDeleted, onWalkthroughSaved }: UseIssueActionsParams) {
  const { loggedIn, isGuest, getFreshGeo, ensureSession, toast } = useApp();
  const submitQuickPass = useQuickPassability();
  const [busy, setBusy] = useState(false);
  const [verifyingFixed, setVerifyingFixed] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const busyRef = useRef(false);

  async function confirm() {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return;
      await api(`/api/issues/${id}/confirm`, { method: 'POST' });
      toast('感谢确认，这会让问题更受重视');
      onReload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitPassability(
    status: 'passable' | 'blocked',
    note?: string,
    prefetchedGeo?: { lat: number; lng: number } | null,
  ): Promise<boolean> {
    if (!id || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await submitQuickPass(id, status, note, prefetchedGeo);
      if (!r) return false;
      onReload();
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
      onReload();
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
      onReload();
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
      onWalkthroughSaved();
      onReload();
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
      onReload();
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
      onReload();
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
      onReload();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitFlag(reason: string): Promise<boolean> {
    if (!issue || busyRef.current || busy) return false;
    if (reason.trim().length < 2) {
      toast('请简要说明举报原因（至少 2 个字）');
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      if (!(await ensureSession())) return false;
      const r = await api<{ message?: string }>(`/api/issues/${issue.id}/flag`, {
        method: 'POST',
        json: { reason: reason.trim() },
      });
      toast(r.message || '已收到举报，管理员将尽快核实');
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function saveEdit(editForm: EditFormState): Promise<boolean> {
    if (busyRef.current || busy) return false;
    if (!editForm.title.trim()) {
      toast('标题不能为空');
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'PATCH', json: editForm });
      toast('已更新标记与反映文本');
      onReload();
      return true;
    } catch (err) {
      toast((err as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function removeIssue(): Promise<boolean> {
    if (busyRef.current || busy) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await api(`/api/issues/${id}`, { method: 'DELETE' });
      toast('已删除该标记');
      onDeleted();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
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

  return {
    busy,
    verifyingFixed,
    verifyError,
    clearVerifyError: () => setVerifyError(''),
    confirm,
    submitPassability,
    submitClaimOrProgress,
    submitResolve,
    submitWalkthrough,
    submitReportReceipt,
    submitReopen,
    addUpdate,
    submitFlag,
    saveEdit,
    removeIssue,
    share,
  };
}
