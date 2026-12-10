/** Recorded source of model inputs (FR-P0): see `Scenario.sources`. */
import type { InputSource, Scenario } from '../engine/types';

/** The recorded source of the input at `path`: its own entry, else the `*` default, else none. */
export function inputSource(scenario: Scenario, path: string): InputSource | undefined {
  return scenario.sources?.[path] ?? scenario.sources?.['*'];
}

/**
 * Record that a user changed the inputs at `paths`. Only inputs that have a
 * recorded source are touched: a scenario without `sources` stays without,
 * and an input already marked manual keeps its note. Returns the same object
 * when nothing changes.
 */
export function markManual(scenario: Scenario, paths: readonly string[]): Scenario {
  const sources = scenario.sources;
  if (!sources) return scenario;
  let next: Record<string, InputSource> | undefined;
  for (const path of paths) {
    const current = sources[path] ?? sources['*'];
    if (!current || sources[path]?.source === 'manual') continue;
    next ??= { ...sources };
    next[path] = { source: 'manual' };
  }
  return next ? { ...scenario, sources: next } : scenario;
}
