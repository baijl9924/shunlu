import { Award, Camera, ChevronRight, ClipboardCheck, Clock, Flag, Footprints, Trophy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isWalkthroughCurrentlyValid, timeAgo, type Issue } from '../../lib/api';
import { useArrowNav } from '../../lib/useArrowNav';
import { StatusBadge } from '../IssueCard';
import type { MeData } from './types';

const LIST_TABS = ['mine', 'handled'] as const;

function EmptyTactileIllustration() {
  return (
    <svg aria-hidden="true" width="120" height="76" viewBox="0 0 120 76" fill="none">
      <rect x="6" y="52" width="108" height="18" rx="4" fill="#E2E8F2" />
      <rect x="14" y="56" width="18" height="10" rx="2" fill="#FFD21F" />
      <rect x="36" y="56" width="18" height="10" rx="2" fill="#FFD21F" />
      <rect x="88" y="56" width="18" height="10" rx="2" fill="#FFD21F" />
      <path d="M71 62c-9-12-16-19-16-29a16 16 0 0 1 32 0c0 10-7 17-16 29Z" fill="#1F5FD6" />
      <circle cx="71" cy="33" r="6.5" fill="#FFFFFF" />
    </svg>
  );
}

function CompactRecordRow({ issue, borderTop }: { issue: Issue; borderTop: boolean }) {
  const verified = isWalkthroughCurrentlyValid(issue);
  const isFixed = issue.status === 'fixed';
  const isVerifiedFixed = isFixed && verified;
  const iconTone = isVerifiedFixed
    ? 'bg-[#e0f5ea] text-[#0b5d3b]'
    : isFixed
      ? 'bg-[#eef2f7] text-[#334155]'
      : 'bg-[#fff0e0] text-[#8f3d07]';
  return (
    <Link
      to={`/issue/${issue.id}`}
      className={`flex items-center gap-3 py-3.5 transition active:bg-slate-50 ${borderTop ? 'border-t border-[#e2e8f2]' : ''}`}
    >
      <span
        className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${iconTone}`}
        aria-hidden="true"
      >
        {isVerifiedFixed ? <Footprints className="h-5 w-5" /> : <Clock className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="record-title-clamp block text-[15px] font-semibold leading-snug text-ink">{issue.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadge status={issue.status} verified={verified} />
          <span className="truncate text-xs tabular-nums text-muted">
            {issue.district || issue.city || '附近'} · {timeAgo(issue.createdAt)}
          </span>
        </span>
      </span>
      <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
    </Link>
  );
}

/** 「我的记录」悬浮滑块分段卡片 + 试点/排行/成就勋章/管理台快捷导航组 */
export default function MeIssuesAndLinks({ me, earnedBadgeCount }: { me: MeData; earnedBadgeCount: number }) {
  const handledList = me.handledIssues ?? [];
  const [listTab, setListTab] = useState<'mine' | 'handled'>(() =>
    me.issues.length === 0 && handledList.length > 0 ? 'handled' : 'mine',
  );
  const [showAll, setShowAll] = useState(false);
  const switchTab = (next: 'mine' | 'handled') => {
    setListTab(next);
    setShowAll(false);
  };
  const { getItemProps: getListTabProps } = useArrowNav(LIST_TABS, listTab, switchTab);
  const activeList = listTab === 'mine' ? me.issues : handledList;
  const visibleList = showAll ? activeList : activeList.slice(0, 6);

  return (
    <>
      <section className="card-3a px-4 pb-2 pt-3.5" aria-label="我的记录">
        <div
          className="grid grid-cols-2 gap-1 rounded-[14px] bg-brand-soft p-1"
          role="tablist"
          aria-label="我的记录列表切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'mine'}
            {...getListTabProps('mine', 0)}
            onClick={() => switchTab('mine')}
            className={`min-h-10 rounded-[11px] px-2 text-sm tabular-nums transition ${
              listTab === 'mine'
                ? 'bg-white font-bold text-brand-dark shadow-[0_1px_4px_rgba(20,33,61,0.12)]'
                : 'font-medium text-muted'
            }`}
          >
            我的标记 ({me.issues.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'handled'}
            {...getListTabProps('handled', 1)}
            onClick={() => switchTab('handled')}
            className={`min-h-10 rounded-[11px] px-2 text-sm tabular-nums transition ${
              listTab === 'handled'
                ? 'bg-white font-bold text-brand-dark shadow-[0_1px_4px_rgba(20,33,61,0.12)]'
                : 'font-medium text-muted'
            }`}
          >
            参与处理 ({handledList.length})
          </button>
        </div>

        {activeList.length > 0 ? (
          <div className="mt-1">
            {visibleList.map((item, idx) => (
              <div key={item.id} className="cv-issue-card">
                <CompactRecordRow issue={item} borderTop={idx > 0} />
              </div>
            ))}
            {activeList.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="mt-1 flex min-h-11 w-full items-center justify-center rounded-xl border-t border-[#e2e8f2] text-sm font-semibold text-brand active:bg-brand-soft"
              >
                {showAll ? '收起记录' : `展开全部（共 ${activeList.length} 条）`}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center px-2 pb-5 pt-6 text-center">
            <EmptyTactileIllustration />
            <p className="mt-3.5 text-base font-bold text-ink">
              {listTab === 'mine' ? '还没有标记' : '还没有参与处理'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {listTab === 'mine'
                ? '看到盲道被占、坡道破损，去随手拍下第一处吧'
                : '去处理台看看，有哪些路障等你顺手确认通行'}
            </p>
            {listTab === 'mine' ? (
              <Link
                to="/capture"
                className="btn-tactile-yellow mt-4 inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] px-7 text-sm font-bold"
              >
                <Camera className="h-[18px] w-[18px]" />
                去随手拍
              </Link>
            ) : (
              <Link
                to="/tasks"
                className="btn-tactile-cobalt mt-4 inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] px-7 text-sm font-semibold"
              >
                去处理台看看
              </Link>
            )}
          </div>
        )}
      </section>

      <nav aria-label="更多功能" className="card-3a divide-y divide-[#e2e8f2] overflow-hidden px-4 py-1">
        <Link to="/pilot" className="flex min-h-[60px] items-center gap-3 py-2.5 active:bg-slate-50">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand">
            <Flag className="h-5 w-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="text-[15px] font-medium text-ink">校园无障碍闭环试点</span>
            <span className="text-xs text-muted">吉大前卫南区</span>
          </span>
          <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
        </Link>

        <Link to="/rank" className="flex min-h-[60px] items-center gap-3 py-2.5 active:bg-slate-50">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand">
            <Trophy className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-medium text-ink">体检官与城市排行榜</span>
          <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
        </Link>

        <Link to="/badges" className="flex min-h-[60px] items-center gap-3 py-2.5 active:bg-slate-50">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand">
            <Award className="h-5 w-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="text-[15px] font-medium text-ink">成就勋章与分享海报</span>
            <span className="text-xs tabular-nums text-muted">
              {me.isGuest ? '转正解锁' : `已获 ${earnedBadgeCount} / ${me.badges.length}`}
            </span>
          </span>
          <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
        </Link>

        {me.role === 'admin' && (
          <Link to="/admin" className="flex min-h-[60px] items-center gap-3 py-2.5 active:bg-slate-50">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[#fff0e0] text-[#8f3d07]">
              <ClipboardCheck className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1 text-[15px] font-medium text-ink">管理员处置工作台</span>
            <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#6b7894]" />
          </Link>
        )}
      </nav>
    </>
  );
}
