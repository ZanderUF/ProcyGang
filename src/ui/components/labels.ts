/**
 * Wording that must read the same in every view. Defined once here; the
 * setup editors, the organization view and the results import it.
 */

/**
 * Name of an organization structure, the same wherever a variant is listed:
 * the sidebar, the Organization view, the dashboard and the comparison. It is
 * always read from the organization's current `preset` (hand edits make it
 * 'custom'), never from the variant's name or a stored result.
 */
const STRUCTURE_LABELS: Record<string, string> = {
  product: 'Product team',
  functional: 'Functional',
  matrix: 'Matrix',
  hybrid: 'Hybrid',
  custom: 'Custom',
};

export function structureLabel(preset: string): string {
  return STRUCTURE_LABELS[preset] ?? preset;
}

/** Name of the `peakUtilization` metric, wherever it is offered or shown. */
export const PEAK_LOAD_LABEL = 'Peak four-week load';

/** What a value of that metric means, for hints and tooltips. */
export const PEAK_LOAD_HINT =
  'Highest load of any one person over four weeks in a row, waiting work included. 100% = fully busy with nothing waiting.';

/** Week number a day falls in. Five working days per week; days 0-4 are week 1. */
export function weekOfDay(day: number): number {
  return Math.floor(day / 5) + 1;
}

function trimmed(n: number, digits: number): string {
  const f = 10 ** digits;
  return String(Math.round(n * f) / f);
}

/**
 * A deadline day as text, the same in every view. A deadline is the END of a
 * day, so a day that closes a week is named by that week:
 *   deadlineLabel(100) -> "end of week 20 (day 100)"
 *   deadlineLabel(52)  -> "day 52 (week 11)"
 * A day that is not a number gives "–"; one that never comes gives "never".
 */
export function deadlineLabel(day: number): string {
  if (Number.isNaN(day)) return '–';
  if (!Number.isFinite(day)) return 'never';
  if (day > 0 && day % 5 === 0) return `end of week ${day / 5} (day ${day})`;
  return `day ${trimmed(day, 1)} (week ${weekOfDay(day)})`;
}

/**
 * The same deadline with the day in brackets left out, for labels with little
 * room: "end of week 20", "day 52".
 */
export function deadlineLabelShort(day: number): string {
  if (Number.isNaN(day)) return '–';
  if (!Number.isFinite(day)) return 'never';
  if (day > 0 && day % 5 === 0) return `end of week ${day / 5}`;
  return `day ${trimmed(day, 1)}`;
}
