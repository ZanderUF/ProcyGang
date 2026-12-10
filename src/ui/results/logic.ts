/**
 * Pure helpers behind the results panel: scenario fingerprint, metric lists,
 * per-metric statistics, picking a run out of a batch, chart geometry and
 * export text. No React and no DOM, so all of it is unit tested.
 */
import { metricStats, metricValue } from '../../engine';
import type { BatchResult, MetricKey, MetricStats, Objective, RunSummary, Scenario, StageDays } from '../../engine';
import { structureStats } from '../../model';
// The Organization view's own figure, so the comparison cannot disagree with it.
import { approvalSummary } from '../org/orgStats';
import { PEAK_LOAD_HINT, PEAK_LOAD_LABEL } from '../components/labels';
import { formatDays, formatCount, formatMetric, formatRange, metricUnit } from './format';
import type { CauseMetricKey, PanelMetricKey } from './format';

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

const fingerprints = new WeakMap<Scenario, { simulation: string; scoring: string }>();

/** Scenarios are replaced, never mutated, by the app store, so the hashes are kept per object. */
function fingerprintsOf(scenario: Scenario): { simulation: string; scoring: string } {
  let found = fingerprints.get(scenario);
  if (!found) {
    const simulation = {
      seed: scenario.seed,
      deliverables: scenario.project.deliverables,
      milestones: scenario.project.milestones,
      processes: scenario.processes,
      org: { groups: scenario.org.groups, people: scenario.org.people },
      effects: scenario.effects,
      rules: scenario.rules,
      constants: scenario.constants ?? {},
    };
    const scoring = {
      targetDay: scenario.project.targetDay,
      budget: scenario.project.budget,
      scorecard: scenario.scorecard,
    };
    found = {
      simulation: hashText(JSON.stringify(canonical(simulation))),
      scoring: hashText(JSON.stringify(canonical(scoring))),
    };
    fingerprints.set(scenario, found);
  }
  return found;
}

/**
 * Identifies the content the simulated runs depend on: seed, deliverables,
 * milestones, processes, organization, effects, rules and model constants.
 * Two scenarios with the same value give the same run summaries. Leaves out
 * the scenario's id, name and origin, every `name` and `leadTitle`, the
 * organization preset label and the recorded input sources; key order does
 * not matter. Treats the scenario as immutable (the value is cached per object).
 */
export function simulationFingerprint(scenario: Scenario): string {
  return fingerprintsOf(scenario).simulation;
}

/**
 * Identifies the content that only changes how finished runs are judged: the
 * scorecard (objectives, percentile), the project's target day and budget.
 * When only this changes, a batch can be re-scored from its stored runs.
 * Objective labels are kept because they appear in the stored score.
 */
export function scoringFingerprint(scenario: Scenario): string {
  return fingerprintsOf(scenario).scoring;
}

/** Everything a batch result depends on: runs and scoring together. */
export function scenarioFingerprint(scenario: Scenario): string {
  const { simulation, scoring } = fingerprintsOf(scenario);
  return `${simulation}-${scoring}`;
}

// ---------------------------------------------------------------------------
// Batch seeds
// ---------------------------------------------------------------------------

/**
 * First seed of a batch of `n` runs. Run i uses base + i, so the base must be
 * a whole number small enough that adding 1 changes it: from 2^53 up,
 * base + i === base and every run would be identical. Such a seed (and one
 * that is not a whole number) is folded into 0..2^31-2; any other seed is
 * returned unchanged.
 */
