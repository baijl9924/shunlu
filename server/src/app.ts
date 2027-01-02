import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { serveStatic } from '@hono/node-server/serve-static';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { db } from './db.js';
import { pruneGeoCaches } from './geo.js';
import { UPLOAD_DIR } from './image.js';
import { now, pruneRateLimitBuckets } from './lib/http.js';
import { isAdmin } from './lib/session.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { draftRoutes } from './routes/drafts.js';
import { geoRoutes } from './routes/geo.js';
import { issueActionRoutes } from './routes/issueActions.js';
import { issueRoutes } from './routes/issues.js';
import { reportRoutes } from './routes/report.js';

const HASHED_ASSET_RE = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.(js|css|woff2?|png|jpe?g|svg|webp)$/i;
const BACKUP_RETENTION_MS = 30 * 86400_000;
const BACKUP_FILE_RE = /^(?:shunlu-.+\.db|uploads-.+\.tar\.gz)$/;
const DEFAULT_BACKUP_DIR = path.resolve(import.meta.dirname, '../../backups');
const issuePhotoPublicStmt = db.prepare('SELECT 1 FROM issues WHERE photo = ? AND hidden = 0 LIMIT 1');
const updatePhotoPublicStmt = db.prepare(
  'SELECT 1 FROM updates up JOIN issues i ON i.id = up.issue_id WHERE up.photo = ? AND i.hidden = 0 LIMIT 1',
);
const receiptPhotoPublicStmt = db.prepare(
  'SELECT 1 FROM issues WHERE report_receipt_photo = ? AND hidden = 0 LIMIT 1',
);

function decodeUploadRelativePath(reqPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    return null;
  }
  const normalized = path.posix.normalize(decoded);
  if (!normalized.startsWith('/uploads/')) return null;
  const rel = normalized.slice('/uploads/'.length);
  if (!rel || rel.startsWith('..') || rel.includes('\0')) return null;
  return rel;
}

const CSP_HEADER = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "img-src 'self' data: blob: https://*.qq.com https://*.gtimg.com https://*.map.gtimg.com https://*.qpic.cn",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "connect-src 'self' https://*.qq.com https://*.gtimg.com https://*.map.gtimg.com https://*.qpic.cn https://www.shunlu.org https://app.shunlu.org https://www.shunlu.cc.cd https://app.shunlu.cc.cd",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://map.qq.com https://mapapi.qq.com https://*.qq.com https://*.gtimg.com https://*.map.gtimg.com",
].join('; ');

