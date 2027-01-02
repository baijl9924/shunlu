import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, getToken, onUnauthorized, setToken, type Config } from './api';
import { locate } from './geo';

type Profile = { name: string; phone: string };
export type UserGeo = { lat: number; lng: number; city: string; district: string; address: string; fetchedAt?: number };
export type AuthModalMode = 'login' | 'register' | 'upgrade' | null;

type AppState = {
  config: Config | null;
  nickname: string;
  role: 'user' | 'admin';
  verifiedRole: string;
  verifiedOrg: string;
  hasPassword: boolean;
  isGuest: boolean;
  loggedIn: boolean;
  largeText: boolean;
  setLargeText: (on: boolean) => void;
  authModal: AuthModalMode;
  openAuth: (mode?: Exclude<AuthModalMode, null>) => void;
  closeAuth: () => void;
  register: (nickname: string, password: string, signal?: AbortSignal) => Promise<void>;
  login: (nickname: string, password: string, signal?: AbortSignal) => Promise<void>;
  enterAsGuest: (signal?: AbortSignal) => Promise<boolean>;
  ensureSession: () => Promise<boolean>;
  upgradeGuest: (nickname: string, password: string, signal?: AbortSignal) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: (opts: { password?: string; mode: 'anonymize' | 'delete_all' }) => Promise<void>;
  setNickname: (n: string) => void;
  markHasPassword: () => void;
  profile: Profile;
  saveProfile: (p: Profile) => void;
  userGeo: UserGeo | null;
  refreshGeo: (silent?: boolean) => Promise<UserGeo | null>;
  getFreshGeo: () => Promise<UserGeo | null>;
  toast: (msg: string) => void;
};

const Ctx = createContext<AppState>(null as unknown as AppState);
export const useApp = () => useContext(Ctx);

const PROFILE_KEY = 'shunlu.profile';
const GEO_KEY = 'shunlu.geo';
const GUEST_KEY = 'shunlu.isGuest';
const LARGE_TEXT_KEY = 'shunlu.largeText';

// 管理员令牌由 api() 自动附带在每个请求上。用户登出或会话失效时必须一并清除，
// 否则共用设备上下一位使用者会静默继承管理员权限（Admin 页也会直接以已登录状态打开）。
function clearAdminToken() {
  sessionStorage.removeItem('shunlu.admin');
}

// 独立 Toast 订阅器：弹出/隐藏轻提示不再触发整个 AppProvider 子树重渲染
type ToastListener = (msg: string) => void;
const toastListeners = new Set<ToastListener>();
let toastTimer = 0;

function emitToast(msg: string) {
  for (const fn of toastListeners) fn(msg);
  window.clearTimeout(toastTimer);
  const duration = msg.length > 22 ? 4200 : 2800;
  toastTimer = window.setTimeout(() => {
    for (const fn of toastListeners) fn('');
  }, duration);
}

