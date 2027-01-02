import './env.js';
import { serve } from '@hono/node-server';
import { AI_MOCK } from './ai.js';
import { createApp, runMaintenanceCleanup } from './app.js';
import { db } from './db.js';
import { ADMIN_PASSWORD_VALID } from './lib/session.js';

const app = createApp();

function safeCleanup() {
  try {
    runMaintenanceCleanup();
  } catch (err) {
    console.error('[maintenance] cleanup failed:', err);
  }
}

// 启动后 15 秒执行一次轻维护，避免频繁发布导致小时级定时器长期无法触发
const bootCleanupTimer = setTimeout(safeCleanup, 15_000);
bootCleanupTimer.unref();

const cleanupTimer = setInterval(safeCleanup, 3600_000);
cleanupTimer.unref();

const port = Number(process.env.PORT || 8787);
const hostname = process.env.HOST?.trim() || '127.0.0.1';
const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(
    `顺路服务已启动：http://${hostname}:${port}  AI ${AI_MOCK ? '模拟模式' : '已接入多模态识别服务'}  地图 ${process.env.TMAP_KEY ? '已配置' : '未配置 Key'}`,
  );
  if (!ADMIN_PASSWORD_VALID) {
    console.warn('[security] 警告：未配置安全的 ADMIN_PASSWORD（或仍为默认值 change-me），/api/admin/login 已禁用。');
  }
});

server.on('error', (err) => {
  console.error('[server] listener error:', err);
  try {
    db.close();
  } catch {
    /* ignore */
  }
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] 收到 ${signal}，正在优雅停机…`);
  clearTimeout(bootCleanupTimer);
  clearInterval(cleanupTimer);
  const forceTimer = setTimeout(() => {
    try {
      if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    } catch {
      /* ignore */
    }
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(1);
  }, 10_000);
  forceTimer.unref();
  try {
    server.close(() => {
      clearTimeout(forceTimer);
      try {
        db.close();
      } catch (err) {
        console.error('[server] close db failed:', err);
      }
      process.exit(exitCode);
    });
    // 主动关闭空闲 HTTP keep-alive 连接，防止 Caddy/Nginx 连接池拖慢优雅停机
    if ('closeIdleConnections' in server && typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
  } catch {
    clearTimeout(forceTimer);
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(exitCode || 1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err);
  shutdown('uncaughtException', 1);
});
