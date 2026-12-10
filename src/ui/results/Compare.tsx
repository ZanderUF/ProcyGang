/**
 * Variant comparison. `CompareSummary` is the compact block pinned under the
 * score; `CompareSection` is the full table, the "what differs" breakdown and
 * the overlaid distributions further down the panel.
 */
import { Fragment, useMemo } from 'react';
import type { Scenario } from '../../engine';
import { familyOf, useAppStore } from '../store';
import { formatCost, formatDays, formatMetricShort, formatTarget, metricUnit, presetLabel } from './format';
import type { PanelMetricKey } from './format';
import {
  buildOverlay,
  differenceRows,
  formatDifference,
  formatDifferenceDelta,
  mainDifferences,
  metricLabel,
  primaryMetric,
  runValue,
  stepPath,
  targetFor,
  valuesFromHistogram,
} from './logic';
import { isStale, useResultsStore } from './resultsStore';
import type { BatchEntry } from './resultsStore';
import { SetupDifferences, useSetupSummaries } from './SetupDifferences';

/** Line styles that stay distinguishable without colour. */
const LINE_STYLES = [
  { color: 'var(--ink)', dash: undefined, name: 'solid' },
  { color: 'var(--hw)', dash: '7 4', name: 'dashed' },
  { color: 'var(--sw)', dash: '2 3', name: 'dotted' },
  { color: 'var(--select)', dash: '9 3 2 3', name: 'dash-dot' },
] as const;

const CHART_W = 352;
const CHART_H = 84;
/** Other variants listed in the pinned summary. */
const SUMMARY_LIMIT = 3;

interface Row {
  scenario: Scenario;
  entry: BatchEntry;
  stale: boolean;
  active: boolean;
}

/**
 * Every variant of the active scenario's family that has a batch, best score
 * first. Scenarios of other projects are never listed: their figures are not
 * comparable.
 */
function useRows(active: Scenario): Row[] {
  const scenarios = useAppStore((s) => s.scenarios);
  const entries = useResultsStore((s) => s.entries);
  return useMemo(() => {
    const list: Row[] = [];
    for (const scenario of familyOf(active, scenarios)) {
      const entry = entries[scenario.id];
      if (!entry) continue;
      list.push({ scenario, entry, stale: isStale(entry, scenario), active: scenario.id === active.id });
    }
    return list.sort((a, b) => b.entry.result.score.total - a.entry.result.score.total);
  }, [scenarios, entries, active]);
}

/** Scroll the results panel (only it, not the page) to a heading of the full comparison and move focus there. */
function showCompareSection(id = 'res-compare-title'): void {
  const heading = document.getElementById(id);
  if (!heading) return;
  let scroller = heading.parentElement;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
    scroller = scroller.parentElement;
  }
  if (scroller) scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
  heading.focus({ preventScroll: true });
}

function percentileKey(scenario: Scenario): 'p50' | 'p80' | 'p90' {
  return scenario.scorecard.percentile === 50 ? 'p50' : scenario.scorecard.percentile === 90 ? 'p90' : 'p80';
}

function StaleMark() {
  return (
    <>
      {' · '}
      <span className="res-alert-text">out of date</span>
    </>
  );
}

// ---------------------------------------------------------------------------
// Pinned under the score
// ---------------------------------------------------------------------------

