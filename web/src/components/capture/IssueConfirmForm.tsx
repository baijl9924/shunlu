import { AlertCircle, ChevronDown, ChevronUp, Edit3, Loader2, MapPin, ShieldCheck, ThumbsUp, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type RefObject } from 'react';
import { SEVERITY_TEXT, type NearbyIssue, type PlaceItem } from '../../lib/api';
import { DEFAULT_CENTER } from '../../lib/geo';
import { useArrowNav } from '../../lib/useArrowNav';
import { usePlaceSearch } from '../../lib/usePlaceSearch';
import ConfirmDialog from '../ConfirmDialog';
import MapView from '../MapView';
import type { MosaicHandle } from '../MosaicEditor';

const SEVERITY_OPTIONS = [1, 2, 3] as const;

const MosaicEditor = lazy(() => import('../MosaicEditor'));

export type CaptureAnalysis = {
  category: string;
  severity: number;
  title: string;
  description: string;
  department: string;
  channel: string;
};

type Props = {
  draft: { id: string; photo: string; blurredCount: number; isDemo: boolean };
  form: CaptureAnalysis;
  onFormChange: (next: CaptureAnalysis) => void;
  categories: string[];
  tmapKey?: string;
  pos: { lat: number; lng: number } | null;
  aiMock: boolean;
  posSource: 'live' | 'exif' | 'album_no_exif' | 'manual';
  onPosChange: (p: Pick<PlaceItem, 'lat' | 'lng'> & Partial<PlaceItem>) => void;
  onUseLivePos: () => void;
  geo: { address: string; city: string; district: string };
  locError: string;
  isGuest: boolean;
  submitting: boolean;
  mosaicRef: RefObject<MosaicHandle | null>;
  nearbyIssues: NearbyIssue[];
  checkingNearby: boolean;
  nearbyFailed: boolean;
  onOpenDuplicateModal: () => void;
  onSubmit: () => void;
};

