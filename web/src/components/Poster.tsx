import { Download, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getShareMode, saveImageToGallery, shareImage } from '../lib/share';
import { useApp } from '../lib/store';
import { useModalDismiss } from '../lib/useModalDismiss';

type Props = {
  nickname: string;
  seq?: number;
  level: string;
  issues: number;
  handled?: number;
  confirmed: number;
  fixed: number;
  badgesCount?: number;
  featuredBadgeId?: string;
  featuredBadgeName?: string;
  onClose: () => void;
};

/** 生成新版钴蓝通行卡风格分享海报（Canvas 绘制 + 3D 珐琅勋章） */
export default function Poster({
  nickname,
  seq,
  level,
  issues,
  handled = 0,
  confirmed,
  fixed,
  badgesCount,
  featuredBadgeId = 'shield',
  featuredBadgeName = '',
  onClose,
}: Props) {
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

        // 钴蓝通行卡主背景
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#1f5fd6');
        g.addColorStop(1, '#17479f');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);

        // 顶部盲道金点胶囊装饰
        ctx.fillStyle = '#17479f';
        roundRect(ctx, W - 186, 86, 126, 46, 23);
        ctx.fill();
        ctx.fillStyle = '#ffd21f';
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(W - 152 + i * 29, 109, 8.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const fontFamily = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 64px ${fontFamily}`;
        ctx.fillText('顺路', 60, 134);
        ctx.fillStyle = '#dce8fc';
        ctx.font = `28px ${fontFamily}`;
        ctx.fillText('随手拍，让每条无障碍路都好走', 60, 186);

        // 纯白核心卡片
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 50, 248, W - 100, 620, 40);
        ctx.fill();

        // 昵称 + 编号胶囊
        ctx.fillStyle = '#14213d';
        let nameFontSize = 46;
        while (nameFontSize > 28) {
          ctx.font = `bold ${nameFontSize}px ${fontFamily}`;
          if (ctx.measureText(nickname).width <= W - 330) break;
          nameFontSize -= 2;
        }
        ctx.fillText(nickname, 96, 344, W - 330);

        const roleTag = seq
          ? level.includes('体检官')
            ? `第 ${seq} 号 · ${level}`
            : `第 ${seq} 号体检官 · ${level}`
          : level;
        ctx.font = `bold 24px ${fontFamily}`;
        const tagW = Math.min(W - 330, ctx.measureText(roleTag).width + 44);
        ctx.fillStyle = '#eaf1fc';
        roundRect(ctx, 96, 368, tagW, 46, 23);
        ctx.fill();
        ctx.fillStyle = '#17479f';
        ctx.fillText(roleTag, 118, 400, W - 370);

        // 右上角 3D 珐琅勋章（仅允许白名单内安全资源名）
        const VALID_BADGES = new Set([
          'first', 'ten', 'echo', 'helper', 'fixer', 'recheck', 'handler', 'walkthrough', 'traveler', 'shield',
        ]);
        const safeBadgeId = featuredBadgeId && VALID_BADGES.has(featuredBadgeId) ? featuredBadgeId : 'shield';
        try {
          const badgeImg = new Image();
          badgeImg.crossOrigin = 'anonymous';
          badgeImg.src = `/badges/${safeBadgeId}.png`;
          await badgeImg.decode();
          if (!cancelled) {
            ctx.drawImage(badgeImg, W - 230, 286, 136, 136);
          }
        } catch {
          // 离线或资源未就绪时忽略徽章绘制
        }

        // 浅蓝灰三列数据槽
        ctx.fillStyle = '#f4f7fc';
        roundRect(ctx, 92, 464, W - 184, 174, 28);
        ctx.fill();

        const thirdMetric: readonly [number, string, string] =
          typeof badgesCount === 'number'
            ? [badgesCount, '点亮勋章', '#0b5d3b']
            : [fixed, '推动整改', '#1f5fd6'];
        const items: readonly (readonly [number, string, string])[] = [
          [issues, '标记问题', issues > 0 ? '#1f5fd6' : '#4a5670'],
          [handled, '参与处理', handled > 0 ? '#1f5fd6' : '#4a5670'],
          thirdMetric,
        ];
        const colW = (W - 184) / 3;
        items.forEach(([n, label, numColor], i) => {
          const cx = 92 + colW * i + colW / 2;
          if (i > 0) {
            ctx.fillStyle = '#e2e8f2';
            ctx.fillRect(92 + colW * i, 504, 2, 94);
          }
          ctx.textAlign = 'center';
          ctx.fillStyle = numColor;
          ctx.font = `bold 58px ${fontFamily}`;
          ctx.fillText(String(n), cx, 558);
          ctx.fillStyle = '#4a5670';
          ctx.font = `24px ${fontFamily}`;
          ctx.fillText(label, cx, 606);
        });
        ctx.textAlign = 'left';

        // 温暖公益文案
        ctx.fillStyle = '#4a5670';
        ctx.font = `28px ${fontFamily}`;
        const badgeClause = featuredBadgeName ? `，点亮「${featuredBadgeName}」勋章` : '';
        const summaryLine =
          issues > 0 && handled > 0
            ? `我在顺路标记了 ${issues} 处无障碍问题，并参与处理确认了 ${handled} 处路障${badgeClause}，帮视障和轮椅朋友提前避开障碍。`
            : handled > 0
              ? `我在顺路顺手处理并确认了 ${handled} 处无障碍路况${badgeClause}，帮准备出门的视障和轮椅朋友少走弯路。`
              : `我在顺路标记了 ${issues} 处无障碍问题，获得 ${confirmed} 次市民确认${badgeClause}，帮出行不便的朋友提前避开路障。`;
        wrap(ctx, summaryLine, 96, 712, W - 192, 48);

        // 底部二维码
        const qr = await QRCode.toDataURL(location.origin, { margin: 1, width: 220, color: { dark: '#14213d', light: '#ffffff' } });
        const img = new Image();
        img.src = qr;
        await img.decode();
        if (cancelled) return;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, 60, 936, 184, 184, 24);
        ctx.fill();
        ctx.drawImage(img, 72, 948, 160, 160);
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 36px ${fontFamily}`;
        ctx.fillText('扫码一起做城市体检官', 274, 1016);
        ctx.font = `22px ${fontFamily}`;
        ctx.fillStyle = '#dce8fc';
        ctx.fillText('shunlu.org · 看到路障，拍一张就是帮忙', 274, 1066);

        setUrl(c.toDataURL('image/png'));
      } catch (e) {
        if (!cancelled) setGenError((e as Error)?.message || '海报生成失败，请稍后重试');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nickname, seq, level, issues, handled, confirmed, fixed, badgesCount, featuredBadgeId, featuredBadgeName]);

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[1000] flex flex-col overflow-y-auto overscroll-contain bg-[#0b1220]/88 px-6 backdrop-blur-sm outline-none"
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
          <p role="alert" className="rounded-xl bg-white/15 px-4 py-3 text-base text-white">
            {genError}
          </p>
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
                className="btn-tactile-yellow inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-bold disabled:opacity-60"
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
                download="顺路体检官海报.png"
                className={`inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-semibold shadow-md ${mode === 'none' ? 'btn-tactile-yellow' : 'bg-white/15 text-white'}`}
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
      if (NO_LINE_START.has(ch) && line.length > 1) {
        ctx.fillText(line + ch, x, y);
        line = '';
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