export function CompareSummary({ active }: { active: Scenario }) {
  const scenarioCount = useAppStore((s) => familyOf(active, s.scenarios).length);
  const setActive = useAppStore((s) => s.setActive);
  const rows = useRows(active);
  const setups = useSetupSummaries(active);
  const mine = rows.find((r) => r.active);
  const others = rows.filter((r) => !r.active);

  const primary = primaryMetric(active);
  const pKey = percentileKey(active);
  const pLabel = pKey.toUpperCase();
  const isDay = metricUnit(primary) === 'days';

  if (others.length === 0) {
    if (!mine || scenarioCount < 2) return null;
    return (
      <p className="res-note">
        No other variant has results yet. “Run all variants” above compares them with <b>{active.name}</b>.
      </p>
    );
  }

  const myValue = mine?.entry.stats[primary]?.[pKey];
  return (
    <section className="res-compare-card" aria-labelledby="res-compare-card-title">
      <h2 className="res-compare-card-title" id="res-compare-card-title">
        {mine ? (
          <>
            Other variants compared with <b>{active.name}</b>
          </>
        ) : (
          'Variants with results'
        )}
      </h2>
      <ul className="res-list res-compare-card-list">
        {others.slice(0, SUMMARY_LIMIT).map((row) => {
          const value = row.entry.stats[primary]?.[pKey];
          const scoreDelta = mine ? Math.round(row.entry.result.score.total) - Math.round(mine.entry.result.score.total) : null;
          const dayDelta =
            isDay && value !== undefined && myValue !== undefined && Number.isFinite(value) && Number.isFinite(myValue)
              ? value - myValue
              : null;
          const why = mine ? mainDifferences(row.entry.profile, mine.entry.profile) : [];
          const setup = setups.get(row.scenario.id);
          const deltas: string[] = [];
          if (scoreDelta !== null) {
            deltas.push(scoreDelta === 0 ? 'same score' : `score ${scoreDelta > 0 ? '+' : '-'}${Math.abs(scoreDelta)}`);
          }
          if (dayDelta !== null && Math.abs(dayDelta) >= 0.05) {
            deltas.push(`${formatDays(Math.abs(dayDelta))} ${dayDelta < 0 ? 'earlier' : 'later'}`);
          }
          return (
            <li key={row.scenario.id} className="res-compare-item">
              <div className="res-compare-head">
                <button type="button" className="res-variant" onClick={() => setActive(row.scenario.id)}>
                  {row.scenario.name}
                </button>
                <span className="res-num">
                  score {Math.round(row.entry.result.score.total)} · {pLabel}{' '}
                  {value !== undefined ? formatMetricShort(primary, value) : '–'}
                </span>
              </div>
              {deltas.length > 0 || why.length > 0 || row.stale ? (
                <p className="res-compare-why">
                  {deltas.length > 0 ? <b>{deltas.join(' · ')}</b> : null}
                  {deltas.length > 0 && why.length > 0 ? ' · ' : null}
                  {why.length > 0 ? `${why.join(', ')} across all items` : null}
                  {row.stale ? <StaleMark /> : null}
                </p>
              ) : null}
              {setup ? (
                <p className="res-compare-setup">
                  <span className="res-muted">Setup: </span>
                  {setup.summary}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="res-note">
        {pLabel} of <b>{metricLabel(active, primary)}</b>
        {mine && myValue !== undefined ? (
          <>
            ; {active.name} has score {Math.round(mine.entry.result.score.total)}, {formatMetricShort(primary, myValue)}
          </>
        ) : null}
        .{mine && mine.stale ? ' Its own results are out of date.' : ''}
        {others.length > SUMMARY_LIMIT ? ` ${others.length - SUMMARY_LIMIT} more and the` : ' The'} full breakdown:{' '}
        <a
          href="#res-compare-title"
          onClick={(e) => {
            e.preventDefault();
            showCompareSection();
          }}
        >
          Compare variants
        </a>
        . What was changed in each:{' '}
        <a
          href="#res-setup-title"
          onClick={(e) => {
            e.preventDefault();
            showCompareSection('res-setup-title');
          }}
        >
          Setup differences
        </a>
        .
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Full comparison
// ---------------------------------------------------------------------------

export function CompareSection({ active, metric }: { active: Scenario; metric: PanelMetricKey }) {
  const setActive = useAppStore((s) => s.setActive);
  const familySize = useAppStore((s) => familyOf(active, s.scenarios).length);
  const rows = useRows(active);

  const primary = primaryMetric(active);
  const primaryLabel = metricLabel(active, primary);
  const primaryTarget = targetFor(active, primary);

  // The active scenario first, then the best scoring others, as many as there are line styles.
  const shownRows = useMemo(() => {
    const first = rows.filter((r) => r.active);
    const rest = rows.filter((r) => !r.active);
    return [...first, ...rest].slice(0, LINE_STYLES.length);
  }, [rows]);

  const overlay = useMemo(() => {
    if (shownRows.length < 2) return null;
    return buildOverlay(
      metric,
      shownRows.map((r) => ({
        id: r.scenario.id,
        // A batch restored from the last session has no runs: its histogram stands in.
        values: r.entry.restored
          ? valuesFromHistogram(r.entry.stats[metric])
          : r.entry.result.summaries.map((s) => runValue(s, metric)),
      })),
    );
  }, [shownRows, metric]);

  const differences = useMemo(
    () =>
      shownRows.length < 2 ? [] : differenceRows(shownRows.map((r) => ({ scenario: r.scenario, profile: r.entry.profile }))),
    [shownRows],
  );
  const reference = shownRows[0];

  if (rows.length === 0) {
    // No batch yet: the setups can still be compared.
    if (familySize < 2) return null;
    return (
      <section className="res-section" aria-labelledby="res-compare-title">
        <h2 className="section-title" id="res-compare-title" tabIndex={-1}>
          Compare variants
        </h2>
        <p className="res-note">No variant has results yet. Their setups can be compared already.</p>
        <SetupDifferences active={active} />
      </section>
    );
  }

  return (
    <section className="res-section" aria-labelledby="res-compare-title">
      <h2 className="section-title" id="res-compare-title" tabIndex={-1}>
        Compare variants
      </h2>
      <table className="res-table">
        <caption className="sr-only">
          Variants with batch results, best score first. Dates are for {primaryLabel}.
        </caption>
        <thead>
          <tr>
            <th scope="col">Variant</th>
            <th scope="col" className="is-num">
              Score
            </th>
            <th scope="col" className="is-num">
              P50
            </th>
            <th scope="col" className="is-num">
              P80
            </th>
            <th scope="col" className="is-num">
              Cost P80
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const stats = row.entry.stats[primary];
            const cost = row.entry.stats['cost'];
            return (
              <tr
                key={row.scenario.id}
                className={row.active ? 'is-active' : ''}
                onClick={() => setActive(row.scenario.id)}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="res-variant"
                    aria-current={row.active ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActive(row.scenario.id);
                    }}
                  >
                    {row.scenario.name}
                  </button>
                  <span className="res-sub res-variant-meta">
                    {presetLabel(row.scenario.org.preset)}
                    {row.active ? ' · active' : ''}
                    {row.stale ? <StaleMark /> : null}
                  </span>
                </th>
                <td className="is-num">{Math.round(row.entry.result.score.total)}</td>
                <td className="is-num">{stats ? formatMetricShort(primary, stats.p50) : '–'}</td>
                <td className="is-num">{stats ? formatMetricShort(primary, stats.p80) : '–'}</td>
                <td className="is-num">{cost ? formatCost(cost.p80) : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="res-note">
        P50 and P80 are for <b>{primaryLabel}</b>
        {primaryTarget ? <>, target {formatTarget(primary, primaryTarget.value)}</> : null}. Select a variant to make it
        the active scenario.
      </p>

      {rows.length < 2 ? (
        <p className="res-note">
          Run a batch for another variant (or “Run all variants”) to see what differs between them and overlay their
          distributions.
        </p>
      ) : null}

      {differences.length > 0 && reference ? (
        <div className="res-diff-wrap">
          <h3 className="res-subtitle">What differs</h3>
          <table className="res-table res-diff">
            <caption className="sr-only">
              Causes of delay and structure measures per variant. Under each value, the difference from{' '}
              {reference.scenario.name}.
            </caption>
            <thead>
              <tr>
                <td />
                {shownRows.map((row, i) => (
                  <th key={row.scenario.id} scope="col" className="is-num">
                    {row.scenario.name}
                    {i === 0 ? <span className="res-diff-ref">reference</span> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {differences.map((diff, index) => (
                <Fragment key={diff.id}>
                  {index === 0 || differences[index - 1]?.group !== diff.group ? (
                    <tr className="res-diff-group">
                      <th scope="colgroup" colSpan={shownRows.length + 1}>
                        {diff.group}
                      </th>
                    </tr>
                  ) : null}
                  <tr>
                    <th scope="row" title={diff.hint}>
                      {diff.label}
                    </th>
                    {diff.values.map((value, i) => {
                      const delta = formatDifferenceDelta(diff.unit, diff.deltas[i] ?? NaN);
                      return (
                        <td key={shownRows[i]?.scenario.id ?? i} className="is-num">
                          {formatDifference(diff.unit, value)}
                          {delta ? (
                            <span className={`res-diff-delta ${delta === 'same' ? '' : 'is-changed'}`}>{delta}</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="res-note">
            Under each value: the difference from <b>{reference.scenario.name}</b>. Day rows add up every item’s days, so
            they can exceed the length of the project. Approval levels are given for a typical gate and for the person
            who needs the most. Hover a row name for what it counts.
            {shownRows.some((r) => r.stale) ? ' Variants marked out of date above show their last batch.' : ''}
            {differences.some((d) => d.id === 'throughput' && d.values.some((v) => !Number.isFinite(v)))
              ? ' Throughput is missing for batches saved by an earlier version: re-run them.'
              : ''}
          </p>
          <p className="res-note">
            Work in progress and cycle time are not compared: a batch keeps totals for each run, not the days each item
            was started and finished. The flow map shows both for the run that is open.
          </p>
        </div>
      ) : null}

      {rows.length < 2 ? null : overlay && overlay.maxShare > 0 ? (
        <div className="res-overlay">
          <h3 className="res-subtitle">{metricLabel(active, metric)}: distributions overlaid</h3>
          <svg
            className="res-overlay-svg"
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Distributions of ${metricLabel(active, metric)} for ${shownRows
              .map((r) => r.scenario.name)
              .join(', ')}, from ${formatMetricShort(metric, overlay.from)} to ${formatMetricShort(metric, overlay.to)}`}
          >
            {overlay.series.map((series, i) => {
              const style = LINE_STYLES[i];
              if (!style) return null;
              return (
                <path
                  key={series.id}
                  d={stepPath(series.shares, overlay.maxShare, CHART_W, CHART_H - 2)}
                  transform="translate(0 1)"
                  fill={style.color}
                  fillOpacity={0.06}
                  stroke={style.color}
                  strokeWidth={i === 0 ? 2 : 1.75}
                  strokeDasharray={style.dash}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
          <div className="res-axis">
            <span>{formatMetricShort(metric, overlay.from)}</span>
            <span>{formatMetricShort(metric, overlay.to)}</span>
          </div>
          <ul className="res-list res-overlay-legend">
            {shownRows.map((row, i) => {
              const style = LINE_STYLES[i];
              const stats = row.entry.stats[metric];
              if (!style) return null;
              return (
                <li key={row.scenario.id}>
                  <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
                    <line
                      x1="1"
                      y1="5"
                      x2="27"
                      y2="5"
                      stroke={style.color}
                      strokeWidth={i === 0 ? 2 : 1.75}
                      strokeDasharray={style.dash}
                    />
                  </svg>
                  <span className="res-legend-name">
                    {row.scenario.name} <span className="res-sub">({style.name})</span>
                  </span>
                  <span className="res-num">
                    {stats && Number.isFinite(stats.p50)
                      ? `P50 ${formatMetricShort(metric, stats.p50)} · P80 ${formatMetricShort(metric, stats.p80)}`
                      : 'no data'}
                  </span>
                </li>
              );
            })}
          </ul>
          {rows.length > shownRows.length ? (
            <p className="res-note">
              “What differs” and the overlay show {shownRows.length} of {rows.length} variants: the active one and the
              best scoring others.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="res-note">No variant has data for this metric.</p>
      )}

      <SetupDifferences active={active} />
    </section>
  );
}
