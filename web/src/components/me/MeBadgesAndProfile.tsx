import {
  Award,
  BadgeCheck,
  ClipboardCheck,
  Compass,
  Eye,
  Handshake,
  Lock,
  Megaphone,
  RefreshCw,
  Search,
  Share2,
  Wrench,
} from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import type { MeData } from './types';

const BADGE_ICON: Record<string, ComponentType<{ className?: string }>> = {
  first: Search,
  ten: Eye,
  echo: Megaphone,
  helper: Handshake,
  fixer: Wrench,
  recheck: RefreshCw,
  handler: ClipboardCheck,
  walkthrough: BadgeCheck,
  traveler: Compass,
};

type Props = {
  me: MeData;
  profile: { name: string; phone: string };
  onSaveProfile: (p: { name: string; phone: string }) => void;
  onOpenPoster: () => void;
  onOpenUpgrade: () => void;
  onToast: (msg: string) => void;
  compactProfileOnly?: boolean;
};

/** 个人影响海报入口、成就勋章墙与本机举报资料卡 */
export default function MeBadgesAndProfile({
  me,
  profile,
  onSaveProfile,
  onOpenPoster,
  onOpenUpgrade,
  onToast,
  compactProfileOnly = false,
}: Props) {
  const [selectedBadgeId, setSelectedBadgeId] = useState<string | null>(null);
  const [p, setP] = useState(profile);

  useEffect(() => {
    setP(profile);
  }, [profile]);

  if (compactProfileOnly) {
    return (
      <div className="space-y-2.5">
        <p className="text-xs leading-relaxed text-muted">生成 12345 反映文本时自动填入，仅保存在本机浏览器/App，不上传服务器。</p>
        <div className="grid gap-2">
          <input
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
            autoComplete="name"
            placeholder="姓名"
            className="min-h-11 w-full rounded-xl border border-[#e2e8f2] bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
            aria-label="姓名"
          />
          <input
            value={p.phone}
            onChange={(e) => setP({ ...p, phone: e.target.value })}
            autoComplete="tel"
            placeholder="联系电话"
            inputMode="tel"
            className="min-h-11 w-full rounded-xl border border-[#e2e8f2] bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
            aria-label="联系电话"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            onSaveProfile(p);
            onToast('已保存到本机');
          }}
          className="btn-tactile-cobalt min-h-11 w-full rounded-xl text-sm font-semibold"
        >
          保存本机资料
        </button>
      </div>
    );
  }

  const { stats } = me;
  const earnedBadgeCount = me.badges.filter((b) => b.got).length;
  const selectedBadge = me.badges.find((b) => b.id === selectedBadgeId) || null;

  return (
    <>
      {!me.isGuest && (
        <section className="rounded-2xl bg-white p-4">
          <p className="text-base leading-relaxed tabular-nums text-slate-700">
            {stats.issues > 0 ? (
              <>
                你标记的问题已获得 <b className="text-brand">{stats.confirmed}</b> 次确认，推动 <b className="text-emerald-700">{stats.fixed}</b> 处整改
                {(stats.handled ?? 0) > 0 && (
                  <>
                    ，并参与处理与确认了 <b className="text-teal-700">{stats.handled}</b> 处路障
                  </>
                )}
                。每一次顺手记录都在帮出行不便的朋友少走弯路。
              </>
            ) : (stats.handled ?? 0) > 0 ? (
              <>
                你已顺手参与处理与确认了 <b className="text-teal-700">{stats.handled}</b> 处无障碍问题。每一次顺手确认都在帮准备出门的视障朋友少走弯路。
              </>
            ) : (
              <>每一次随手拍或顺手确认「现在可以走了」，都在帮出行不便的朋友少走弯路。</>
            )}
          </p>
          <button
            type="button"
            onClick={onOpenPoster}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark"
          >
            <Share2 className="h-4 w-4" />
            生成体检官分享海报
          </button>
        </section>
      )}

      <section className="rounded-2xl bg-white p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">成就勋章</h2>
          {me.isGuest ? (
            <button type="button" onClick={onOpenUpgrade} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand">
              <Lock className="h-3.5 w-3.5" />
              {earnedBadgeCount > 0 ? `${earnedBadgeCount} 枚待解锁` : '转正解锁'}
            </button>
          ) : (
            <span className="text-sm tabular-nums text-slate-600">
              已获 {earnedBadgeCount}/{me.badges.length} · 点击查看条件
            </span>
          )}
        </div>
        <ul className="grid grid-cols-3 gap-x-2.5 gap-y-3">
          {me.badges.map((b) => {
            const Icon = BADGE_ICON[b.id] || Award;
            const unlocked = !me.isGuest && b.got;
            const selected = selectedBadgeId === b.id;
            return (
              <li key={b.id} className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    if (me.isGuest) onOpenUpgrade();
                    else setSelectedBadgeId((prev) => (prev === b.id ? null : b.id));
                  }}
                  aria-pressed={selected}
                  className={`w-full rounded-xl py-1.5 text-center transition ${
                    selected ? 'bg-brand-soft/60 ring-1 ring-brand/40' : ''
                  }`}
                >
                  <div
                    className={`mx-auto grid h-14 w-14 place-items-center rounded-lg ${
                      unlocked ? 'bg-tactile text-ink' : 'border-2 border-dashed border-slate-300 text-slate-400'
                    }`}
                    aria-hidden
                  >
                    <Icon className="h-6 w-6" />
                  </div>
                  <p className={`mt-1.5 text-sm ${unlocked ? 'font-bold text-ink' : 'text-slate-600'}`}>{b.name}</p>
                  <span className="sr-only">
                    {unlocked ? '已获得' : '未解锁'}：{b.desc}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {selectedBadge && !me.isGuest && (
          <p className="mt-3 border-t border-slate-100 pt-2.5 text-sm text-slate-700" role="status">
            <b className="text-ink">{selectedBadge.name}</b>（{selectedBadge.got ? '已获得' : '未解锁'}）：{selectedBadge.desc}
          </p>
        )}
      </section>

      <section className="rounded-2xl bg-white p-4">
        <h2 className="text-base font-bold text-ink">举报资料卡</h2>
        <p className="mb-3 mt-0.5 text-sm text-slate-600">生成 12345 反映文本时自动填入，仅保存在本机。</p>
        <div className="grid gap-2">
          <input
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
            autoComplete="name"
            placeholder="姓名"
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
            aria-label="姓名"
          />
          <input
            value={p.phone}
            onChange={(e) => setP({ ...p, phone: e.target.value })}
            autoComplete="tel"
            placeholder="联系电话"
            inputMode="tel"
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
            aria-label="联系电话"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            onSaveProfile(p);
            onToast('已保存到本机');
          }}
          className="mt-2.5 min-h-11 w-full rounded-xl border border-brand bg-white text-base font-semibold text-brand active:bg-brand-soft"
        >
          保存资料
        </button>
      </section>
    </>
  );
}
