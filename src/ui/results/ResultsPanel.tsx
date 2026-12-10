/**
 * The results panel beside the flow map: run Monte Carlo batches and read
 * their score, distributions, odds, team load, waits and variant comparison.
 */
import { useMemo } from 'react';
import { familyOf, useActiveScenario, useAppStore } from '../store';
import { CompareSection, CompareSummary } from './Compare';
import { Distribution } from './Distribution';
import { formatDuration, formatInt } from './format';
import type { PanelMetricKey } from './format';
import { defaultMetric, metricOptions } from './logic';
import { isStale, useResultsStore } from './resultsStore';
import { ExportSection, LoadSection, OddsSection, OpenRunSection, ScoreSection, WaitsSection } from './sections';
import './results.css';

const BATCH_SIZES = [100, 500, 1000, 5000] as const;

export function ResultsPanel() {
  const scenario = useActiveScenario();
  const scenarios = useAppStore((s) => s.scenarios);
  const entry = useResultsStore((s) => s.entries[scenario.id]);
  const status = useResultsStore((s) => s.status);
  const runningId = useResultsStore((s) => s.runningId);
  const progress = useResultsStore((s) => s.progress);
  const queue = useResultsStore((s) => s.queue);
  const error = useResultsStore((s) => s.error);
  const batchSize = useResultsStore((s) => s.batchSize);
  const setBatchSize = useResultsStore((s) => s.setBatchSize);
  const chosenMetric = useResultsStore((s) => s.metric);
  const setMetric = useResultsStore((s) => s.setMetric);
  const runBatch = useResultsStore((s) => s.runBatch);
  const runAll = useResultsStore((s) => s.runAll);
  const cancel = useResultsStore((s) => s.cancel);

  // Only variants of the same scenario are run together and compared.
  const family = useMemo(() => familyOf(scenario, scenarios), [scenario, scenarios]);

  const stale = useMemo(() => entry !== undefined && isStale(entry, scenario), [entry, scenario]);

  const metric: PanelMetricKey = useMemo(() => {
    const available = metricOptions(scenario).some((o) => o.key === chosenMetric);
    return chosenMetric !== null && available ? chosenMetric : defaultMetric(scenario);
  }, [scenario, chosenMetric]);

  const running = status === 'running';
  const runningName = scenarios.find((s) => s.id === runningId)?.name ?? 'scenario';
  const share = progress.total > 0 ? progress.done / progress.total : 0;
  const sizeLabel = formatInt(batchSize);

  return (
    <div className="res-panel">
      <section className="res-section" aria-labelledby="res-run-title">
        <h2 className="section-title" id="res-run-title">
          Monte Carlo batch
        </h2>
        <div className="res-run-row">
          <label className="res-size">
            <span className="field-label">Runs</span>
            <select
              className="select"
              value={batchSize}
              disabled={running}
              onChange={(e) => setBatchSize(Number(e.target.value))}
            >
              {BATCH_SIZES.map((n) => (
                <option key={n} value={n}>
                  {formatInt(n)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-primary res-run-btn"
            disabled={running}
            onClick={() => runBatch(scenario.id, batchSize)}
          >
            Run batch of {sizeLabel}
          </button>
        </div>
        {family.length > 1 ? (
          <button type="button" className="btn btn-small" disabled={running} onClick={() => runAll(batchSize)}>
            Run all variants of this scenario ({family.length} × {sizeLabel})
          </button>
        ) : (
          <p className="res-note">
            This scenario has no other variants. Duplicate it under Scenarios in the sidebar to change something and compare.
          </p>
        )}

        {running ? (
          <div className="res-progress">
            <div className="res-progress-head">
              <span>
                Simulating <b>{runningName}</b>
                {queue.total > 1 ? ` (variant ${queue.index + 1} of ${queue.total})` : ''}
              </span>
              <button type="button" className="btn btn-small" onClick={cancel}>
                Cancel
              </button>
            </div>
            <div
              className="res-progress-track"
              role="progressbar"
              aria-label={`Batch progress for ${runningName}`}
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
            >
              <span className="res-progress-value" style={{ width: `${(share * 100).toFixed(1)}%` }} />
            </div>
            <span className="res-num res-progress-count">
              {formatInt(progress.done)} of {formatInt(progress.total)} runs
            </span>
          </div>
        ) : null}

        {status === 'error' && error ? (
          <p className="res-error" role="alert">
            <b>Batch failed.</b> {error}
          </p>
        ) : null}

        {stale && !running ? (
          <div className="res-stale" role="status">
            <span>
              <b>Results are out of date</b> — scenario changed since this batch ran.
            </span>
            <button type="button" className="btn btn-small" onClick={() => runBatch(scenario.id, batchSize)}>
              Re-run
            </button>
          </div>
        ) : null}

        <p className="res-note" role="status">
          {entry && !running
            ? `${entry.restored ? 'Restored from your last session' : 'Last batch'}: ${formatInt(
                entry.result.n,
              )} runs in ${formatDuration(entry.durationMs)}, seeds ${entry.result.baseSeed}–${
                entry.result.baseSeed + Math.max(0, entry.result.n - 1)
              }${entry.usedWorker ? '' : ' (ran in the page: no background worker available)'}.${
                entry.restored ? ' Re-run it to open single runs or to change how it is scored.' : ''
              }${
                !stale && entry.result.baseSeed !== scenario.seed
                  ? ` The scenario’s seed (${scenario.seed}) is too large to count up from, so the batch used these seeds instead.`
                  : ''
              }`
            : ''}
        </p>
      </section>

      {entry ? (
        <>
          <ScoreSection scenario={scenario} entry={entry} metric={metric} onMetricChange={setMetric} />
          <CompareSummary active={scenario} />
          <Distribution scenario={scenario} entry={entry} metric={metric} onMetricChange={setMetric} />
          <OddsSection scenario={scenario} entry={entry} />
          <LoadSection scenario={scenario} entry={entry} />
          <WaitsSection scenario={scenario} entry={entry} />
          <OpenRunSection scenario={scenario} entry={entry} metric={metric} stale={stale} />
        </>
      ) : (
        <section className="res-section" aria-labelledby="res-empty-title">
          <h2 className="section-title" id="res-empty-title">
            Score
          </h2>
          <div className="res-total">
            <span className="res-total-value res-muted">–</span>
            <span className="res-total-of">of 100</span>
          </div>
          <p className="res-empty">
            No batch yet. Running a batch plays this scenario {sizeLabel} times with different random seeds, then scores
            it and shows how far the outcomes spread.
          </p>
          <CompareSummary active={scenario} />
        </section>
      )}

      <CompareSection active={scenario} metric={metric} />
      {entry ? <ExportSection scenario={scenario} entry={entry} /> : null}
    </div>
  );
}
