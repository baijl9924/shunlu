import { Check, Paintbrush, RotateCcw, Undo2 } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { loadImage } from '../lib/image';

export type ManualRegion = { x: number; y: number; w: number; h: number };
export type MosaicHandle = {
  /** 返回二维合并后的归一化涂抹区域（0–1），供服务端直接叠加到已审核草稿图上 */
  getRegions: () => ManualRegion[];
  /** 返回前端画布预览图（仅用于示例图本地预览，不替换服务端审核原图） */
  getBlob: () => Promise<Blob | null>;
};

/** 在照片上用手指涂抹马赛克（支持逐笔撤销、全部重置与二维区域合并） */
const MosaicEditor = forwardRef<MosaicHandle, { src: string; disabled?: boolean }>(function MosaicEditor({ src, disabled }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [editing, setEditing] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);
  const original = useRef<HTMLImageElement | null>(null);
  const drawing = useRef(false);
  const cellsRef = useRef<Set<string>>(new Set());
  const strokesRef = useRef<string[][]>([]);
  const gridBlockRef = useRef(16);

  useEffect(() => {
    let cancelled = false;
    loadImage(src)
      .then((img) => {
        if (cancelled) return;
        original.current = img;
        reset();
      })
      .catch(() => {
        // 图片被替换或释放时静默忽略
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  function drawCell(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, row: number, col: number, block: number) {
    const gx = col * block;
    const gy = row * block;
    if (gx < 0 || gy < 0 || gx >= c.width || gy >= c.height) return;
    const sx = Math.min(c.width - 1, Math.floor(gx + block / 2));
    const sy = Math.min(c.height - 1, Math.floor(gy + block / 2));
    const [r, g, b] = ctx.getImageData(sx, sy, 1, 1).data;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(gx, gy, block, block);
  }

  function redrawAll() {
    const img = original.current;
    const c = canvasRef.current;
    if (!img || !c) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(img, 0, 0);
    const block = gridBlockRef.current;
    for (const key of cellsRef.current) {
      const [row, col] = key.split(':').map(Number);
      drawCell(ctx, c, row, col, block);
    }
  }

  function reset() {
    const img = original.current;
    const c = canvasRef.current;
    if (!img || !c) return;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    gridBlockRef.current = Math.max(10, Math.round(c.width / 40));
    cellsRef.current.clear();
    strokesRef.current = [];
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx?.drawImage(img, 0, 0);
    setStrokeCount(0);
  }

  function undoLastStroke() {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    const nextCells = new Set<string>();
    for (const stroke of strokesRef.current) {
      for (const k of stroke) nextCells.add(k);
    }
    cellsRef.current = nextCells;
    redrawAll();
    setStrokeCount(strokesRef.current.length);
  }

  function paint(e: React.PointerEvent<HTMLCanvasElement>) {
    const c = canvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * c.width;
    const y = ((e.clientY - rect.top) / rect.height) * c.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const block = gridBlockRef.current;
    const radius = block * 2;
    const activeStroke = strokesRef.current[strokesRef.current.length - 1];
    for (let bx = x - radius; bx < x + radius; bx += block) {
      for (let by = y - radius; by < y + radius; by += block) {
        const col = Math.floor(bx / block);
        const row = Math.floor(by / block);
        const gx = col * block;
        const gy = row * block;
        if (gx < 0 || gy < 0 || gx >= c.width || gy >= c.height) continue;
        const key = `${row}:${col}`;
        if (cellsRef.current.has(key)) continue;
        cellsRef.current.add(key);
        activeStroke?.push(key);
        drawCell(ctx, c, row, col, block);
      }
    }
  }

  // 提交中冻结：若正涂抹时进入 disabled，立即收笔，避免笔触悬空
  useEffect(() => {
    if (disabled) finishStroke();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  function finishStroke() {
    if (!drawing.current) return;
    drawing.current = false;
    const last = strokesRef.current[strokesRef.current.length - 1];
    if (last && last.length === 0) {
      strokesRef.current.pop();
    }
    setStrokeCount(strokesRef.current.length);
  }

  useImperativeHandle(ref, () => ({
    getRegions: () => {
      const c = canvasRef.current;
      if (!c || !c.width || !c.height || cellsRef.current.size === 0) return [];
      const block = gridBlockRef.current;

      // 1. 先按行归并水平连续格子为线段 (startCol, endCol)
      const byRow = new Map<number, number[]>();
      for (const key of cellsRef.current) {
        const [r, col] = key.split(':').map(Number);
        const arr = byRow.get(r);
        if (arr) arr.push(col);
        else byRow.set(r, [col]);
      }

      const sortedRows = [...byRow.keys()].sort((a, b) => a - b);
      // 2. 再纵向合并相邻行上起止列一致的线段为二维矩形，防止大面积涂抹超出后端区域上限
      type Rect = { startCol: number; endCol: number; startRow: number; endRow: number };
      const completed: Rect[] = [];
      let active = new Map<string, Rect>();

      for (const row of sortedRows) {
        const cols = byRow.get(row)!.sort((a, b) => a - b);
        const spans: [number, number][] = [];
        let s = cols[0];
        let p = cols[0];
        for (let i = 1; i < cols.length; i++) {
          if (cols[i] === p + 1) p = cols[i];
          else {
            spans.push([s, p]);
            s = cols[i];
            p = cols[i];
          }
        }
        spans.push([s, p]);

        const nextActive = new Map<string, Rect>();
        for (const [sc, ec] of spans) {
          const spanKey = `${sc}:${ec}`;
          const prevRect = active.get(spanKey);
          if (prevRect && prevRect.endRow === row - 1) {
            prevRect.endRow = row;
            nextActive.set(spanKey, prevRect);
            active.delete(spanKey);
          } else {
            nextActive.set(spanKey, { startCol: sc, endCol: ec, startRow: row, endRow: row });
          }
        }
        for (const unfinished of active.values()) completed.push(unfinished);
        active = nextActive;
      }
      for (const remaining of active.values()) completed.push(remaining);

      const regions: ManualRegion[] = [];
      for (const r of completed) {
        const px = r.startCol * block;
        const py = r.startRow * block;
        const pw = Math.min(c.width - px, (r.endCol - r.startCol + 1) * block);
        const ph = Math.min(c.height - py, (r.endRow - r.startRow + 1) * block);
        if (pw > 0 && ph > 0) {
          regions.push({
            x: Number((px / c.width).toFixed(4)),
            y: Number((py / c.height).toFixed(4)),
            w: Number((pw / c.width).toFixed(4)),
            h: Number((ph / c.height).toFixed(4)),
          });
        }
      }
      return regions;
    },
    getBlob: () =>
      strokeCount > 0 && canvasRef.current
        ? new Promise((resolve) => canvasRef.current!.toBlob((b) => resolve(b), 'image/jpeg', 0.88))
        : Promise.resolve(null),
  }));

  return (
    <div>
      <canvas
        ref={canvasRef}
        className={`w-full rounded-xl bg-slate-100 ${editing ? 'touch-none ring-2 ring-brand' : ''}`}
        aria-label="打码后的现场照片"
        onPointerDown={(e) => {
          if (!editing || disabled) return;
          drawing.current = true;
          strokesRef.current.push([]);
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          paint(e);
        }}
        onPointerMove={(e) => !disabled && editing && drawing.current && paint(e)}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onLostPointerCapture={finishStroke}
      />
      <div className="mt-2.5 flex flex-wrap gap-2 text-[13px]">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setEditing((v) => !v)}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 font-semibold transition disabled:opacity-50 ${
            editing ? 'bg-brand text-white' : 'border border-slate-200 bg-white text-ink hover:bg-slate-50'
          }`}
        >
          {editing ? <Check className="h-4 w-4" /> : <Paintbrush className="h-4 w-4" />}
          {editing ? '完成涂抹' : '手动补涂马赛克'}
        </button>
        {strokeCount > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={undoLastStroke}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Undo2 className="h-4 w-4" />
            撤销上一笔
          </button>
        )}
        {strokeCount > 1 && (
          <button
            type="button"
            disabled={disabled}
            onClick={reset}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            重置
          </button>
        )}
      </div>
      {editing && <p className="mt-1.5 text-[12px] text-slate-600">用手指在照片上涂抹需要遮挡的人脸或车牌</p>}
    </div>
  );
});

export default MosaicEditor;
