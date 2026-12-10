import { metricValue, scoreValues } from './score';
import { runSimulation, toSummary } from './simulate';
import type {
  BatchResult,
  HistogramBin,
  MetricKey,
  MetricStats,
  RunSummary,
  Scenario,
  StageDays,
} from './types';

export interface BatchOptions {
  /** Run i uses seed baseSeed + i. Defaults to scenario.seed. */
  baseSeed?: number;
  /** Called at least every 25 runs and once at the end. */
  onProgress?: (done: number, total: number) => void;
  /** Checked before every run; true stops the batch and aggregates the runs done so far. */
  shouldCancel?: () => boolean;
}

const PROGRESS_EVERY = 25;
const MIN_BINS = 12;
const MAX_BINS = 16;
const DEFAULT_BINS = 14;

/** Percentile (0..100) by linear interpolation. `sorted` must be ascending; empty gives Infinity. */
export function percentile(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return Infinity;
  const pos = (Math.min(100, Math.max(0, p)) / 100) * (n - 1);
  const lo = Math.floor(pos);
  const a = sorted[lo] as number;
  const b = sorted[Math.min(n - 1, lo + 1)] as number;
  return a + (b - a) * (pos - lo);
}

/**
 * Equal-width bins covering [min, max]. `integerBins` (day metrics) aligns bin
 * edges to whole days when the range is at least 12 days; the last bin may
 * then extend past max. All values equal gives one zero-width bin.
 */
export function histogram(sorted: readonly number[], integerBins: boolean): HistogramBin[] {
  const n = sorted.length;
  if (n === 0) return [];
  const min = sorted[0] as number;
  const max = sorted[n - 1] as number;
  if (min === max) return [{ from: min, to: max, count: n }];
  let from = min;
  let width = (max - min) / DEFAULT_BINS;
  let count = DEFAULT_BINS;
  if (integerBins) {
    const lo = Math.floor(min);
    const range = Math.ceil(max) - lo;
    if (range >= MIN_BINS) {
      from = lo;
      width = Math.ceil(range / MAX_BINS);
      count = Math.max(MIN_BINS, Math.ceil(range / width));
    } else {
      width = (max - min) / MIN_BINS;
      count = MIN_BINS;
    }
  }
  const bins: HistogramBin[] = [];
  for (let i = 0; i < count; i++) {
    bins.push({ from: from + i * width, to: from + (i + 1) * width, count: 0 });
  }
  for (const v of sorted) {
    const i = Math.min(count - 1, Math.max(0, Math.floor((v - from) / width)));
    (bins[i] as HistogramBin).count++;
  }
  return bins;
}

/** Statistics over the finite values. With none, every number is Infinity and the histogram is empty. */
export function metricStats(values: readonly number[], integerBins = false): MetricStats {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return {
      mean: Infinity,
      min: Infinity,
      max: Infinity,
      p10: Infinity,
      p50: Infinity,
      p80: Infinity,
      p90: Infinity,
      histogram: [],
    };
  }
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    mean: sum / n,
    min: sorted[0] as number,
    max: sorted[n - 1] as number,
    p10: percentile(sorted, 10),
    p50: percentile(sorted, 50),
    p80: percentile(sorted, 80),
    p90: percentile(sorted, 90),
    histogram: histogram(sorted, integerBins),
  };
}

function meanByKey(records: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const rec of records) {
    for (const key of Object.keys(rec)) out[key] = (out[key] ?? 0) + (rec[key] ?? 0);
  }
  for (const key of Object.keys(out)) out[key] = (out[key] ?? 0) / records.length;
  return out;
}

const CAUSES = ['queued', 'blocked', 'handoff', 'active', 'approval', 'leadTime'] as const;

function zeroDays(): StageDays {
  return { queued: 0, blocked: 0, handoff: 0, active: 0, approval: 0, leadTime: 0 };
}

