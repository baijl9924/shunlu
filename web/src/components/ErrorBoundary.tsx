import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOAD_GUARD_KEY = 'shunlu.chunkReloadAt';
const RELOAD_COOLDOWN_MS = 30_000;

export function isChunkLoadError(err: unknown): boolean {
  const name = String((err as Error)?.name || '');
  const msg = String((err as Error)?.message || err || '');
  return (
    name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\d\w-]+ failed/i.test(
      msg,
    )
  );
}

/** 遇到发版后旧哈希 chunk 失效时，自动刷新一次（30 秒内最多一次，避免死循环） */
export function tryAutoReloadOnChunkError(): boolean {
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
    if (last && now - last < RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

type Props = { children: ReactNode; homePath?: string };
type State = { error: Error | null; isChunk: boolean };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, isChunk: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, isChunk: isChunkLoadError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
    if (isChunkLoadError(error)) {
      tryAutoReloadOnChunkError();
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { isChunk } = this.state;
    const home = this.props.homePath || '/';
    return (
      <div
        role="alert"
        className="safe-top flex min-h-[60vh] flex-col items-center justify-center bg-surface px-6 text-center [--st-pad:2rem]"
        style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: '#f6f7f9', textAlign: 'center' }}
      >
        <div
          className="w-full max-w-sm rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm"
          style={{ width: '100%', maxWidth: 384, background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 24, padding: 24 }}
        >
          <h1 className="text-xl font-bold text-slate-900" style={{ fontSize: 18, fontWeight: 700, color: '#0f172a', margin: 0 }}>
            {isChunk ? '页面已更新，需要刷新' : '页面加载遇到了一点小问题'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600" style={{ marginTop: 8, fontSize: 14, lineHeight: 1.6, color: '#475569' }}>
            {isChunk
              ? '顺路刚刚发布了新版本，当前页面缓存的旧资源已失效。点击下方按钮即可载入最新版本。'
              : '刚才的操作意外中断了，刷新页面或回到首页即可恢复正常使用。'}
          </p>
          <div className="mt-5 flex flex-col gap-2.5" style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 w-full rounded-xl bg-brand py-2.5 text-base font-semibold text-white active:bg-brand-dark"
              style={{ minHeight: 44, width: '100%', borderRadius: 12, border: 'none', background: '#0e5fd8', color: '#ffffff', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              立即刷新
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null, isChunk: false });
                window.location.assign(home);
              }}
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-white py-2.5 text-base font-semibold text-slate-700 active:bg-slate-50"
              style={{ minHeight: 44, width: '100%', borderRadius: 12, border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              返回首页
            </button>
          </div>
        </div>
      </div>
    );
  }
}
