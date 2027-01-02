import { AlertCircle, Check, CheckCircle2, ChevronLeft, ChevronRight, Expand, HelpCircle, MapPin, Pencil, RotateCcw, Share2, ThumbsUp, Trash2 } from 'lucide-react';
import CategoryIcon from '../CategoryIcon';
import { PassabilityPill, StatusBadge } from '../IssueCard';
import SpeakButton from '../SpeakButton';
import {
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
  type IssueDetail,
} from '../../lib/api';

export function IssueErrorView({
  error,
  onRetry,
  onGoHome,
}: {
  error: string;
  onRetry: () => void;
  onGoHome: () => void;
}) {
  return (
    <div className="safe-top flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
      <div className="w-full max-w-xs rounded-2xl bg-white p-5">
        <p className="text-base font-semibold text-ink">加载问题详情失败</p>
        <p className="mt-1.5 text-sm text-slate-600">{error}</p>
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
          >
            <RotateCcw className="h-4 w-4" />
            重试加载
          </button>
          <button
            type="button"
            onClick={onGoHome}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white text-base font-semibold text-slate-700"
          >
            返回地图
          </button>
        </div>
      </div>
    </div>
  );
}

export function IssueLoadingSkeleton() {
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

export function IssueTopBar({
  canManage,
  onBack,
  onEdit,
  onDelete,
  onShare,
}: {
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onShare: () => void;
}) {
  return (
    <header className="safe-top sticky top-0 z-20 flex items-center gap-2 border-b border-[#e2e8f2] bg-white/98 px-3.5 pb-2.5 backdrop-blur-sm [--st-pad:0.625rem]">
      <button
        type="button"
        onClick={onBack}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#e2e8f2] bg-white text-ink shadow-2xs active:scale-95 active:bg-slate-50"
        aria-label="返回"
      >
        <ChevronLeft className="h-5 w-5" />
      </button>
      <h1 className="whitespace-nowrap text-lg font-bold tracking-tight text-ink">路障详情</h1>
      <div className="ml-auto flex items-center gap-1">
        {canManage && (
          <>
            <button
              type="button"
              onClick={onEdit}
              className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-slate-100"
              aria-label="编辑标记"
              title="编辑标记"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="grid h-10 w-10 place-items-center rounded-full text-red-600 hover:bg-red-50"
              aria-label="删除我的标记"
              title="删除标记"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onShare}
          className="inline-flex min-h-11 items-center"
          aria-label="分享"
        >
          <span className="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-[#d5deec] bg-white px-3.5 text-xs font-semibold text-ink shadow-2xs active:bg-slate-50">
            <Share2 className="h-3.5 w-3.5 text-brand" />
            分享
          </span>
        </button>
      </div>
    </header>
  );
}

/** 详情页首屏核心：一句话通行结论横幅（附语音朗读）+ 现场照片、描述、地图导航与「我也遇到」确认 */
export default function IssueHeaderBanner({
  issue,
  busy,
  onConfirm,
  onPreviewPhoto,
}: {
  issue: IssueDetail;
  busy: boolean;
  onConfirm: () => void;
  onPreviewPhoto: (src: string, caption?: string) => void;
}) {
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

  return (
    <>
      {/* 第一屏最上方：安全结论横幅（附清晰纯白播报胶囊） */}
      <section
        className={`rounded-[20px] px-4 py-3.5 shadow-[0_6px_18px_rgba(20,33,61,0.10)] ${
          passVerdict.tone === 'bg-tactile text-ink'
            ? 'border-b-[3px] border-[#d4a100] bg-tactile text-ink shadow-[0_6px_18px_rgba(184,135,0,0.20)]'
            : passVerdict.tone
        }`}
        aria-label="当前通行结论"
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <VerdictIcon className="h-5 w-5 shrink-0" strokeWidth={2.3} />
              <p className="verdict-title text-lg font-bold leading-snug">{passVerdict.headline}</p>
            </div>
            <p className="mt-1 text-xs font-medium opacity-85">{passVerdict.detail}</p>
          </div>
          <SpeakButton
            label="播报"
            className="shrink-0 rounded-full! border-transparent! bg-white! px-3! py-1.5! text-xs! font-bold! text-brand-dark! shadow-xs"
            text={speechSummary}
          />
        </div>
      </section>

      {/* 第二块：现场照片、说明与地址 */}
      <section className="card-3a overflow-hidden p-3.5">
        <button
          type="button"
          onClick={() => onPreviewPhoto(assetUrl(issue.photo), issue.title)}
          className="group relative block w-full overflow-hidden rounded-[14px] border border-[#e2e8f2] bg-slate-100 focus-visible:outline-offset-[-2px]"
          aria-label="点击查看大图查看现场照片"
        >
          <img
            src={assetUrl(issue.photo)}
            alt={`现场照片：${issue.description}`}
            fetchPriority="high"
            className="aspect-[16/10] max-h-[34svh] w-full object-cover"
          />
          <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-[#14213d]/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs">
            <Expand className="h-3.5 w-3.5" />
            查看大图
          </span>
        </button>

        <div className="pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={issue.status} verified={walkthroughValid} />
            <span className="inline-flex items-center gap-1 rounded-md border border-[#c6d8fa] bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-dark">
              <CategoryIcon category={issue.category} className="h-3.5 w-3.5" />
              {issue.category}
            </span>
            {showHeaderPassPill ? (
              <PassabilityPill passStatus={issue.passStatus} passAt={issue.passAt} passNearby={issue.passNearby} />
            ) : null}
            <span className="text-xs font-medium text-muted">{SEVERITY_TEXT[issue.severity]}</span>
          </div>

          <h2 className="mt-2.5 break-words text-lg font-bold leading-snug text-ink">{issue.title}</h2>

          <p className="mt-1.5 text-sm leading-relaxed text-muted">{issue.description}</p>

          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span className="font-semibold text-ink">{issue.nickname}</span>
            {issue.isGuestAuthor && (
              <span className="rounded bg-surface px-1.5 py-0.5 text-xs text-muted">访客</span>
            )}
            <span className="tabular-nums">{timeAgo(issue.createdAt)}发现</span>
            {(issue.recurrenceCount ?? 0) >= 1 && <span>· 曾复发 {issue.recurrenceCount} 次</span>}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#e2e8f2] pt-3">
            <a
              href={navUrl}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-ink transition hover:text-brand"
            >
              <MapPin className="h-4 w-4 shrink-0 text-brand" />
              <span className="line-clamp-2 leading-snug">{issue.address || `${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)}`}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6b7894]" />
            </a>

            <button
              type="button"
              onClick={onConfirm}
              disabled={busy || issue.confirmed || issue.mine}
              className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1 rounded-full border border-[#c6d8fa] bg-brand-soft px-3 text-xs font-bold tabular-nums text-brand-dark transition active:bg-brand/15 disabled:border-[#e2e8f2] disabled:bg-surface disabled:text-muted"
            >
              {issue.confirmed ? <Check className="h-3.5 w-3.5" /> : <ThumbsUp className="h-3.5 w-3.5" />}
              {issue.mine ? `我的标记 · ${issue.confirmCount}` : issue.confirmed ? `已确认 ${issue.confirmCount}` : `我也遇到 ${issue.confirmCount}`}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
