import { useMemo, useState } from 'react';
import { metricValue } from '../../engine/score';
import type { MetricKey, Scenario } from '../../engine/types';
import { skillLabel } from '../../model';
import { Tag } from '../components';
import { useRunStore } from '../run/runStore';
import {
  formatCost,
  formatDays,
  formatInt,
  formatMetric,
  formatMetricDetail,
  formatMetricShort,
  formatPercent,
  formatWeek,
} from './format';
import {
  batchCsv,
  batchJsonSummary,
  loadBySkill,
  metricLabel,
  nearestRun,
  shareOnScheduleAndBudget,
  topWaits,
  worstRun,
} from './logic';
import type { BatchEntry } from './resultsStore';

const OVERLOAD = 0.9;

function Bar({ share, tone }: { share: number; tone?: 'alert' | 'accent' }) {
  const width = `${(Math.min(1, Math.max(0, share)) * 100).toFixed(1)}%`;
  return (
    <span className="res-bar" aria-hidden="true">
      <span className={`res-bar-value ${tone ? `is-${tone}` : ''}`} style={{ width }} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

interface ScoreProps {
  scenario: Scenario;
  entry: BatchEntry;
  metric: MetricKey;
  onMetricChange: (metric: MetricKey) => void;
}

export function ScoreSection({ scenario, entry, metric, onMetricChange }: ScoreProps) {
  const { score, probOnTarget } = entry.result;
  const percentile = scenario.scorecard.percentile;
  return (
    <section className="res-section" aria-labelledby="res-score-title">
      <h2 className="section-title" id="res-score-title">
        Score, risk-adjusted to P{percentile}
      </h2>
      <div className="res-total">
        <span className="res-total-value">{Math.round(score.total)}</span>
        <span className="res-total-of">of 100</span>
      </div>
      {score.objectives.length === 0 ? (
        <p className="res-note">The scorecard has no objectives. Add some in Setup.</p>
      ) : (
        <ul className="res-list">
          {score.objectives.map((o) => {
            const objective = scenario.scorecard.objectives.find((x) => x.id === o.id);
            const selected = o.metric === metric;
            const share = probOnTarget[o.id];
            return (
              <li key={o.id} className="res-obj">
                <button
                  type="button"
                  className="res-obj-label"
                  aria-pressed={selected}
                  title="Show this metric's distribution"
                  onClick={() => onMetricChange(o.metric)}
                >
                  {o.label}
                </button>
                <Bar share={o.score / 100} tone={selected ? 'accent' : undefined} />
                <span className="res-num">{Math.round(o.score)}</span>
                <span className="res-obj-detail">
                  P{percentile} {formatMetricDetail(o.metric, o.value)}
                  {objective ? ` · target ${formatMetric(o.metric, objective.target)}` : ''}
                  {share !== undefined ? ` · on target in ${formatPercent(share)} of runs` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Odds
// ---------------------------------------------------------------------------

export function OddsSection({ scenario, entry }: { scenario: Scenario; entry: BatchEntry }) {
  const both = useMemo(
    () => shareOnScheduleAndBudget(scenario, entry.result.summaries),
    [scenario, entry.result.summaries],
  );
  const rows = [
    {
      label: 'On schedule',
      detail: `finish by ${formatWeek(scenario.project.targetDay)}`,
      share: entry.result.probOnSchedule,
    },
    { label: 'On budget', detail: `cost up to ${formatCost(scenario.project.budget)}`, share: entry.result.probOnBudget },
    { label: 'Both', detail: 'on schedule and on budget', share: both },
  ];
  return (
    <section className="res-section" aria-labelledby="res-odds-title">
      <h2 className="section-title" id="res-odds-title">
        Odds
      </h2>
      <ul className="res-list">
        {rows.map((row) => (
          <li key={row.label} className="res-row res-row-odds">
            <span>
              {row.label} <span className="res-sub">{row.detail}</span>
            </span>
            <Bar share={row.share} />
            <span className="res-num">{formatPercent(row.share)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Team load
// ---------------------------------------------------------------------------

export function LoadSection({ scenario, entry }: { scenario: Scenario; entry: BatchEntry }) {
  const groups = useMemo(
    () => loadBySkill(scenario, entry.result.meanUtilization),
    [scenario, entry.result.meanUtilization],
  );
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <section className="res-section" aria-labelledby="res-load-title">
      <h2 className="section-title" id="res-load-title">
        Team load by function
      </h2>
      {groups.length === 0 ? (
        <p className="res-note">No one in this organization took part in the batch.</p>
      ) : (
        <ul className="res-list">
          {groups.map((group) => {
            const over = group.utilization >= OVERLOAD;
            const expanded = open[group.skill] === true;
            const listId = `res-load-${group.skill.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            return (
              <li key={group.skill} className="res-load-group">
                <div className="res-row res-row-load">
                  <button
                    type="button"
                    className="res-expander"
                    aria-expanded={expanded}
                    aria-controls={listId}
                    onClick={() => setOpen({ ...open, [group.skill]: !expanded })}
                  >
                    <span className="res-caret" aria-hidden="true">
                      {expanded ? '▾' : '▸'}
                    </span>
                    {skillLabel(group.skill)} <span className="res-sub">×{group.people.length}</span>
                  </button>
                  <Bar share={group.utilization} tone={over ? 'alert' : undefined} />
                  <span className={`res-num ${over ? 'res-over' : ''}`}>{formatPercent(group.utilization)}</span>
                  {over ? <span className="res-flag">Overloaded: 90% or more</span> : null}
                </div>
                {expanded ? (
                  <ul className="res-list res-people" id={listId}>
                    {group.people.map((p) => {
                      const personOver = p.utilization >= OVERLOAD;
                      return (
                        <li key={p.id} className="res-row res-row-load res-row-person">
                          <span>{p.name}</span>
                          <Bar share={p.utilization} tone={personOver ? 'alert' : undefined} />
                          <span className={`res-num ${personOver ? 'res-over' : ''}`}>
                            {formatPercent(p.utilization)}
                          </span>
                          {personOver ? <span className="res-flag">Overloaded</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="res-note">Mean share of the project each person spent working, across all runs.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Where work waits
// ---------------------------------------------------------------------------

export function WaitsSection({ scenario, entry }: { scenario: Scenario; entry: BatchEntry }) {
  const rows = useMemo(
    () => topWaits(scenario, entry.result.meanWaitDaysByStage, 5),
    [scenario, entry.result.meanWaitDaysByStage],
  );
  const longest = rows[0]?.days ?? 0;
  return (
    <section className="res-section" aria-labelledby="res-wait-title">
      <h2 className="section-title" id="res-wait-title">
        Where work waits
      </h2>
      {rows.length === 0 ? (
        <p className="res-note">Nothing waited for a person, a dependency or a hand-off.</p>
      ) : (
        <ol className="res-list">
          {rows.map((row, i) => (
            <li key={row.key} className="res-row res-row-wait">
              <span className="res-wait-name">
                <span>
                  {row.stageName} {i === 0 ? <Tag tone="alert">bottleneck</Tag> : null}
                </span>
                <span className="res-sub">{row.processName}</span>
              </span>
              <Bar share={longest > 0 ? row.days / longest : 0} tone={i === 0 ? 'alert' : undefined} />
              <span className="res-num">{formatDays(row.days)}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="res-note">
        Mean days per run that items spent queued, blocked or in hand-off at each stage, all items added together.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Open a run on the flow map
// ---------------------------------------------------------------------------

interface OpenRunProps {
  scenario: Scenario;
  entry: BatchEntry;
  metric: MetricKey;
  stale: boolean;
}

export function OpenRunSection({ scenario, entry, metric, stale }: OpenRunProps) {
  const seed = useRunStore((s) => s.seed);
  const setSeed = useRunStore((s) => s.setSeed);
  const stats = entry.stats[metric];
  const summaries = entry.result.summaries;
  const picks = useMemo(() => {
    if (!stats) return [];
    return [
      { id: 'median', label: 'Median run', run: nearestRun(summaries, metric, stats.p50) },
      { id: 'p80', label: 'P80 run', run: nearestRun(summaries, metric, stats.p80) },
      { id: 'worst', label: 'Worst run', run: worstRun(summaries, metric) },
    ];
  }, [stats, summaries, metric]);

  return (
    <section className="res-section" aria-labelledby="res-open-title">
      <h2 className="section-title" id="res-open-title">
        Open a run on the flow map
      </h2>
      <p className="res-note">
        Picked by <b>{metricLabel(scenario, metric)}</b>, the metric chosen under Distribution.
      </p>
      <div className="res-open-buttons">
        {picks.map((pick) => (
          <button
            key={pick.id}
            type="button"
            className="btn res-open-btn"
            disabled={!pick.run || stale}
            aria-pressed={pick.run !== null && pick.run.seed === seed}
            onClick={() => {
              if (pick.run) setSeed(pick.run.seed);
            }}
          >
            <span>{pick.label}</span>
            <span className="res-open-detail">
              {pick.run ? formatMetricShort(metric, metricValue(pick.run, metric)) : 'none'}
            </span>
            {pick.run ? <span className="res-open-detail">seed {pick.run.seed}</span> : null}
          </button>
        ))}
      </div>
      {stale ? (
        <p className="res-note">Re-run the batch first: these runs belong to the scenario before it was edited.</p>
      ) : null}
      <div className="res-open-foot">
        <span className="res-note">
          {seed === null ? `Flow map shows the default seed (${scenario.seed}).` : `Flow map shows seed ${seed}.`}
        </span>
        <button type="button" className="btn btn-small" disabled={seed === null} onClick={() => setSeed(null)}>
          Back to default seed
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function CopyBlock({ label, text, rows }: { label: string; text: string; rows: number }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const id = `res-export-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const copy = () => {
    let pending: Promise<void>;
    try {
      pending = navigator.clipboard.writeText(text);
    } catch {
      setStatus('failed');
      return;
    }
    pending.then(
      () => setStatus('copied'),
      () => setStatus('failed'),
    );
  };
  return (
    <div className="res-export-block">
      <div className="res-export-head">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="res-export-actions">
          <span className={status === 'failed' ? 'field-error' : 'res-note'} role="status">
            {status === 'copied' ? 'Copied' : status === 'failed' ? 'Could not copy. Select the text and copy it.' : ''}
          </span>
          <button type="button" className="btn btn-small" onClick={copy}>
            Copy
          </button>
        </span>
      </div>
      <textarea
        id={id}
        className="textarea"
        readOnly
        rows={rows}
        value={text}
        wrap="off"
        onFocus={(e) => e.currentTarget.select()}
      />
    </div>
  );
}

function ExportBody({ scenario, entry }: { scenario: Scenario; entry: BatchEntry }) {
  const csv = useMemo(() => batchCsv(entry.result), [entry.result]);
  const json = useMemo(
    () => batchJsonSummary(scenario, entry.result, entry.stats),
    [scenario, entry.result, entry.stats],
  );
  return (
    <>
      <CopyBlock label={`Runs as CSV (${formatInt(entry.result.n)} rows)`} text={csv} rows={5} />
      <CopyBlock label="Summary as JSON" text={json} rows={7} />
    </>
  );
}

export function ExportSection({ scenario, entry }: { scenario: Scenario; entry: BatchEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="res-section" aria-labelledby="res-export-title">
      <h2 className="section-title" id="res-export-title">
        Export
      </h2>
      <details className="res-details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Show the batch as copyable text</summary>
        {open ? <ExportBody scenario={scenario} entry={entry} /> : null}
      </details>
    </section>
  );
}
