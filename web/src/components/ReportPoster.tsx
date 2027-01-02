import { Download, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getShareMode, saveImageToGallery, shareImage } from '../lib/share';
import { useApp } from '../lib/store';
import { useModalDismiss } from '../lib/useModalDismiss';

type Props = {
  title: string;
  reportUrl: string;
  total: { n: number; fixed: number; processing?: number; reported: number; severe: number; users: number };
  userVerified?: number;
  byCategory: { category: string; n: number }[];
  overview: string;
  suggestions: string[];
  onClose: () => void;
};

/** 一键生成城市无障碍体检报告长图（PNG，与网页版一致只呈现真实闭环数字，不打主观评级） */
export default function ReportPoster({ title, reportUrl, total, userVerified = 0, byCategory, overview, suggestions, onClose }: Props) {
  const [url, setUrl] = useState('');
  const [genError, setGenError] = useState('');
  const { toast } = useApp();
  const mode = useMemo(getShareMode, []);
  const [sharing, setSharing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalDismiss(true, onClose, { containerRef: dialogRef });

  const doShare = async (e: MouseEvent) => {
    e.stopPropagation();
    if (!url || sharing) return;
    setSharing(true);
    try {
      await shareImage(url, 'shunlu-report.png', title, '「顺路」城市无障碍体检报告，扫码查看完整实时数据');
    } catch (err) {
      toast((err as Error)?.message || '分享失败，请长按图片保存');
    } finally {
      setSharing(false);
    }
  };

  const doSave = async (e: MouseEvent) => {
    e.stopPropagation();
    if (!url || sharing) return;
    setSharing(true);
    try {
      const res = await saveImageToGallery(url, 'shunlu-report', title);
      if (res === 'saved') toast('已保存到相册');
    } catch {
      toast('保存失败，请点「分享给好友」发送');
    } finally {
      setSharing(false);
    }
  };

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setGenError('');
    (async () => {
      try {
        const W = 750;
        const font = '"PingFang SC", "Microsoft YaHei", sans-serif';

        // 先测量正文高度以动态计算长图总高
        const tmp = document.createElement('canvas').getContext('2d');
        if (!tmp) throw new Error('当前环境不支持生成长图');
        tmp.font = `26px ${font}`;
        const overviewLines = measureWrap(tmp, overview, W - 148);
        const sugLines = suggestions.slice(0, 3).map((s) => measureWrap(tmp, s, W - 208));
        const cats = byCategory.slice(0, 5);
        const catH = cats.length * 46 + 90;
        const summaryH = overviewLines.length * 40 + 100 + sugLines.reduce((acc, ls) => acc + ls.length * 38 + 26, 0) + 50;
        const H = 260 + 230 + catH + summaryH + 240;

        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('当前环境不支持生成长图');

        // 背景
        ctx.fillStyle = '#f7f8fa';
        ctx.fillRect(0, 0, W, H);

        // 顶部晴空蓝横幅
        const g = ctx.createLinearGradient(0, 0, W, 270);
        g.addColorStop(0, '#2563eb');
        g.addColorStop(1, '#0e5fd8');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, 270);

        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.font = `24px ${font}`;
        ctx.fillText('顺路 · 城市无障碍环境体检', 48, 78);
        ctx.fillStyle = '#ffffff';
        let titleSize = 52;
        while (titleSize > 30) {
          ctx.font = `bold ${titleSize}px ${font}`;
          if (ctx.measureText(title).width <= W - 96) break;
          titleSize -= 4;
        }
        ctx.fillText(title, 48, 148, W - 96);
        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = `22px ${font}`;
        ctx.fillText(`生成日期：${new Date().toLocaleDateString('zh-CN')}`, 48, 195);

        // 真实记录闭环概况卡（与网页版 HealthCard 保持严格一致：只呈现真实汇总数字，不给未核实数据打主观评级）
        let y = 225;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 40, y, W - 80, 210, 28);
        ctx.fill();

        const processingCount = total.processing || 0;
        const fixedCount = total.fixed || 0;
        const walkedCount = Math.min(fixedCount, userVerified);
        const reportedCount = total.reported || 0;
        const pendingCount = Math.max(0, total.n - reportedCount - processingCount - fixedCount);

        ctx.fillStyle = '#0f172a';
        ctx.font = `bold 28px ${font}`;
        ctx.fillText('当前记录概况（真实闭环数据）', 72, y + 48);
        ctx.fillStyle = '#64748b';
        ctx.font = `21px ${font}`;
        ctx.textAlign = 'right';
        ctx.fillText(`${total.users} 人参与`, W - 72, y + 48);
        ctx.textAlign = 'left';

        const kpis: [string, string, string][] = [
          [`${total.n}`, '已发现', '#0f172a'],
          [`${reportedCount + processingCount + fixedCount}`, '已反映', '#b45309'],
          [`${fixedCount}`, '已修好', '#475569'],
          [`${walkedCount}`, '有人走通', '#047857'],
        ];
        const colW = (W - 144) / 4;
        kpis.forEach(([val, lbl, color], idx) => {
          const kx = 72 + idx * colW + colW / 2;
          ctx.fillStyle = color;
          ctx.font = `bold 38px ${font}`;
          ctx.textAlign = 'center';
          ctx.fillText(val, kx, y + 106);
          ctx.fillStyle = '#64748b';
          ctx.font = `21px ${font}`;
          ctx.fillText(lbl, kx, y + 136);
        });
        ctx.textAlign = 'left';

        // 底部五态分段进度条
        const barX = 72;
        const barY = y + 162;
        const barW = W - 144;
        const barH = 16;
        ctx.fillStyle = '#f1f5f9';
        roundRect(ctx, barX, barY, barW, barH, 8);
        ctx.fill();
        if (total.n > 0) {
          const segs: [number, string][] = [
            [pendingCount, '#dc2626'],
            [reportedCount, '#b45309'],
            [processingCount, '#0e5fd8'],
            [fixedCount - walkedCount, '#475569'],
            [walkedCount, '#047857'],
          ];
          ctx.save();
          roundRect(ctx, barX, barY, barW, barH, 8);
          ctx.clip();
          let sx = barX;
          for (const [cnt, color] of segs) {
            if (cnt <= 0) continue;
            const sw = (cnt / total.n) * barW;
            ctx.fillStyle = color;
            ctx.fillRect(sx, barY, Math.ceil(sw), barH);
            sx += sw;
          }
          ctx.restore();
        }

        // 类型分布卡
        y += 238;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 40, y, W - 80, catH, 28);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = `bold 28px ${font}`;
        ctx.fillText('高发问题分布', 72, y + 52);
        const maxCat = Math.max(1, ...cats.map((c) => c.n));
        cats.forEach((item, idx) => {
          const ry = y + 96 + idx * 46;
          ctx.fillStyle = '#334155';
          ctx.font = `23px ${font}`;
          ctx.fillText(item.category.slice(0, 9), 72, ry);
          const barX = 290;
          const barW = 320;
          ctx.fillStyle = '#f1f5f9';
          roundRect(ctx, barX, ry - 18, barW, 20, 10);
          ctx.fill();
          ctx.fillStyle = '#0e5fd8';
          roundRect(ctx, barX, ry - 18, Math.max(20, (item.n / maxCat) * barW), 20, 10);
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.font = `bold 23px ${font}`;
          ctx.textAlign = 'right';
          ctx.fillText(`${item.n} 处`, W - 72, ry);
          ctx.textAlign = 'left';
        });

        // 结论与建议卡
        y += catH + 24;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 40, y, W - 80, summaryH, 28);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = `bold 28px ${font}`;
        ctx.fillText('体检结论与整改建议', 72, y + 52);

        let ty = y + 98;
        ctx.fillStyle = '#334155';
        ctx.font = `25px ${font}`;
        for (const line of overviewLines) {
          ctx.fillText(line, 72, ty);
          ty += 40;
        }
        ty += 16;
        sugLines.forEach((lines, idx) => {
          ctx.fillStyle = '#eaf2ff';
          roundRect(ctx, 72, ty - 26, 42, 34, 10);
          ctx.fill();
          ctx.fillStyle = '#0e5fd8';
          ctx.font = `bold 22px ${font}`;
          ctx.textAlign = 'center';
          ctx.fillText(`0${idx + 1}`, 93, ty - 2);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#1e293b';
          ctx.font = `24px ${font}`;
          lines.forEach((line, li) => {
            ctx.fillText(line, 128, ty + li * 38);
          });
          ty += lines.length * 38 + 24;
        });

        // 底部二维码署名栏
        const fy = H - 205;
        ctx.fillStyle = '#0f172a';
        roundRect(ctx, 40, fy, W - 80, 165, 28);
        ctx.fill();
        const qr = await QRCode.toDataURL(reportUrl, { margin: 1, width: 140, color: { dark: '#0f172a', light: '#ffffff' } });
        const img = new Image();
        img.src = qr;
        await img.decode();
        if (cancelled) return;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 64, fy + 22, 120, 120, 16);
        ctx.fill();
        ctx.drawImage(img, 70, fy + 28, 108, 108);

        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 30px ${font}`;
        ctx.fillText('顺路 · 让每条路都顺', 210, fy + 74);
        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = `22px ${font}`;
        ctx.fillText('扫码查看完整实时报告，随手拍参与城市共治', 210, fy + 116);

        setUrl(c.toDataURL('image/png'));
      } catch (e) {
        if (!cancelled) setGenError((e as Error)?.message || '报告长图生成失败，请稍后重试');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [title, reportUrl, total, userVerified, byCategory, overview, suggestions]);

  // 通过 Portal 挂到 body，避免被带 transform 的页面容器裁切
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[1000] flex flex-col overflow-y-auto overscroll-contain bg-slate-950/80 px-5 backdrop-blur-xs outline-none"
      style={{ paddingTop: 'calc(var(--sat, 0px) + 60px)', paddingBottom: 'calc(var(--sab, 0px) + 24px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="报告分享长图"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="fixed right-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/20 text-white active:bg-white/30"
        style={{ top: 'calc(var(--sat, 0px) + 12px)' }}
        aria-label="关闭"
      >
        <X className="h-5 w-5" />
      </button>
      <div className="m-auto flex w-full flex-col items-center">
      {url ? (
        <img
          src={url}
          alt={title}
          className="sheet-up h-auto w-auto max-w-full rounded-2xl object-contain shadow-2xl"
          style={{ maxHeight: 'calc(100dvh - var(--sat, 0px) - var(--sab, 0px) - 200px)' }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : genError ? (
        <p role="alert" className="rounded-xl bg-white/15 px-4 py-3 text-base text-white">{genError}</p>
      ) : (
        <p className="text-base text-white">正在生成高清长图…</p>
      )}
      <p className="mt-3 text-sm text-white/80">{mode === 'native' ? '保存到相册，或直接分享给微信好友' : '长按图片可直接保存到相册或转发给朋友'}</p>
      {url && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
          {mode === 'native' && (
            <button
              type="button"
              disabled={sharing}
              onClick={doSave}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-base font-semibold text-brand shadow-md disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              保存到相册
            </button>
          )}
          {mode !== 'none' && (
            <button
              type="button"
              disabled={sharing}
              onClick={doShare}
              className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-base font-semibold shadow-md disabled:opacity-60 ${mode === 'native' ? 'bg-white/15 text-white' : 'bg-white text-brand'}`}
            >
              <Share2 className="h-4 w-4" />
              {mode === 'native' ? '分享给好友' : '分享 / 保存长图'}
            </button>
          )}
          {mode !== 'native' && (
            <a
              href={url}
              download={`${title}.png`}
              className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-base font-semibold shadow-md ${mode === 'none' ? 'bg-white text-brand' : 'bg-white/15 text-white'}`}
              onClick={(e) => e.stopPropagation()}
            >
              <Download className="h-4 w-4" />
              下载长图
            </a>
          )}
        </div>
      )}
      </div>
    </div>,
    document.body,
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const NO_LINE_START = new Set('。，、；：！？）》】”’…,.!?;:)]}');

function measureWrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    if (ch === '\n') {
      if (line) lines.push(line);
      line = '';
      continue;
    }
    const nextW = ctx.measureText(line + ch).width;
    if (nextW > maxW) {
      if (NO_LINE_START.has(ch)) {
        if (nextW <= maxW + 18) {
          lines.push(line + ch);
          line = '';
        } else if (line.length > 1) {
          lines.push(line.slice(0, -1));
          line = line.slice(-1) + ch;
        } else {
          lines.push(line + ch);
          line = '';
        }
      } else {
        lines.push(line);
        line = ch;
      }
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}