export function batchBaseSeed(seed: number, n: number): number {
  const runs = Math.max(0, Math.floor(n));
  if (Number.isSafeInteger(seed) && Number.isSafeInteger(seed + runs)) return seed;
  if (!Number.isFinite(seed)) return 1;
  return Math.floor(Math.abs(seed)) % 2147483647;
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

export const METRIC_GROUPS = ['Milestones', 'Project', 'Flow'] as const;

export interface MetricOption {
  key: PanelMetricKey;
  label: string;
  group: (typeof METRIC_GROUPS)[number];
}

const CAUSE_OF: Record<CauseMetricKey, keyof StageDays> = {
  'days:queued': 'queued',
  'days:blocked': 'blocked',
  'days:handoff': 'handoff',
  'days:approval': 'approval',
};

/**
 * Value of one metric in one run. A milestone that was never reached is
 * Infinity; a cause total the run does not carry is NaN.
 */
export function runValue(summary: RunSummary, key: PanelMetricKey): number {
  switch (key) {
    case 'reworkLoops':
      return summary.reworkLoops;
    case 'handoffs':
      return summary.handoffs;
    case 'days:queued':
    case 'days:blocked':
    case 'days:handoff':
    case 'days:approval':
      return summary.causeDays ? summary.causeDays[CAUSE_OF[key]] : NaN;
    default:
      return metricValue(summary, key);
  }
}

/**
 * Every metric the panel can show for a scenario: each milestone, the four
 * project metrics, then the flow measures (rework, hand-offs and days by cause).
 */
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
    { key: 'peakUtilization', label: PEAK_LOAD_LABEL, group: 'Project' },
    { key: 'reworkLoops', label: 'Rework loops', group: 'Flow' },
    { key: 'handoffs', label: 'Hand-offs', group: 'Flow' },
    { key: 'days:queued', label: 'Queued days (all items)', group: 'Flow' },
    { key: 'days:blocked', label: 'Blocked days (all items)', group: 'Flow' },
    { key: 'days:handoff', label: 'Hand-off days (all items)', group: 'Flow' },
    { key: 'days:approval', label: 'Approval days (all items)', group: 'Flow' },
  );
  return options;
}

export function metricLabel(scenario: Scenario, key: PanelMetricKey): string {
  return metricOptions(scenario).find((o) => o.key === key)?.label ?? key;
}

