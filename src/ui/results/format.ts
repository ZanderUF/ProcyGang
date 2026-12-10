/**
 * Number formatting for the results panel. Time is in working days, five per
 * week; day 0 is in week 1.
 */
import type { MetricKey } from '../../engine/types';

export const NO_VALUE = '–';

export type MetricUnit = 'days' | 'cost' | 'count' | 'share';

export function metricUnit(key: MetricKey): MetricUnit {
  if (key === 'cost') return 'cost';
  if (key === 'escapedDefects') return 'count';
  if (key === 'peakUtilization') return 'share';
  return 'days';
}

/** Week number a day falls in: days 0–4 are week 1. */
export function weekOf(day: number): number {
  return Math.floor(day / 5) + 1;
}

/** "week 21". A day that never comes (Infinity) is "never". */
export function formatWeek(day: number): string {
  if (Number.isNaN(day)) return NO_VALUE;
  if (!Number.isFinite(day)) return 'never';
  return `week ${weekOf(day)}`;
}

/** "wk 21", for axis labels. */
export function formatWeekShort(day: number): string {
  if (Number.isNaN(day)) return NO_VALUE;
  if (!Number.isFinite(day)) return 'never';
  return `wk ${weekOf(day)}`;
}

function trimmed(n: number, digits: number): string {
  const text = n.toFixed(digits);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** "104 d", "7.5 d". One decimal under 10 days, none from 10 up. */
export function formatDays(days: number): string {
  if (Number.isNaN(days)) return NO_VALUE;
  if (!Number.isFinite(days)) return 'never';
  return `${trimmed(days, Math.abs(days) < 10 ? 1 : 0)} d`;
}

/** Whole number with thousands separators: 182400 -> "182,400". */
export function formatInt(n: number): string {
  if (!Number.isFinite(n)) return NO_VALUE;
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return sign + String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Cost in abstract units, whole, with thousands separators. */
export function formatCost(cost: number): string {
  return formatInt(cost);
}

/** A share (0..1) as a whole percentage: 0.213 -> "21%". */
export function formatPercent(share: number): string {
  if (!Number.isFinite(share)) return NO_VALUE;
  return `${Math.round(share * 100)}%`;
}

/** A count that may be a mean or percentile: "2", "1.4". */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return NO_VALUE;
  return trimmed(n, 1);
}

/** A metric value in its real unit, long form: "week 23", "182,400", "1.4 defects", "96%". */
export function formatMetric(key: MetricKey, value: number): string {
  switch (metricUnit(key)) {
    case 'days':
      return formatWeek(value);
    case 'cost':
      return formatCost(value);
    case 'count':
      return Number.isFinite(value) ? `${formatCount(value)} ${value === 1 ? 'defect' : 'defects'}` : NO_VALUE;
    case 'share':
      return formatPercent(value);
  }
}

/** Short form for axes and tables: "wk 23", "182,400", "1.4", "96%". */
export function formatMetricShort(key: MetricKey, value: number): string {
  switch (metricUnit(key)) {
    case 'days':
      return formatWeekShort(value);
    case 'cost':
      return formatCost(value);
    case 'count':
      return formatCount(value);
    case 'share':
      return formatPercent(value);
  }
}

/** Long form with the day in brackets for day metrics: "week 23 (day 112)". */
export function formatMetricDetail(key: MetricKey, value: number): string {
  if (metricUnit(key) === 'days' && Number.isFinite(value)) {
    return `${formatWeek(value)} (day ${trimmed(value, 0)})`;
  }
  return formatMetric(key, value);
}

/** A range of metric values, for a histogram bar: "day 100–105", "180,000–184,000", "90–95%". */
export function formatRange(key: MetricKey, from: number, to: number): string {
  switch (metricUnit(key)) {
    case 'days': {
      const digits = to - from < 1 ? 1 : 0;
      // The range is [from, to): its last week is the one just before `to`.
      const lastWeek = weekOf(Math.max(from, to - 1e-9));
      const weeks = lastWeek > weekOf(from) ? `${formatWeek(from)}–${lastWeek}` : formatWeek(from);
      return `day ${trimmed(from, digits)}–${trimmed(to, digits)} (${weeks})`;
    }
    case 'cost':
      return `${formatCost(from)}–${formatCost(to)}`;
    case 'count':
      return `${trimmed(from, 1)}–${trimmed(to, 1)} defects`;
    case 'share':
      return `${trimmed(from * 100, 0)}–${trimmed(to * 100, 0)}%`;
  }
}

/** "1.2 s", "340 ms". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return NO_VALUE;
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