export function createApp(opts: { webDistDir?: string; apkFilePath?: string } = {}): Hono {
  const app = new Hono();

  // 全局异常兜底：统一返回 JSON 格式错误，避免未捕获异常泄露纯文本或内部堆栈
  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ error: err.message || '请求无效' }, err.status);
    }
    console.error('[server] unhandled error:', c.req.method, c.req.path, err);
    return c.json({ error: '服务暂时异常，请稍后重试' }, 500);
  });

  // 基础安全响应头（兼容腾讯地图 GL 外链脚本/Worker 与首页按需加载样式，HTTPS 反代下启用 HSTS）
  app.use('*', async (c, next) => {
    await next();
    c.header('x-content-type-options', 'nosniff');
    c.header('x-frame-options', 'SAMEORIGIN');
    c.header('referrer-policy', 'strict-origin-when-cross-origin');
    c.header('permissions-policy', 'geolocation=(self), camera=(self), microphone=()');
    c.header('content-security-policy', CSP_HEADER);
    if (c.req.header('x-forwarded-proto') === 'https') {
      c.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
  });

  // 限制 API 单次请求体体积（最大 16MB），防止超大 multipart 恶意撑爆内存
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 16 * 1024 * 1024,
      onError: (c) => c.json({ error: '请求内容过大（最大 16MB）' }, 413),
    }),
  );
  // 开启 HTTP 响应压缩（gzip/deflate），减少大列表 JSON 与路线折线传输体积
  app.use('/api/*', compress());

  // 挂载模块化业务路由
  app.route('/', reportRoutes);
  app.route('/', authRoutes);
  app.route('/', geoRoutes);
  app.route('/', draftRoutes);
  app.route('/', issueRoutes);
  app.route('/', issueActionRoutes);
  app.route('/', adminRoutes);

  // 未匹配的 /api/* 直接返回 404 JSON，不落入前端 SPA 首页回退
  app.all('/api/*', (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ error: '接口不存在' }, 404);
  });

  // 静态上传图片：fail-closed，禁止直接访问 drafts 目录，非管理员仅可访问仍在库中且未下架的公开问题/进展/回执图片
  app.use('/uploads/*', async (c, next) => {
    const rel = decodeUploadRelativePath(c.req.path);
    if (!rel || rel === 'drafts' || rel.startsWith('drafts/')) {
      c.header('cache-control', 'no-store');
      return c.json({ error: '禁止直接访问草稿图片' }, 403);
    }
    let isPublic = false;
    if (rel.startsWith('issues/')) {
      isPublic = !!issuePhotoPublicStmt.get(rel);
    } else if (rel.startsWith('updates/')) {
      isPublic = !!(updatePhotoPublicStmt.get(rel) || receiptPhotoPublicStmt.get(rel));
    }
    if (!isPublic && !isAdmin(c)) {
      c.header('cache-control', 'no-store');
      return c.json({ error: '文件不存在' }, 404);
    }
    await next();
    if (c.res.status === 200 || c.res.status === 206) {
      c.header('cache-control', isPublic ? 'public, no-cache' : 'private, no-store');
    }
  });
  app.use(
    '/uploads/*',
    serveStatic({
      root: UPLOAD_DIR,
      rewriteRequestPath: (p) => p.replace(/^\/uploads\/?/, ''),
    }),
  );
  app.all('/uploads/*', (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ error: '文件不存在' }, 404);
  });

  const WEB_DIST = opts.webDistDir ? path.resolve(opts.webDistDir) : path.resolve(import.meta.dirname, '../../web/dist');
  const DEFAULT_APK_PATH = path.resolve(import.meta.dirname, '../../releases/shunlu.apk');

  // 独立 APK 分发端点：基于已打开文件句柄原子 stat + 支持断点续传 Range，文件缺失时返回 404 绝不回退 HTML
  app.on(['GET', 'HEAD'], '/shunlu.apk', async (c) => {
    const candidates = [
      opts.apkFilePath ? path.resolve(opts.apkFilePath) : null,
      process.env.APK_FILE_PATH?.trim() ? path.resolve(process.env.APK_FILE_PATH.trim()) : null,
      DEFAULT_APK_PATH,
      path.join(WEB_DIST, 'shunlu.apk'),
    ].filter((p): p is string => !!p);

    let fh: fs.promises.FileHandle | null = null;
    let stat: fs.Stats | null = null;
    for (const candidate of candidates) {
      try {
        const opened = await fs.promises.open(candidate, 'r');
        const st = await opened.stat();
        if (st.isFile() && st.size > 0) {
          fh = opened;
          stat = st;
          break;
        }
        await opened.close();
      } catch {
        // try next candidate
      }
    }

    if (!fh || !stat) {
      c.header('cache-control', 'no-store');
      return c.json({ error: '安装包暂不可用，请稍后重试或前往 GitHub Release 下载' }, 404);
    }

    const totalSize = stat.size;
    const baseHeaders: Record<string, string> = {
      'content-type': 'application/vnd.android.package-archive',
      'content-disposition': 'attachment; filename="shunlu.apk"',
      'accept-ranges': 'bytes',
      'last-modified': stat.mtime.toUTCString(),
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'geolocation=(self), camera=(self), microphone=()',
      'content-security-policy': CSP_HEADER,
      ...(c.req.header('x-forwarded-proto') === 'https'
        ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' }
        : {}),
    };

    if (c.req.method === 'HEAD') {
      await fh.close().catch(() => {});
      return new Response(null, {
        status: 200,
        headers: { ...baseHeaders, 'content-length': String(totalSize) },
      });
    }

    const rangeHeader = c.req.header('range');
    let start = 0;
    let end = totalSize - 1;
    let status = 200;

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!m || (m[1] === '' && m[2] === '')) {
        await fh.close().catch(() => {});
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
        });
      }
      if (m[1] === '') {
        const suffix = Number(m[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) {
          await fh.close().catch(() => {});
          return new Response(null, {
            status: 416,
            headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
          });
        }
        start = Math.max(0, totalSize - suffix);
      } else {
        start = Number(m[1]);
        end = m[2] === '' ? totalSize - 1 : Math.min(totalSize - 1, Number(m[2]));
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= totalSize || start > end) {
        await fh.close().catch(() => {});
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
        });
      }
      status = 206;
    }

    const chunkLen = end - start + 1;
    const headers: Record<string, string> = {
      ...baseHeaders,
      'content-length': String(chunkLen),
      ...(status === 206 ? { 'content-range': `bytes ${start}-${end}/${totalSize}` } : {}),
    };
    const nodeStream = fh.createReadStream({ start, end, autoClose: true });
    nodeStream.on('error', () => {
      void fh?.close().catch(() => {});
    });
    const stream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(stream, { status, headers });
  });

  if (fs.existsSync(WEB_DIST)) {
    const root = path.relative(process.cwd(), WEB_DIST);
    // 仅对带 Vite 内容哈希的构建产物启用一年 immutable 强缓存；无哈希公共资源禁用强缓存；缺失资源直接返回 404
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.status === 200) {
        c.header(
          'cache-control',
          HASHED_ASSET_RE.test(c.req.path) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      }
    });
    app.use('/assets/*', compress());
    app.use('/assets/*', serveStatic({ root }));
    app.all('/assets/*', (c) => {
      c.header('cache-control', 'no-store');
      return c.text('Not Found', 404);
    });
    // HTML 入口与 PWA manifest 禁用强缓存，确保 WebView / 浏览器在每次发布后立刻热更新到最新构建并识别正确 MIME
    app.use('/*', async (c, next) => {
      await next();
      if (c.res.status === 200) {
        if (c.req.path === '/manifest.webmanifest') {
          c.header('content-type', 'application/manifest+json; charset=utf-8');
          c.header('cache-control', 'no-cache');
        } else if (!c.res.headers.get('cache-control')) {
          const ct = c.res.headers.get('content-type') || '';
          if (ct.includes('text/html')) {
            c.header('cache-control', 'no-cache');
          }
        }
      }
    });
    app.use('/*', serveStatic({ root }));
    app.get('*', serveStatic({ root, path: 'index.html' }));
  }

  return app;
}

