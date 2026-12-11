/**
 * Keeps the outcome of each scenario's last batch across reloads. Only the
 * aggregate is stored (score, statistics, means): the individual runs of a
 * 5,000-run batch are too big for localStorage. A restored batch therefore
 * shows its score, distributions and comparison, but cannot open single runs
 * or be re-scored; `BatchEntry.restored` marks it.
 */
import { nonFiniteReplacer as replacer, nonFiniteReviver as reviver } from '../../model/jsonNumbers';
import type { BatchEntry } from './resultsStore';

export const RESULTS_STORAGE_KEY = 'procygang.results.v1';

interface Saved {
  version: 1;
  entries: Record<string, BatchEntry>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Enough of a shape check that the panel can render the entry without throwing. */
export function isEntryLike(value: unknown): value is BatchEntry {
  if (!isRecord(value)) return false;
  const { result, stats, profile } = value;
  if (typeof value['scenarioId'] !== 'string') return false;
  if (typeof value['fingerprint'] !== 'string' || typeof value['scoreFingerprint'] !== 'string') return false;
  if (typeof value['both'] !== 'number' || typeof value['durationMs'] !== 'number') return false;
  if (!isRecord(stats) || !isRecord(profile) || !isRecord(result)) return false;
  for (const s of Object.values(stats)) {
    if (!isRecord(s) || !Array.isArray(s['histogram']) || typeof s['p50'] !== 'number') return false;
  }
  const score = result['score'];
  if (!isRecord(score) || typeof score['total'] !== 'number' || !Array.isArray(score['objectives'])) return false;
  if (typeof result['n'] !== 'number' || typeof result['baseSeed'] !== 'number') return false;
  if (typeof result['probOnSchedule'] !== 'number' || typeof result['probOnBudget'] !== 'number') return false;
  for (const key of ['stats', 'probOnTarget', 'meanUtilization', 'meanWaitDaysByStage'] as const) {
    if (!isRecord(result[key])) return false;
  }
  return typeof profile['handoffs'] === 'number' && typeof profile['peakLoad'] === 'number';
}

/** An entry without its individual runs: what is kept in storage, save points and project files. */
export function slimEntry(entry: BatchEntry): BatchEntry {
  return { ...entry, restored: true, result: { ...entry.result, summaries: [] } };
}

/**
 * An entry read back from outside (storage, a save point, a project file) for
 * scenario `id`, or null when it is not one. It has no runs, so it is marked
 * as restored.
 */
export function reviveEntry(value: unknown, id: string): BatchEntry | null {
  if (!isEntryLike(value)) return null;
  return {
    ...value,
    scenarioId: id,
    restored: true,
    usedWorker: value.usedWorker !== false,
    result: { ...value.result, summaries: [] },
  };
}

/** The entries as text, without their individual runs. */
export function encodeEntries(entries: Record<string, BatchEntry>): string {
  const slim: Record<string, BatchEntry> = {};
  for (const id of Object.keys(entries)) {
    const entry = entries[id];
    if (!entry) continue;
    slim[id] = slimEntry(entry);
  }
  const saved: Saved = { version: 1, entries: slim };
  return JSON.stringify(saved, replacer);
}

/** Entries read back from `encodeEntries` text. Anything unreadable or of another shape is dropped. */
export function decodeEntries(text: string | null | undefined): Record<string, BatchEntry> {
  if (!text) return {};
  try {
    const data: unknown = JSON.parse(text, reviver);
    if (!isRecord(data) || data['version'] !== 1 || !isRecord(data['entries'])) return {};
    const out: Record<string, BatchEntry> = {};
    for (const [id, value] of Object.entries(data['entries'])) {
      if (!isEntryLike(value) || value.scenarioId !== id) continue;
      out[id] = { ...value, restored: true, usedWorker: value.usedWorker !== false, result: { ...value.result, summaries: [] } };
    }
    return out;
  } catch {
    return {};
  }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadEntries(): Record<string, BatchEntry> {
  try {
    return decodeEntries(storage()?.getItem(RESULTS_STORAGE_KEY));
  } catch {
    return {};
  }
}

/** Best effort: a full or blocked store only means the results are not there after a reload. */
export function saveEntries(entries: Record<string, BatchEntry>): void {
  try {
    storage()?.setItem(RESULTS_STORAGE_KEY, encodeEntries(entries));
  } catch {
    // Ignored on purpose.
  }
}
