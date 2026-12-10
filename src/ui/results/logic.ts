/**
 * Pure helpers behind the results panel: scenario fingerprint, metric lists,
 * per-metric statistics, picking a run out of a batch, chart geometry and
 * export text. No React and no DOM, so all of it is unit tested.
 */
import { metricStats } from '../../engine/batch';
import { metricValue } from '../../engine/score';
import type {
  BatchResult,
  MetricKey,
  MetricStats,
  Objective,
  RunSummary,
  Scenario,
} from '../../engine/types';
import { formatMetric, formatRange, metricUnit } from './format';

// ---------------------------------------------------------------------------
// Fingerprint
// ---------------------------------------------------------------------------

/** Display-only keys: changing them cannot change a simulation result. */
const DISPLAY_KEYS = new Set(['name', 'leadTitle']);

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null) {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) {
      if (DISPLAY_KEYS.has(key)) continue;
      const v = src[key];
      if (v === undefined) continue;
      out[key] = canonical(v);
    }
    return out;
  }
  return value;
}

/** 53-bit string hash (cyrb53), as hex. */
function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/**
 * Identifies the scenario content that batch results depend on. Two scenarios
 * with the same fingerprint give the same batch. Leaves out the scenario's id,
 * name and origin, every `name` and `leadTitle`, and the organization preset
 * label; key order does not matter. Objective labels are kept because they
 * appear in the stored score.
 */
