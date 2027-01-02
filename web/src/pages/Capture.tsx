import { AlertCircle, Camera, ChevronLeft, Image as ImageIcon, Loader2, MapPin, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';
import CameraViewfinder from '../components/capture/CameraViewfinder';
import { DemoDoneView, SubmitDoneView } from '../components/capture/CaptureResultView';
import DuplicateAlertSheet from '../components/capture/DuplicateAlertSheet';
import IssueConfirmForm, { type CaptureAnalysis } from '../components/capture/IssueConfirmForm';
import ConfirmDialog from '../components/ConfirmDialog';
import type { MosaicHandle } from '../components/MosaicEditor';
import { api, fetchAuthedBlobUrl, type NearbyIssue } from '../lib/api';
import { useCaptureLocation } from '../lib/useCaptureLocation';
import { compressImage, readPhotoGps } from '../lib/image';
import { useApp } from '../lib/store';

type Step = 'pick' | 'analyzing' | 'rejected' | 'confirm' | 'submitting' | 'done' | 'demoDone';

export default function Capture() {
  const { config, isGuest, ensureSession, openAuth, toast } = useApp();
  const nav = useNavigate();
  const [step, setStep] = useState<Step>('pick');
  const [preview, setPreview] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<{
    id: string;
    photo: string;
    blurredCount: number;
    isDemo: boolean;
    aiMock: boolean;
    duplicatePhoto?: boolean;
    duplicateOf?: { id: string; title: string } | null;
  } | null>(null);
  const [form, setForm] = useState<CaptureAnalysis | null>(null);
  const [demoReport, setDemoReport] = useState<{ reportText: string; channel: string; department: string } | null>(null);
  const [demoPhoto, setDemoPhoto] = useState('');
  const { pos, geo, posSource, selectLivePosition, select, refresh, locError } = useCaptureLocation();
  const [doneId, setDoneId] = useState('');
  const [doneChannel, setDoneChannel] = useState('12345');

  // 50 米内同位置防重复检测状态
  const [nearby, setNearby] = useState<{ key: string; items: NearbyIssue[]; failed: boolean } | null>(null);
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [dupDismissed, setDupDismissed] = useState(false);
  const [confirmingDupId, setConfirmingDupId] = useState<string | null>(null);
  const [discardAction, setDiscardAction] = useState<'leave' | 'retake' | null>(null);
  const promptedDraftKeyRef = useRef('');

  const mosaic = useRef<MosaicHandle>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const albumInput = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const analyzeCtrlRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const headerBackRef = useRef<() => void>(() => {});

  function trackBlobUrl(url: string) {
    if (url.startsWith('blob:')) blobUrlsRef.current.add(url);
    return url;
  }

  function revokeBlobUrl(url?: string | null) {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
      blobUrlsRef.current.delete(url);
    }
  }

  useEffect(() => {
    const urls = blobUrlsRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      analyzeCtrlRef.current?.abort();
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!dupModalOpen) return;
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDupModalOpen(false);
    };
    window.addEventListener('shunlu:back', onBack, { capture: true });
    return () => window.removeEventListener('shunlu:back', onBack, { capture: true });
  }, [dupModalOpen]);

  useEffect(() => {
    if ((step !== 'confirm' && step !== 'analyzing' && step !== 'submitting') || dupModalOpen || discardAction) return;
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      headerBackRef.current();
    };
    window.addEventListener('shunlu:back', onBack);
    return () => window.removeEventListener('shunlu:back', onBack);
  }, [step, dupModalOpen, discardAction]);

  useEffect(() => {
    if (step === 'pick') {
      select({ source: 'live' });
      void refresh();
    }
  }, [step, select, refresh]);

  // 坐标和类别变化后，旧查重结果立即失效。等待当前请求完成，避免在防抖期间直接提交。
  const nearbyQuery = step === 'confirm' && draft && !draft.isDemo && pos && form
    ? new URLSearchParams({ lat: String(pos.lat), lng: String(pos.lng), radius: '50', category: form.category }).toString()
    : '';
  const nearbyKey = nearbyQuery ? `${draft?.id}:${nearbyQuery}` : '';
  const currentNearby = nearby?.key === nearbyKey ? nearby : null;
  const nearbyIssues = currentNearby?.items ?? [];
  const checkingNearby = !!nearbyKey && !currentNearby;

  useEffect(() => {
    setNearby(null);
    setDupModalOpen(false);
    if (!nearbyKey) return;
    const ctrl = new AbortController();
    const fail = () => setNearby({ key: nearbyKey, items: [], failed: true });
    const deadline = window.setTimeout(() => {
      ctrl.abort();
      fail();
    }, 8000);
    const timer = window.setTimeout(() => {
      api<{ items: NearbyIssue[] }>(`/api/issues/nearby?${nearbyQuery}`, { signal: ctrl.signal })
        .then(({ items }) => {
          if (ctrl.signal.aborted) return;
          setNearby({ key: nearbyKey, items, failed: false });
          const promptKey = `${nearbyKey}:${items.map(x => x.id).join(',')}`;
          if (items.length > 0 && promptedDraftKeyRef.current !== promptKey) {
            promptedDraftKeyRef.current = promptKey;
            setDupDismissed(false);
            setDupModalOpen(true);
          }
        })
        .catch(() => { if (!ctrl.signal.aborted) fail(); })
        .finally(() => window.clearTimeout(deadline));
    }, 280);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
    };
  }, [nearbyKey, nearbyQuery]);

  async function onFile(file?: File, source: 'camera' | 'album' | 'demo' = 'camera') {
    if (!file) return;
    analyzeCtrlRef.current?.abort();
    const ctrl = new AbortController();
    analyzeCtrlRef.current = ctrl;
    const isDemo = source === 'demo';
    const ready = await ensureSession();
    if (!ready || ctrl.signal.aborted) return;
    revokeBlobUrl(preview);
    revokeBlobUrl(draft?.photo);
    revokeBlobUrl(demoPhoto);
    setDemoPhoto('');
    setNearby(null);
    setDupModalOpen(false);
    setDupDismissed(false);
    promptedDraftKeyRef.current = '';
    setPreview(trackBlobUrl(URL.createObjectURL(file)));
    setStep('analyzing');
    let createdDraftId = '';
    try {
      if (source === 'album') {
        const photoGps = await readPhotoGps(file);
        if (ctrl.signal.aborted) return;
        select(photoGps ? { source: 'exif', point: photoGps } : { source: 'album_no_exif' });
      } else {
        select({ source: 'live' });
      }

      const blob = await compressImage(file);
      if (ctrl.signal.aborted) return;
      const fd = new FormData();
      fd.append('image', blob, 'photo.jpg');
      if (isDemo) fd.append('demo', '1');
      const r = await api('/api/analyze', { method: 'POST', body: fd, signal: ctrl.signal });
      if (!r.accept) {
        if (!ctrl.signal.aborted) {
          setReason(r.reason);
          setStep('rejected');
        }
        return;
      }
      createdDraftId = !r.isDemo && r.draftId ? String(r.draftId) : '';
      if (ctrl.signal.aborted || !mountedRef.current) {
        if (createdDraftId) api(`/api/drafts/${createdDraftId}`, { method: 'DELETE' }).catch(() => {});
        return;
      }
      const rawBlobUrl = await fetchAuthedBlobUrl(r.photo, ctrl.signal);
      if (ctrl.signal.aborted || !mountedRef.current) {
        URL.revokeObjectURL(rawBlobUrl);
        if (createdDraftId) api(`/api/drafts/${createdDraftId}`, { method: 'DELETE' }).catch(() => {});
        return;
      }
      const blobUrl = trackBlobUrl(rawBlobUrl);
      setDraft({
        id: r.draftId,
        photo: blobUrl,
        blurredCount: r.blurredCount,
        isDemo: !!r.isDemo,
        aiMock: r.aiMock ?? config?.aiMock ?? true,
        duplicatePhoto: !!r.duplicatePhoto,
        duplicateOf: r.duplicateOf || null,
      });
      if (r.duplicatePhoto) {
        toast('检测到与已有记录高度相似的照片，若继续提交将先转人工复核后公开');
      }
      setForm(r.analysis);
      setDemoReport(null);
      setStep('confirm');
    } catch (e) {
      if (ctrl.signal.aborted || !mountedRef.current) {
        if (createdDraftId) api(`/api/drafts/${createdDraftId}`, { method: 'DELETE' }).catch(() => {});
        return;
      }
      toast((e as Error).message);
      setStep('pick');
    } finally {
      if (analyzeCtrlRef.current === ctrl) analyzeCtrlRef.current = null;
    }
  }

  const demoBusyRef = useRef(false);

  async function runDemoSample() {
    if (demoBusyRef.current) return;
    demoBusyRef.current = true;
    try {
      const res = await fetch('/demo-barrier.jpg');
      if (!res.ok) throw new Error('示例图片加载失败');
      const blob = await res.blob();
      const file = new File([blob], 'demo-barrier.jpg', { type: 'image/jpeg' });
      await onFile(file, 'demo');
    } catch (e) {
      toast((e as Error).message || '示例图加载失败');
    } finally {
      demoBusyRef.current = false;
    }
  }

  async function confirmExistingDuplicate(item: NearbyIssue) {
    setConfirmingDupId(item.id);
    try {
      if (!item.mine && !item.confirmedByMe) {
        await api(`/api/issues/${item.id}/confirm`, { method: 'POST' });
        toast('已为你点「我也遇到」顶上去，避免重复标记！');
      }
      if (draft && !draft.isDemo) {
        api(`/api/drafts/${draft.id}`, { method: 'DELETE' }).catch(() => {});
      }
      setDupModalOpen(false);
      nav(`/issue/${item.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setConfirmingDupId(null);
    }
  }

  async function previewDemoReport() {
    if (!draft || !form || submittingRef.current) return;
    submittingRef.current = true;
    setStep('submitting');
    try {
      const editedBlob = await mosaic.current?.getBlob();
      if (!mountedRef.current) return;
      revokeBlobUrl(demoPhoto);
      const nextDemoPhoto = editedBlob ? trackBlobUrl(URL.createObjectURL(editedBlob)) : draft.photo;
      const r = await api<{ reportText: string; channel: string; department: string }>(`/api/drafts/${draft.id}/preview-report`, {
        method: 'POST',
        json: {
          category: form.category,
          severity: form.severity,
          title: form.title,
          description: form.description,
          address: '示范路段人行道盲道处',
        },
      });
      setDemoPhoto(nextDemoPhoto);
      setDemoReport(r);
      setStep('demoDone');
    } catch (e) {
      toast((e as Error).message);
      setStep('confirm');
    } finally {
      submittingRef.current = false;
    }
  }

  async function submit() {
    if (!draft || !form || submittingRef.current) return;
    if (draft.isDemo) {
      await previewDemoReport();
      return;
    }
    if (!pos || checkingNearby) return;
    if (nearbyIssues.length > 0 && !dupDismissed) {
      setDupModalOpen(true);
      return;
    }
    submittingRef.current = true;
    setStep('submitting');
    try {
      const fd = new FormData();
      fd.append('draftId', draft.id);
      fd.append('category', form.category);
      fd.append('severity', String(form.severity));
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('lat', String(pos.lat));
      fd.append('lng', String(pos.lng));
      fd.append('address', geo.address);
      fd.append('city', geo.city);
      fd.append('district', geo.district);
      const manualRegions = mosaic.current?.getRegions() || [];
      if (manualRegions.length > 0) fd.append('manualRegions', JSON.stringify(manualRegions));
      const r = await api<{ id: string; pendingReview?: boolean; message?: string }>('/api/issues', { method: 'POST', body: fd });
      if (r.pendingReview) {
        toast(r.message || '检测到与已有记录高度相似的照片，已转入人工复核后公开');
        nav(appHomePath(), { replace: true });
        return;
      }
      setDoneId(r.id);
      setDoneChannel(form.channel || '12345');
      setStep('done');
    } catch (e) {
      toast((e as Error).message);
      setStep('confirm');
    } finally {
      submittingRef.current = false;
    }
  }

  const leavePage = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(appHomePath()));

  function handleHeaderBack() {
    if (step === 'submitting') return;
    if (step === 'analyzing') {
      analyzeCtrlRef.current?.abort();
      analyzeCtrlRef.current = null;
      revokeBlobUrl(preview);
      setPreview('');
      setStep('pick');
      return;
    }
    if (step === 'confirm') {
      setDiscardAction('leave');
      return;
    }
    leavePage();
  }
  headerBackRef.current = handleHeaderBack;

  function confirmDiscard() {
    const action = discardAction;
    setDiscardAction(null);
    if (draft && !draft.isDemo) {
      api(`/api/drafts/${draft.id}`, { method: 'DELETE' }).catch(() => {});
    }
    revokeBlobUrl(preview);
    revokeBlobUrl(draft?.photo);
    revokeBlobUrl(demoPhoto);
    setPreview('');
    setDraft(null);
    setForm(null);
    setNearby(null);
    setDupModalOpen(false);
    setDupDismissed(false);
    setDemoReport(null);
    setDemoPhoto('');
    if (action === 'retake') {
      setStep('pick');
    } else {
      leavePage();
    }
  }

  return (
    <div className="safe-bottom min-h-full bg-surface [--sb-pad:7.5rem]">
      <header className="safe-top sticky top-0 z-20 flex items-center gap-2 border-b border-[#e2e8f2] bg-white/98 px-3.5 pb-2.5 backdrop-blur-sm [--st-pad:0.625rem]">
        <button
          type="button"
          onClick={handleHeaderBack}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#e2e8f2] bg-white text-ink shadow-2xs transition active:scale-95 active:bg-slate-50"
          aria-label="返回"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h1 className="text-lg font-bold tracking-tight text-ink">
          {step === 'confirm' ? '随手拍 · 核对上报' : '随手拍'}
        </h1>
        <div className="ml-auto flex items-center gap-1.5">
          {step === 'confirm' ? (
            <button
              type="button"
              onClick={() => setDiscardAction('retake')}
              className="inline-flex min-h-11 items-center"
            >
              <span className="inline-flex h-[34px] items-center gap-1 rounded-full border border-[#d5deec] bg-white px-3 text-xs font-semibold text-ink shadow-2xs hover:bg-slate-50">
                <RotateCcw className="h-3.5 w-3.5 text-muted" />
                重拍
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-1 rounded-full border border-[#e2e8f2] bg-surface px-2.5 py-1 text-xs font-medium text-ink">
              <MapPin className="h-3.5 w-3.5 text-brand" />
              <span className="max-w-[140px] truncate">
                {geo.district || geo.city || (pos ? '已定位' : posSource === 'album_no_exif' ? '待手动选点' : locError ? '未定位' : '定位中…')}
              </span>
            </div>
          )}
        </div>
      </header>

      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          onFile(f, 'camera');
        }}
      />
      <input
        ref={albumInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          onFile(f, 'album');
        }}
      />

      {step === 'pick' && (
        <CameraViewfinder
          aiMock={config?.aiMock ?? true}
          address={geo.address}
          hasPos={!!pos}
          locError={locError}
          onOpenCamera={() => cameraInput.current?.click()}
          onOpenAlbum={() => albumInput.current?.click()}
          onRefreshGeo={() => refresh(false)}
          onRunDemo={runDemoSample}
        />
      )}

      {(step === 'analyzing' || step === 'rejected') && (
        <div className="page-enter p-4">
          <div className="relative overflow-hidden rounded-3xl bg-slate-900 shadow-md">
            <img src={preview} alt="现场照片预览" className={`max-h-[58vh] w-full object-contain ${step === 'rejected' ? 'opacity-50' : 'opacity-95'}`} />
            {step === 'analyzing' && (
              <>
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <div className="scan-beam h-1/3 w-full border-b-2 border-emerald-400 bg-gradient-to-b from-transparent via-emerald-400/10 to-emerald-400/35 shadow-[0_6px_24px_rgba(52,211,153,0.7)]" />
                </div>
                <div
                  className="absolute inset-x-4 bottom-4 flex items-center justify-center gap-2 rounded-2xl bg-slate-900/75 px-4 py-2.5 text-base font-medium text-white backdrop-blur-md"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  正在识别问题并保护人脸、车牌隐私…
                </div>
              </>
            )}
          </div>
          {step === 'rejected' && (
            <div className="sheet-up mt-4 rounded-2xl bg-white p-5" role="alert">
              <div className="flex items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700">
                  <AlertCircle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-ink">未能识别到明确的无障碍路障</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">{reason}</p>
                </div>
              </div>
              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm leading-relaxed text-slate-600">
                <li>1. 请走近一些，把障碍物和周边盲道/坡道/台阶同时拍清楚</li>
                <li>2. 避免强逆光、手抖模糊，或仅拍摄远处街景与室内画面</li>
              </ul>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => cameraInput.current?.click()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
                >
                  <Camera className="h-4 w-4" />
                  重新拍照
                </button>
                <button
                  type="button"
                  onClick={() => albumInput.current?.click()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-base font-semibold text-ink hover:bg-slate-50"
                >
                  <ImageIcon className="h-4 w-4 text-slate-600" />
                  从相册重选
                </button>
              </div>
              <button
                type="button"
                onClick={() => setStep('pick')}
                className="mt-2.5 flex min-h-10 w-full items-center justify-center rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                返回拍摄页（刷新定位或示例图试玩）
              </button>
            </div>
          )}
        </div>
      )}

      {(step === 'confirm' || step === 'submitting') && draft && form && (
        <IssueConfirmForm
          draft={draft}
          form={form}
          onFormChange={setForm}
          categories={config?.categories || []}
          tmapKey={config?.tmapKey}
          pos={pos}
          aiMock={draft.aiMock}
          posSource={posSource}
          onPosChange={point => select({ source: 'manual', point })}
          onUseLivePos={selectLivePosition}
          geo={geo}
          locError={locError}
          isGuest={isGuest}
          submitting={step === 'submitting'}
          mosaicRef={mosaic}
          nearbyIssues={nearbyIssues}
          checkingNearby={checkingNearby}
          nearbyFailed={currentNearby?.failed ?? false}
          onOpenDuplicateModal={() => setDupModalOpen(true)}
          onSubmit={submit}
        />
      )}

      {dupModalOpen && nearbyIssues.length > 0 && (
        <DuplicateAlertSheet
          items={nearbyIssues}
          confirmingId={confirmingDupId}
          onConfirmExisting={confirmExistingDuplicate}
          onContinueNew={() => {
            setDupDismissed(true);
            setDupModalOpen(false);
          }}
          onClose={() => setDupModalOpen(false)}
        />
      )}

      {step === 'demoDone' && draft && demoReport && (
        <DemoDoneView
          aiMock={draft.aiMock}
          blurredCount={draft.blurredCount}
          photoSrc={demoPhoto || draft.photo}
          reportText={demoReport.reportText}
          channel={demoReport.channel}
          isGuest={isGuest}
          onRestart={() => {
            revokeBlobUrl(draft.photo);
            revokeBlobUrl(demoPhoto);
            setStep('pick');
            setDraft(null);
            setForm(null);
            setDemoReport(null);
            setDemoPhoto('');
          }}
          onUpgrade={() => openAuth('upgrade')}
        />
      )}

      {step === 'done' && (
        <SubmitDoneView
          doneChannel={doneChannel}
          isGuest={isGuest}
          onViewIssue={() => nav(`/issue/${doneId}`, { replace: true })}
          onUpgrade={() => openAuth('upgrade')}
          onTakeAnother={() => {
            revokeBlobUrl(preview);
            revokeBlobUrl(draft?.photo);
            setPreview('');
            setStep('pick');
            setDraft(null);
            setForm(null);
          }}
        />
      )}
      <ConfirmDialog
        open={discardAction !== null}
        title={discardAction === 'retake' ? '放弃当前照片并重拍？' : '离开当前记录页面？'}
        description="离开后本次识别结果和手动打码内容将不会保留。"
        confirmLabel={discardAction === 'retake' ? '确认重拍' : '确认离开'}
        cancelLabel="继续编辑"
        danger
        onConfirm={confirmDiscard}
        onCancel={() => setDiscardAction(null)}
      />
    </div>
  );
}
