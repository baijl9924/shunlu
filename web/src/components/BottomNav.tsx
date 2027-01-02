import { Camera, FileText, Map, User, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';
import { api, type ActionableResponse } from '../lib/api';

const tabCls =
  'group flex flex-1 flex-col items-center justify-end gap-0.5 py-1.5 text-[11px] font-medium min-h-[54px] transition-colors duration-150 active:scale-95';

export default function BottomNav() {
  const nav = useNavigate();
  const [lifting, setLifting] = useState(false);
  const [pendingBadge, setPendingBadge] = useState<number>(0);
  const timerRef = useRef<number | null>(null);
  const home = appHomePath();

  useEffect(() => {
    const ctrl = new AbortController();
    api<ActionableResponse>('/api/issues/actionable?limit=1', { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setPendingBadge(res.counts?.needConfirm ?? 0);
        }
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const cls = ({ isActive }: { isActive: boolean }) =>
    `${tabCls} ${isActive ? 'font-bold text-brand' : 'text-muted'}`;

  function openCapture() {
    if (timerRef.current !== null) return;
    setLifting(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setLifting(false);
      nav('/capture');
    }, 90);
  }

  const badgeText = pendingBadge > 99 ? '99+' : String(pendingBadge);

  return (
    <nav
      className="no-print safe-bottom relative z-30 flex items-end border-t border-[#e2e8f2] bg-white/98 px-1 pt-1 shadow-[0_-2px_10px_rgba(20,33,61,0.04)] backdrop-blur-sm [--sb-pad:4px]"
      aria-label="主导航"
    >
      <NavLink to={home} end className={cls}>
        {({ isActive }) => (
          <>
            <Map
              className="h-6 w-6 transition-transform duration-150"
              strokeWidth={isActive ? 2.15 : 1.85}
              fill={isActive ? '#eaf1fc' : 'none'}
            />
            <span className="leading-[1.35]">地图</span>
          </>
        )}
      </NavLink>

      <NavLink
        to="/tasks"
        className={cls}
        aria-label={pendingBadge > 0 ? `处理台，${pendingBadge} 处待顺手确认` : '处理台'}
      >
        {({ isActive }) => (
          <>
            <span className="relative flex h-6 w-6 items-center justify-center">
              <Wrench
                className="h-6 w-6 transition-transform duration-150"
                strokeWidth={isActive ? 2.15 : 1.85}
                fill={isActive ? '#eaf1fc' : 'none'}
              />
              {pendingBadge > 0 && (
                <span
                  aria-hidden="true"
                  className="nav-badge-cap absolute -right-3 -top-1.5 inline-flex items-center justify-center rounded-full bg-brand font-bold tabular-nums text-white"
                >
                  {badgeText}
                </span>
              )}
            </span>
            <span className="leading-[1.35]">处理台</span>
          </>
        )}
      </NavLink>

      <div className="flex flex-1 items-end justify-center">
        <button
          type="button"
          onClick={openCapture}
          className={`flex min-h-[54px] min-w-[66px] flex-col items-center justify-end gap-1 pb-1.5 text-[11px] font-bold text-ink transition-transform duration-150 active:scale-95 ${
            lifting ? '-translate-y-0.5' : ''
          }`}
          aria-label="随手拍，记录无障碍问题"
        >
          <span className="-mt-7 grid h-[58px] w-[58px] place-items-center rounded-full border-4 border-white bg-tactile text-ink shadow-[0_6px_16px_rgba(184,135,0,0.32),inset_0_-3px_0_#d4a100] transition-shadow active:shadow-[0_2px_8px_rgba(184,135,0,0.28),inset_0_-1px_0_#b88700]">
            <Camera className="h-[26px] w-[26px]" strokeWidth={2.1} />
          </span>
          <span className="leading-[1.35]">随手拍</span>
        </button>
      </div>

      <NavLink to="/report" className={cls}>
        {({ isActive }) => (
          <>
            <FileText
              className="h-6 w-6 transition-transform duration-150"
              strokeWidth={isActive ? 2.15 : 1.85}
              fill={isActive ? '#eaf1fc' : 'none'}
            />
            <span className="leading-[1.35]">报告</span>
          </>
        )}
      </NavLink>

      <NavLink to="/me" className={cls}>
        {({ isActive }) => (
          <>
            <User
              className="h-6 w-6 transition-transform duration-150"
              strokeWidth={isActive ? 2.15 : 1.85}
              fill={isActive ? '#eaf1fc' : 'none'}
            />
            <span className="leading-[1.35]">我的</span>
          </>
        )}
      </NavLink>
    </nav>
  );
}
