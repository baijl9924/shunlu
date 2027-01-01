import { Camera, FileBarChart2, Map, User, Wrench } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';

const item =
  'group flex flex-1 lg:flex-none flex-col items-center justify-center gap-0.5 py-1.5 text-sm font-medium min-h-14 transition-colors duration-150 active:scale-95';

export default function BottomNav() {
  const nav = useNavigate();
  const [lifting, setLifting] = useState(false);
  const home = appHomePath();

  const cls = ({ isActive }: { isActive: boolean }) => `${item} ${isActive ? 'font-semibold text-brand' : 'text-slate-600'}`;

  function openCapture() {
    setLifting(true);
    window.setTimeout(() => {
      setLifting(false);
      nav('/capture');
    }, 90);
  }

  return (
    <nav className="no-print safe-bottom relative z-30 flex border-t border-slate-200 bg-white/98 backdrop-blur-sm [--sb-pad:4px] lg:order-first lg:h-full lg:w-[92px] lg:shrink-0 lg:flex-col lg:gap-3 lg:border-r lg:border-t-0 lg:pt-6" aria-label="主导航">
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

      <div className="flex flex-1 items-center justify-center lg:flex-none">
        <button
          type="button"
          onClick={openCapture}
          className={`flex min-h-14 min-w-[64px] flex-col items-center justify-center gap-0.5 py-1.5 text-sm font-bold text-ink transition-transform duration-150 active:scale-95 ${
            lifting ? '-translate-y-0.5' : ''
          }`}
          aria-label="随手拍，记录无障碍问题"
        >
          <span className="-mt-2 grid h-9 w-14 place-items-center rounded-lg bg-tactile text-ink">
            <Camera className="h-5 w-5" strokeWidth={2.2} />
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
