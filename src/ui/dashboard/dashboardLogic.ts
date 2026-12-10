/**
 * Pure view logic for the dashboard: what each tile shows, worked out from a
 * scenario and (when there is one) its latest batch. No React, no stores.
 */
import type { HistogramBin, MetricKey, MetricStats, Scenario, StageDays } from '../../engine';
import { skillLabel } from '../../model';
import type { ValidationIssue } from '../../model';
import {
  NO_VALUE,
  formatDays,
  formatInt,
  formatMetric,
  formatMetricShort,
  formatPercent,
  formatTarget,
  formatTargetShort,
  presetLabel,
} from '../results/format';
import { metricLabel, primaryMetric, targetFor, unreachedFromStats } from '../results/logic';
import type { BatchEntry } from '../results/resultsStore';

export type PercentileKey = 'p50' | 'p80' | 'p90';

/** The percentile the scorecard scores on; anything unsupported is scored as P80, as the engine does. */
export function percentileKey(scenario: Scenario): PercentileKey {
  return scenario.scorecard.percentile === 50 ? 'p50' : scenario.scorecard.percentile === 90 ? 'p90' : 'p80';
}

/** 0..1, with anything that is not a number as 0. */
export function clampShare(share: number): number {
  return Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
}

// ---------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------

export interface SparkPaths {
  /** Outline of the distribution, left to right. */
  line: string;
  /** The same outline closed along the baseline, for the fill. */
  area: string;
}

