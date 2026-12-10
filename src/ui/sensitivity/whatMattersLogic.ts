/** View logic of "What matters most": pure functions, no React. */
import { formatInputValue, rollupByEntity, rollupByGroup } from '../../model';
import type {
  InputDef,
  InputGroup,
  InputSensitivity,
  SensitivityLevel,
  SensitivityProgress,
  SensitivityResult,
  SensitivityRollup,
  SetupTab,
} from '../../model';
import { formatCost, formatCount, formatInt, formatPercent } from '../results/format';

export interface ListFilter {
  /** Only the inputs of the 'basic' tier. */
  basicOnly: boolean;
  /** False leaves out the scorecard's own settings (targets, weights). */
  scorecard: boolean;
  /** Only the inputs of one group, or null for all. */
  group: InputGroup | null;
}

export const NO_FILTER: ListFilter = { basicOnly: false, scorecard: true, group: null };

export function filterInputs(inputs: readonly InputSensitivity[], filter: ListFilter): InputSensitivity[] {
  return inputs.filter(
    (i) =>
      (!filter.basicOnly || i.def.tier === 'basic') &&
      (filter.scorecard || i.def.group !== 'scorecard') &&
      (filter.group === null || i.def.group === filter.group),
  );
}

/** One row of the list at any level. */
export interface MatterRow {
  key: string;
  label: string;
  /** Second line: what the input belongs to, or the group of an item. */
  sub: string;
  /** Current value and the nudge tried, or how many inputs the row stands for. */
  detail: string;
  /** Score points on the left bar and on the right bar (signed). */
  left: number;
  right: number;
  swing: number;
  /** "Helps", "Hurts", "Mixed" or "". */
  raising: string;
  /** The metric that moved most, in plain units. */
  moved: string;
  /** Where to edit it; null for a row with no single place. */
  edit: InputDef['where'] | null;
  /** What `focusInput` is given for it: the input's path, or for an item its largest input. */
  editPath: string | null;
  /** For a group row: the group to list the inputs of. */
  group: InputGroup | null;
  clear: boolean;
}

export interface MatterList {
  /** Rows with a clear effect, largest swing first. */
  rows: MatterRow[];
  /** Rows at or under the noise floor. */
  unclear: MatterRow[];
  /** Largest bar among all rows, for a common scale (at least 1). */
  scale: number;
}

