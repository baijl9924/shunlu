import { Building2, ChevronDown, ChevronLeft, ChevronRight, Globe, MapPin, UserCheck, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { appHomePath } from '../App';
import CityPickerModal from '../components/report/CityPickerModal';
import { api } from '../lib/api';
import { useApp } from '../lib/store';

type Data = {
  users: { id: string; nickname: string; points: number; issues: number; handled?: number }[];
  cities: { city: string; issues: number; fixed: number; users: number }[];
};

export default function Rank() {
  const nav = useNavigate();
  const { loggedIn, isGuest, openAuth, userGeo, refreshGeo } = useApp();
  const [tab, setTab] = useState<'users' | 'cities'>('users');
  const [city, setCity] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  // data 记录其对应的请求城市：切城市后旧城市的排行绝不能在新城市标签下展示
  const [data, setData] = useState<(Data & { forCity: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [guestPoints, setGuestPoints] = useState<number | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    api<Data>(`/api/leaderboard${city ? `?city=${encodeURIComponent(city)}` : ''}`, { signal: ctrl.signal })
      .then((d) => {
        if (!ctrl.signal.aborted) setData({ ...d, forCity: city });
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [city, isGuest, retry]);

  useEffect(() => {
    if (loggedIn && isGuest) {
      const ctrl = new AbortController();
      api<{ stats: { points: number } }>('/api/me', { signal: ctrl.signal })
        .then((m) => {
          if (!ctrl.signal.aborted) setGuestPoints(m.stats.points);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setGuestPoints(0);
        });
      return () => ctrl.abort();
    } else {
      setGuestPoints(null);
    }
  }, [loggedIn, isGuest]);

  const pickerCities = (data?.cities || []).map((c) => ({ city: c.city, issues: c.issues }));
  // 仅当数据确属当前所选城市时才渲染体检官榜；城市榜为全局数据，沿用最近一次成功结果
  const current = data && data.forCity === city ? data : null;
  const showError = !!error && !current && (tab === 'users' || !data);

  return (
    <div className="min-h-full bg-surface pb-10">
      <header className="safe-top sticky top-0 z-10 border-b border-slate-200 bg-white/98 px-3 pb-3 backdrop-blur-sm [--st-pad:0.5rem]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(appHomePath()))}
            className="grid h-11 w-11 place-items-center rounded-full text-ink active:bg-slate-100"
            aria-label="返回"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <h1 className="text-[18px] font-bold tracking-tight text-ink">排行榜</h1>
          {tab === 'users' && (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="ml-auto inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-surface px-3 text-[12.5px] font-semibold text-ink active:bg-slate-100"
            >
              {city ? <MapPin className="h-3.5 w-3.5 text-brand" /> : <Globe className="h-3.5 w-3.5 text-brand" />}
              <span className="max-w-[96px] truncate">{city || '全国排行'}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            </button>
          )}
        </div>

        <div className="relative mx-1 mt-2 grid grid-cols-2 rounded-xl bg-slate-100 p-1" role="tablist">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
            style={{ transform: tab === 'users' ? 'translateX(0%)' : 'translateX(100%)' }}
          />
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'users'}
            onClick={() => setTab('users')}
            className={`relative z-10 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-[14px] font-semibold transition-colors ${
              tab === 'users' ? 'text-brand' : 'text-slate-600'
            }`}
          >
            <Users className="h-4 w-4" />
            体检官
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cities'}
            onClick={() => setTab('cities')}
            className={`relative z-10 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-[14px] font-semibold transition-colors ${
              tab === 'cities' ? 'text-brand' : 'text-slate-600'
            }`}
          >
            <Building2 className="h-4 w-4" />
            城市
          </button>
        </div>
      </header>

      <div className="space-y-3 p-4">
        {tab === 'users' && loggedIn && isGuest && (
          <div className="flex items-center gap-3 rounded-2xl border border-brand/25 bg-white px-4 py-3">
            <UserCheck className="h-5 w-5 shrink-0 text-brand" />
            <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-slate-700">
              <p className="font-semibold text-ink">访客暂不计入体检官排行榜</p>
              <p className="tabular-nums">当前已累计 {guestPoints ?? 0} 分，设个昵称即可入榜并永久保存勋章。</p>
            </div>
            <button
              type="button"
              onClick={() => openAuth('upgrade')}
              className="min-h-10 shrink-0 rounded-xl bg-brand px-3.5 text-[12.5px] font-semibold text-white active:bg-brand-dark"
            >
              去入榜
            </button>
          </div>
        )}

        {loading && !current && (tab === 'users' || !data) ? (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100" aria-busy="true" aria-label="正在加载排行榜">
            {[0, 1, 2, 3, 4].map((n) => (
              <div key={n} className="flex items-center gap-3 px-4 py-3.5">
                <div className="h-7 w-7 rounded-full bg-slate-100" />
                <div className="h-4 w-28 rounded bg-slate-100" />
                <div className="ml-auto h-4 w-16 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : showError ? (
          <div role="alert" className="rounded-2xl border border-slate-200 bg-white px-4 py-14 text-center">
            <p className="text-[14px] text-rose-700">{error}</p>
            <button
              type="button"
              onClick={() => setRetry((n) => n + 1)}
              className="mt-4 min-h-11 rounded-xl bg-brand px-5 text-[14px] font-semibold text-white active:bg-brand-dark"
            >
              重新加载
            </button>
          </div>
        ) : tab === 'users' ? (
          current && current.users.length > 0 ? (
            <ol className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white tabular-nums">
              {current.users.map((u, i) => (
                <li key={u.id} className="flex items-center gap-3 px-4 py-3.5">
                  <RankNum idx={i} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-ink">{u.nickname}</p>
                    <p className="mt-0.5 text-[12px] text-slate-600">
                      {u.issues > 0 && (u.handled ?? 0) > 0
                        ? `${u.issues} 处标记 · ${u.handled} 处处理`
                        : (u.handled ?? 0) > 0
                          ? `${u.handled} 处处理`
                          : `${u.issues} 处标记`}
                    </p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-right text-[15px] font-bold text-brand">{u.points} 分</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="rounded-2xl border border-slate-200 bg-white py-14 text-center text-[14px] text-slate-600">
              还没有人上榜，去随手拍下第一条吧
            </p>
          )
        ) : data && data.cities.length > 0 ? (
          <ol className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white tabular-nums">
            {data.cities.map((c, i) => (
              <li key={c.city}>
                <Link
                  to={`/report?city=${encodeURIComponent(c.city)}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 active:bg-slate-50"
                >
                  <RankNum idx={i} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-ink">{c.city}</p>
                    <p className="mt-0.5 text-[12px] text-slate-600">
                      {c.issues} 处问题 · {c.fixed} 处已整改 · {c.users} 人参与
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-2xl border border-slate-200 bg-white py-14 text-center text-[14px] text-slate-600">暂无城市数据</p>
        )}
      </div>

      {pickerOpen && (
        <CityPickerModal
          title="按城市筛选排行"
          allLabel="全国排行"
          activeCity={city}
          userCity={userGeo?.city}
          dataCities={pickerCities}
          onLocateCity={async () => (await refreshGeo(false))?.city || null}
          onSelect={(next) => {
            setCity(next);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function RankNum({ idx }: { idx: number }) {
  const cls =
    idx === 0
      ? 'bg-amber-100 text-amber-900'
      : idx === 1
        ? 'bg-slate-200 text-slate-800'
        : idx === 2
          ? 'bg-orange-100 text-orange-900'
          : 'bg-slate-100 text-slate-700';
  return <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums ${cls}`}>{idx + 1}</span>;
}
