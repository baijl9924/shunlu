import { Capacitor } from '@capacitor/core';
import { BadgeCheck, BarChart3, Camera, ChevronDown, ChevronRight, Copy, FileText, Flag, Globe, ImageDown, Lightbulb, MapPin, Printer, RotateCcw, Trophy } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CategoryIcon from '../components/CategoryIcon';
import { StatusBadge } from '../components/IssueCard';
import CityPickerModal from '../components/report/CityPickerModal';
import HealthCard, { parseSummary, ratePercent, type ReportTotals } from '../components/report/HealthCard';
import SpeakButton from '../components/SpeakButton';
import { api, assetUrl, isWalkthroughCurrentlyValid, type Issue } from '../lib/api';
import { useApp } from '../lib/store';

const ReportPoster = lazy(() => import('../components/ReportPoster'));

type ReportData = {
  scope: string;
  total: ReportTotals;
  closedLoop?: {
    userVerified: number;
    awaitingVerify: number;
    withTicket: number;
    overdue: number;
  };
  byCategory: { category: string; n: number }[];
  districtOptions: { district: string; n: number }[];
  byDistrict: { city: string; district: string; n: number; fixed: number }[];
  top: Issue[];
  summary: string;
  generatedAt: number;
};

function formatReportTime(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Report() {
  const { userGeo, refreshGeo, toast } = useApp();
  const isNative = Capacitor.isNativePlatform();
  const [params, setParams] = useSearchParams();
  const explicitAll = params.get('scope') === 'all';
  const paramCity = params.get('city') || '';
  const district = params.get('district') || '';

  const activeCity = explicitAll ? '' : paramCity || userGeo?.city || '';

  const [data, setData] = useState<ReportData | null>(null);
  const [dataCities, setDataCities] = useState<{ city: string; issues: number }[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [error, setError] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    api<{ city: string; count: number }[]>('/api/issues/cities')
      .then((rows) => setDataCities(rows.map(({ city, count }) => ({ city, issues: count }))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setData(null);
    setPosterOpen(false);
    setError('');
    const q = new URLSearchParams();
    if (activeCity) q.set('city', activeCity);
    if (district) q.set('district', district);
    api<ReportData>(`/api/report?${q}`, { signal: ctrl.signal })
      .then((result) => {
        if (!ctrl.signal.aborted) setData(result);
      })
      .catch((e) => !ctrl.signal.aborted && setError(e.message));
    return () => ctrl.abort();
  }, [activeCity, district, reloadSeq]);

  function selectCity(nextCity: string) {
    setPickerOpen(false);
    if (!nextCity) setParams({ scope: 'all' });
    else setParams({ city: nextCity });
  }

  const max = Math.max(1, ...(data?.byCategory.map((c) => c.n) || [1]));
  const parsed = useMemo(() => (data?.summary ? parseSummary(data.summary) : { overview: '', suggestions: [] }), [data?.summary]);
  const titleText = `${data?.scope || activeCity + district || '全国'}无障碍体检报告`;
  const shareParams = new URLSearchParams();
  if (activeCity) shareParams.set('city', activeCity);
  else shareParams.set('scope', 'all');
  if (district) shareParams.set('district', district);
  const reportUrl = `${location.origin}/report?${shareParams}`;

  async function copyReportLink() {
    const url = reportUrl;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand('copy');
      ta.remove();
      if (!copied) {
        toast('复制失败，请使用分享长图中的二维码');
        return;
      }
    }
    toast('已复制报告链接，粘贴到电脑或系统浏览器即可打印 PDF');
  }

  return (
    <div className="min-h-full bg-surface pb-11">
      <header className="no-print safe-top sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-[#e2e8f2] bg-white/98 px-4 pb-2 backdrop-blur-sm [--st-pad:0.5rem]">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="inline-flex min-h-11 min-w-0 items-center"
          >
            <span className="inline-flex h-[34px] max-w-[160px] items-center gap-1.5 rounded-full border border-[#d5deec] bg-white px-3 text-xs font-bold text-ink shadow-2xs transition active:bg-slate-50">
              {activeCity ? <MapPin className="h-3.5 w-3.5 shrink-0 text-brand" /> : <Globe className="h-3.5 w-3.5 shrink-0 text-brand" />}
              <span className="truncate">{activeCity || '全国汇总'}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
            </span>
          </button>

          {(activeCity || district) && (
            <button
              type="button"
              onClick={() => selectCity('')}
              className="min-h-10 shrink-0 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold text-muted hover:bg-slate-100"
            >
              看全国
            </button>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Link
            to="/rank"
            className="inline-flex min-h-11 items-center"
          >
            <span className="inline-flex h-[34px] items-center gap-1 whitespace-nowrap rounded-full border border-[#d5deec] bg-white px-3 text-xs font-semibold text-ink shadow-2xs hover:bg-slate-50">
              <Trophy className="h-3.5 w-3.5 text-brand" />
              排行
            </span>
          </Link>
          {data && data.total.n > 0 && (
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              className="inline-flex min-h-11 items-center"
            >
              <span className="btn-tactile-cobalt inline-flex h-[34px] items-center gap-1 whitespace-nowrap rounded-full px-3 text-xs font-bold">
                <ImageDown className="h-3.5 w-3.5" />
                长图
              </span>
            </button>
          )}
        </div>
      </header>

      {/* 钴蓝体检报告主卡（与「我的」通行证体系保持同源质感） */}
      <div className="px-4 pt-3.5">
        <section className="rounded-3xl bg-brand px-[18px] py-[18px] text-white shadow-[0_10px_24px_rgba(31,95,214,0.22)]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-brand-dark">
              城市无障碍体检报告
            </span>
            <span className="text-[11px] font-medium tabular-nums text-[#dce8fc]">
              {data ? formatReportTime(data.generatedAt) : '正在汇总…'}
            </span>
          </div>
          <h1 className="mt-2.5 text-[22px] font-bold leading-snug tracking-tight text-white">{titleText}</h1>
          <p className="mt-0.5 text-xs text-[#dce8fc]">基于市民实拍、12345 工单与实地走通数据汇总</p>

          {data && data.total.n > 0 && (
            <div className="mt-3.5 grid grid-cols-4 divide-x divide-white/15 rounded-[14px] bg-brand-dark py-3 text-center tabular-nums">
              <div className="px-1">
                <p className="text-xl font-bold leading-tight text-white">{data.total.n}</p>
                <p className="mt-0.5 text-[11px] text-[#dce8fc]">累计记录</p>
              </div>
              <div className="px-1">
                <p className="text-xl font-bold leading-tight text-white">{data.total.processing || 0}</p>
                <p className="mt-0.5 text-[11px] text-[#dce8fc]">处理中</p>
              </div>
              <div className="px-1">
                <p className="text-xl font-bold leading-tight text-white">{data.total.fixed || 0}</p>
                <p className="mt-0.5 text-[11px] text-[#dce8fc]">已整改</p>
              </div>
              <div className="px-1">
                <p className="text-xl font-bold leading-tight text-tactile">{data.closedLoop?.userVerified ?? 0}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-tactile">有人走通</p>
              </div>
            </div>
          )}
        </section>

        {activeCity && data && data.districtOptions.length > 0 && (
          <div className="no-print no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-0.5" role="group" aria-label="按区县筛选报告">
            <button
              type="button"
              aria-pressed={!district}
              onClick={() => setParams({ city: activeCity })}
              className={`min-h-8 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition ${
                !district ? 'border-brand bg-brand text-white' : 'border-[#e2e8f2] bg-white text-ink'
              }`}
            >
              全市
            </button>
            {data.districtOptions.map((d) => (
              <button
                type="button"
                key={d.district}
                aria-pressed={district === d.district}
                onClick={() => setParams({ city: activeCity, district: d.district })}
                className={`min-h-8 shrink-0 rounded-full border px-3 text-xs font-semibold tabular-nums transition ${
                  district === d.district ? 'border-brand bg-brand text-white' : 'border-[#e2e8f2] bg-white text-ink'
                }`}
              >
                {d.district} {d.n}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="m-4 rounded-2xl border border-rose-200 bg-white p-5 text-center">
          <p className="text-base font-semibold text-rose-700">{error}</p>
          <button
            type="button"
            onClick={() => setReloadSeq((n) => n + 1)}
            className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white active:bg-brand-dark"
          >
            <RotateCcw className="h-4 w-4" />
            重新加载
          </button>
        </div>
      )}
      {!data && !error && (
        <div className="space-y-3.5 p-4" aria-busy="true" aria-label="正在汇总体检数据">
          <div className="h-36 rounded-2xl bg-white p-4">
            <div className="h-5 w-32 rounded bg-slate-100" />
            <div className="mt-3 h-16 rounded-xl bg-slate-100" />
          </div>
          <div className="h-28 rounded-2xl bg-white p-4">
            <div className="h-5 w-24 rounded bg-slate-100" />
            <div className="mt-3 h-12 rounded-xl bg-slate-100" />
          </div>
        </div>
      )}

      {data && data.total.n === 0 && (
        <div className="m-4 rounded-2xl bg-white p-8 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-brand-soft text-brand">
            <MapPin className="h-7 w-7" />
          </div>
          <p className="mt-4 text-lg font-semibold text-ink">{activeCity ? `${activeCity}${district}暂时还没有记录` : '暂时还没有记录'}</p>
          <p className="mt-1 text-sm text-slate-600">拍下身边的第一处无障碍问题，即可点亮本城体检报告</p>
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Link to="/capture" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand px-5 text-base font-semibold text-white">
              <Camera className="h-4 w-4" />
              去拍下第一条
            </Link>
            {activeCity && (
              <button
                type="button"
                onClick={() => selectCity('')}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-5 text-base font-semibold text-slate-700"
              >
                <Globe className="h-4 w-4" />
                查看全国汇总
              </button>
            )}
          </div>
        </div>
      )}

      {data && data.total.n > 0 && (
        <div className="space-y-3.5 p-4">
          <HealthCard total={data.total} userVerified={data.closedLoop?.userVerified} />

          {/* 透明进度条：明确区分「看照片已清理」与「有人走过」 */}
          {data.closedLoop && (
            <section className="card-3a p-4" aria-label="修好的地方，有没有人走过">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
                  <BadgeCheck className="h-4 w-4 text-[#0b5d3b]" />
                  修好的地方，有没有人走过
                </h2>
                <Link to="/pilot" className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs font-bold text-brand hover:underline">
                  <Flag className="h-3.5 w-3.5" />
                  吉大试点
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="mt-3 grid grid-cols-4 divide-x divide-[#e2e8f2] rounded-[14px] bg-surface py-3 text-center tabular-nums">
                <div>
                  <p className="text-xl font-bold text-[#0b5d3b]">{data.closedLoop.userVerified}</p>
                  <p className="mt-0.5 text-[11px] font-semibold text-ink">有人走通</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-muted">{data.closedLoop.awaitingVerify}</p>
                  <p className="mt-0.5 text-[11px] text-muted">待走通</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-[#8f3d07]">{data.closedLoop.withTicket}</p>
                  <p className="mt-0.5 text-[11px] text-muted">登记工单</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-[#9b1c1c]">{data.closedLoop.overdue}</p>
                  <p className="mt-0.5 text-[11px] text-muted">超时未回</p>
                </div>
              </div>
            </section>
          )}

          <section className="card-3a p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
                <FileText className="h-4 w-4 text-brand" />
                现状摘要
              </h2>
              <SpeakButton
                label="听报告"
                text={`${titleText}。共记录 ${data.total.n} 处问题，已整改 ${data.total.fixed || 0} 处，其中有人走通 ${data.closedLoop?.userVerified || 0} 处。${data.summary}`}
              />
            </div>
            <p className="border-t border-slate-100 pt-3 text-base leading-relaxed text-slate-700">
              {parsed.overview || data.summary}
            </p>
          </section>

          {parsed.suggestions.length > 0 && (
            <section className="rounded-2xl bg-white p-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-base font-bold text-ink">
                <Lightbulb className="h-4 w-4 text-amber-700" />
                优先整改建议
              </h2>
              <ol className="divide-y divide-slate-100">
                {parsed.suggestions.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-3 py-3 first:pt-2 last:pb-0">
                    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md bg-brand-soft text-sm font-bold tabular-nums text-brand">
                      0{idx + 1}
                    </span>
                    <p className="text-base leading-relaxed text-slate-700">{item}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="card-3a p-4">
            <h2 className="mb-3 flex items-center gap-1.5 text-base font-bold text-ink">
              <BarChart3 className="h-4 w-4 text-brand" />
              问题类型分布
            </h2>
            <ul className="space-y-3">
              {data.byCategory.map((c) => (
                <li key={c.category} className="text-sm">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                      <CategoryIcon category={c.category} className="h-4 w-4 shrink-0 text-brand" />
                      <span className="truncate">{c.category}</span>
                    </span>
                    <span className="shrink-0 font-bold tabular-nums text-brand">{c.n} 处</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-brand-soft">
                    <span className="block h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${(c.n / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {data.byDistrict.length > 0 && (
            <section className="card-3a p-4">
              <h2 className="mb-2 text-base font-bold text-ink">各区县情况</h2>
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-[#e2e8f2] text-left text-xs text-muted">
                    <th scope="col" className="py-2 font-semibold">区县</th>
                    <th scope="col" className="py-2 font-semibold">问题数</th>
                    <th scope="col" className="py-2 font-semibold">已整改</th>
                    <th scope="col" className="py-2 text-right font-semibold">整改率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.byDistrict.map((d) => (
                    <tr key={JSON.stringify([d.city, d.district])}>
                      <td className="py-2.5">
                        {d.city ? (
                          <button
                            type="button"
                            className="inline-flex min-h-9 items-center gap-0.5 font-semibold text-brand hover:underline"
                            onClick={() => setParams({ city: d.city, district: d.district })}
                          >
                            <span>{activeCity ? d.district : `${d.city} · ${d.district}`}</span>
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          `城市未知 · ${d.district}`
                        )}
                      </td>
                      <td className="text-ink">{d.n}</td>
                      <td className="text-slate-700">{d.fixed}</td>
                      <td className="text-right font-semibold text-ink">{ratePercent(d.fixed, d.n)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="rounded-2xl bg-white p-4">
            <h2 className="mb-1 text-base font-bold text-ink">市民最关注的问题</h2>
            <ol className="divide-y divide-slate-100">
              {data.top.map((i) => (
                <li key={i.id}>
                  <Link to={`/issue/${i.id}`} className="flex items-center gap-3 py-3 transition active:bg-slate-50">
                    <img src={assetUrl(i.photo)} alt={i.title} width={56} height={56} className="h-14 w-14 shrink-0 rounded-xl bg-slate-100 object-cover" loading="lazy" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <StatusBadge status={i.status} verified={isWalkthroughCurrentlyValid(i)} />
                        <b className="truncate text-base font-semibold text-ink">{i.title}</b>
                      </span>
                      <span className="mt-1 block truncate text-sm text-slate-600">{i.address}</span>
                      <span className="mt-0.5 block text-sm tabular-nums text-slate-600">{i.confirmCount} 人确认遇到</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </Link>
                </li>
              ))}
            </ol>
          </section>

          <div className="no-print grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setPosterOpen(true)}
              className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-brand text-base font-semibold text-white transition active:scale-[0.98]"
            >
              <ImageDown className="h-4 w-4" />
              保存长图分享
            </button>
            {isNative ? (
              <button
                type="button"
                onClick={copyReportLink}
                className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-600 transition active:scale-[0.98]"
              >
                <Copy className="h-4 w-4" />
                复制报告链接
              </button>
            ) : (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-600 transition active:scale-[0.98]"
              >
                <Printer className="h-4 w-4" />
                打印本页
              </button>
            )}
          </div>

          <p className="px-1 text-center text-sm leading-relaxed text-slate-600">
            本报告基于市民通过「顺路」自愿提交的随手拍数据汇总生成，仅供参考。
          </p>
        </div>
      )}

      {pickerOpen && (
        <CityPickerModal
          activeCity={activeCity}
          userCity={userGeo?.city}
          dataCities={dataCities}
          onLocateCity={async () => (await refreshGeo(false))?.city || null}
          onSelect={selectCity}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {posterOpen && data && data.total.n > 0 && (
        <Suspense fallback={null}>
          <ReportPoster
            title={titleText}
            reportUrl={reportUrl}
            total={data.total}
            userVerified={data.closedLoop?.userVerified ?? 0}
            byCategory={data.byCategory}
            overview={parsed.overview || data.summary}
            suggestions={parsed.suggestions}
            onClose={() => setPosterOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
