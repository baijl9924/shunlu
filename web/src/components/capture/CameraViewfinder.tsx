import { Camera, ChevronRight, Image as ImageIcon, LocateFixed, MapPin, ShieldCheck } from 'lucide-react';
import CategoryIcon from '../CategoryIcon';

const HINTS = ['盲道被占用', '缺少坡道或坡道损坏', '台阶没有扶手', '无障碍电梯故障', '无障碍停车位被占'];

type Props = {
  aiMock: boolean;
  address: string;
  hasPos: boolean;
  locError: string;
  onOpenCamera: () => void;
  onOpenAlbum: () => void;
  onRefreshGeo: () => void;
  onRunDemo: () => void;
};

/** 户外日光高可读纸面拍摄入口：替代无实时画面的深色假取景框，把主操作放在单手拇指区 */
export default function CameraViewfinder({
  aiMock,
  address,
  hasPos,
  locError,
  onOpenCamera,
  onOpenAlbum,
  onRefreshGeo,
  onRunDemo,
}: Props) {
  return (
    <div className="space-y-3.5 p-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          {aiMock ? '模拟识别 · 支持手动打码' : '免注册即拍 · 自动隐私打码'} · 50 米防重复
        </div>

        <h2 className="mt-4 text-xl font-bold tracking-tight text-ink">对准路障拍一张</h2>
        <p className="mt-1.5 text-base leading-relaxed text-slate-600">
          尽量让障碍物与周边盲道、路面同时入镜，系统将自动识别问题类型、遮挡人脸车牌并生成 12345 反映文本。
        </p>

        {/* 当前位置状态条 */}
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-200/80 bg-surface px-3 py-2">
          <MapPin className={`h-4 w-4 shrink-0 ${hasPos && !locError ? 'text-brand' : 'text-slate-500'}`} />
          <span className="min-w-0 flex-1 truncate text-sm text-slate-700">
            {address || (hasPos ? '已获取当前位置' : locError || '正在获取当前位置…')}
          </span>
          <button
            type="button"
            onClick={onRefreshGeo}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-semibold text-brand hover:bg-brand-soft"
            aria-label="刷新当前位置"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {hasPos ? '刷新' : '定位'}
          </button>
        </div>

        {/* 双主操作按钮：单手拇指触手可及 */}
        <div className="mt-4 space-y-2.5">
          <button
            type="button"
            onClick={onOpenCamera}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-lg font-semibold text-white transition active:scale-[0.98] active:bg-brand-dark"
            aria-label="打开相机拍照记录路障"
          >
            <Camera className="h-5 w-5" strokeWidth={2.2} />
            打开相机拍照
          </button>
          <button
            type="button"
            onClick={onOpenAlbum}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-base font-semibold text-ink transition hover:bg-slate-50 active:scale-[0.98]"
            aria-label="从相册选取现场照片"
          >
            <ImageIcon className="h-4.5 w-4.5 text-slate-600" />
            从相册选取照片
          </button>
        </div>
      </section>

      <button
        type="button"
        onClick={onRunDemo}
        className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-left transition hover:border-slate-300 active:scale-[0.99]"
      >
        <img src="/demo-barrier.jpg" alt="示例路障照片" width={48} height={48} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-ink">没有现成照片？用示例图体验流程</p>
          <p className="mt-0.5 text-sm leading-snug text-slate-600">
            {aiMock ? '体验模拟识别、手动打码与反映文本' : '体验自动识别、打码与 12345 文本'}（仅预览不入图）
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {/* 明确的非交互说明清单，不再伪装成可点击的筛选胶囊 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="常见可记录的无障碍问题类型">
        <h3 className="text-sm font-semibold text-ink">常见可记录场景</h3>
        <ul className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-sm text-slate-700">
          {HINTS.map((h) => (
            <li key={h} className="flex items-center gap-1.5">
              <CategoryIcon category={h} className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="truncate">{h}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
