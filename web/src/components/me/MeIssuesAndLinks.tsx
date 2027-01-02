import { ChevronRight, ClipboardCheck, Flag, Trophy, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useArrowNav } from '../../lib/useArrowNav';
import IssueCard from '../IssueCard';
import type { MeData } from './types';

const LIST_TABS = ['mine', 'handled'] as const;

/** 「我的标记 / 我参与处理」标签切换列表 + 试点/排行/处理台/管理台快捷导航卡 */
export default function MeIssuesAndLinks({ me }: { me: MeData }) {
  const [listTab, setListTab] = useState<'mine' | 'handled'>('mine');
  const { getItemProps: getListTabProps } = useArrowNav(LIST_TABS, listTab, setListTab);

  return (
    <>
      <section>
        <div className="mb-2.5 flex items-center gap-2" role="tablist" aria-label="我的记录列表切换">
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'mine'}
            {...getListTabProps('mine', 0)}
            onClick={() => setListTab('mine')}
            className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition ${
              listTab === 'mine' ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            我的标记（{me.issues.length}）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'handled'}
            {...getListTabProps('handled', 1)}
            onClick={() => setListTab('handled')}
            className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold tabular-nums transition ${
              listTab === 'handled' ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            我参与处理（{me.handledIssues?.length ?? 0}）
          </button>
        </div>
        {listTab === 'mine' ? (
          <div className="space-y-2.5">
            {me.issues.length === 0 && (
              <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-600">还没有标记，去随手拍下第一处吧</p>
            )}
            {me.issues.map((i) => (
              <div key={i.id} className="cv-issue-card">
                <IssueCard issue={i} />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2.5">
            {(!me.handledIssues || me.handledIssues.length === 0) && (
              <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-600">
                <p>还没有处理或顺手确认记录</p>
                <Link to="/tasks" className="mt-2 inline-block font-semibold text-brand">
                  去问题处理台认领或顺手确认 →
                </Link>
              </div>
            )}
            {me.handledIssues?.map((i) => (
              <div key={i.id} className="cv-issue-card">
                <IssueCard issue={i} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white">
        <Link to="/pilot" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
            <Flag className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-ink">校园无障碍闭环试点</p>
            <p className="text-sm text-slate-600">查看吉林大学前卫南区发现、工单受理到实测走通全过程</p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
        <Link to="/rank" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Trophy className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-ink">体检官与城市排行榜</p>
            <p className="text-sm text-slate-600">查看全国/同城体检官积分与城市整改率</p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
        <Link to="/tasks" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700">
            <Wrench className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-ink">问题处理台与顺手确认</p>
            <p className="text-sm text-slate-600">认领待处理路障、帮视障朋友确认现在能不能走</p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
        {me.role === 'admin' && (
          <Link to="/admin" className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-800">
              <ClipboardCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-ink">管理员处置工作台</p>
              <p className="text-sm text-slate-600">统一受理问题、上传整改凭证、管理用户与权限</p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </Link>
        )}
      </section>
    </>
  );
}