/** "+13.1", "−9.5", "0". */
export function signed(points: number): string {
  if (!Number.isFinite(points)) return '–';
  const rounded = Math.round(points * 10) / 10;
  if (rounded === 0) return '0';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(1)}`;
}

/** "38.0": score points to one decimal. */
export function points(value: number): string {
  return Number.isFinite(value) ? value.toFixed(1) : '–';
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The current value and the two values tried: "3 d → 2.4 d / 3.6 d". A
 * distribution is scaled as a whole: "28–42–64 person-days → ×0.8 / ×1.2".
 * At a limit only one side moves: "1 → 2 (cannot go lower)".
 */
export function nudgeText(input: Pick<InputSensitivity, 'def' | 'value' | 'low' | 'high'>): string {
  const { def, value, low, high } = input;
  const now = formatInputValue(def, value);
  if (def.kind === 'distribution') return `${now} → ×0.8 / ×1.2`;
  if (same(low, value)) return `${now} → ${formatInputValue(def, high)} (cannot go lower)`;
  if (same(high, value)) return `${now} → ${formatInputValue(def, low)} (cannot go higher)`;
  return `${now} → ${formatInputValue(def, low)} / ${formatInputValue(def, high)}`;
}

function metricNumber(metric: string, value: number): string {
  if (!Number.isFinite(value)) return 'never';
  if (metric === 'cost') return formatCost(value);
  if (metric === 'escapedDefects') return formatCount(value);
  if (metric === 'peakUtilization') return formatPercent(value);
  return `day ${formatInt(value)}`;
}

/**
 * The metric that moved most, with the lower value first: "Finish date: day
 * 262 → day 281". When the percentile did not move, the mean is shown.
 */
export function movedText(input: Pick<InputSensitivity, 'def' | 'topMetric'>): string {
  const m = input.topMetric;
  if (!m) return input.def.affectsSimulation ? 'No metric moved' : 'Same runs, scored differently';
  const at = [metricNumber(m.metric, m.low), metricNumber(m.metric, m.high)];
  if (at[0] !== at[1]) return `${m.label}: ${at[0]} → ${at[1]}`;
  const mean = [metricNumber(m.metric, m.meanLow), metricNumber(m.metric, m.meanHigh)];
  if (mean[0] !== mean[1]) return `${m.label}, mean: ${mean[0]} → ${mean[1]}`;
  return `${m.label}: under a rounding step`;
}

export function raisingText(input: Pick<InputSensitivity, 'direction'>): string {
  switch (input.direction) {
    case 'helps':
      return 'Helps';
    case 'hurts':
      return 'Hurts';
    case 'mixed':
      return 'Mixed';
    default:
      return '';
  }
}

function inputRow(input: InputSensitivity): MatterRow {
  return {
    key: input.def.path,
    label: input.def.label,
    sub: input.def.entityLabel,
    detail: nudgeText(input),
    left: input.deltaLow,
    right: input.deltaHigh,
    swing: input.swing,
    raising: raisingText(input),
    moved: movedText(input),
    edit: input.def.where,
    editPath: input.def.path,
    group: null,
    clear: input.clear,
  };
}

function rollupRow(row: SensitivityRollup, level: SensitivityLevel): MatterRow {
  const first = row.inputs[0];
  return {
    key: row.key,
    label: row.label,
    sub: row.sub,
    detail: `${row.clearCount} of ${row.count} with a clear effect`,
    left: -row.loss,
    right: row.gain,
    swing: row.swing,
    raising: '',
    moved: row.top
      ? `${level === 'groups' ? `${row.top.def.entityLabel}: ` : ''}${row.top.def.label} (${points(row.top.swing)})`
      : '',
    edit: level === 'items' && first ? first.def.where : null,
    editPath: level === 'items' && first ? (row.top ?? first).def.path : null,
    group: level === 'groups' ? row.group : null,
    clear: row.clearCount > 0,
  };
}

/** The list at one level, after the filter. */
export function matterList(
  result: Pick<SensitivityResult, 'inputs'>,
  level: SensitivityLevel,
  filter: ListFilter,
): MatterList {
  const inputs = filterInputs(result.inputs, filter);
  const all =
    level === 'inputs'
      ? inputs.map(inputRow)
      : (level === 'items' ? rollupByEntity({ inputs }) : rollupByGroup({ inputs })).map((r) => rollupRow(r, level));
  let scale = 1;
  for (const row of all) scale = Math.max(scale, Math.abs(row.left), Math.abs(row.right));
  return { rows: all.filter((r) => r.clear), unclear: all.filter((r) => !r.clear), scale };
}

/** Width of a bar as a share of its half of the chart, 0..1. */
export function barShare(value: number, scale: number): number {
  if (!Number.isFinite(value) || !(scale > 0)) return 0;
  return Math.min(1, Math.abs(value) / scale);
}

/** Column headings that change with the level. */
export function headings(level: SensitivityLevel): { name: string; detail: string; left: string; right: string; swing: string; moved: string } {
  if (level === 'inputs') {
    return {
      name: 'Input',
      detail: 'Value now → values tried',
      left: 'Lower value',
      right: 'Higher value',
      swing: 'Swing',
      moved: 'Moved most',
    };
  }
  return {
    name: level === 'items' ? 'Item' : 'Group',
    detail: 'Inputs',
    left: 'Worse nudges',
    right: 'Better nudges',
    swing: 'Combined',
    moved: 'Largest input (swing)',
  };
}

export function nounFor(level: SensitivityLevel, count: number): string {
  const one = level === 'inputs' ? 'input' : level === 'items' ? 'item' : 'group';
  return count === 1 ? one : `${one}s`;
}

/** "Trying each input: 12,300 of 49,800 runs". */
export function progressText(progress: SensitivityProgress): string {
  const what =
    progress.phase === 'baseline'
      ? 'Running the scenario as it is'
      : progress.phase === 'noise'
        ? 'Measuring run-to-run noise'
        : progress.phase === 'screen'
          ? 'Trying each input'
          : 'Running the top inputs in full';
  if (progress.total <= 0) return 'Starting';
  return `${what}: ${formatInt(progress.done)} of ${formatInt(progress.total)} runs`;
}

const TAB_LABELS: Record<SetupTab, string> = {
  project: 'Project',
  deliverables: 'Deliverables',
  processes: 'Processes',
  milestones: 'Milestones',
  rules: 'Rules',
  scorecard: 'Scorecard',
  io: 'Import / export',
};

/** Where the Edit action goes, in words: "Setup, Processes" or "Organization". */
export function editPlace(where: InputDef['where']): string {
  if (where.view === 'org') return 'Organization';
  return where.tab ? `Setup, ${TAB_LABELS[where.tab]}` : 'Setup';
}