function meanDays(records: (StageDays | undefined)[]): StageDays {
  const out = zeroDays();
  let n = 0;
  for (const rec of records) {
    if (!rec) continue;
    n++;
    for (const c of CAUSES) out[c] += rec[c];
  }
  if (n > 0) for (const c of CAUSES) out[c] /= n;
  return out;
}

function meanStageDays(summaries: RunSummary[]): Record<string, StageDays> {
  const lists: Record<string, StageDays[]> = {};
  for (const s of summaries) {
    if (!s.stageDays) continue;
    for (const key of Object.keys(s.stageDays)) (lists[key] ??= []).push(s.stageDays[key] as StageDays);
  }
  const out: Record<string, StageDays> = {};
  for (const key of Object.keys(lists)) out[key] = meanDays(lists[key] as StageDays[]);
  return out;
}

function share(summaries: RunSummary[], test: (s: RunSummary) => boolean): number {
  if (summaries.length === 0) return 0;
  let hits = 0;
  for (const s of summaries) if (test(s)) hits++;
  return hits / summaries.length;
}

/** Build the batch statistics from finished runs. */
export function aggregateBatch(scenario: Scenario, summaries: RunSummary[], baseSeed: number): BatchResult {
  const { scorecard, project } = scenario;
  const keys = new Set<MetricKey>(['finishDay', 'cost']);
  for (const o of scorecard.objectives) keys.add(o.metric);

  const stats: Record<string, MetricStats> = {};
  for (const key of keys) {
    const isDays = key === 'finishDay' || key.startsWith('milestone:');
    stats[key] = metricStats(
      summaries.map((s) => metricValue(s, key)),
      isDays,
    );
  }

  const probOnTarget: Record<string, number> = {};
  for (const o of scorecard.objectives) {
    probOnTarget[o.id] = share(summaries, (s) => metricValue(s, o.metric) <= o.target);
  }

  // An unsupported percentile (only possible in hand-edited data) is scored as 80.
  const pKey = scorecard.percentile === 50 ? 'p50' : scorecard.percentile === 90 ? 'p90' : 'p80';
  const score = scoreValues(scorecard, (key) => stats[key]?.[pKey] ?? Infinity);

  const meanWaitDaysByStage = meanByKey(summaries.map((s) => s.waitDaysByStage));
  const stageDays = meanStageDays(summaries);
  let bottleneck: string | null = null;
  let worst = 0;
  for (const key of Object.keys(stageDays)) {
    const v = stageDays[key]?.queued ?? 0;
    if (v > worst) {
      worst = v;
      bottleneck = key;
    }
  }

  return {
    n: summaries.length,
    baseSeed,
    summaries,
    stats,
    probOnSchedule: share(summaries, (s) => s.finishDay <= project.targetDay),
    probOnBudget: share(summaries, (s) => s.cost <= project.budget),
    probOnTarget,
    score,
    meanUtilization: meanByKey(summaries.map((s) => s.utilization)),
    meanWaitDaysByStage,
    bottleneck,
    meanCommitted: meanByKey(summaries.map((s) => s.committed ?? {})),
    meanPeakLoad: meanByKey(summaries.map((s) => s.peakLoad ?? {})),
    meanStageDays: stageDays,
    meanCauseDays: meanDays(summaries.map((s) => s.causeDays)),
  };
}

/** Run a scenario n times (synchronously) with seeds baseSeed, baseSeed + 1, ... and aggregate. */
export function runBatch(scenario: Scenario, n: number, opts: BatchOptions = {}): BatchResult {
  const baseSeed = opts.baseSeed ?? scenario.seed;
  const total = Math.max(0, Math.floor(n));
  const summaries: RunSummary[] = [];
  for (let i = 0; i < total; i++) {
    if (opts.shouldCancel?.()) break;
    summaries.push(toSummary(runSimulation(scenario, baseSeed + i, false)));
    if (opts.onProgress && ((i + 1) % PROGRESS_EVERY === 0 || i + 1 === total)) {
      opts.onProgress(i + 1, total);
    }
  }
  return aggregateBatch(scenario, summaries, baseSeed);
}
