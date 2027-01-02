import { AlertCircle, CheckCircle2, Clock, Footprints, Loader2, MapPin, MessageSquarePlus } from 'lucide-react';
import { useState } from 'react';
import { isPassFresh, isTrustedPassableForSafety, ONSITE_VERIFY_RADIUS_M, timeAgo, type IssueDetail } from '../../lib/api';
import { distanceMeters } from '../../lib/geo';
import { useApp } from '../../lib/store';

const QUICK_NOTES = {
  passable: ['单车已移开，盲道畅通', '障碍物已清理，可以正常走', '坡道已恢复通行'],
  blocked: ['盲道仍被单车占压', '障碍还在，建议绕行', '现场暂时无法通行'],
} as const;

type Props = {
  issue: IssueDetail;
  busy: boolean;
  onSubmitPassability: (status: 'passable' | 'blocked', note?: string, geo?: { lat: number; lng: number } | null) => Promise<boolean>;
};

export default function PassabilityBar({ issue, busy, onSubmitPassability }: Props) {
  const { userGeo, refreshGeo, toast } = useApp();
  const [showNote, setShowNote] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState<'passable' | 'blocked' | null>(null);
  const [locating, setLocating] = useState(false);

  const fresh = !!issue.passStatus && isPassFresh(issue.passAt);
  const isPassable = issue.passStatus === 'passable';
  const passableDisabledOnFixed = issue.status === 'fixed' && issue.passStatus !== 'blocked';
  const untrustedRemotePassable = fresh && isPassable && !isTrustedPassableForSafety(issue);
  const geoFresh = !!userGeo?.fetchedAt && Date.now() - userGeo.fetchedAt < 15 * 60_000;
  const distM = userGeo && geoFresh ? Math.round(distanceMeters(userGeo, { lat: issue.lat, lng: issue.lng })) : null;
  const isOnsite = distM !== null && distM <= ONSITE_VERIFY_RADIUS_M;
  const actionDisabled = busy || locating || submitting !== null;

  async function submit(status: 'passable' | 'blocked') {
    if (actionDisabled) return;
    let prefetchedGeo: { lat: number; lng: number } | null = isOnsite && userGeo ? { lat: userGeo.lat, lng: userGeo.lng } : null;
    if (status === 'passable' && !isOnsite) {
      setLocating(true);
      try {
        const g = await refreshGeo(false);
        if (!g) return;
        const nextDist = Math.round(distanceMeters(g, { lat: issue.lat, lng: issue.lng }));
        if (nextDist > ONSITE_VERIFY_RADIUS_M) {
          toast(`你当前距此处约 ${nextDist} 米，确认「能走了」需在现场 ${ONSITE_VERIFY_RADIUS_M} 米内定位提交`);
          return;
        }
        prefetchedGeo = { lat: g.lat, lng: g.lng };
      } finally {
        setLocating(false);
      }
    }
    setSubmitting(status);
    try {
      const ok = await onSubmitPassability(status, note.trim() || undefined, prefetchedGeo);
      if (ok) {
        setNote('');
        setShowNote(false);
      }
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <section className="rounded-2xl bg-white p-4" aria-label="现场通行确认">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-lg font-semibold text-ink">
          <Footprints className="h-4 w-4 text-emerald-700" />
          路过这里？顺手告诉后面的人
        </h2>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
          免拍照
        </span>
      </div>

      {fresh && issue.passAt && untrustedRemotePassable && (
        <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            此前有人非现场反馈可通行，未经现场定位确认，仍请谨慎通行。
          </p>
        </div>
      )}

      {fresh && issue.passAt && issue.passNote && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-slate-700">
          <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>{timeAgo(issue.passAt)} · {issue.passBy || '热心路人'}：</span>
          <span>「{issue.passNote}」</span>
        </p>
      )}

      {showNote && (
        <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={100}
            aria-label="补充现场通行情况备注"
            placeholder="可选：补充一句现场情况，如「单车已挪到框内」"
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
          />
          <div className="space-y-1.5">
            {!passableDisabledOnFixed && isOnsite && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-emerald-800">畅通：</span>
                {QUICK_NOTES.passable.slice(0, 2).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNote(preset)}
                    className="min-h-9 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-900 active:bg-emerald-100"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-red-800">挡道：</span>
              {QUICK_NOTES.blocked.slice(0, 2).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className="min-h-9 rounded-full border border-red-200 bg-red-50 px-3 text-xs font-medium text-red-900 active:bg-red-100"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 「还挡着」一直显示；「能走了」仅在现场 300 米内直接点选，未定位/不在现场时提示到现场定位 */}
      {passableDisabledOnFixed ? (
        <div className="mt-3">
          <button
            type="button"
            disabled={actionDisabled}
            onClick={() => submit('blocked')}
            className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-base font-semibold text-red-800 transition active:scale-[0.98] active:bg-red-100 disabled:opacity-50"
            aria-label="路过发现障碍复发：标记还挡着，提醒视障和轮椅朋友绕行"
          >
            {submitting === 'blocked' ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertCircle className="h-4 w-4" />}
            发现复发？还挡着
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <div className={isOnsite ? 'grid grid-cols-2 gap-2.5' : 'flex flex-col gap-2'}>
            <button
              type="button"
              disabled={actionDisabled}
              onClick={() => submit('blocked')}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-base font-semibold text-red-800 transition active:scale-[0.98] active:bg-red-100 disabled:opacity-50"
              aria-label="确认目前还挡着，提醒后面的人绕行"
            >
              {submitting === 'blocked' ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertCircle className="h-4 w-4" />}
              还挡着
            </button>
            {isOnsite ? (
              <button
                type="button"
                disabled={actionDisabled}
                onClick={() => submit('passable')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand px-3 text-base font-semibold text-white transition active:scale-[0.98] active:bg-brand-dark disabled:opacity-50"
                aria-label="已在现场附近，确认现在能走了"
              >
                {submitting === 'passable' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                能走了
              </button>
            ) : (
              <button
                type="button"
                disabled={actionDisabled}
                onClick={() => submit('passable')}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-surface px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
              >
                {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4 text-slate-500" />}
                {distM !== null
                  ? `距现场约 ${distM >= 1000 ? `${(distM / 1000).toFixed(1)} 公里` : `${distM} 米`}，到现场 ${ONSITE_VERIFY_RADIUS_M} 米内可点「能走了」`
                  : `到现场 ${ONSITE_VERIFY_RADIUS_M} 米内定位后可点「能走了」`}
              </button>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        aria-expanded={showNote}
        onClick={() => setShowNote((v) => !v)}
        className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-brand"
      >
        <MessageSquarePlus className="h-4 w-4" />
        {showNote ? '收起文字补充' : '补充一句现场情况（可选）'}
      </button>
    </section>
  );
}
