/**
 * How each kind of input is typed and shown: what the box holds while it is
 * not being edited, what a typed entry becomes, how a step changes it, and the
 * small texts beside it. Pure functions, no React: see inputFormat.test.ts.
 *
 * A chance or a share is stored as 0..1 and typed as a percentage; every
 * other number is typed in its own unit.
 */
import type { Distribution } from '../../engine/types';
import { formatInputValue } from '../../model';
import type { InputDef, InputKind } from '../../model';
import { resolveNumberEntry } from './fields';

/** The limits of a numeric input, in stored units. */
export interface NumberSpec {
  kind: InputKind;
  min?: number;
  max?: number;
  step?: number;
}

const NUMERIC_KINDS: readonly InputKind[] = [
  'chance',
  'share',
  'duration',
  'effort',
  'money',
  'count',
  'factor',
  'spread',
  'number',
];

export function isNumericKind(kind: InputKind): boolean {
  return NUMERIC_KINDS.includes(kind);
}

export function isPercentKind(kind: InputKind): boolean {
  return kind === 'chance' || kind === 'share';
}

/** Removes the noise of binary arithmetic: 0.1 × 100 is 10, not 10.000000000000002. */
function tidy(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

/** The stored value as the number the user types: 0.1 is 10 for a chance. */
export function toEntryNumber(kind: InputKind, value: number): number {
  return isPercentKind(kind) ? tidy(value * 100) : value;
}

/** The typed number as the stored value: 10 is 0.1 for a chance. */
export function fromEntryNumber(kind: InputKind, entry: number): number {
  return isPercentKind(kind) ? tidy(entry / 100) : entry;
}

/**
 * The text in the box while it is not being edited, without the unit (the
 * unit is shown beside the box): "10" for a chance of 0.1, "410,000" for
 * money, "1.25" for a factor. Empty for an input that has no value.
 */
export function formatEntry(kind: InputKind, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const n = toEntryNumber(kind, value);
  if (kind === 'money') return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(tidy(n));
}

/** What sits before and after the box, so the kind can be told without colour: "×", "%", "d". */
export function kindAffix(kind: InputKind, unit?: string): { prefix?: string; suffix?: string } {
  switch (kind) {
    case 'chance':
    case 'share':
      return { suffix: '%' };
    case 'duration':
      return { suffix: 'd' };
    case 'effort':
      return { suffix: 'pd' };
    case 'factor':
      return { prefix: '×' };
    case 'spread':
      return { prefix: '±' };
    case 'number':
      return unit ? { suffix: unit } : {};
    default:
      return {};
  }
}

/** The affix in words, for the tooltip and for screen readers. */
export function kindWords(kind: InputKind, unit?: string): string | undefined {
  switch (kind) {
    case 'chance':
      return 'percent chance';
    case 'share':
      return 'percent';
    case 'duration':
      return 'working days';
    case 'effort':
      return 'person-days';
    case 'money':
      return 'cost units';
    case 'factor':
      return 'multiplier';
    case 'spread':
      return 'spread';
    case 'count':
      return 'whole number';
    default:
      return unit;
  }
}

/** The typed text without the unit, the thousands separators and the spaces a user may have typed with it. */
function bareNumber(kind: InputKind, text: string): string {
  let t = text.trim().replace(/\s+/g, '');
  if (isPercentKind(kind)) t = t.replace(/%$/, '');
  else if (kind === 'duration') t = t.replace(/(days?|d)$/i, '');
  else if (kind === 'effort') t = t.replace(/(person-?days?|pd)$/i, '');
  else if (kind === 'factor') t = t.replace(/^[×x*]/i, '');
  else if (kind === 'spread') t = t.replace(/^±/, '');
  // "1,200,000" and "1,200.5", but not "1,5".
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) t = t.replace(/,/g, '');
  return t;
}

/**
 * What a typed entry becomes, in stored units, and what to tell the user when
 * that is not what they typed. `value: null` = not a number, keep the old
 * value. The limits and the rounding are those of `resolveNumberEntry`.
 */
export function parseEntry(text: string, spec: NumberSpec): { value: number | null; note?: string } {
  const { kind } = spec;
  const limits: { min?: number; max?: number; integer?: boolean } = { integer: kind === 'count' };
  if (spec.min !== undefined) limits.min = toEntryNumber(kind, spec.min);
  if (spec.max !== undefined) limits.max = toEntryNumber(kind, spec.max);
  const entry = resolveNumberEntry(bareNumber(kind, text), limits);
  const out: { value: number | null; note?: string } = {
    value: entry.value === null ? null : fromEntryNumber(kind, entry.value),
  };
  if (entry.note !== undefined) {
    // "the most this field takes is 100." reads as a percentage for a chance.
    out.note = isPercentKind(kind) ? entry.note.replace(/ is ([\d.,-]+)\.$/, ' is $1%.') : entry.note;
  }
  return out;
}