function num(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/**
 * A histogram as a filled outline `width` by `height`: one point per bin, at
 * the middle of the bin, the tallest bin touching the top. Null when there is
 * nothing to draw (no bins, or every run gave the same value).
 */
export function sparkPaths(bins: readonly HistogramBin[], width: number, height: number): SparkPaths | null {
  if (bins.length < 2) return null;
  const max = Math.max(...bins.map((b) => b.count));
  if (!(max > 0)) return null;
  const points = bins.map((b, i) => {
    const x = ((i + 0.5) / bins.length) * width;
    const y = height - (b.count / max) * height;
    return `${num(x)} ${num(y)}`;
  });
  const line = `M0 ${num(height)} L${points.join(' L')} L${num(width)} ${num(height)}`;
  return { line, area: `${line} Z` };
}

export type TargetMark = { side: 'inside'; x: number } | { side: 'below' } | { side: 'above' };

/**
 * Where a target falls on a sparkline of `width`: an x inside the range of
 * the runs, or which side of every run it lies on. Null when it cannot be placed.
 */
export function targetMark(bins: readonly HistogramBin[], target: number, width: number): TargetMark | null {
  const first = bins[0];
  const last = bins[bins.length - 1];
  if (!first || !last || !Number.isFinite(target)) return null;
  const from = first.from;
  const to = last.to;
  if (!(to > from)) return null;
  if (target < from) return { side: 'below' };
  if (target > to) return { side: 'above' };
  return { side: 'inside', x: ((target - from) / (to - from)) * width };
}

// ---------------------------------------------------------------------------
// Score and objectives
// ---------------------------------------------------------------------------

export interface ObjectiveTile {
  id: string;
  label: string;
  metric: MetricKey;
  /** "P80". */
  percentile: string;
  /** The percentile value in plain units ("week 23"); a dash without a batch. */
  value: string;
  /** "end of week 26 (day 130)". */
  target: string;
  /** Whether the percentile value meets the target; null without a batch. */
  onTarget: boolean | null;
  /** Share of runs at or under the target, as text; null when not known. */
  onTargetShare: string | null;
  /** 0..100; null without a batch. */
  score: number | null;
  /** Lowest and highest run, short form; null without a batch or without finite runs. */
  low: string | null;
  high: string | null;
  bins: HistogramBin[];
  targetValue: number;
  /** What the sparkline shows, in words. */
  sparkText: string;
}

function finiteStats(stats: MetricStats | undefined): stats is MetricStats {
  return stats !== undefined && Number.isFinite(stats.min) && Number.isFinite(stats.max);
}

/** One tile per scorecard objective, in scorecard order. */
export function objectiveTiles(scenario: Scenario, entry: BatchEntry | undefined): ObjectiveTile[] {
  const pKey = percentileKey(scenario);
  const percentile = pKey.toUpperCase();
  return scenario.scorecard.objectives.map((o) => {
    const scored = entry?.result.score.objectives.find((x) => x.id === o.id);
    const stats = entry?.stats[o.metric];
    const share = entry?.result.probOnTarget[o.id];
    const has = finiteStats(stats);
    const low = has ? formatMetricShort(o.metric, stats.min) : null;
    const high = has ? formatMetricShort(o.metric, stats.max) : null;
    const target = formatTarget(o.metric, o.target);
    const bins = has ? stats.histogram : [];
    let sparkText = 'No batch yet.';
    if (entry) {
      if (!has) sparkText = 'No run gave a value.';
      else if (stats.min === stats.max) sparkText = `Every run gave ${formatMetric(o.metric, stats.min)}.`;
      else {
        const peak = bins.reduce<HistogramBin | null>((best, b) => (best === null || b.count > best.count ? b : best), null);
        const most = peak ? `, most often near ${formatMetricShort(o.metric, (peak.from + peak.to) / 2)}` : '';
        const mark = targetMark(bins, o.target, 1);
        const where =
          mark === null || mark.side === 'inside'
            ? `Target ${target} is marked.`
            : mark.side === 'below'
              ? `Target ${target} is below every run.`
              : `Target ${target} is above every run.`;
        sparkText = `Spread of ${formatInt(entry.result.n)} runs from ${low} to ${high}${most}. ${where}`;
      }
    }
    return {
      id: o.id,
      label: o.label,
      metric: o.metric,
      percentile,
      value: scored ? formatMetric(o.metric, scored.value) : NO_VALUE,
      target,
      onTarget: scored ? scored.value <= o.target : null,
      onTargetShare: share !== undefined ? formatPercent(share) : null,
      score: scored ? scored.score : null,
      low,
      high,
      bins,
      targetValue: o.target,
      sparkText,
    };
  });
}

// ---------------------------------------------------------------------------
// Compare structures
// ---------------------------------------------------------------------------

export interface VariantInput {
  scenario: Scenario;
  entry: BatchEntry | undefined;
  stale: boolean;
}

export interface VariantRow {
  id: string;
  name: string;
  /** "Matrix", "Product team"… */
  structure: string;
  active: boolean;
  stale: boolean;
  /** Rounded score, or null without a batch. */
  score: number | null;
  /** "wk 27" for the headline date, or a dash. */
  figure: string;
}

/**
 * One row per variant of a family: the scored ones best first, then the ones
 * without a batch in their own order. The headline figure is the scorecard
 * percentile of `primaryMetric` of the active scenario (the first milestone
 * the scorecard scores, else the finish).
 */
export function variantRows(variants: readonly VariantInput[], active: Scenario): VariantRow[] {
  const primary = primaryMetric(active);
  const pKey = percentileKey(active);
  const rows = variants.map(({ scenario, entry, stale }, index) => {
    const value = entry?.stats[primary]?.[pKey];
    return {
      index,
      row: {
        id: scenario.id,
        name: scenario.name,
        structure: presetLabel(scenario.org.preset),
        active: scenario.id === active.id,
        stale,
        score: entry ? Math.round(entry.result.score.total) : null,
        figure: value !== undefined ? formatMetricShort(primary, value) : NO_VALUE,
      } satisfies VariantRow,
    };
  });
  rows.sort((a, b) => {
    if (a.row.score === null || b.row.score === null) {
      if (a.row.score === b.row.score) return a.index - b.index;
      return a.row.score === null ? 1 : -1;
    }
    return b.row.score - a.row.score || a.index - b.index;
  });
  return rows.map((r) => r.row);
}

/** "P80 of Time to first prototype", the caption of the figure column. */
export function variantFigureLabel(active: Scenario): string {
  return `${percentileKey(active).toUpperCase()} of ${metricLabel(active, primaryMetric(active)).toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// Team load
// ---------------------------------------------------------------------------

/** Busy for this share of the project or more is flagged, as in the results panel. */
export const OVERLOAD = 0.9;

export interface PersonLoad {
  id: string;
  name: string;
  skill: string;
  /** Mean share of the project spent working; null without a figure. */
  share: number | null;
  over: boolean;
}

export interface TeamLoad {
  rows: PersonLoad[];
  /** People not listed because of `limit`. */
  hidden: number;
}

/**
 * People with their mean busy share, busiest first, at most `limit`. Without
 * a batch everyone is listed in the organization's order with no figure.
 */
export function teamLoad(
  scenario: Scenario,
  meanUtilization: Record<string, number> | undefined,
  limit: number,
): TeamLoad {
  const rows: PersonLoad[] = scenario.org.people.map((p) => {
    const share = meanUtilization?.[p.id];
    const known = share !== undefined && Number.isFinite(share);
    return { id: p.id, name: p.name, skill: skillLabel(p.skill), share: known ? share : null, over: known && share >= OVERLOAD };
  });
  if (meanUtilization) {
    // Array.prototype.sort is stable: equal shares keep the organization's order.
    rows.sort((a, b) => (b.share ?? -1) - (a.share ?? -1));
  }
  const shown = rows.slice(0, Math.max(0, limit));
  return { rows: shown, hidden: rows.length - shown.length };
}

// ---------------------------------------------------------------------------
// Where time goes
// ---------------------------------------------------------------------------

export type TimeCause = keyof StageDays;

export interface TimePart {
  cause: TimeCause;
  label: string;
  hint: string;
  /** Mean item-days per run; NaN without a figure. */
  days: number;
  /** Share of all item-days, 0..1. */
  share: number;
  daysText: string;
  shareText: string;
}

const TIME_CAUSES: { cause: TimeCause; label: string; hint: string }[] = [
  { cause: 'active', label: 'Working', hint: 'Being worked on by a person' },
  { cause: 'queued', label: 'Queued', hint: 'Ready, waiting for a free person or a work-in-progress slot' },
  { cause: 'handoff', label: 'Hand-off', hint: 'Moving between groups, or waiting for a shared specialist' },
  { cause: 'approval', label: 'Approval', hint: 'In a gate, waiting for approval' },
  { cause: 'blocked', label: 'Blocked', hint: 'Waiting for another deliverable it depends on' },
  { cause: 'leadTime', label: 'Lead time', hint: 'In a wait stage, such as a supplier lead time' },
];

/**
 * Item-days by cause as parts of one bar, always in the same order. Without
 * figures (no batch, or a batch whose runs did not record them) every part
 * is a dash and the total is 0.
 */
export function timeParts(days: StageDays | null | undefined): { parts: TimePart[]; total: number } {
  let total = 0;
  if (days) {
    for (const { cause } of TIME_CAUSES) {
      const v = days[cause];
      if (Number.isFinite(v) && v > 0) total += v;
    }
  }
  const parts = TIME_CAUSES.map(({ cause, label, hint }) => {
    const raw = days ? days[cause] : NaN;
    const value = Number.isFinite(raw) ? Math.max(0, raw) : NaN;
    const share = total > 0 && Number.isFinite(value) ? value / total : 0;
    return {
      cause,
      label,
      hint,
      days: value,
      share,
      daysText: days ? formatDays(value) : NO_VALUE,
      shareText: total > 0 ? formatPercent(share) : NO_VALUE,
    };
  });
  return { parts, total };
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export interface MilestoneRow {
  id: string;
  name: string;
  p50: string;
  p80: string;
  /** "end of week 26", or "none set". */
  target: string;
  /** P80 against the target; null without a batch or a target. */
  onTarget: boolean | null;
  /** Runs in which it was never reached. */
  unreached: number;
}

/** Every milestone of the project, then the finish, with P50, P80 and target. */
export function milestoneRows(scenario: Scenario, entry: BatchEntry | undefined): MilestoneRow[] {
  const keys: { id: string; name: string; key: MetricKey }[] = scenario.project.milestones.map((m) => ({
    id: m.id,
    name: m.name,
    key: `milestone:${m.id}`,
  }));
  keys.push({ id: '(finish)', name: 'Project finish', key: 'finishDay' });
  return keys.map(({ id, name, key }) => {
    const stats = entry?.stats[key];
    const target = targetFor(scenario, key);
    return {
      id,
      name,
      p50: stats ? formatMetricShort(key, stats.p50) : NO_VALUE,
      p80: stats ? formatMetricShort(key, stats.p80) : NO_VALUE,
      target: target ? formatTargetShort(key, target.value) : 'none set',
      onTarget: stats && target ? stats.p80 <= target.value : null,
      unreached: entry && stats ? unreachedFromStats(entry.result.n, stats) : 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export interface CheckArea {
  id: string;
  label: string;
  errors: number;
  warnings: number;
}

export interface CheckSummary {
  areas: CheckArea[];
  /** Areas with no error. */
  passed: number;
  total: number;
  errors: number;
  warnings: number;
}

const CHECK_AREAS: { id: string; label: string; heads: string[] }[] = [
  { id: 'project', label: 'Project', heads: ['project', 'seed'] },
  { id: 'deliverables', label: 'Deliverables', heads: ['deliverables'] },
  { id: 'processes', label: 'Processes', heads: ['processes'] },
  { id: 'milestones', label: 'Milestones', heads: ['milestones'] },
  { id: 'org', label: 'Organization', heads: ['org'] },
  { id: 'rules', label: 'Rules', heads: ['rules'] },
  { id: 'scorecard', label: 'Scorecard', heads: ['scorecard'] },
];

/**
 * Validation issues grouped by the part of the setup they belong to (the
 * first step of the issue's path). A part passes when it has no error;
 * warnings do not fail it. Issues that name no known part are counted under
 * "Other", which is listed only when it has any.
 */
export function checkSummary(issues: readonly ValidationIssue[]): CheckSummary {
  const areas: CheckArea[] = CHECK_AREAS.map(({ id, label }) => ({ id, label, errors: 0, warnings: 0 }));
  const other: CheckArea = { id: 'other', label: 'Other', errors: 0, warnings: 0 };
  for (const issue of issues) {
    const head = issue.path?.split('.')[0];
    const index = CHECK_AREAS.findIndex((a) => head !== undefined && a.heads.includes(head));
    const area = areas[index] ?? other;
    if (issue.level === 'error') area.errors++;
    else area.warnings++;
  }
  if (other.errors + other.warnings > 0) areas.push(other);
  return {
    areas,
    passed: areas.filter((a) => a.errors === 0).length,
    total: areas.length,
    errors: areas.reduce((sum, a) => sum + a.errors, 0),
    warnings: areas.reduce((sum, a) => sum + a.warnings, 0),
  };
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

export type BannerKind = 'running' | 'error' | 'missing' | 'stale';

export interface BannerInput {
  hasEntry: boolean;
  stale: boolean;
  status: 'idle' | 'running' | 'error';
  /** The batch error belongs to the scenario on the dashboard. */
  errorIsMine: boolean;
}

/** Which banner the dashboard shows, or null when the results are current. */
export function bannerKind({ hasEntry, stale, status, errorIsMine }: BannerInput): BannerKind | null {
  if (status === 'running') return 'running';
  if (status === 'error' && errorIsMine) return 'error';
  if (!hasEntry) return 'missing';
  if (stale) return 'stale';
  return null;
}