export default function IssueConfirmForm({
  draft,
  form,
  onFormChange,
  categories,
  tmapKey,
  pos,
  aiMock,
  posSource,
  onPosChange,
  onUseLivePos,
  geo,
  locError,
  isGuest,
  submitting,
  mosaicRef,
  nearbyIssues,
  checkingNearby,
  nearbyFailed,
  onOpenDuplicateModal,
  onSubmit,
}: Props) {
  const [keyword, setKeyword] = useState('');
  const [confirmUnpickedOpen, setConfirmUnpickedOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // 已有精确定位时默认折叠可拖拽地图，防止单手下滑去点提交时误拖偏移图钉
  const [mapOpen, setMapOpen] = useState(() => !pos || posSource === 'album_no_exif');
  // 手动拖动选点时保持缩放层级非受控，仅在明确搜索选点或「改用当前位置」/实时定位到达时跳至 zoom 17
  const [mapZoom, setMapZoom] = useState(() => (pos ? 17 : 10));
  const [cameraSeq, setCameraSeq] = useState(0);
  const { items, loading, error } = usePlaceSearch(keyword);
  const mapCenter = pos ?? DEFAULT_CENTER;
  const showMap = mapOpen || !pos;

  useEffect(() => {
    if (pos && (posSource === 'live' || posSource === 'exif')) {
      setMapZoom(17);
      setCameraSeq((n) => n + 1);
    }
  }, [pos?.lat, pos?.lng, posSource]);

  const { getItemProps: getSeverityProps } = useArrowNav(
    SEVERITY_OPTIONS,
    form.severity as (typeof SEVERITY_OPTIONS)[number],
    (s) => onFormChange({ ...form, severity: s }),
    { disabled: submitting },
  );

  function handleSubmitClick() {
    if (!draft.isDemo && pos && keyword.trim()) {
      setConfirmUnpickedOpen(true);
      return;
    }
    onSubmit();
  }

  return (
    <div className="page-enter space-y-3.5 p-4">
      {draft.isDemo && (
        <div className="rounded-2xl border border-brand/20 bg-brand-soft px-3.5 py-2.5 text-sm leading-relaxed text-ink">
          <b>示例图试玩</b>：可预览反映文本，不会写入公共地图。
        </div>
      )}

      {!draft.isDemo && nearbyIssues.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3">
          <AlertCircle className="h-5 w-5 shrink-0 text-amber-700" />
          <div className="min-w-0 flex-1 text-sm leading-snug text-amber-950">
            <p className="font-semibold tabular-nums">附近 50 米内已有 {nearbyIssues.length} 处相似路障</p>
            <p className="mt-0.5 truncate text-amber-900">
              最近：{nearbyIssues[0].title}（距此 {Math.max(1, nearbyIssues[0].distanceMeters)} 米）
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDuplicateModal}
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl bg-amber-700 px-3 text-sm font-semibold text-white active:bg-amber-800"
          >
            <ThumbsUp className="h-3.5 w-3.5" />
            去顶上去
          </button>
        </div>
      )}

      {/* 隐私打码卡片 */}
      <section className="rounded-2xl bg-white p-3.5">
        <div className={`mb-2.5 flex items-center gap-1.5 text-sm font-medium ${aiMock ? 'text-amber-800' : 'text-emerald-800'}`}>
          <ShieldCheck className="h-4 w-4 shrink-0" />
          {aiMock
            ? '模拟识别未执行自动打码，请手动遮挡人脸和车牌'
            : draft.blurredCount > 0
              ? `已自动为 ${draft.blurredCount} 处人脸或车牌打码，请复核`
              : '未检测到清晰人脸或车牌，请检查是否需要手动打码'}
        </div>
        <Suspense fallback={<div className="grid h-56 place-items-center rounded-xl bg-slate-100 text-sm text-slate-600">加载打码预览…</div>}>
          <MosaicEditor ref={mosaicRef} src={draft.photo} disabled={submitting} />
        </Suspense>
      </section>

      {/* AI 识别结果摘要 + 按需展开修改 */}
      <section className="rounded-2xl bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="rounded-full bg-brand-soft px-2.5 py-0.5 font-semibold text-brand">{form.category}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">{SEVERITY_TEXT[form.severity]}</span>
              <span className="text-slate-600">{form.channel} · {form.department}</span>
            </div>
            <h2 className="mt-2 text-lg font-bold leading-snug text-ink">{form.title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">{form.description}</p>
          </div>
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-brand hover:bg-brand-soft/50"
          >
            <Edit3 className="h-3.5 w-3.5" />
            {detailsOpen ? '收起' : '修改'}
          </button>
        </div>

        {detailsOpen && (
          <fieldset disabled={submitting} className="mt-4 min-w-0 space-y-3.5 border-t border-slate-100 pt-3.5">
            <label className="block">
              <span className="text-sm font-semibold text-slate-700">问题类型</span>
              <select
                value={form.category}
                onChange={(e) => onFormChange({ ...form, category: e.target.value })}
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="text-sm font-semibold text-slate-700">影响程度</span>
              <div className="relative mt-1 grid grid-cols-3 rounded-xl bg-slate-100 p-1" role="radiogroup" aria-label="影响程度">
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-8px)/3)] rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
                  style={{ transform: `translateX(${(form.severity - 1) * 100}%)` }}
                />
                {SEVERITY_OPTIONS.map((s, idx) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={form.severity === s}
                    {...getSeverityProps(s, idx)}
                    onClick={() => onFormChange({ ...form, severity: s })}
                    className={`relative z-10 min-h-9 rounded-lg text-sm font-semibold transition-colors ${
                      form.severity === s ? 'text-brand' : 'text-slate-600'
                    }`}
                  >
                    {SEVERITY_TEXT[s]}
                  </button>
                ))}
              </div>
            </div>
            <label className="block">
              <span className="text-sm font-semibold text-slate-700">标题</span>
              <input
                value={form.title}
                maxLength={20}
                onChange={(e) => onFormChange({ ...form, title: e.target.value })}
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-slate-700">现场说明</span>
              <textarea
                value={form.description}
                rows={3}
                maxLength={200}
                onChange={(e) => onFormChange({ ...form, description: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-surface p-3 text-base text-ink outline-none focus:border-brand focus:bg-white"
              />
            </label>
          </fieldset>
        )}
      </section>

      {/* 位置核对卡片（修复残留关键词静默锁死提交 + 折叠地图防单手误拖） */}
      {!draft.isDemo && (
        <section className="rounded-2xl bg-white p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink">确认位置</h2>
            <div className="flex items-center gap-2">
              {posSource === 'exif' && <span className="text-sm font-medium text-emerald-700">已读取照片位置</span>}
              {(!pos || posSource === 'exif' || posSource === 'manual') && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setKeyword('');
                    setMapZoom(17);
                    setCameraSeq((n) => n + 1);
                    onUseLivePos();
                  }}
                  className="min-h-9 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-soft"
                >
                  {pos ? '改用当前位置' : '重新定位'}
                </button>
              )}
            </div>
          </div>

          <p className="flex items-start gap-1.5 text-base font-medium text-ink">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
            <span>{geo.address || (pos ? `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}` : '请定位或搜索并点选路障位置')}</span>
          </p>

          {posSource === 'album_no_exif' && (
            <p className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              相册照片没有位置信息，请搜索地点或在地图中确认实际位置。
            </p>
          )}

          <div className="relative mt-3 flex min-h-11 items-center rounded-xl border border-slate-200 bg-surface pl-3 pr-1 focus-within:border-brand focus-within:bg-white">
            <input
              value={keyword}
              disabled={submitting}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="更换地点？输入城市、路名或附近地标"
              aria-label="搜索路障位置"
              className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-slate-600"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-200/70"
                aria-label="清空搜索关键词"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {keyword.trim() && pos && (
            <p className="mt-1.5 text-sm text-slate-600">
              请点选下方候选地点以更换坐标，或直接提交当前已选定位置。
            </p>
          )}

          {loading && <p role="status" className="mt-2 text-sm text-slate-600">正在搜索地点…</p>}
          {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
          {keyword.trim() && !loading && !error && !items.length && (
            <p role="status" className="mt-2 text-sm text-slate-600">没有找到地点，试试加上城市名。</p>
          )}
          {items.length > 0 && (
            <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-surface">
              {items.map((item, index) => (
                <button
                  type="button"
                  key={index}
                  className="block min-h-12 w-full px-3 py-2 text-left text-sm font-medium text-ink hover:bg-white"
                  onClick={() => {
                    onPosChange(item);
                    setMapZoom(17);
                    setCameraSeq((n) => n + 1);
                    setKeyword('');
                  }}
                >
                  {item.title}
                  <span className="mt-0.5 block text-sm font-normal text-slate-600">{item.address || item.city + item.district}</span>
                </button>
              ))}
            </div>
          )}

          {tmapKey && (
            <div className="mt-3">
              {pos && (
                <button
                  type="button"
                  aria-expanded={showMap}
                  onClick={() => setMapOpen((v) => !v)}
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {showMap ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  {showMap ? '收起微调地图' : '在地图上微调图钉位置'}
                </button>
              )}
              {showMap && (
                <div className="mt-2.5">
                  <MapView
                    className="h-52 overflow-hidden rounded-xl border border-slate-200"
                    tmapKey={tmapKey}
                    center={mapCenter}
                    zoom={mapZoom}
                    cameraSeq={cameraSeq}
                    onCenterChange={(point) => {
                      if (submitting) return;
                      if (Math.abs(point.lat - mapCenter.lat) > 1e-6 || Math.abs(point.lng - mapCenter.lng) > 1e-6) {
                        onPosChange(point);
                      }
                    }}
                  />
                  <p className="mt-2 text-sm text-slate-600">
                    {pos ? '拖动地图微调图钉位置，系统会检查 50 米内的记录。' : '当前仅展示默认地图，请搜索地点或拖动地图选定实际位置。'}
                  </p>
                </div>
              )}
            </div>
          )}

          {locError && !pos && <p role="status" className="mt-2 text-sm text-amber-900">暂时无法定位，可以用上方搜索框选点。</p>}
          {nearbyFailed && <p role="status" className="mt-2 text-sm text-amber-900">附近查重暂时不可用，请留意重复上报。</p>}
        </section>
      )}

      <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md border-t border-slate-200 bg-white/98 px-3.5 pt-3 backdrop-blur-sm [--sb-pad:0.875rem]">
        {!draft.isDemo && isGuest && (
          <p className="mb-2 text-center text-sm text-slate-600">当前为访客体验（每日限发布 3 条），发布后可随时设昵称转正</p>
        )}
        <button
          type="button"
          onClick={handleSubmitClick}
          disabled={submitting || checkingNearby || (!draft.isDemo && !pos)}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-base font-semibold text-white transition active:scale-[0.98] active:bg-brand-dark disabled:opacity-55"
        >
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitting
            ? draft.isDemo
              ? `正在生成 ${form.channel} 文本预览…`
              : '正在提交…'
            : draft.isDemo
              ? `生成 ${form.channel} 反映文本预览`
              : checkingNearby
                ? '正在检查附近记录…'
                : !pos
                  ? '请先选择路障位置'
                  : '提交，标到地图上'}
        </button>
      </div>

      <ConfirmDialog
        open={confirmUnpickedOpen}
        title="尚未点选搜索地点，按当前位置提交？"
        description={`你输入了「${keyword.trim()}」但未点选候选地点。继续提交将使用已定位位置：${
          geo.address || (pos ? `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}` : '')
        }`}
        confirmLabel="按当前位置提交"
        cancelLabel="回去选点"
        onConfirm={() => {
          setConfirmUnpickedOpen(false);
          setKeyword('');
          onSubmit();
        }}
        onCancel={() => setConfirmUnpickedOpen(false)}
      />
    </div>
  );
}