function sweepExpiredBackups(t: number, explicitBackupDir?: string): void {
  const envBackupDir = process.env.BACKUP_DIR?.trim();
  const backupDir = explicitBackupDir
    ? path.resolve(explicitBackupDir)
    : envBackupDir
      ? path.resolve(envBackupDir)
      : process.env.SHUNLU_TEST_IN_MEMORY === '1'
        ? ''
        : DEFAULT_BACKUP_DIR;
  if (!backupDir) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(backupDir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    console.error('[maintenance] failed to read backup directory:', backupDir, err);
    return;
  }
  const cutoff = t - BACKUP_RETENTION_MS;
  for (const entry of entries) {
    if (!entry.isFile() || !BACKUP_FILE_RE.test(entry.name)) continue;
    const full = path.join(backupDir, entry.name);
    try {
      const st = fs.statSync(full);
      if (st.mtimeMs <= cutoff) {
        fs.rmSync(full, { force: true });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[maintenance] failed to purge expired backup:', full, err);
      }
    }
  }
}

/** 定时清理过期草稿、满 7 天已删除记录及照片、满 30 天离线备份、过期会话、限流桶、地理缓存与超期无活跃记录的僵尸游客 */
export function runMaintenanceCleanup(nowMs = now(), opts?: { backupDir?: string }): void {
  const t = nowMs;
  const filesToDelete: string[] = [];
  const purgeDb = db.transaction(() => {
    const old = db.prepare('SELECT id, photo FROM drafts WHERE created_at < ?').all(t - 86400_000) as { id: string; photo: string }[];
    if (old.length > 0) {
      for (const d of old) if (d.photo && !d.photo.includes('..')) filesToDelete.push(d.photo);
      db.prepare('DELETE FROM drafts WHERE created_at < ?').run(t - 86400_000);
    }
    // 彻底清理删除已满 7 天的记录及其关联照片文件（含主图、回执图及全部时间线附图）
    const expiredDeleted = db
      .prepare('SELECT id, photo, report_receipt_photo FROM issues WHERE hidden = 1 AND deleted_at IS NOT NULL AND deleted_at <= ?')
      .all(t - 7 * 86400_000) as { id: string; photo: string; report_receipt_photo: string }[];
    const getUpPhotos = db.prepare("SELECT photo FROM updates WHERE issue_id = ? AND photo IS NOT NULL AND photo <> ''");
    const delIssue = db.prepare('DELETE FROM issues WHERE id = ?');
    for (const iss of expiredDeleted) {
      const upPhotos = getUpPhotos.all(iss.id) as { photo: string }[];
      delIssue.run(iss.id);
      for (const rel of [iss.photo, iss.report_receipt_photo, ...upPhotos.map((u) => u.photo)]) {
        if (rel && !rel.includes('..')) filesToDelete.push(rel);
      }
    }
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t);
    db.prepare('DELETE FROM report_cache WHERE created_at < ?').run(t - 86400_000);
    db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(t);
    db.prepare(
      `DELETE FROM users
       WHERE is_guest = 1 AND created_at < ?
         AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM issues ih WHERE ih.handler_user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM issues ip WHERE ip.pass_user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM issues iv WHERE iv.user_verified_user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM issues ir WHERE ir.report_submitted_user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM confirmations c WHERE c.user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM updates up WHERE up.user_id = users.id)`,
    ).run(t - 7 * 86400_000);
  });
  purgeDb();
  const uploadRootPrefix = `${path.resolve(UPLOAD_DIR)}${path.sep}`;
  for (const rel of filesToDelete) {
    if (!rel || rel.includes('..') || rel.includes('\0')) continue;
    const full = path.resolve(UPLOAD_DIR, rel);
    if (!full.startsWith(uploadRootPrefix)) continue;
    try {
      fs.rmSync(full, { force: true });
    } catch (err) {
      console.error('[maintenance] failed to remove upload file:', rel, err);
    }
  }
  sweepExpiredBackups(t, opts?.backupDir);
  pruneRateLimitBuckets(t);
  pruneGeoCaches(t);
}
