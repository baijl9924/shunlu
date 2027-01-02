import { Camera, ChevronRight, Compass, Flag, LogIn, Trophy, Type, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AuthModalMode } from '../../lib/store';

type Props = {
  largeText: boolean;
  onToggleLargeText: (on: boolean) => void;
  onEnterAsGuest: () => Promise<void>;
  onOpenAuth: (mode: Exclude<AuthModalMode, null>) => void;
};

/** 未登录时的「我的」欢迎与快捷入口页 */
export default function MeGuestLanding({ largeText, onToggleLargeText, onEnterAsGuest, onOpenAuth }: Props) {
  return (
    <div className="safe-top min-h-full bg-surface p-4 pb-11 [--st-pad:1rem]">
      <section className="rounded-3xl bg-brand p-5 text-white shadow-[0_10px_24px_rgba(31,95,214,0.22)]">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-white">顺路无障碍体检</h1>
            <p className="mt-1 text-xs text-[#dce8fc]">免注册即可体验，登录同步记录与 9 枚 3D 勋章</p>
          </div>
          <img src="/badges/shield.webp" width={60} height={70} alt="" className="h-[70px] w-[60px] shrink-0 object-contain" />
        </div>

        <ul className="mt-4 space-y-2 rounded-2xl bg-brand-dark px-3.5 py-3 text-xs text-brand-soft">
          <li className="flex items-center gap-2">
            <Camera className="h-4 w-4 shrink-0 text-tactile" />
            随手拍自动识别路障、人脸车牌打码与生成 12345 文本
          </li>
          <li className="flex items-center gap-2">
            <Wrench className="h-4 w-4 shrink-0 text-tactile" />
            顺手确认实时通行状态、认领处理与现场走通验收
          </li>
          <li className="flex items-center gap-2">
            <Trophy className="h-4 w-4 shrink-0 text-tactile" />
            累计公益积分、解锁 3D 体检官勋章并生成分享海报
          </li>
        </ul>

        <div className="mt-4 space-y-2.5">
          <button
            type="button"
            onClick={onEnterAsGuest}
            className="btn-tactile-yellow inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-[14px] text-base font-bold"
          >
            <Compass className="h-4 w-4" />
            一键游客体验
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-sm font-bold text-brand-dark active:bg-brand-soft"
            >
              <LogIn className="h-4 w-4 text-brand" />
              登录账号
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="min-h-11 w-full rounded-xl border border-white/30 bg-white/10 text-sm font-semibold text-white active:bg-white/20"
            >
              注册新账号
            </button>
          </div>
        </div>
      </section>

      <div className="mt-3.5 space-y-2.5">
        <div className="card-3a flex min-h-14 items-center gap-3 px-4 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand">
            <Type className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-medium text-ink">大字模式（125%）</span>
            <span className="block text-xs text-muted">放大全站文字与按钮标签</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={largeText}
            aria-label="切换大字模式"
            onClick={() => onToggleLargeText(!largeText)}
            className="inline-flex h-11 w-[54px] shrink-0 items-center justify-center"
          >
            <span className={`flex h-[30px] w-[52px] items-center rounded-full p-[3px] transition-colors ${largeText ? 'bg-brand' : 'bg-[#6b7894]'}`}>
              <span className={`h-6 w-6 rounded-full bg-white shadow transition-transform ${largeText ? 'translate-x-[22px]' : 'translate-x-0'}`} />
            </span>
          </button>
        </div>
        <Link
          to="/pilot"
          className="flex min-h-14 items-center gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3 active:bg-slate-50"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
            <Flag className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">校园无障碍闭环试点</span>
            <span className="block text-sm text-slate-600">吉林大学前卫南区五步真实闭环样板</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
        <Link
          to="/rank"
          className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3 active:bg-slate-50"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Trophy className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">体检官与城市排行榜</span>
            <span className="block text-sm text-slate-600">查看各地公益贡献与城市整改排行</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
      </div>
    </div>
  );
}
