import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

function resolveUploadDir(): { dir: string; ephemeral: boolean } {
  const configured = process.env.SHUNLU_UPLOAD_DIR?.trim();
  if (configured) {
    const dir = path.resolve(configured);
    fs.mkdirSync(dir, { recursive: true });
    return { dir, ephemeral: false };
  }
  if (process.env.SHUNLU_TEST_IN_MEMORY === '1') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shunlu-uploads-'));
    return { dir, ephemeral: true };
  }
  const dir = path.resolve(import.meta.dirname, '../uploads');
  fs.mkdirSync(dir, { recursive: true });
  return { dir, ephemeral: false };
}

const resolvedUpload = resolveUploadDir();
export const UPLOAD_DIR = resolvedUpload.dir;
if (resolvedUpload.ephemeral) {
  process.on('exit', () => {
    try {
      fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
    } catch {
      /* ignore cleanup error on exit */
    }
  });
}

/** 仅允许常见光栅照片格式，拒绝 SVG / SVGZ 等矢量与嵌套解压炸弹 */
export const ALLOWED_RASTER_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif']);
const ALLOWED_ISOBMFF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
  'avif',
  'avis',
]);
export const UNSUPPORTED_IMAGE_FORMAT_ERROR = '请上传 JPG、PNG、WebP、HEIF/AVIF 格式的照片';

/** 基于文件头魔数快速校验是否为允许的光栅照片，在解码前直接阻断 .svg / .svgz 等非光栅输入 */
export function isAllowedRasterMagic(buf: Buffer): boolean {
  if (!buf || buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return true;
  // HEIF / AVIF (ISO BMFF ftyp box)
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const majorBrand = buf.toString('ascii', 8, 12).toLowerCase();
    if (ALLOWED_ISOBMFF_BRANDS.has(majorBrand)) return true;
    const boxSize = Math.min(buf.length, buf.readUInt32BE(0));
    for (let off = 16; off + 4 <= boxSize; off += 4) {
      if (ALLOWED_ISOBMFF_BRANDS.has(buf.toString('ascii', off, off + 4).toLowerCase())) return true;
    }
  }
  return false;
}

/** 图片中的隐私区域，坐标为相对原图宽高的千分比（0-1000） */
export type PrivacyBox = { type: 'face' | 'plate'; bbox: [number, number, number, number] };

export const AI_CANVAS = 1000;

/** 解码像素上限（约 8000x8000）：12MB 压缩图可解出上亿像素（解压炸弹），须在解码前拒绝 */
export const MAX_INPUT_PIXELS = 64_000_000;

