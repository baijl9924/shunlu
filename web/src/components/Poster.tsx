import { Download, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getShareMode, saveImageToGallery, shareImage } from '../lib/share';
import { useApp } from '../lib/store';
import { useModalDismiss } from '../lib/useModalDismiss';

type Props = { nickname: string; seq?: number; level: string; issues: number; handled?: number; confirmed: number; fixed: number; onClose: () => void };

/** 生成分享海报（Canvas 绘制） */
export default function Poster({ nickname, seq, level, issues, handled = 0, confirmed, fixed, onClose }: Props) {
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
      await shareImage(url, 'shunlu-poster.png', '我的顺路体检官海报', '我在「顺路」随手拍城市无障碍问题，一起来体检吧');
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
      const res = await saveImageToGallery(url, 'shunlu-poster', '我的顺路体检官海报');
      if (res === 'saved') toast('已保存到相册');
    } catch {
      toast('保存失败，请点「分享给好友」发送');
    } finally {
      setSharing(false);
    }
  };

  useEffect(() => {
    // 弹窗打开时锁定背景滚动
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
        const H = 1200;
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('当前环境不支持生成海报');
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#2563eb');
        g.addColorStop(1, '#0e5fd8');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);

        // 装饰：盲道圆点
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        for (let x = 40; x < W; x += 60) for (let y = 40; y < 300; y += 60) (ctx.beginPath(), ctx.arc(x, y, 10, 0, Math.PI * 2), ctx.fill());

        ctx.fillStyle = '#fff';
        ctx.font = 'bold 76px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('顺路', 60, 150);
        ctx.font = '32px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('随手拍，让每条路都顺', 60, 210);

        // 卡片
        ctx.fillStyle = '#fff';
        roundRect(ctx, 50, 300, W - 100, 600, 36);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        const fontFamily = '"PingFang SC", "Microsoft YaHei", sans-serif';
        let nameFontSize = 44;
        while (nameFontSize > 28) {
          ctx.font = `bold ${nameFontSize}px ${fontFamily}`;
          if (ctx.measureText(nickname).width <= W - 200) break;
          nameFontSize -= 2;
        }
        ctx.fillText(nickname, 100, 390, W - 200);
        ctx.fillStyle = '#0e5fd8';
        ctx.font = `30px ${fontFamily}`;
        ctx.fillText(seq ? `第 ${seq} 号顺路体检官 · ${level}` : level, 100, 445, W - 200);

        const items = [
          [issues, '标记问题'],
          [handled, '参与处理'],
          [fixed, '推动整改'],
        ] as const;
        items.forEach(([n, label], i) => {
          const x = 100 + i * 190;
          ctx.fillStyle = '#0e5fd8';
          ctx.font = 'bold 72px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.fillText(String(n), x, 580);
          ctx.fillStyle = '#64748b';
          ctx.font = '28px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.fillText(label, x, 625);
        });

        ctx.fillStyle = '#334155';
        ctx.font = '30px "PingFang SC", "Microsoft YaHei", sans-serif';
        const summaryLine =
          issues > 0 && handled > 0
            ? `我在顺路标记了 ${issues} 处无障碍问题，并参与处理确认了 ${handled} 处路障，帮视障和轮椅朋友提前避开障碍。`
            : handled > 0
              ? `我在顺路顺手处理并确认了 ${handled} 处无障碍路况，帮准备出门的视障和轮椅朋友少走弯路。`
              : `我在顺路标记了 ${issues} 个无障碍问题，获得 ${confirmed} 次市民确认，帮出行不便的朋友提前避开路障。`;
        wrap(ctx, summaryLine, 100, 720, W - 200, 46);

        // 二维码
        const qr = await QRCode.toDataURL(location.origin, { margin: 1, width: 220, color: { dark: '#0f172a', light: '#ffffff' } });
        const img = new Image();
        img.src = qr;
        await img.decode();
        if (cancelled) return;
        ctx.fillStyle = '#fff';
        roundRect(ctx, 60, 950, 200, 200, 20);
        ctx.fill();
        ctx.drawImage(img, 70, 960, 180, 180);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 36px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('扫码一起体检', 300, 1030);
        ctx.font = '26px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.fillText('看到路障，拍一张就是做好事', 300, 1080);

        setUrl(c.toDataURL('image/png'));
      } catch (e) {
        if (!cancelled) setGenError((e as Error)?.message || '海报生成失败，请稍后重试');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nickname, seq, level, issues, handled, confirmed, fixed]);

  // 通过 Portal 挂到 body：页面容器带有入场动画 transform，会让 fixed 弹窗相对容器定位并被裁切
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[1000] flex flex-col overflow-y-auto overscroll-contain bg-black/80 px-6 outline-none"
      style={{ paddingTop: 'calc(var(--sat, 0px) + 60px)', paddingBottom: 'calc(var(--sab, 0px) + 24px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="分享海报"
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
            alt="我的顺路体检官海报"
            className="sheet-up h-auto w-auto max-w-full rounded-2xl object-contain shadow-2xl"
            style={{ maxHeight: 'calc(100dvh - var(--sat, 0px) - var(--sab, 0px) - 200px)' }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : genError ? (
          <p role="alert" className="rounded-xl bg-white/15 px-4 py-3 text-base text-white">{genError}</p>
        ) : (
          <p className="text-white">生成中…</p>
        )}
        <p className="mt-4 text-base text-white/85">{mode === 'native' ? '保存到相册，或直接分享给微信好友' : '长按图片保存或分享'}</p>
        {url && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
            {mode === 'native' && (
              <button
                type="button"
                disabled={sharing}
                onClick={doSave}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-6 py-2.5 font-semibold text-brand shadow-md disabled:opacity-60"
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
                className={`inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-semibold shadow-md disabled:opacity-60 ${mode === 'native' ? 'bg-white/15 text-white' : 'bg-white text-brand'}`}
              >
                <Share2 className="h-4 w-4" />
                {mode === 'native' ? '分享给好友' : '分享 / 保存海报'}
              </button>
            )}
            {mode !== 'native' && (
              <a
                href={url}
                download="顺路海报.png"
                className={`inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-semibold shadow-md ${mode === 'none' ? 'bg-white text-brand' : 'bg-white/15 text-white'}`}
                onClick={(e) => e.stopPropagation()}
              >
                <Download className="h-4 w-4" />
                下载海报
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

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number) {
  let line = '';
  for (const ch of text) {
    const nextW = ctx.measureText(line + ch).width;
    if (nextW > maxW) {
      if (NO_LINE_START.has(ch)) {
        if (nextW <= maxW + 18) {
          ctx.fillText(line + ch, x, y);
          line = '';
        } else if (line.length > 1) {
          ctx.fillText(line.slice(0, -1), x, y);
          line = line.slice(-1) + ch;
        } else {
          ctx.fillText(line + ch, x, y);
          line = '';
        }
      } else {
        ctx.fillText(line, x, y);
        line = ch;
      }
      y += lh;
    } else {
      line += ch;
    }
  }
  if (line) ctx.fillText(line, x, y);
}