/** The metric shown first: the first objective's, or finish when the scorecard is empty. */
export function defaultMetric(scenario: Scenario): PanelMetricKey {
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
      result.summaries.map((s) => runValue(s, key)),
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
export function targetFor(scenario: Scenario, key: PanelMetricKey): MetricTarget | null {
  const objective = scenario.scorecard.objectives.find((o) => o.metric === key);
  if (objective) return { value: objective.target, source: 'objective', objective };
  if (key === 'finishDay') return { value: scenario.project.targetDay, source: 'project' };
  if (key === 'cost') return { value: scenario.project.budget, source: 'project' };
  return null;
}

/** Share of runs (0..1) with the metric at or under `target`. A milestone never reached is a miss. */
export function shareAtOrUnder(summaries: readonly RunSummary[], key: PanelMetricKey, target: number): number {
  if (summaries.length === 0) return 0;
  let hits = 0;
  for (const s of summaries) if (runValue(s, key) <= target) hits++;
  return hits / summaries.length;
}

/** Runs in which the metric has no finite value (a milestone that was never reached). */
export function countUnreached(summaries: readonly RunSummary[], key: PanelMetricKey): number {
  let n = 0;
  for (const s of summaries) if (!Number.isFinite(runValue(s, key))) n++;
  return n;
}

/** The same count from the statistics alone: the runs that are in no histogram bar. */
export function unreachedFromStats(n: number, stats: MetricStats | undefined): number {
  if (!stats) return 0;
  return Math.max(0, n - stats.histogram.reduce((sum, bin) => sum + bin.count, 0));
}

/**
 * Share of a batch's runs at or under a metric's target. Counted from the
 * runs when the batch has them; a batch restored without its runs falls back
 * to the shares stored with it (null when it has none for this metric).
 */
export function onTargetShare(result: BatchResult, key: PanelMetricKey, target: MetricTarget): number | null {
  if (result.summaries.length > 0) return shareAtOrUnder(result.summaries, key, target.value);
  if (target.source === 'objective' && target.objective) return result.probOnTarget[target.objective.id] ?? null;
  if (key === 'finishDay') return result.probOnSchedule;
  if (key === 'cost') return result.probOnBudget;
  return null;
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
export function nearestRun(summaries: readonly RunSummary[], key: PanelMetricKey, value: number): RunSummary | null {
  let best: RunSummary | null = null;
  let bestGap = Infinity;
  for (const s of summaries) {
    const v = runValue(s, key);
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
export function worstRun(summaries: readonly RunSummary[], key: PanelMetricKey): RunSummary | null {
  let worst: RunSummary | null = null;
  let worstValue = -Infinity;
  for (const s of summaries) {
    const v = runValue(s, key);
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
  /** P10, P50, P80, P90. */
  markers: ChartMarker[];
  /** One bar per whole number (defect counts). */
  discrete: boolean;
}

const MAX_DISCRETE_BARS = 40;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Lay out a metric's histogram. Uses `stats.histogram`, except for counts
 * (defects, rework loops, hand-offs), which get one bar per whole number
 * (counted from `values`) when the range is small enough. Pass no values for
 * a batch restored without its runs: counts then use the histogram too.
 */
export function buildChart(
  key: PanelMetricKey,
  stats: MetricStats,
  target: number | null,
  values: readonly number[],
): ChartModel {
  const percentiles: [string, number][] = [
    ['P10', stats.p10],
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
    values.some((v) => Number.isFinite(v)) &&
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
  key: PanelMetricKey,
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

/**
 * Stand-in values for a batch restored without its runs: each histogram
 * bar's runs spread evenly across the bar. Good enough to overlay shapes.
 */
export function valuesFromHistogram(stats: MetricStats | undefined): number[] {
  const values: number[] = [];
  for (const bin of stats?.histogram ?? []) {
    for (let i = 0; i < bin.count; i++) values.push(bin.from + ((i + 0.5) / bin.count) * (bin.to - bin.from));
  }
  return values;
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
  /** Mean share of the run spent working. */
  utilization: number;
  /** Mean peak four-week load (above 1 = more work on hand than the person could hold); null if not recorded. */
  peakLoad: number | null;
}

export interface LoadGroup {
  skill: string;
  people: LoadPerson[];
  /** Mean of the members' mean utilization. */
  utilization: number;
  /** Highest peak four-week load among the members; null if not recorded. */
  peakLoad: number | null;
}

/** People grouped by skill, in order of first appearance. People the batch has no figure for are left out. */
export function loadBySkill(
  scenario: Scenario,
  meanUtilization: Record<string, number>,
  meanPeakLoad: Record<string, number> = {},
): LoadGroup[] {
  const groups = new Map<string, LoadPerson[]>();
  for (const p of scenario.org.people) {
    const utilization = meanUtilization[p.id];
    if (utilization === undefined) continue;
    const list = groups.get(p.skill) ?? [];
    list.push({ id: p.id, name: p.name, utilization, peakLoad: meanPeakLoad[p.id] ?? null });
    groups.set(p.skill, list);
  }
  return [...groups.entries()].map(([skill, people]) => {
    const peaks = people.map((p) => p.peakLoad).filter((v): v is number => v !== null);
    return {
      skill,
      people,
      utilization: people.reduce((sum, p) => sum + p.utilization, 0) / people.length,
      peakLoad: peaks.length > 0 ? Math.max(...peaks) : null,
    };
  });
}

export interface WaitRow {
  key: string;
  processName: string;
  stageName: string;
  /** Queued + blocked + hand-off days. */
  days: number;
  /** The three parts of `days`; null when the batch did not record them. */
  parts: { queued: number; blocked: number; handoff: number } | null;
  /** The stage where items queue longest for a person or a WIP slot (`BatchResult.bottleneck`). */
  bottleneck: boolean;
}

/**
 * The stages where work waits longest (mean days per run), longest first.
 * Stages with no wait are left out. The bottleneck is the stage with the
 * most QUEUED days, which need not be the longest wait (a stage can wait
 * mostly on dependencies); it is always in the list, replacing the last row
 * if it would not make the cut.
 */
export function topWaits(
  scenario: Scenario,
  result: Pick<BatchResult, 'meanWaitDaysByStage' | 'meanStageDays' | 'bottleneck'>,
  limit = 5,
): WaitRow[] {
  const rows: WaitRow[] = [];
  for (const key of Object.keys(result.meanWaitDaysByStage)) {
    const days = result.meanWaitDaysByStage[key] ?? 0;
    if (!(days > 0)) continue;
    const slash = key.indexOf('/');
    const processId = slash < 0 ? key : key.slice(0, slash);
    const stageId = slash < 0 ? '' : key.slice(slash + 1);
    const process = scenario.processes.find((p) => p.id === processId);
    const stage = process?.stages.find((s) => s.id === stageId);
    const parts = result.meanStageDays?.[key];
    rows.push({
      key,
      processName: process?.name ?? processId,
      stageName: stage?.name ?? stageId,
      days,
      parts: parts ? { queued: parts.queued, blocked: parts.blocked, handoff: parts.handoff } : null,
      bottleneck: key === result.bottleneck,
    });
  }
  rows.sort((a, b) => b.days - a.days || a.key.localeCompare(b.key));
  const top = rows.slice(0, limit);
  const bottleneck = rows.find((r) => r.bottleneck);
  if (bottleneck && !top.includes(bottleneck) && top.length > 0) top[top.length - 1] = bottleneck;
  return top;
}

// ---------------------------------------------------------------------------
// Why variants differ
// ---------------------------------------------------------------------------

/** Mean per run of the things that make one structure slower than another. */
export interface CauseProfile {
  /** Hand-offs that incurred a delay. */
  handoffs: number;
  reworkLoops: number;
  /** Item-days by cause; null when the batch's runs did not record them. */
  days: StageDays | null;
  /** Mean of the most loaded person's peak four-week load. */
  peakLoad: number;
  /**
   * Deliverables finished per week over a whole run (all of them divided by
   * the weeks to the finish), mean over the runs. Missing in batches saved
   * before this was recorded, and when the scenario was not given.
   */
  throughput?: number;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Working days per week: throughput is per week, like the figure under the flow map. */
const DAYS_PER_WEEK = 5;

/**
 * Deliverables finished per week over a whole run, mean over the runs: every
 * run finishes all `itemCount` deliverables by its finish day. NaN when there
 * is nothing to divide.
 */
export function meanThroughput(runs: readonly RunSummary[], itemCount: number): number {
  const rates: number[] = [];
  for (const r of runs) {
    if (Number.isFinite(r.finishDay) && r.finishDay > 0) rates.push(itemCount / (r.finishDay / DAYS_PER_WEEK));
  }
  return itemCount > 0 ? mean(rates) : NaN;
}

/**
 * What a batch says about why a structure is fast or slow. Pass the scenario
 * to get the throughput as well.
 *
 * Work in progress and cycle time, which the flow map shows for one run, are
 * NOT here: a run summary carries totals (finish day, item-days by cause),
 * not when each item was started and finished, and both need those days.
 */
export function causeProfile(result: BatchResult, scenario?: Scenario): CauseProfile {
  const runs = result.summaries;
  const profile: CauseProfile = {
    handoffs: mean(runs.map((r) => r.handoffs)),
    reworkLoops: mean(runs.map((r) => r.reworkLoops)),
    days: runs.some((r) => r.causeDays !== undefined) ? (result.meanCauseDays ?? null) : null,
    peakLoad: mean(runs.map((r) => r.peakUtilization)),
  };
  if (scenario) profile.throughput = meanThroughput(runs, scenario.project.deliverables.length);
  return profile;
}

/** perWeek: deliverables per week, two decimals. */
export type DifferenceUnit = 'count' | 'itemDays' | 'share' | 'perWeek';

export interface DifferenceRow {
  id: string;
  label: string;
  /** What the number means, for a tooltip and screen readers. */
  hint: string;
  group: 'Per run (mean)' | 'Structure';
  unit: DifferenceUnit;
  /** One value per variant, in the order given; NaN = not known. */
  values: number[];
  /** values[i] - values[0]; NaN for the first (reference) variant or when either is not known. */
  deltas: number[];
}

export interface DifferenceInput {
  scenario: Scenario;
  profile: CauseProfile;
}

/**
 * The measures that explain why variants score differently, one row per
 * measure and one value per variant. The first variant is the reference for
 * the deltas. Lower means less waiting or overhead in every row but
 * throughput, where higher is better.
 *
 * Approval levels come twice, each named for what it is: the level of a
 * typical gate (the figure the Organization view leads with) and the highest
 * any one person needs.
 */
export function differenceRows(variants: readonly DifferenceInput[]): DifferenceRow[] {
  const structures = variants.map((v) => structureStats(v.scenario));
  const approvals = variants.map((v) => approvalSummary(v.scenario));
  const day = (cause: keyof StageDays) => variants.map((v) => v.profile.days?.[cause] ?? NaN);
  const specs: Omit<DifferenceRow, 'deltas'>[] = [
    {
      id: 'throughput',
      label: 'Throughput',
      hint: 'Deliverables finished per week over the whole run: all of them divided by the weeks to the finish. Higher is better',
      group: 'Per run (mean)',
      unit: 'perWeek',
      values: variants.map((v) => v.profile.throughput ?? NaN),
    },
    {
      id: 'handoffs',
      label: 'Hand-offs',
      hint: 'Times work passed between people in unconnected groups and was delayed',
      group: 'Per run (mean)',
      unit: 'count',
      values: variants.map((v) => v.profile.handoffs),
    },
    {
      id: 'handoffDays',
      label: 'Hand-off days',
      hint: 'Days items spent in transit between groups or waiting for a shared specialist, all items added together',
      group: 'Per run (mean)',
      unit: 'itemDays',
      values: day('handoff'),
    },
    {
      id: 'approvalDays',
      label: 'Approval days',
      hint: 'Days items spent at gates waiting for sign-off, all items added together',
      group: 'Per run (mean)',
      unit: 'itemDays',
      values: day('approval'),
    },
    {
      id: 'queuedDays',
      label: 'Queued days',
      hint: 'Days items were ready but waited for a person or a WIP slot, all items added together',
      group: 'Per run (mean)',
      unit: 'itemDays',
      values: day('queued'),
    },
    {
      id: 'blockedDays',
      label: 'Blocked days',
      hint: 'Days items waited for another deliverable they depend on, all items added together',
      group: 'Per run (mean)',
      unit: 'itemDays',
      values: day('blocked'),
    },
    {
      id: 'reworkLoops',
      label: 'Rework loops',
      hint: 'Times an item was sent back by a review, test or gate',
      group: 'Per run (mean)',
      unit: 'count',
      values: variants.map((v) => v.profile.reworkLoops),
    },
    {
      id: 'peakLoad',
      label: PEAK_LOAD_LABEL,
      hint: PEAK_LOAD_HINT,
      group: 'Per run (mean)',
      unit: 'share',
      values: variants.map((v) => v.profile.peakLoad),
    },
    {
      id: 'structureHandoffs',
      label: 'Group boundaries',
      hint: 'Hand-offs between groups that one pass of every deliverable crosses, weighted by how unconnected the groups are',
      group: 'Structure',
      unit: 'count',
      values: structures.map((s) => s.handoffs),
    },
    {
      id: 'twoLeads',
      label: 'Two-lead people',
      hint: 'People who report to two leads and lose the switching cost',
      group: 'Structure',
      unit: 'count',
      values: structures.map((s) => s.peopleWithTwoLeads),
    },
    {
      id: 'shared',
      label: 'Shared specialists',
      hint: 'People pooled across projects; each assignment waits for them',
      group: 'Structure',
      unit: 'count',
      values: structures.map((s) => s.sharedPeople),
    },
    {
      id: 'approvalTypical',
      label: 'Approval levels, typical',
      hint: 'Levels of sign-off a typical gate needs: the mean over every gate each deliverable passes. The Organization view shows the same figure',
      group: 'Structure',
      unit: 'count',
      values: approvals.map((a) => a.typical),
    },
    {
      id: 'approvalLevels',
      label: 'Approval levels, highest',
      hint: 'Most levels of sign-off any one person needs at a gate',
      group: 'Structure',
      unit: 'count',
      values: structures.map((s) => s.maxApprovalLevels),
    },
  ];
  return specs.map((spec) => ({
    ...spec,
    deltas: spec.values.map((v, i) => (i === 0 ? NaN : v - (spec.values[0] ?? NaN))),
  }));
}

/** "13.9", "55 d", "410%", "0.85/wk". */
export function formatDifference(unit: DifferenceUnit, value: number): string {
  if (!Number.isFinite(value)) return '–';
  if (unit === 'itemDays') return formatDays(value);
  if (unit === 'share') return `${Math.round(value * 100)}%`;
  if (unit === 'perWeek') return `${value.toFixed(2)}/wk`;
  return formatCount(value);
}

/** Signed difference in the row's unit: "-55 d", "+2.5", "+30 pts"; "same" when it rounds to nothing; "" when not known. */
export function formatDifferenceDelta(unit: DifferenceUnit, delta: number): string {
  if (!Number.isFinite(delta)) return '';
  const size = Math.abs(delta);
  if (unit === 'perWeek') {
    const shown = size.toFixed(2);
    return Number(shown) === 0 ? 'same' : `${delta > 0 ? '+' : '-'}${shown}/wk`;
  }
  const rounded = unit === 'share' ? Math.round(size * 100) : unit === 'itemDays' && size >= 10 ? Math.round(size) : Math.round(size * 10) / 10;
  if (rounded === 0) return 'same';
  const text = unit === 'itemDays' ? formatDays(size) : unit === 'share' ? `${rounded} pts` : formatCount(size);
  return `${delta > 0 ? '+' : '-'}${text}`;
}

/** Waiting the structure causes directly. */
const DIRECT_CAUSES: { cause: keyof StageDays; noun: string }[] = [
  { cause: 'handoff', noun: 'hand-off days' },
  { cause: 'approval', noun: 'approval days' },
  { cause: 'queued', noun: 'queued days' },
];

/**
 * The largest differences in waiting between a variant and a reference, as
 * short phrases, biggest first: ["55 fewer hand-off days", "38 fewer approval
 * days"]. Only hand-off, approval and queued days are named: blocked days are
 * a knock-on effect (an item waiting for another that is itself held up), so
 * they are named only when none of the direct causes differs. Differences
 * under one day are left out; empty when the causes are not known or nothing
 * differs.
 */
export function mainDifferences(variant: CauseProfile, reference: CauseProfile, limit = 3): string[] {
  const a = variant.days;
  const b = reference.days;
  if (!a || !b) return [];
  const phrases = (causes: typeof DIRECT_CAUSES) =>
    causes
      .map(({ cause, noun }) => ({ noun, delta: a[cause] - b[cause] }))
      .filter((d) => Math.abs(d.delta) >= 1)
      .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
      .slice(0, limit)
      .map((d) => `${Math.round(Math.abs(d.delta))} ${d.delta < 0 ? 'fewer' : 'more'} ${d.noun}`);
  const direct = phrases(DIRECT_CAUSES);
  return direct.length > 0 ? direct : phrases([{ cause: 'blocked', noun: 'blocked days' }]);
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
    'queuedDays',
    'blockedDays',
    'handoffDays',
    'approvalDays',
    'leadTimeDays',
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
      s.causeDays?.queued ?? '',
      s.causeDays?.blocked ?? '',
      s.causeDays?.handoff ?? '',
      s.causeDays?.approval ?? '',
      s.causeDays?.leadTime ?? '',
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
    meanCauseDays: result.meanCauseDays ?? null,
    meanPeakLoad: result.meanPeakLoad ?? null,
  };
  return JSON.stringify(summary, (_key, value: unknown) => (typeof value === 'number' && !Number.isFinite(value) ? null : value), 2);
}

// ---------------------------------------------------------------------------
// Opening single runs
// ---------------------------------------------------------------------------

/**
 * Why the Median / P80 / Worst run buttons cannot be used, or null when they
 * can. A batch read back after a reload has its summary but not its runs; a
 * batch of an edited scenario has runs that no longer belong to it.
 */
export function openRunBlocker(stale: boolean, restored: boolean): string | null {
  if (stale) return 'These runs belong to the scenario before it was edited, so they cannot be opened.';
  if (restored) {
    return 'This batch was restored after a reload. Only its summary was saved, not its single runs, so there is no run to open.';
  }
  return null;
}