/**
 * The value one step up or down, in stored units and inside the limits. An
 * empty value steps to the lower limit. Whole numbers stay whole.
 */
export function stepEntry(spec: NumberSpec, value: number | null | undefined, direction: 1 | -1): number {
  const { kind, min, max } = spec;
  const step = spec.step ?? (isPercentKind(kind) ? 0.01 : 1);
  const fit = (n: number) => {
    let out = kind === 'count' ? Math.round(n) : tidy(n);
    if (max !== undefined && out > max) out = max;
    if (min !== undefined && out < min) out = min;
    return out;
  };
  if (value === null || value === undefined || !Number.isFinite(value)) return fit(min ?? 0);
  return fit(value + direction * step);
}

/** "15 d · 3 weeks" for five working days or more; nothing below that. */
export function weeksHint(days: number | null | undefined): string | undefined {
  if (days === null || days === undefined || !Number.isFinite(days) || days < 5) return undefined;
  const weeks = Math.round((days / 5) * 10) / 10;
  const show = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return `${show(Math.round(days * 100) / 100)} d · ${show(weeks)} ${weeks === 1 ? 'week' : 'weeks'}`;
}

/** "Default 10%": what the changed marker shows on hover and focus. */
export function defaultText(def: InputDef, fallback: unknown): string {
  return `Default ${formatInputValue(def, fallback)}`;
}

/** Inputs ranked this high by the sensitivity analysis are called out as "High impact". */
export const HIGH_IMPACT_RANKS = 10;

/** "High impact · #3" for the top ranks, "Impact · #14" below them. */
export function impactText(rank: number): string {
  return rank <= HIGH_IMPACT_RANKS ? `High impact · #${rank}` : `Impact · #${rank}`;
}

// ---------------------------------------------------------------------------
// Shape preview of a distribution
// ---------------------------------------------------------------------------

export interface ShapeOutline {
  /** SVG path of the outline, closed along the baseline. */
  path: string;
  /** True for a fixed value (or a spread of zero): one upright line. */
  spike: boolean;
}

/**
 * The outline of a distribution in a `width` × `height` box: an upright line
 * for a fixed value, a triangle for a three-point estimate, a skewed hump for
 * a lognormal. Each preview fills its own box, so it shows the shape, not the
 * size.
 */
export function shapeOutline(dist: Distribution, width: number, height: number): ShapeOutline {
  const top = 2;
  const base = height - 1;
  const r = (n: number) => Math.round(n * 10) / 10;
  const spike = (): ShapeOutline => ({ path: `M${r(width / 2)},${base} L${r(width / 2)},${top}`, spike: true });
  switch (dist.kind) {
    case 'fixed':
      return spike();
    case 'triangular': {
      const lo = Math.min(dist.min, dist.max);
      const hi = Math.max(dist.min, dist.max);
      const span = hi - lo;
      if (!(span > 0) || !Number.isFinite(span)) return spike();
      const pad = 3;
      const x = (v: number) => r(pad + ((Math.min(hi, Math.max(lo, v)) - lo) / span) * (width - 2 * pad));
      return { path: `M${x(lo)},${base} L${x(dist.mode)},${top} L${x(hi)},${base} Z`, spike: false };
    }
    case 'lognormal': {
      const sigma = dist.sigma;
      if (!(sigma > 0) || !(dist.median > 0) || !Number.isFinite(sigma)) return spike();
      // Density over the middle 98% or so, drawn on a linear axis so the long right tail shows.
      const lo = dist.median * Math.exp(-2.4 * sigma);
      const hi = dist.median * Math.exp(2.4 * sigma);
      const mu = Math.log(dist.median);
      const density = (v: number) => Math.exp(-((Math.log(v) - mu) ** 2) / (2 * sigma * sigma)) / v;
      const n = 24;
      const points: [number, number][] = [];
      let peak = 0;
      for (let i = 0; i <= n; i++) {
        const v = lo + ((hi - lo) * i) / n;
        const y = density(v);
        peak = Math.max(peak, y);
        points.push([v, y]);
      }
      const pad = 2;
      const px = (v: number) => r(pad + ((v - lo) / (hi - lo)) * (width - 2 * pad));
      const py = (y: number) => r(base - (y / peak) * (base - top));
      const line = points.map(([v, y]) => `L${px(v)},${py(y)}`).join(' ');
      return { path: `M${px(lo)},${base} ${line} L${px(hi)},${base} Z`, spike: false };
    }
  }
}

/** The shape in words, for screen readers. */
export function shapeWords(dist: Distribution): string {
  switch (dist.kind) {
    case 'fixed':
      return 'Fixed value, no spread';
    case 'triangular':
      return dist.min === dist.max ? 'Three-point estimate with no spread' : 'Three-point estimate, a spread of values';
    case 'lognormal':
      return dist.sigma > 0 ? 'Lognormal, a spread with a long tail of high values' : 'Lognormal with no spread';
  }
}