export function scenarioFingerprint(scenario: Scenario): string {
  const content = {
    seed: scenario.seed,
    project: scenario.project,
    processes: scenario.processes,
    org: { groups: scenario.org.groups, people: scenario.org.people },
    effects: scenario.effects,
    rules: scenario.rules,
    scorecard: scenario.scorecard,
  };
  return hashText(JSON.stringify(canonical(content)));
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

export interface MetricOption {
  key: MetricKey;
  label: string;
  group: 'Milestones' | 'Project';
}

/** Every metric the panel can show for a scenario: each milestone, then the four project metrics. */
export function metricOptions(scenario: Scenario): MetricOption[] {
  const options: MetricOption[] = scenario.project.milestones.map((m) => ({
    key: `milestone:${m.id}` as MetricKey,
    label: m.name,
    group: 'Milestones',
  }));
  options.push(
    { key: 'finishDay', label: 'Finish', group: 'Project' },
    { key: 'cost', label: 'Cost', group: 'Project' },
    { key: 'escapedDefects', label: 'Escaped defects', group: 'Project' },
    { key: 'peakUtilization', label: 'Peak utilization', group: 'Project' },
  );
  return options;
}

export function metricLabel(scenario: Scenario, key: MetricKey): string {
  return metricOptions(scenario).find((o) => o.key === key)?.label ?? key;
}

/** The metric shown first: the first objective's, or finish when the scorecard is empty. */
export function defaultMetric(scenario: Scenario): MetricKey {
  const keys = new Set(metricOptions(scenario).map((o) => o.key));
  for (const o of scenario.scorecard.objectives) if (keys.has(o.metric)) return o.metric;
  return 'finishDay';
}

/** The first milestone the scorecard scores, or finish: the headline date in the comparison table. */
export function primaryMetric(scenario: Scenario): MetricKey {
  const keys = new Set(metricOptions(scenario).map((o) => o.key));
  for (const o of scenario.scorecard.objectives) {
    if (o.metric.startsWith('milestone:') && keys.has(o.metric)) return o.metric;
  }
  return 'finishDay';
}

/**
 * Stats for every metric in `metricOptions`. The engine's batch only has the
 * scorecard's metrics plus finish and cost; the rest are computed here the
 * same way.
 */
export function allMetricStats(scenario: Scenario, result: BatchResult): Record<string, MetricStats> {
  const stats: Record<string, MetricStats> = { ...result.stats };
  for (const { key } of metricOptions(scenario)) {
    if (stats[key]) continue;
    stats[key] = metricStats(
      result.summaries.map((s) => metricValue(s, key)),
      metricUnit(key) === 'days',
    );
  }
  return stats;
}

export interface MetricTarget {
  value: number;
  /** Where the target comes from, for display. */
  source: 'objective' | 'project';
  objective?: Objective;
}

/** Target for a metric: its first objective's, else the project target day (finish) or budget (cost). */
export function targetFor(scenario: Scenario, key: MetricKey): MetricTarget | null {
  const objective = scenario.scorecard.objectives.find((o) => o.metric === key);
  if (objective) return { value: objective.target, source: 'objective', objective };
  if (key === 'finishDay') return { value: scenario.project.targetDay, source: 'project' };
  if (key === 'cost') return { value: scenario.project.budget, source: 'project' };
  return null;
}

/** Share of runs (0..1) with the metric at or under `target`. A milestone never reached is a miss. */
export function shareAtOrUnder(summaries: readonly RunSummary[], key: MetricKey, target: number): number {
  if (summaries.length === 0) return 0;
  let hits = 0;
  for (const s of summaries) if (metricValue(s, key) <= target) hits++;
  return hits / summaries.length;
}

/** Runs in which the metric has no finite value (a milestone that was never reached). */
export function countUnreached(summaries: readonly RunSummary[], key: MetricKey): number {
  let n = 0;
  for (const s of summaries) if (!Number.isFinite(metricValue(s, key))) n++;
  return n;
}

/** Share of runs (0..1) that finish by the target day and within budget. */
export function shareOnScheduleAndBudget(scenario: Scenario, summaries: readonly RunSummary[]): number {
  if (summaries.length === 0) return 0;
  const { targetDay, budget } = scenario.project;
  let hits = 0;
  for (const s of summaries) if (s.finishDay <= targetDay && s.cost <= budget) hits++;
  return hits / summaries.length;
}

// ---------------------------------------------------------------------------
// Picking one run out of a batch
// ---------------------------------------------------------------------------

/**
 * The run whose metric is closest to `value`. Runs without a finite value are
 * skipped; ties go to the earlier run. null when no run has a finite value.
 */
export function nearestRun(summaries: readonly RunSummary[], key: MetricKey, value: number): RunSummary | null {
  let best: RunSummary | null = null;
  let bestGap = Infinity;
  for (const s of summaries) {
    const v = metricValue(s, key);
    if (!Number.isFinite(v)) continue;
    const gap = Math.abs(v - value);
    if (gap < bestGap) {
      bestGap = gap;
      best = s;
    }
  }
  return best;
}

/**
 * The run with the highest (worst) metric value. A run that never reached the
 * milestone counts as worse than any that did. Ties go to the earlier run.
 */
export function worstRun(summaries: readonly RunSummary[], key: MetricKey): RunSummary | null {
  let worst: RunSummary | null = null;
  let worstValue = -Infinity;
  for (const s of summaries) {
    const v = metricValue(s, key);
    if (Number.isNaN(v)) continue;
    if (worst === null || v > worstValue) {
      worstValue = v;
      worst = s;
    }
  }
  return worst;
}

// ---------------------------------------------------------------------------
// Histogram geometry
// ---------------------------------------------------------------------------

export interface ChartBar {
  from: number;
  to: number;
  count: number;
  /** Left and right edge along the axis, 0..1. */
  x0: number;
  x1: number;
  /** Height relative to the tallest bar, 0..1. */
  height: number;
  /** null when the metric has no target. */
  onTarget: boolean | null;
  /** "day 100–105 (week 21)" */
  rangeLabel: string;
}

export interface ChartMarker {
  label: string;
  value: number;
  /** Position along the axis, 0..1. */
  x: number;
}

export interface ChartModel {
  bars: ChartBar[];
  /** Values at the two ends of the axis, for the end labels. */
  axisFrom: number;
  axisTo: number;
  /** Position of the target line, clamped to the axis. null = no target. */
  targetX: number | null;
  /** Set when the target lies beyond an end of the axis. */
  targetOff: 'below' | 'above' | null;
  /** P50, P80, P90. */
  markers: ChartMarker[];
  /** One bar per whole number (defect counts). */
  discrete: boolean;
}

const MAX_DISCRETE_BARS = 40;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Lay out a metric's histogram. Uses `stats.histogram`, except for defect
 * counts, which get one bar per whole number (counted from `values`) when the
 * range is small enough.
 */
export function buildChart(
  key: MetricKey,
  stats: MetricStats,
  target: number | null,
  values: readonly number[],
): ChartModel {
  const percentiles: [string, number][] = [
    ['P50', stats.p50],
    ['P80', stats.p80],
    ['P90', stats.p90],
  ];
  const empty: ChartModel = {
    bars: [],
    axisFrom: 0,
    axisTo: 0,
    targetX: null,
    targetOff: null,
    markers: [],
    discrete: false,
  };
  if (stats.histogram.length === 0 || !Number.isFinite(stats.min)) return empty;

  const discrete =
    metricUnit(key) === 'count' &&
    Number.isInteger(stats.min) &&
    Number.isInteger(stats.max) &&
    stats.max - stats.min < MAX_DISCRETE_BARS;

  if (discrete) {
    const lo = stats.min;
    const span = stats.max - lo + 1;
    const counts = new Array<number>(span).fill(0);
    for (const v of values) {
      if (!Number.isFinite(v)) continue;
      const i = Math.round(v) - lo;
      if (i >= 0 && i < span) counts[i] = (counts[i] ?? 0) + 1;
    }
    const tallest = Math.max(1, ...counts);
    const bars = counts.map((count, i): ChartBar => {
      const k = lo + i;
      return {
        from: k,
        to: k,
        count,
        x0: i / span,
        x1: (i + 1) / span,
        height: count / tallest,
        onTarget: target === null ? null : k <= target,
        rangeLabel: formatMetric(key, k),
      };
    });
    // The target line sits on the boundary after the last on-target bar.
    const rawTargetX = target === null ? null : (Math.floor(target) + 1 - lo) / span;
    return {
      bars,
      axisFrom: lo,
      axisTo: stats.max,
      targetX: rawTargetX === null ? null : clamp01(rawTargetX),
      targetOff: rawTargetX === null ? null : rawTargetX < 0 ? 'below' : rawTargetX > 1 ? 'above' : null,
      markers: percentiles.map(([label, value]) => ({ label, value, x: clamp01((value + 0.5 - lo) / span) })),
      discrete: true,
    };
  }

  const bins = stats.histogram;
  const first = bins[0];
  const last = bins[bins.length - 1];
  if (!first || !last) return empty;
  let axisFrom = first.from;
  let axisTo = last.to;
  const flat = axisTo <= axisFrom;
  if (flat) {
    // Every run gave the same value: draw one bar in the middle of a padded axis.
    const pad = Math.max(1e-9, Math.abs(axisFrom) * 0.05, metricUnit(key) === 'share' ? 0.05 : 1);
    axisFrom -= pad;
    axisTo += pad;
  }
  const span = axisTo - axisFrom;
  const xOf = (v: number) => (v - axisFrom) / span;
  const tallest = Math.max(1, ...bins.map((b) => b.count));
  const bars = bins.map((b): ChartBar => {
    const zero = b.to <= b.from;
    return {
      from: b.from,
      to: b.to,
      count: b.count,
      x0: zero ? 0.4 : clamp01(xOf(b.from)),
      x1: zero ? 0.6 : clamp01(xOf(b.to)),
      height: b.count / tallest,
      onTarget: target === null ? null : zero ? b.from <= target : b.to <= target,
      rangeLabel: zero ? formatMetric(key, b.from) : formatRange(key, b.from, b.to),
    };
  });
  const rawTargetX = target === null ? null : xOf(target);
  return {
    bars,
    axisFrom: flat ? first.from : axisFrom,
    axisTo: flat ? first.from : axisTo,
    targetX: rawTargetX === null ? null : clamp01(rawTargetX),
    targetOff: rawTargetX === null ? null : rawTargetX < 0 ? 'below' : rawTargetX > 1 ? 'above' : null,
    markers: percentiles.map(([label, value]) => ({ label, value, x: clamp01(xOf(value)) })),
    discrete: false,
  };
}

// ---------------------------------------------------------------------------
// Overlay of several batches on one axis
// ---------------------------------------------------------------------------

export interface OverlaySeries {
  id: string;
  /** Share of that batch's runs (0..1) falling in each shared bin. */
  shares: number[];
}

export interface OverlayModel {
  from: number;
  to: number;
  binCount: number;
  series: OverlaySeries[];
  /** Largest share in any bin of any series; 0 when there is nothing to draw. */
  maxShare: number;
}

/**
 * Re-bin several batches' values of one metric onto a shared axis, as shares
 * of each batch's runs so batches of different sizes compare fairly.
 */
export function buildOverlay(
  key: MetricKey,
  sets: readonly { id: string; values: readonly number[] }[],
  bins = 24,
): OverlayModel {
  let min = Infinity;
  let max = -Infinity;
  for (const set of sets) {
    for (const v of set.values) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (min > max) return { from: 0, to: 0, binCount: 0, series: [], maxShare: 0 };

  let from = min;
  let to = max;
  let binCount = bins;
  if (metricUnit(key) === 'count' && max - min < MAX_DISCRETE_BARS) {
    from = Math.floor(min);
    to = Math.floor(max) + 1;
    binCount = to - from;
  } else if (max === min) {
    const pad = Math.max(1e-9, Math.abs(min) * 0.05, metricUnit(key) === 'share' ? 0.05 : 1);
    from = min - pad;
    to = max + pad;
  }
  const width = (to - from) / binCount;
  let maxShare = 0;
  const series = sets.map((set): OverlaySeries => {
    const counts = new Array<number>(binCount).fill(0);
    for (const v of set.values) {
      if (!Number.isFinite(v)) continue;
      const i = Math.min(binCount - 1, Math.max(0, Math.floor((v - from) / width)));
      counts[i] = (counts[i] ?? 0) + 1;
    }
    // Shares are of all runs, so a batch where a milestone is often missed sits lower.
    const total = Math.max(1, set.values.length);
    const shares = counts.map((c) => c / total);
    for (const s of shares) if (s > maxShare) maxShare = s;
    return { id: set.id, shares };
  });
  return { from, to, binCount, series, maxShare };
}

/** SVG path of a step line through `shares`, in a box `width` x `height` with the baseline at the bottom. */
export function stepPath(shares: readonly number[], maxShare: number, width: number, height: number): string {
  if (shares.length === 0 || maxShare <= 0) return '';
  const w = width / shares.length;
  const round = (n: number) => Math.round(n * 100) / 100;
  let d = `M0 ${height}`;
  shares.forEach((share, i) => {
    const y = round(height - (share / maxShare) * height);
    d += ` V${y} H${round((i + 1) * w)}`;
  });
  return `${d} V${height}`;
}

// ---------------------------------------------------------------------------
// Team load and waits
// ---------------------------------------------------------------------------

export interface LoadPerson {
  id: string;
  name: string;
  utilization: number;
}

export interface LoadGroup {
  skill: string;
  people: LoadPerson[];
  /** Mean of the members' mean utilization. */
  utilization: number;
}

/** People grouped by skill, in order of first appearance. People the batch has no figure for are left out. */
export function loadBySkill(scenario: Scenario, meanUtilization: Record<string, number>): LoadGroup[] {
  const groups = new Map<string, LoadPerson[]>();
  for (const p of scenario.org.people) {
    const utilization = meanUtilization[p.id];
    if (utilization === undefined) continue;
    const list = groups.get(p.skill) ?? [];
    list.push({ id: p.id, name: p.name, utilization });
    groups.set(p.skill, list);
  }
  return [...groups.entries()].map(([skill, people]) => ({
    skill,
    people,
    utilization: people.reduce((sum, p) => sum + p.utilization, 0) / people.length,
  }));
}

export interface WaitRow {
  key: string;
  processName: string;
  stageName: string;
  days: number;
}

/** The stages where work waits longest (mean days per run), longest first. Stages with no wait are left out. */
export function topWaits(scenario: Scenario, meanWaitDaysByStage: Record<string, number>, limit = 5): WaitRow[] {
  const rows: WaitRow[] = [];
  for (const key of Object.keys(meanWaitDaysByStage)) {
    const days = meanWaitDaysByStage[key] ?? 0;
    if (!(days > 0)) continue;
    const slash = key.indexOf('/');
    const processId = slash < 0 ? key : key.slice(0, slash);
    const stageId = slash < 0 ? '' : key.slice(slash + 1);
    const process = scenario.processes.find((p) => p.id === processId);
    const stage = process?.stages.find((s) => s.id === stageId);
    rows.push({ key, processName: process?.name ?? processId, stageName: stage?.name ?? stageId, days });
  }
  rows.sort((a, b) => b.days - a.days || a.key.localeCompare(b.key));
  return rows.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function csvCell(value: string | number): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function unionKeys(records: readonly Record<string, number>[]): string[] {
  const keys = new Set<string>();
  for (const rec of records) for (const key of Object.keys(rec)) keys.add(key);
  return [...keys];
}

/** One row per run. A milestone that was never reached is an empty cell. */
export function batchCsv(result: BatchResult): string {
  const milestoneIds = unionKeys(result.summaries.map((s) => s.milestoneDays));
  const personIds = unionKeys(result.summaries.map((s) => s.utilization));
  const header = [
    'seed',
    'finishDay',
    'cost',
    'laborCost',
    'materialCost',
    'escapedDefects',
    'reworkLoops',
    'handoffs',
    'peakUtilization',
    ...milestoneIds.map((id) => `milestone:${id}`),
    ...personIds.map((id) => `utilization:${id}`),
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const s of result.summaries) {
    const row: (string | number)[] = [
      s.seed,
      s.finishDay,
      s.cost,
      s.laborCost,
      s.materialCost,
      s.escapedDefects,
      s.reworkLoops,
      s.handoffs,
      s.peakUtilization,
      ...milestoneIds.map((id) => s.milestoneDays[id] ?? Infinity),
      ...personIds.map((id) => s.utilization[id] ?? ''),
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\n');
}

/** The batch without its individual runs, as indented JSON. Values with no finite number are null. */
export function batchJsonSummary(
  scenario: Pick<Scenario, 'id' | 'name'> & { org: Pick<Scenario['org'], 'preset'> },
  result: BatchResult,
  stats: Record<string, MetricStats>,
): string {
  const metrics: Record<string, Omit<MetricStats, 'histogram'>> = {};
  for (const key of Object.keys(stats)) {
    const s = stats[key];
    if (!s) continue;
    metrics[key] = { mean: s.mean, min: s.min, max: s.max, p10: s.p10, p50: s.p50, p80: s.p80, p90: s.p90 };
  }
  const summary = {
    scenario: { id: scenario.id, name: scenario.name, organization: scenario.org.preset },
    runs: result.n,
    baseSeed: result.baseSeed,
    score: result.score,
    probOnSchedule: result.probOnSchedule,
    probOnBudget: result.probOnBudget,
    probOnTarget: result.probOnTarget,
    metrics,
    meanUtilization: result.meanUtilization,
    meanWaitDaysByStage: result.meanWaitDaysByStage,
    bottleneck: result.bottleneck,
  };
  return JSON.stringify(summary, (_key, value: unknown) => (typeof value === 'number' && !Number.isFinite(value) ? null : value), 2);
}
