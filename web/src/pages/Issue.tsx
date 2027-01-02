import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appHomePath } from '../App';
import ConfirmDialog from '../components/ConfirmDialog';
import IssueCollapsiblePanels from '../components/issue/IssueCollapsiblePanels';
import IssueEditModal, { type EditFormState } from '../components/issue/IssueEditModal';
import IssueHeaderBanner, { IssueErrorView, IssueLoadingSkeleton, IssueTopBar } from '../components/issue/IssueHeaderBanner';
import PassabilityBar from '../components/issue/PassabilityBar';
import { useIssueActions } from '../components/issue/useIssueActions';
import WalkthroughVerifyCard from '../components/issue/WalkthroughVerifyCard';
import PhotoLightbox from '../components/PhotoLightbox';
import { api, type IssueDetail } from '../lib/api';
import { useApp } from '../lib/store';

export default function IssuePage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  const { config, loggedIn, isGuest, role, ensureSession, openAuth } = useApp();
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [error, setError] = useState('');
  const actionParam = searchParams.get('action');
  const initialHandleMode = actionParam === 'resolve' ? 'resolve' : actionParam === 'claim' ? 'claim' : 'none';
  const initialWalkthroughOpen = loc.hash === '#walkthrough' || actionParam === 'walkthrough';

  const [editing, setEditing] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const [editForm, setEditForm] = useState<EditFormState>({ title: '', description: '', category: '', severity: 2 });
  const handleAnchorRef = useRef<HTMLDivElement>(null);
  const walkthroughAnchorRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef(false);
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

  const actions = useIssueActions({
    id,
    issue,
    onReload: load,
    onDeleted: () => {
      setDeleteDialogOpen(false);
      nav(appHomePath(), { replace: true });
    },
    onWalkthroughSaved: () => {
      if (actionParam === 'walkthrough') {
        const next = new URLSearchParams(searchParams);
        next.delete('action');
        setSearchParams(next, { replace: true });
      }
    },
  });

  useEffect(() => {
    scrolledRef.current = false;
    setIssue(null);
    setError('');
    actions.clearVerifyError();
    setEditing(false);
    setDeleteDialogOpen(false);
    setLightbox(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function openEdit() {
    if (!issue) return;
    setEditForm({ title: issue.title, description: issue.description, category: issue.category, severity: issue.severity });
    setEditing(true);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await actions.saveEdit(editForm);
    if (ok) setEditing(false);
  }

  if (error) return <IssueErrorView error={error} onRetry={load} onGoHome={() => nav(appHomePath())} />;
  if (!issue) return <IssueLoadingSkeleton />;

  return (
    <div className="safe-bottom min-h-full bg-surface [--sb-pad:2.5rem]">
      <IssueTopBar
        canManage={issue.canManage}
        onBack={() => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(appHomePath()))}
        onEdit={openEdit}
        onDelete={() => setDeleteDialogOpen(true)}
        onShare={actions.share}
      />

      <div className="space-y-3.5 p-4">
        <IssueHeaderBanner
          issue={issue}
          busy={actions.busy}
          onConfirm={actions.confirm}
          onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
        />

        <PassabilityBar issue={issue} busy={actions.busy} onSubmitPassability={actions.submitPassability} />

        {issue.status === 'fixed' && (
          <div id="walkthrough" ref={walkthroughAnchorRef} className="scroll-mt-16">
            <WalkthroughVerifyCard
              key={`${issue.id}:${issue.status}:${issue.userVerifiedAt || 0}`}
              issue={issue}
              loggedIn={loggedIn}
              isGuest={isGuest}
              isAdmin={role === 'admin'}
              busy={actions.busy}
              initialOpen={initialWalkthroughOpen}
              onLogin={() => openAuth('login')}
              onRegister={() => openAuth('register')}
              onUpgrade={() => openAuth('upgrade')}
              onSubmitWalkthrough={actions.submitWalkthrough}
              onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
            />
          </div>
        )}

        <IssueCollapsiblePanels
          key={issue.id}
          issue={issue}
          loggedIn={loggedIn}
          isGuest={isGuest}
          busy={actions.busy}
          verifyingFixed={actions.verifyingFixed}
          verifyError={actions.verifyError}
          initialHandleMode={initialHandleMode}
          initialHandleOpen={initialHandleMode !== 'none' || loc.hash === '#handle'}
          handleAnchorRef={handleAnchorRef}
          onClearVerifyError={actions.clearVerifyError}
          onLogin={() => openAuth('login')}
          onUpgrade={() => openAuth('upgrade')}
          onEnsureSession={ensureSession}
          onClaimOrProgress={actions.submitClaimOrProgress}
          onResolveWithPhoto={actions.submitResolve}
          onSubmitRecheckStillBlocked={(photo) => actions.addUpdate('recheck', photo)}
          onReopen={actions.submitReopen}
          onSubmitReceipt={actions.submitReportReceipt}
          onSubmitFlag={actions.submitFlag}
          onPreviewPhoto={(src, caption) => setLightbox({ src, caption })}
        />
      </div>

      {editing && (
        <IssueEditModal
          form={editForm}
          categories={config?.categories || [issue.category]}
          busy={actions.busy}
          onChange={setEditForm}
          onSubmit={handleSaveEdit}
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
        busy={actions.busy}
        onConfirm={() => void actions.removeIssue()}
        onCancel={() => setDeleteDialogOpen(false)}
      />

      <PhotoLightbox src={lightbox?.src || null} caption={lightbox?.caption} onClose={() => setLightbox(null)} />
    </div>
  );
}
