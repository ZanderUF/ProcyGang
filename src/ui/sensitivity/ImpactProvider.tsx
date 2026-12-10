/**
 * Provides the ranking of the active scenario to every input field and
 * summary under it (see components/ImpactContext), and the legend that says
 * what the marks mean.
 */
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { ImpactContext } from '../components';
import type { ImpactState } from '../components';
import { useActiveScenario } from '../store';
import { isRankingStale, useSensitivityStore } from './sensitivityStore';

export function ImpactProvider({ children }: { children: ReactNode }) {
  const scenario = useActiveScenario();
  const entry = useSensitivityStore((s) => s.entries[scenario.id]);
  const value = useMemo<ImpactState | null>(
    () => (entry ? { ranks: entry.ranks, stale: isRankingStale(entry, scenario) } : null),
    [entry, scenario],
  );
  return <ImpactContext.Provider value={value}>{children}</ImpactContext.Provider>;
}

/**
 * What the two marks on inputs mean, with a way to make the ranking when
 * there is none: the same action as "Rank inputs" on the Dashboard.
 */
export function MarksLegend() {
  const scenario = useActiveScenario();
  const entry = useSensitivityStore((s) => s.entries[scenario.id]);
  const status = useSensitivityStore((s) => s.status);
  const runningId = useSensitivityStore((s) => s.runningId);
  const error = useSensitivityStore((s) => (s.status === 'error' && s.errorId === scenario.id ? s.error : null));
  const run = useSensitivityStore((s) => s.run);
  const stale = useMemo(() => entry !== undefined && isRankingStale(entry, scenario), [entry, scenario]);
  const running = status === 'running';
  const runningHere = running && runningId === scenario.id;
  return (
    <div className="marks-legend" role="note" aria-label="What the marks on inputs mean">
      <span>
        <span className="chg-dot" aria-hidden="true" />
        <span>
          <span className="sr-only">Dot: </span>changed from its default
        </span>
      </span>
      <span>
        <span className="impact-glyph" data-stale={stale ? 'true' : undefined} aria-hidden="true">
          ▲
        </span>
        <span>
          <span className="sr-only">Triangle: </span>moves the score when nudged
          {stale ? ' (dimmed: from an earlier ranking)' : ''}
        </span>
      </span>
      <span className="marks-legend-row" role="status">
        {runningHere ? (
          'Ranking inputs…'
        ) : !entry || stale ? (
          <>
            <button type="button" className="legend-link" disabled={running} onClick={() => run(scenario.id)}>
              {entry ? 'Rank again' : 'Rank inputs'}
            </button>
            {entry ? null : <span>to see which ones</span>}
          </>
        ) : null}
        {error && !runningHere ? <span>{error}</span> : null}
      </span>
    </div>
  );
}
