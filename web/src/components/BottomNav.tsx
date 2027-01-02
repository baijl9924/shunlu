import { Camera, FileBarChart2, Map, User, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';

const item =
  'group flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-sm font-medium min-h-14 transition-colors duration-150 active:scale-95';

export default function BottomNav() {
  const nav = useNavigate();
  const [lifting, setLifting] = useState(false);
  const timerRef = useRef<number | null>(null);
  const home = appHomePath();

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const cls = ({ isActive }: { isActive: boolean }) => `${item} ${isActive ? 'font-semibold text-brand' : 'text-slate-600'}`;

  function openCapture() {
    if (timerRef.current !== null) return;
    setLifting(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setLifting(false);
      nav('/capture');
    }, 90);
  }

  return (
    <nav className="no-print safe-bottom relative z-30 flex border-t border-slate-200 bg-white/98 backdrop-blur-sm [--sb-pad:4px]" aria-label="主导航">
      <NavLink to={home} end className={cls}>
        {({ isActive }) => (
          <>
            <span className={`grid h-7 w-11 place-items-center rounded-full transition-colors ${isActive ? 'bg-brand-soft text-brand' : ''}`}>
              <Map className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.2 : 1.85} />
            </span>
            <span>地图</span>
          </>
        )}
      </NavLink>

      <NavLink to="/tasks" className={cls}>
        {({ isActive }) => (
          <>
            <span className={`grid h-7 w-11 place-items-center rounded-full transition-colors ${isActive ? 'bg-brand-soft text-brand' : ''}`}>
              <Wrench className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.2 : 1.85} />
            </span>
            <span>处理台</span>
          </>
        )}
      </NavLink>

      <div className="flex flex-1 items-center justify-center">
        <button
          type="button"
          onClick={openCapture}
          className={`flex min-h-14 min-w-[64px] flex-col items-center justify-center gap-0.5 py-1.5 text-sm font-bold text-ink transition-transform duration-150 active:scale-95 ${
            lifting ? '-translate-y-0.5' : ''
          }`}
          aria-label="随手拍，记录无障碍问题"
        >
          <span className="-mt-4 grid h-11 w-14 place-items-center rounded-xl bg-tactile text-ink ring-4 ring-white">
            <Camera className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <span>随手拍</span>
        </button>
      </div>

      <NavLink to="/report" className={cls}>
        {({ isActive }) => (
          <>
            <span className={`grid h-7 w-11 place-items-center rounded-full transition-colors ${isActive ? 'bg-brand-soft text-brand' : ''}`}>
              <FileBarChart2 className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.2 : 1.85} />
            </span>
            <span>报告</span>
          </>
        )}
      </NavLink>

      <NavLink to="/me" className={cls}>
        {({ isActive }) => (
          <>
            <span className={`grid h-7 w-11 place-items-center rounded-full transition-colors ${isActive ? 'bg-brand-soft text-brand' : ''}`}>
              <User className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.2 : 1.85} />
            </span>
            <span>我的</span>
          </>
        )}
      </NavLink>
    </nav>
  );
}