function ToastHost() {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    toastListeners.add(setMsg);
    return () => {
      toastListeners.delete(setMsg);
    };
  }, []);
  function dismiss() {
    window.clearTimeout(toastTimer);
    for (const fn of toastListeners) fn('');
  }
  return (
    <div
      role="status"
      aria-live="polite"
      onClick={msg ? dismiss : undefined}
      style={{ top: 'calc(var(--sat, 0px) + 4rem)' }}
      className={`fixed left-1/2 z-[1100] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 break-words rounded-xl bg-ink/95 px-4 py-2.5 text-center text-sm font-medium leading-snug text-white shadow-lg transition-opacity ${msg ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
    >
      {msg}
    </div>
  );
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [nickname, setNicknameState] = useState(() => localStorage.getItem('shunlu.nickname') || '');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [verifiedRole, setVerifiedRole] = useState('');
  const [verifiedOrg, setVerifiedOrg] = useState('');
  const [hasPassword, setHasPassword] = useState(true);
  const [isGuest, setIsGuest] = useState(() => !!getToken() && localStorage.getItem(GUEST_KEY) === '1');
  const [loggedIn, setLoggedIn] = useState(() => !!getToken());
  const [largeText, setLargeTextState] = useState(() => localStorage.getItem(LARGE_TEXT_KEY) === '1');
  const [authModal, setAuthModal] = useState<AuthModalMode>(null);

  const setLargeText = useCallback((on: boolean) => {
    setLargeTextState(on);
    try {
      localStorage.setItem(LARGE_TEXT_KEY, on ? '1' : '0');
    } catch {}
    document.documentElement.classList.toggle('large-text', on);
  }, []);

  useEffect(() => {
    const isMarketingSite = !!(window as unknown as { __SHUNLU_SITE__?: boolean }).__SHUNLU_SITE__;
    if (!isMarketingSite) {
      document.documentElement.classList.toggle('large-text', largeText);
    }
  }, [largeText]);
  const guestPromiseRef = useRef<Promise<boolean> | null>(null);
  const geoPromiseRef = useRef<Promise<UserGeo | null> | null>(null);
  const [profile, setProfile] = useState<Profile>(() => {
    try {
      return JSON.parse(localStorage.getItem(PROFILE_KEY) || '') as Profile;
    } catch {
      return { name: '', phone: '' };
    }
  });
  const [userGeo, setUserGeo] = useState<UserGeo | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(GEO_KEY) || '') as UserGeo;
    } catch {
      return null;
    }
  });
  const userGeoRef = useRef<UserGeo | null>(userGeo);
  userGeoRef.current = userGeo;

  const toast = useCallback((msg: string) => {
    emitToast(msg);
  }, []);

  // 任意已登录接口返回 HTTP 401 时立即同步清除前端登录态，防止 APK WebView 长期停留在失效会话中
  useEffect(() => {
    return onUnauthorized(() => {
      setNicknameState('');
      setRole('user');
      setVerifiedRole('');
      setVerifiedOrg('');
      setHasPassword(true);
      setIsGuest(false);
      setLoggedIn(false);
    });
  }, []);

  const refreshGeo = useCallback(
    async (silent = false) => {
      if (geoPromiseRef.current) return geoPromiseRef.current;
      const run = (async () => {
        try {
          const p = await locate();
          const g = await api<{ address: string; city: string; district: string }>(`/api/geocode?lat=${p.lat}&lng=${p.lng}`).catch(() => ({
            address: '',
            city: '',
            district: '',
          }));
          const next: UserGeo = {
            lat: p.lat,
            lng: p.lng,
            city: g.city || '',
            district: g.district || '',
            address: g.address || '',
            fetchedAt: Date.now(),
          };
          userGeoRef.current = next;
          setUserGeo(next);
          sessionStorage.setItem(GEO_KEY, JSON.stringify(next));
          sessionStorage.setItem('shunlu.center', JSON.stringify({ lat: p.lat, lng: p.lng }));
          return next;
        } catch (e) {
          if (!silent) toast((e as Error).message);
          return null;
        } finally {
          geoPromiseRef.current = null;
        }
      })();
      geoPromiseRef.current = run;
      return run;
    },
    [toast],
  );

  const GEO_FRESH_TTL_MS = 5 * 60_000;
  const GEO_FALLBACK_MAX_MS = 15 * 60_000;
  const getFreshGeo = useCallback(async (): Promise<UserGeo | null> => {
    const nowTs = Date.now();
    const current = userGeoRef.current;
    if (current?.fetchedAt && nowTs - current.fetchedAt < GEO_FRESH_TTL_MS) {
      return current;
    }
    // 须长于 locate() 的 3.5s 高精度 GPS + 4s 基站/Wi-Fi 兜底 + 逆地理编码耗时，避免中途截断兜底定位
    const fresh = await Promise.race<UserGeo | null>([
      refreshGeo(true),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 9000)),
    ]);
    if (fresh) return fresh;
    // 超过 15 分钟的历史缓存定位不再用于「附近现场确认」判定，防止离开现场数小时后误标现场距离
    const latest = userGeoRef.current;
    if (latest?.fetchedAt && Date.now() - latest.fetchedAt < GEO_FALLBACK_MAX_MS) {
      return latest;
    }
    return null;
  }, [refreshGeo]);

  useEffect(() => {
    api<Config>('/api/config').then(setConfig).catch(() => setConfig({ tmapKey: '', aiMock: true, categories: [] }));
    if (getToken()) {
      api('/api/me')
        .then((me) => {
          setNicknameState(me.nickname);
          setRole(me.role || 'user');
          setVerifiedRole(me.verifiedRole || '');
          setVerifiedOrg(me.verifiedOrg || '');
          setHasPassword(!!me.hasPassword);
          setIsGuest(!!me.isGuest);
          localStorage.setItem('shunlu.nickname', me.nickname);
          localStorage.setItem(GUEST_KEY, me.isGuest ? '1' : '0');
        })
        .catch((e: Error) => {
          if (e.message === '未登录' || e.message.includes('401')) {
            setToken('');
            clearAdminToken();
            localStorage.removeItem('shunlu.nickname');
            localStorage.removeItem(GUEST_KEY);
            setIsGuest(false);
            setLoggedIn(false);
          }
        });
    }
    const isMarketingSite = !!(window as unknown as { __SHUNLU_SITE__?: boolean }).__SHUNLU_SITE__;
    if (!isMarketingSite && !sessionStorage.getItem(GEO_KEY)) refreshGeo(true);
  }, [refreshGeo]);

  const register = useCallback(async (name: string, password: string, signal?: AbortSignal) => {
    const u = await api<{ token: string; nickname: string; role: 'user' | 'admin' }>('/api/auth/register', {
      method: 'POST',
      json: { nickname: name, password },
      signal,
    });
    clearAdminToken();
    setToken(u.token);
    localStorage.setItem('shunlu.nickname', u.nickname);
    localStorage.setItem(GUEST_KEY, '0');
    setNicknameState(u.nickname);
    setRole(u.role || 'user');
    setVerifiedRole('');
    setVerifiedOrg('');
    setHasPassword(true);
    setIsGuest(false);
    setLoggedIn(true);
    setAuthModal(null);
  }, []);

  const login = useCallback(async (name: string, password: string, signal?: AbortSignal) => {
    const u = await api<{ token: string; nickname: string; role: 'user' | 'admin'; verifiedRole?: string; verifiedOrg?: string }>('/api/auth/login', {
      method: 'POST',
      json: { nickname: name, password },
      signal,
    });
    clearAdminToken();
    setToken(u.token);
    localStorage.setItem('shunlu.nickname', u.nickname);
    localStorage.setItem(GUEST_KEY, '0');
    setNicknameState(u.nickname);
    setRole(u.role || 'user');
    setVerifiedRole(u.verifiedRole || '');
    setVerifiedOrg(u.verifiedOrg || '');
    setHasPassword(true);
    setIsGuest(false);
    setLoggedIn(true);
    setAuthModal(null);
  }, []);

  const enterAsGuest = useCallback(async (signal?: AbortSignal) => {
    if (getToken()) return true;
    // 已有共享的游客会话请求时不能被单个调用方取消；仅新建请求接受 signal。
    if (guestPromiseRef.current) return guestPromiseRef.current;
    const p = (async () => {
      try {
        const u = await api<{
          token: string;
          nickname: string;
          role: 'user' | 'admin';
          isGuest: boolean;
          verifiedRole?: string;
          verifiedOrg?: string;
        }>('/api/auth/guest', {
          method: 'POST',
          signal,
        });
        clearAdminToken();
        setToken(u.token);
        localStorage.setItem('shunlu.nickname', u.nickname);
        localStorage.setItem(GUEST_KEY, u.isGuest ? '1' : '0');
        setNicknameState(u.nickname);
        setRole(u.role || 'user');
        setVerifiedRole(u.verifiedRole || '');
        setVerifiedOrg(u.verifiedOrg || '');
        setHasPassword(!u.isGuest);
        setIsGuest(!!u.isGuest);
        setLoggedIn(true);
        setAuthModal(null);
        return true;
      } catch (e) {
        if (!signal?.aborted) toast((e as Error).message);
        return false;
      } finally {
        guestPromiseRef.current = null;
      }
    })();
    guestPromiseRef.current = p;
    return p;
  }, [toast]);

  const ensureSession = useCallback(async () => {
    if (getToken()) return true;
    const ok = await enterAsGuest();
    if (ok) toast('已为你开启免注册游客体验');
    return ok;
  }, [enterAsGuest, toast]);

  const upgradeGuest = useCallback(async (name: string, password: string, signal?: AbortSignal) => {
    const u = await api<{ token?: string; nickname: string; role: 'user' | 'admin' }>('/api/auth/upgrade', {
      method: 'POST',
      json: { nickname: name, password },
      signal,
    });
    if (u.token) setToken(u.token);
    localStorage.setItem('shunlu.nickname', u.nickname);
    localStorage.setItem(GUEST_KEY, '0');
    setNicknameState(u.nickname);
    setRole(u.role || 'user');
    setHasPassword(true);
    setIsGuest(false);
    setAuthModal(null);
  }, []);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setToken('');
    clearAdminToken();
    localStorage.removeItem('shunlu.nickname');
    localStorage.removeItem(GUEST_KEY);
    setNicknameState('');
    setRole('user');
    setVerifiedRole('');
    setVerifiedOrg('');
    setIsGuest(false);
    setLoggedIn(false);
  }, []);

  const deleteAccount = useCallback(async (opts: { password?: string; mode: 'anonymize' | 'delete_all' }) => {
    await api('/api/me/delete', { method: 'POST', json: opts });
    setToken('');
    clearAdminToken();
    localStorage.removeItem('shunlu.nickname');
    localStorage.removeItem(GUEST_KEY);
    setNicknameState('');
    setRole('user');
    setVerifiedRole('');
    setVerifiedOrg('');
    setIsGuest(false);
    setLoggedIn(false);
  }, []);

  const openAuth = useCallback((m: Exclude<AuthModalMode, null> = 'login') => setAuthModal(m), []);
  const closeAuth = useCallback(() => setAuthModal(null), []);
  const setNickname = useCallback((n: string) => {
    setNicknameState(n);
    localStorage.setItem('shunlu.nickname', n);
  }, []);
  const markHasPassword = useCallback(() => setHasPassword(true), []);

  const saveProfile = useCallback((p: Profile) => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    setProfile(p);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      config,
      nickname,
      role,
      verifiedRole,
      verifiedOrg,
      hasPassword,
      isGuest,
      loggedIn,
      largeText,
      setLargeText,
      authModal,
      openAuth,
      closeAuth,
      register,
      login,
      enterAsGuest,
      ensureSession,
      upgradeGuest,
      logout,
      deleteAccount,
      setNickname,
      markHasPassword,
      profile,
      saveProfile,
      userGeo,
      refreshGeo,
      getFreshGeo,
      toast,
    }),
    [
      config,
      nickname,
      role,
      verifiedRole,
      verifiedOrg,
      hasPassword,
      isGuest,
      loggedIn,
      largeText,
      setLargeText,
      authModal,
      openAuth,
      closeAuth,
      register,
      login,
      enterAsGuest,
      ensureSession,
      upgradeGuest,
      logout,
      deleteAccount,
      setNickname,
      markHasPassword,
      profile,
      saveProfile,
      userGeo,
      refreshGeo,
      getFreshGeo,
      toast,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <ToastHost />
    </Ctx.Provider>
  );
}
