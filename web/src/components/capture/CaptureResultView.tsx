import { Camera, CheckCircle2, FileText, ShieldCheck, UserCheck } from 'lucide-react';
import ReportTextCard from '../ReportTextCard';

export function DemoDoneView({
  aiMock,
  blurredCount,
  photoSrc,
  reportText,
  channel,
  isGuest,
  onRestart,
  onUpgrade,
}: {
  aiMock: boolean;
  blurredCount: number;
  photoSrc: string;
  reportText: string;
  channel: string;
  isGuest: boolean;
  onRestart: () => void;
  onUpgrade: () => void;
}) {
  return (
    <div className="page-enter space-y-3.5 p-4">
      <section className="rounded-2xl border border-slate-200/70 bg-white p-3.5 shadow-xs">
        <div className="mb-2 flex items-center justify-between gap-2 text-sm font-medium text-emerald-700">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            {aiMock ? '模拟识别，未执行自动打码' : blurredCount > 0 ? `示例图已自动打码 ${blurredCount} 处隐私` : '示例图未检测到需自动打码的区域'}
          </span>
          <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-sm font-semibold text-brand">试玩预览</span>
        </div>
        <img src={photoSrc} alt="示例图打码效果" className="max-h-56 w-full rounded-xl bg-slate-950 object-contain" />
      </section>

      <ReportTextCard text={reportText} channel={channel} previewMode />

      <div className="space-y-2.5 pt-1">
        <button
          onClick={onRestart}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand py-3.5 text-base font-semibold text-white shadow-sm shadow-brand/25 transition active:scale-[0.98]"
        >
          <Camera className="h-4 w-4" />
          拍一张真实路障试试
        </button>
        {isGuest && (
          <button
            onClick={onUpgrade}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-brand/30 bg-white py-3 text-base font-semibold text-brand transition active:bg-brand-soft"
          >
            <UserCheck className="h-4 w-4" />
            升级正式账号，记录积分上排行榜
          </button>
        )}
      </div>
    </div>
  );
}

export function SubmitDoneView({
  doneChannel,
  isGuest,
  onViewIssue,
  onUpgrade,
  onTakeAnother,
}: {
  doneChannel: string;
  isGuest: boolean;
  onViewIssue: () => void;
  onUpgrade: () => void;
  onTakeAnother: () => void;
}) {
  return (
    <div className="page-enter p-5 text-center">
      <div className="rounded-3xl border border-slate-200/70 bg-white p-7 shadow-xs" role="status">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-emerald-500">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-slate-900">已标记到地图</h2>
        <span className="mt-1.5 inline-block rounded-full bg-brand-soft px-3 py-0.5 text-sm font-semibold text-brand">
          {isGuest ? '已累计 +10 公益分（访客暂不入榜）' : '积分 +10'}
        </span>
        <p className="mt-3 text-base leading-relaxed text-slate-500">这条记录已经同步到顺路地图，轮椅和视障朋友出门前查路线就能提前看到。</p>
        <button
          onClick={onViewIssue}
          className="mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand py-3.5 text-base font-semibold text-white shadow-sm shadow-brand/25 transition active:scale-[0.98]"
        >
          <FileText className="h-4 w-4" />
          查看 {doneChannel} 反映文本
        </button>
        {isGuest && (
          <button
            onClick={onUpgrade}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-brand/30 bg-brand-soft/45 py-3 text-base font-semibold text-brand transition active:scale-[0.98]"
          >
            <UserCheck className="h-4 w-4" />
            设个昵称转正，永久保存并入榜
          </button>
        )}
        <button
          onClick={onTakeAnother}
          className="mt-2.5 w-full rounded-xl border border-slate-200 py-3 text-base font-medium text-slate-700 transition active:scale-[0.98]"
        >
          再拍一张
        </button>
      </div>
    </div>
  );
}
