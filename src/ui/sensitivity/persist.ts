/**
 * A sensitivity ranking as plain data, for project files, and read back from
 * one. The lookup by input path (`ranks`) is rebuilt from the result. The
 * shape is checked far enough that "What matters most" can draw a ranking
 * from a hand-edited file without throwing.
 */
import { sensitivityRanks } from '../../model';
import type { SensitivityResult } from '../../model';
import type { SensitivityEntry } from './sensitivityStore';

/** What is written for one ranking. */
export type SavedRanking = Omit<SensitivityEntry, 'ranks'>;

export function slimRanking(entry: SensitivityEntry): SavedRanking {
  const { ranks: _ranks, ...rest } = entry;
  return rest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numbers(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((k) => typeof value[k] === 'number');
}

function strings(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((k) => typeof value[k] === 'string');
}

function isDefLike(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!strings(value, ['path', 'entityPath', 'field', 'label', 'entityLabel', 'group', 'kind', 'tier'])) return false;
  if (typeof value['affectsSimulation'] !== 'boolean' || typeof value['rankable'] !== 'boolean') return false;
  if (value['options'] !== undefined && !Array.isArray(value['options'])) return false;
  const where = value['where'];
  return isRecord(where) && (where['view'] === 'setup' || where['view'] === 'org');
}

const SHIFT_NUMBERS = ['base', 'low', 'high', 'meanBase', 'meanLow', 'meanHigh'] as const;

function isShiftLike(value: unknown): boolean {
  return isRecord(value) && strings(value, ['metric', 'label']) && numbers(value, SHIFT_NUMBERS);
}

function isInputLike(value: unknown): boolean {
  if (!isRecord(value) || !isDefLike(value['def'])) return false;
  if (!numbers(value, ['scoreLow', 'scoreHigh', 'deltaLow', 'deltaHigh', 'swing', 'n'])) return false;
  if (typeof value['direction'] !== 'string' || typeof value['clear'] !== 'boolean') return false;
  const metrics = value['metrics'];
  if (!Array.isArray(metrics) || !metrics.every(isShiftLike)) return false;
  return value['topMetric'] === null || isShiftLike(value['topMetric']);
}

function isResultLike(value: unknown): value is SensitivityResult {
  if (!isRecord(value)) return false;
  if (!numbers(value, ['baseScore', 'percentile', 'runs', 'screenRuns', 'baseSeed', 'noiseFloor', 'screenNoiseFloor', 'simulated'])) {
    return false;
  }
  const { inputs, skipped } = value;
  if (!Array.isArray(inputs) || !inputs.every(isInputLike)) return false;
  return Array.isArray(skipped) && skipped.every((s) => isRecord(s) && isDefLike(s['def']) && typeof s['reason'] === 'string');
}

/** A ranking read back for scenario `id`, or null when the value is not one. */
export function reviveRanking(value: unknown, id: string): SensitivityEntry | null {
  if (!isRecord(value)) return null;
  const { result, simulation, scoring } = value;
  if (typeof simulation !== 'string' || typeof scoring !== 'string' || !isResultLike(result)) return null;
  return {
    scenarioId: id,
    result,
    ranks: sensitivityRanks(result),
    simulation,
    scoring,
    durationMs: typeof value['durationMs'] === 'number' ? value['durationMs'] : 0,
    usedWorker: value['usedWorker'] !== false,
  };
}