/** 规范化：先校验光栅照片魔数与元数据格式白名单，再按 EXIF 旋转、去元数据并限制尺寸 */
export async function normalize(input: Buffer): Promise<{ buf: Buffer; width: number; height: number }> {
  if (!isAllowedRasterMagic(input)) {
    throw new Error(UNSUPPORTED_IMAGE_FORMAT_ERROR);
  }
  const meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (!meta.format || !ALLOWED_RASTER_FORMATS.has(meta.format)) {
    throw new Error(UNSUPPORTED_IMAGE_FORMAT_ERROR);
  }
  const { data, info } = await sharp(input, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { buf: data, width: info.width, height: info.height };
}

/** 64 位感知差异指纹（dHash）相似度阈值：汉明距离 <= 6 视为高度疑似重复图/同源网图 */
export const DUPLICATE_DHASH_THRESHOLD = 6;

/** 在隐私打码前计算 64-bit dHash（9x8 灰度相邻像素比较），返回 16 位十六进制串 */
export async function computeDHash(buf: Buffer): Promise<string> {
  const raw = await sharp(buf, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS })
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer();
  let bits = 0n;
  for (let row = 0; row < 8; row++) {
    const base = row * 9;
    for (let col = 0; col < 8; col++) {
      bits = (bits << 1n) | (raw[base + col] > raw[base + col + 1] ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/** 计算两个 16 位十六进制 dHash 的汉明距离（无效时返回 64） */
export function hammingDistanceHex(a?: string | null, b?: string | null): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  try {
    let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
    let dist = 0;
    while (x > 0n) {
      x &= x - 1n;
      dist++;
    }
    return dist;
  } catch {
    return 64;
  }
}

/**
 * 生成给 AI 的 1000x1000 正方形“信箱”图：长边缩放到 1000，短边居中补灰边。
 * 这样无论模型输出像素坐标还是千分比坐标，数值都一致。
 */
export async function toAiCanvas(buf: Buffer, width: number, height: number) {
  const scale = AI_CANVAS / Math.max(width, height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const left = Math.floor((AI_CANVAS - w) / 2);
  const top = Math.floor((AI_CANVAS - h) / 2);
  const resized = await sharp(buf).resize(w, h).toBuffer();
  const canvas = await sharp({
    create: { width: AI_CANVAS, height: AI_CANVAS, channels: 3, background: { r: 128, g: 128, b: 128 } },
  })
    .composite([{ input: resized, left, top }])
    .jpeg({ quality: 80 })
    .toBuffer();
  return { canvas, scale, left, top };
}

/** 把 AI 画布上的框映射回原图像素坐标，并外扩 15% */
export function mapBoxToImage(
  bbox: [number, number, number, number],
  t: { scale: number; left: number; top: number },
  width: number,
  height: number,
) {
  let [x1, y1, x2, y2] = bbox.map(Number);
  if ([x1, y1, x2, y2].some((v) => !Number.isFinite(v))) return null;
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  let left = (x1 - t.left) / t.scale;
  let top = (y1 - t.top) / t.scale;
  let w = (x2 - x1) / t.scale;
  let h = (y2 - y1) / t.scale;
  const padX = w * 0.15;
  const padY = h * 0.15;
  left = Math.max(0, Math.floor(left - padX));
  top = Math.max(0, Math.floor(top - padY));
  w = Math.min(width - left, Math.ceil(w + padX * 2));
  h = Math.min(height - top, Math.ceil(h + padY * 2));
  if (w < 4 || h < 4) return null;
  return { left, top, width: w, height: h };
}

export type PixelRegion = { left: number; top: number; width: number; height: number };

export const MAX_MANUAL_REGIONS = 64;
const PIXELATE_CONCURRENCY = 4;

/** 解析前端传来的归一化手动打码区域（0–1），映射到原图像素坐标并做边界与数量约束 */
export function parseManualRegions(raw: unknown, width: number, height: number): PixelRegion[] {
  if (!raw) return [];
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: PixelRegion[] = [];
  const seen = new Set<string>();
  // 面积预算：数量上限（64）与限并发仍挡不住 64 个全画幅区域逐个全图解码+放大；
  // 前端涂抹按网格分区合并，区域互不重叠、总面积至多一整幅图（留 15% 取整余量兼容小尺寸图）。
  const areaBudget = width * height * 1.15;
  let usedArea = 0;
  for (const item of list.slice(0, MAX_MANUAL_REGIONS)) {
    const r = item as Record<string, unknown>;
    const x = Number(r?.x);
    const y = Number(r?.y);
    const w = Number(r?.w);
    const h = Number(r?.h);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    const left = Math.max(0, Math.min(width - 1, Math.floor(x * width)));
    const top = Math.max(0, Math.min(height - 1, Math.floor(y * height)));
    const rw = Math.min(width - left, Math.ceil(w * width));
    const rh = Math.min(height - top, Math.ceil(h * height));
    if (rw < 4 || rh < 4) continue;
    const key = `${left},${top},${rw},${rh}`;
    if (seen.has(key)) continue;
    if (usedArea + rw * rh > areaBudget) continue;
    seen.add(key);
    usedArea += rw * rh;
    out.push({ left, top, width: rw, height: rh });
  }
  return out;
}

/** 对指定区域打马赛克（分批并发，防止恶意大数组打码引发内存/CPU 峰值） */
export async function pixelate(buf: Buffer, regions: PixelRegion[], fixedBlock?: number): Promise<Buffer> {
  if (!regions.length) return buf;
  const overlays: { input: Buffer; left: number; top: number }[] = [];
  for (let i = 0; i < regions.length; i += PIXELATE_CONCURRENCY) {
    const batch = regions.slice(i, i + PIXELATE_CONCURRENCY);
    const batchOverlays = await Promise.all(
      batch.map(async (r) => {
        const block = fixedBlock ? Math.max(8, Math.round(fixedBlock)) : Math.max(8, Math.round(Math.max(r.width, r.height) / 8));
        const small = await sharp(buf)
          .extract(r)
          .resize(Math.max(1, Math.round(r.width / block)), Math.max(1, Math.round(r.height / block)))
          .toBuffer();
        const big = await sharp(small).resize(r.width, r.height, { kernel: 'nearest' }).toBuffer();
        return { input: big, left: r.left, top: r.top };
      }),
    );
    overlays.push(...batchOverlays);
  }
  return sharp(buf).composite(overlays).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}

export async function readImageSize(buf: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  return { width: meta.width || 0, height: meta.height || 0 };
}

export async function saveImage(buf: Buffer, sub = ''): Promise<string> {
  const name = `${sub ? sub + '/' : ''}${Date.now()}-${crypto.randomBytes(6).toString('hex')}.jpg`;
  const full = path.join(UPLOAD_DIR, name);
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(full, buf);
  return name.replace(/\\/g, '/');
}

export async function moveImage(name: string, sub: string): Promise<string> {
  const target = `${sub}/${path.basename(name)}`;
  await fs.promises.mkdir(path.join(UPLOAD_DIR, sub), { recursive: true });
  await fs.promises.rename(path.join(UPLOAD_DIR, name), path.join(UPLOAD_DIR, target));
  return target;
}

/** 安全加载已有图片并转为 1000x1000 AI 画布（用于前后对比验真），文件缺失时返回 null */
export async function loadImageAsAiCanvas(relPath: string): Promise<Buffer | null> {
  try {
    const full = path.join(UPLOAD_DIR, relPath);
    const buf = await fs.promises.readFile(full);
    const { width, height } = await readImageSize(buf);
    if (!width || !height) return null;
    const { canvas } = await toAiCanvas(buf, width, height);
    return canvas;
  } catch {
    return null;
  }
}
