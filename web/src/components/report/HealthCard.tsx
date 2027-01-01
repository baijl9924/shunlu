export type ReportTotals = { n: number; fixed: number; processing?: number; reported: number; severe: number; users: number };

export function calcHealth(t: ReportTotals) {
  const n = Math.max(1, t.n);
  const fixed = t.fixed || 0;
  const processing = t.processing || 0;
  const reported = t.reported || 0;
  const severe = t.severe || 0;
  const raw =
    68 +
    Math.round((fixed / n) * 28) +
    Math.round((processing / n) * 14) +
    Math.round((reported / n) * 8) -
    Math.round((severe / n) * 22);
  const score = Math.max(45, Math.min(98, raw));
  if (score >= 85) return { score, grade: 'A 优良', color: '#047857', pill: 'border-emerald-200 bg-emerald-50 text-emerald-800' };
  if (score >= 72) return { score, grade: 'B+ 良好', color: '#0e5fd8', pill: 'border-brand/25 bg-brand-soft text-brand' };
  if (score >= 60) return { score, grade: 'B 待提升', color: '#b45309', pill: 'border-amber-200 bg-amber-50 text-amber-900' };
  return { score, grade: 'C 需关注', color: '#dc2626', pill: 'border-red-200 bg-red-50 text-red-700' };
}

export function parseSummary(text: string) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const overviewParts: string[] = [];
  const suggestions: string[] = [];
  for (const line of lines) {
    const m = line.match(/^[1-9][.、)\s]+(.+)$/);
    if (m) suggestions.push(m[1].trim());
    else if (suggestions.length > 0) suggestions[suggestions.length - 1] += line;
    else overviewParts.push(line);
  }
  return { overview: overviewParts.join(' '), suggestions };
}

export function ratePercent(a: number, b: number) {
  return b ? Math.round((a / b) * 100) : 0;
}

export default function HealthCard({ total, userVerified }: { total: ReportTotals; userVerified?: number }) {
  const processingCount = total.processing || 0;
  const fixedCount = total.fixed || 0;
  const walked = Math.min(fixedCount, userVerified ?? 0);
  const reportedCount = total.reported || 0;
  const pendingCount = Math.max(0, total.n - reportedCount - processingCount - fixedCount);

  return (
    <section className="rounded-2xl bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">当前记录概况</h2>
        <span className="text-xs font-medium tabular-nums text-slate-600">{total.users} 人参与</span>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        只呈现真实汇总数字，不给小样本或未核实数据打主观评分。
      </p>

      <div className="mt-3.5 grid grid-cols-4 divide-x divide-slate-100 rounded-xl bg-surface py-3 text-center tabular-nums">
        <MiniStat n={total.n} label="发现" />
        <MiniStat n={reportedCount + processingCount + fixedCount} label="已反映" />
        <MiniStat n={fixedCount} label="已修好" />
        <MiniStat n={userVerified ?? 0} label="有人走通" good />
      </div>

      {total.n > 0 && (
        <div className="mt-3.5 border-t border-slate-100 pt-3">
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-sm">
            {pendingCount > 0 && <div className="bg-red-600 transition-all" style={{ width: `${(pendingCount / total.n) * 100}%` }} />}
            {reportedCount > 0 && (
              <div className="bg-amber-700 transition-all" style={{ width: `${(reportedCount / total.n) * 100}%` }} />
            )}
            {processingCount > 0 && (
              <div className="bg-brand transition-all" style={{ width: `${(processingCount / total.n) * 100}%` }} />
            )}
            {fixedCount > 0 && (
              <>
                <div className="bg-slate-600 transition-all" style={{ width: `${((fixedCount - walked) / total.n) * 100}%` }} />
                <div className="bg-emerald-700 transition-all" style={{ width: `${(walked / total.n) * 100}%` }} />
              </>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-xs tabular-nums text-slate-600">
            <span className="inline-flex items-center gap-1">
              <i className="h-2 w-2 rounded-full bg-red-600" /> 待反映 {pendingCount}
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="h-2 w-2 rounded-full bg-amber-700" /> 已反映 {reportedCount}
            </span>
            {processingCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <i className="h-2 w-2 rounded-full bg-brand" /> 处理中 {processingCount}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <i className="h-2 w-2 rounded-full bg-slate-600" /> 修好待走通 {fixedCount - walked}
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="h-2 w-2 rounded-full bg-emerald-700" /> 有人走通 {walked}
            </span>
            {total.severe > 0 && (
              <span className="font-medium text-red-700">安全隐患 {total.severe}</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function MiniStat({ n, label, good }: { n: number | string; label: string; good?: boolean }) {
  return (
    <div className="px-1">
      <p className={`text-xl font-bold leading-tight ${good ? 'text-emerald-700' : 'text-ink'}`}>{n}</p>
      <p className="mt-1 text-xs text-slate-600">{label}</p>
    </div>
  );
}
