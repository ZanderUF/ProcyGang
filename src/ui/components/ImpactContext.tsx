/**
 * The "impact" slot of an input field. A sensitivity analysis ranks inputs by
 * how much they move the score; whoever has that ranking provides it here and
 * every `InputField` under the provider shows "High impact · #3" on a ranked
 * input. With no provider (the default, null) nothing is shown.
 *
 * The app provides the ranking of the active scenario once, around every view
 * (`sensitivity/ImpactProvider`). A ranking made before the scenario was last
 * edited is still provided, marked `stale`: the marks are then drawn dimmed
 * and say "from an earlier ranking".
 *
 * Things that summarise inputs (a stage in the process drawing, a person in
 * the organization chart, a closed "More settings") ask `useImpactSummary`
 * how many of their inputs are in the top ranks.
 */
import { createContext, useContext } from 'react';
import { HIGH_IMPACT_RANKS } from './inputFormat';

export interface ImpactInfo {
  /** 1 = the input that moves the score most. */
  rank: number;
  /** How far the score moves between the low and the high value tried for the input. */
  swing: number;
  /** The scenario was edited after the ranking was made. */
  stale?: boolean;
}

/** Impact by input path (the path format of the input catalog). */
export type ImpactLookup = ReadonlyMap<string, ImpactInfo>;

export interface ImpactState {
  ranks: ImpactLookup;
  /** The scenario was edited after the ranking was made. */
  stale: boolean;
}

export const ImpactContext = createContext<ImpactState | null>(null);

/** Said (not shown) with a mark of a ranking that is out of date. */
export const STALE_IMPACT_TEXT = 'from an earlier ranking';

/** The impact of one input, or undefined when it is not ranked or nothing provides a ranking. */
export function useImpact(path: string): ImpactInfo | undefined {
  const state = useContext(ImpactContext);
  const info = state?.ranks.get(path);
  if (!info || !state) return undefined;
  return state.stale ? { ...info, stale: true } : info;
}

export interface ImpactSummary {
  /** How many of the inputs are high impact (rank 1 to 10). */
  high: number;
  /** The best rank among them; null when none is high impact. */
  best: number | null;
  stale: boolean;
}

const NO_SUMMARY: ImpactSummary = { high: 0, best: null, stale: false };

/** The high-impact inputs among `paths`, or (with `under`) among every input of an entity path. Pure. */
export function summariseImpact(
  state: ImpactState | null,
  which: { paths: readonly string[] } | { under: string },
): ImpactSummary {
  if (!state || state.ranks.size === 0) return NO_SUMMARY;
  let high = 0;
  let best: number | null = null;
  const count = (info: ImpactInfo | undefined) => {
    if (!info || info.rank > HIGH_IMPACT_RANKS) return;
    high++;
    if (best === null || info.rank < best) best = info.rank;
  };
  if ('paths' in which) {
    for (const p of which.paths) count(state.ranks.get(p));
  } else {
    const prefix = `${which.under}.`;
    for (const [path, info] of state.ranks) {
      // Inputs of the entity itself, not of things under it (a process is not its stages).
      if (path.startsWith(prefix) && !path.slice(prefix.length).includes('.')) count(info);
    }
  }
  return high === 0 ? NO_SUMMARY : { high, best, stale: state.stale };
}

/** How many of these inputs are high impact. */
export function useImpactSummary(paths: readonly string[]): ImpactSummary {
  return summariseImpact(useContext(ImpactContext), { paths });
}

/** How many inputs of one entity ("org.people.p-1", "processes.hw.stages.review") are high impact. */
export function useEntityImpact(entityPath: string): ImpactSummary {
  return summariseImpact(useContext(ImpactContext), { under: entityPath });
}

/** "1 high impact", for a count beside a summary. */
export function highImpactText(count: number): string {
  return `${count} high impact`;
}

/**
 * The small mark on something that summarises inputs: a triangle (the changed
 * marker is a dot) with the count said for screen readers. Renders nothing
 * when no input is high impact.
 */
export function ImpactGlyph({ summary, of, className }: { summary: ImpactSummary; of?: string; className?: string }) {
  if (summary.high === 0) return null;
  const words = `${highImpactText(summary.high)}${summary.high === 1 ? ' input' : ' inputs'}${of ? ` in ${of}` : ''}${
    summary.best !== null ? `, best rank ${summary.best}` : ''
  }${summary.stale ? `, ${STALE_IMPACT_TEXT}` : ''}`;
  return (
    <span className={`impact-glyph${className ? ` ${className}` : ''}`} data-stale={summary.stale ? 'true' : undefined} title={words}>
      <span aria-hidden="true">▲</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}
