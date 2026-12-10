/**
 * The dashboard: the latest batch of the active scenario as a grid of tiles.
 * It only reads the results store and starts batches through it; nothing is
 * simulated here. "What matters most" (../sensitivity) keeps its own store.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Scenario } from '../../engine';
import { validateScenario } from '../../model';
import { formatDeadline, formatCost, formatDuration, formatInt, formatPercent } from '../results/format';
import { isStale, useResultsStore } from '../results/resultsStore';
import type { BatchEntry } from '../results/resultsStore';
import { WhatMattersTile } from '../sensitivity/WhatMatters';
import { familyOf, useActiveScenario, useAppStore } from '../store';
import {
  bannerKind,
  checkSummary,
  clampShare,
  milestoneRows,
  objectiveTiles,
  sparkPaths,
  targetMark,
  teamLoad,
  timeParts,
  variantFigureLabel,
  variantRows,
} from './dashboardLogic';
import type { ObjectiveTile } from './dashboardLogic';
import './dashboard.css';

const SPARK_W = 200;
const SPARK_H = 48;
/** People listed on the team load tile; the rest are counted in a note. */
const TEAM_LIMIT = 12;

/**
 * Variant whose row should take the focus after it was made active: the view
 * is remounted when the active scenario changes, which would drop the focus.
 */
let focusVariant: string | null = null;

interface TileProps {
  id: string;
  title: string;
  className: string;
  /** Shown at the right of the heading. */
  aside?: ReactNode;
  children: ReactNode;
}

function Tile({ id, title, className, aside, children }: TileProps) {
  return (
    <section className={`dash-tile ${className}`} aria-labelledby={`dash-${id}-title`}>
      <div className="dash-tile-head">
        <h2 className="section-title" id={`dash-${id}-title`}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Bar({ share, tone }: { share: number | null; tone?: 'alert' }) {
  return (
    <span className="dash-bar" aria-hidden="true">
      {share !== null ? (
        <span
          className={`dash-bar-value ${tone ? `is-${tone}` : ''}`}
          style={{ width: `${(clampShare(share) * 100).toFixed(1)}%` }}
        />
      ) : null}
    </span>
  );
}

/** Met or missed, as a mark and words (never colour alone). */
function Verdict({ ok, yes, no }: { ok: boolean | null; yes: string; no: string }) {
  if (ok === null) return null;
  return (
    <span className={`dash-verdict ${ok ? 'is-ok' : 'is-miss'}`}>
      <span aria-hidden="true">{ok ? '✓' : '△'}</span> {ok ? yes : no}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

function Banner({ scenario, entry, stale, errorCount }: {
  scenario: Scenario;
  entry: BatchEntry | undefined;
  stale: boolean;
  errorCount: number;
}) {
  const status = useResultsStore((s) => s.status);
  const runningId = useResultsStore((s) => s.runningId);
  const progress = useResultsStore((s) => s.progress);
  const queue = useResultsStore((s) => s.queue);
  const error = useResultsStore((s) => s.error);
  const errorId = useResultsStore((s) => s.errorId);
  const batchSize = useResultsStore((s) => s.batchSize);
  const runBatch = useResultsStore((s) => s.runBatch);
  const cancel = useResultsStore((s) => s.cancel);
  const openProblem = useAppStore((s) => s.openProblem);
  const runningName = useAppStore((s) => s.scenarios.find((x) => x.id === runningId)?.name ?? 'scenario');

  const kind = bannerKind({
    hasEntry: entry !== undefined,
    stale,
    status,
    errorIsMine: errorId === null || errorId === scenario.id,
  });
  if (kind === null) return null;

  const size = formatInt(batchSize);
  const runButton =
    errorCount > 0 ? (
      <button type="button" className="btn btn-primary" onClick={() => openProblem()}>
        Open Setup
      </button>
    ) : (
      <button type="button" className="btn btn-primary" onClick={() => runBatch(scenario.id, batchSize)}>
        Run batch of {size}
      </button>
    );
  const blocked =
    errorCount > 0
      ? ` It cannot run until ${errorCount === 1 ? '1 error is' : `${errorCount} errors are`} fixed in Setup.`
      : '';

  if (kind === 'running') {
    const share = progress.total > 0 ? progress.done / progress.total : 0;
    return (
      <section className="dash-tile dash-banner is-running" aria-labelledby="dash-banner-title">
        <div className="dash-banner-text">
          <h2 className="dash-banner-title" id="dash-banner-title">
            Running a batch
          </h2>
          <p>
            Simulating <b>{runningName}</b>
            {queue.total > 1 ? ` (variant ${queue.index + 1} of ${queue.total})` : ''}: {formatInt(progress.done)} of{' '}
            {formatInt(progress.total)} runs.
            {runningId !== scenario.id ? ' The tiles below show this variant’s last results.' : ''}
          </p>
          <div
            className="dash-progress"
            role="progressbar"
            aria-label={`Batch progress for ${runningName}`}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
          >
            <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </div>
        </div>
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
      </section>
    );
  }

  const copy = {
    error: { title: 'The batch failed', text: error ?? 'The batch could not be run.' },
    missing: {
      title: 'No results yet',
      text: `Run a batch to play this scenario ${size} times with different random seeds. The tiles below fill in when it finishes.${blocked}`,
    },
    stale: {
      title: 'Results are out of date',
      text: `The scenario changed since this batch ran, so the tiles below still show the old figures. Run it again to update them.${blocked}`,
    },
  }[kind];

  return (
    <section
      className={`dash-tile dash-banner is-${kind}`}
      aria-labelledby="dash-banner-title"
      role={kind === 'error' ? 'alert' : undefined}
    >
      <span className="dash-banner-mark" aria-hidden="true">
        {kind === 'error' ? '!' : '△'}
      </span>
      <div className="dash-banner-text">
        <h2 className="dash-banner-title" id="dash-banner-title">
          {copy.title}
        </h2>
        <p>{copy.text}</p>
      </div>
      {runButton}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Score and objectives
// ---------------------------------------------------------------------------

function ScoreTile({ scenario, entry, tiles }: { scenario: Scenario; entry: BatchEntry | undefined; tiles: ObjectiveTile[] }) {
  const percentile = scenario.scorecard.percentile;
  return (
    <Tile id="score" title="Score" className="dash-score">
      <p className="dash-hero">
        <span className={`dash-hero-value ${entry ? '' : 'is-empty'}`}>
          {entry ? Math.round(entry.result.score.total) : '–'}
        </span>
        <span className="dash-hero-of">of 100</span>
      </p>
      <p className="dash-note">Risk-adjusted to P{percentile}: each objective is scored on the value that {percentile}% of runs stay at or under.</p>
      {tiles.length === 0 ? (
        <p className="dash-note">The scorecard has no objectives. Add some in Setup.</p>
      ) : (
        <ul className="dash-list dash-score-list" aria-label="Score per objective, out of 100">
          {tiles.map((t) => (
            <li key={t.id} className="dash-score-row">
              <span className="dash-clip">{t.label}</span>
              <Bar share={t.score !== null ? t.score / 100 : null} />
              <span className="dash-num">{t.score !== null ? Math.round(t.score) : '–'}</span>
            </li>
          ))}
        </ul>
      )}
      {entry ? (
        <dl className="dash-odds">
          <div>
            <dt>On schedule</dt>
            <dd title={`Finish by ${formatDeadline(scenario.project.targetDay)}`}>
              {formatPercent(entry.result.probOnSchedule)}
            </dd>
          </div>
          <div>
            <dt>On budget</dt>
            <dd title={`Cost up to ${formatCost(scenario.project.budget)}`}>{formatPercent(entry.result.probOnBudget)}</dd>
          </div>
          <div>
            <dt>Both</dt>
            <dd>{formatPercent(entry.both)}</dd>
          </div>
        </dl>
      ) : null}
    </Tile>
  );
}

function Sparkline({ tile }: { tile: ObjectiveTile }) {
  const paths = sparkPaths(tile.bins, SPARK_W, SPARK_H);
  if (!paths) return <span className="sr-only">{tile.sparkText}</span>;
  const mark = targetMark(tile.bins, tile.targetValue, SPARK_W);
  return (
    <svg
      className="dash-spark"
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={tile.sparkText}
    >
      <path className="dash-spark-area" d={paths.area} />
      <path className="dash-spark-line" d={paths.line} vectorEffect="non-scaling-stroke" />
      {mark && mark.side === 'inside' ? (
        <line
          className="dash-spark-target"
          x1={mark.x}
          x2={mark.x}
          y1={0}
          y2={SPARK_H}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}

function StatTile({ tile }: { tile: ObjectiveTile }) {
  const mark = targetMark(tile.bins, tile.targetValue, SPARK_W);
  return (
    <section className="dash-stat" aria-labelledby={`dash-stat-${tile.id}`}>
      <h3 className="dash-stat-label" id={`dash-stat-${tile.id}`}>
        {tile.label}
      </h3>
      <p className={`dash-stat-value ${tile.score === null ? 'is-empty' : ''}`}>
        <span className="dash-stat-p">{tile.percentile}</span> {tile.value}
      </p>
      <p className="dash-stat-line">
        {mark && mark.side === 'inside' ? <span className="dash-stat-key-line" aria-hidden="true" /> : null}
        Target {tile.target}
        {mark && mark.side !== 'inside' ? ` (${mark.side} every run)` : ''}
      </p>
      <p className="dash-stat-line">
        <Verdict ok={tile.onTarget} yes="Met" no="Missed" />
        {tile.onTarget !== null ? ' · ' : ''}
        {tile.onTargetShare !== null ? `${tile.onTargetShare} of runs on target` : 'No runs yet'}
      </p>
      <div className="dash-stat-chart">
        <Sparkline tile={tile} />
        <p className="dash-stat-range">
          <span>Low {tile.low ?? '–'}</span>
          <span>High {tile.high ?? '–'}</span>
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Compare structures
// ---------------------------------------------------------------------------

function CompareTile({ scenario }: { scenario: Scenario }) {
  const scenarios = useAppStore((s) => s.scenarios);
  const setActive = useAppStore((s) => s.setActive);
  const entries = useResultsStore((s) => s.entries);
  const running = useResultsStore((s) => s.status === 'running');
  const batchSize = useResultsStore((s) => s.batchSize);
  const runAll = useResultsStore((s) => s.runAll);
  const list = useRef<HTMLUListElement>(null);

  const rows = useMemo(
    () =>
      variantRows(
        familyOf(scenario, scenarios).map((s) => {
          const entry = entries[s.id];
          return { scenario: s, entry, stale: entry !== undefined && isStale(entry, s) };
        }),
        scenario,
      ),
    [scenario, scenarios, entries],
  );

  useEffect(() => {
    if (focusVariant === null) return;
    const id = focusVariant;
    focusVariant = null;
    list.current?.querySelector<HTMLButtonElement>(`[data-variant="${CSS.escape(id)}"]`)?.focus();
  }, []);

  const missing = rows.filter((r) => r.score === null || r.stale).length;
  return (
    <Tile id="compare" title="Compare structures" className="dash-compare">
      <ul className="dash-list" ref={list}>
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="dash-variant"
              data-variant={row.id}
              aria-current={row.active ? 'true' : undefined}
              title={row.active ? 'Shown on this dashboard' : 'Show this variant on the dashboard'}
              onClick={() => {
                if (row.active) return;
                focusVariant = row.id;
                setActive(row.id);
              }}
            >
              <span className="dash-variant-name">
                <span className="dash-clip">{row.name}</span>
                <span className="dash-sub dash-clip">
                  {row.structure}
                  {row.active ? ' · shown' : ''}
                  {row.score === null ? ' · no results' : row.stale ? ' · out of date' : ''}
                </span>
              </span>
              <Bar share={row.score !== null ? row.score / 100 : null} />
              <span className="dash-num">
                <span className="sr-only">score </span>
                {row.score ?? '–'}
              </span>
              <span className="dash-num dash-variant-figure">{row.figure}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="dash-note">
        Bar and first number: score out of 100. Last number: {variantFigureLabel(scenario)}.
        {rows.length < 2
          ? ' This scenario has no other variants. Duplicate it under Scenarios in the sidebar, or pick a preset in Organization, to compare structures.'
          : ' Select a row to show that variant here.'}
      </p>
      {rows.length > 1 ? (
        <button type="button" className="btn btn-small dash-tile-action" disabled={running} onClick={() => runAll(batchSize)}>
          Run all {rows.length} variants ({formatInt(batchSize)} runs each)
          {missing > 0 ? <span className="sr-only">; {missing} without current results</span> : null}
        </button>
      ) : null}
    </Tile>
  );
}

// ---------------------------------------------------------------------------
// Where time goes
// ---------------------------------------------------------------------------

function TimeTile({ entry }: { entry: BatchEntry | undefined }) {
  const { parts, total } = useMemo(() => timeParts(entry?.profile.days), [entry]);
  const summary =
    total > 0
      ? `Share of item-days: ${parts.map((p) => `${p.label.toLowerCase()} ${p.shareText}`).join(', ')}.`
      : 'No figures yet.';
  return (
    <Tile id="time" title="Where time goes" className="dash-time">
      <div className="dash-stack" role="img" aria-label={summary}>
        {total > 0
          ? parts
              .filter((p) => p.share > 0)
              .map((p) => (
                <span
                  key={p.cause}
                  className={`dash-seg is-${p.cause}`}
                  style={{ flexGrow: p.share }}
                  title={`${p.label}: ${p.daysText} (${p.shareText})`}
                />
              ))
          : null}
      </div>
      <ul className="dash-list dash-legend">
        {parts.map((p) => (
          <li key={p.cause} title={p.hint}>
            <span className={`dash-swatch is-${p.cause}`} aria-hidden="true" />
            <span>{p.label}</span>
            <span className="dash-num">{p.daysText}</span>
            <span className="dash-num dash-sub">{p.shareText}</span>
          </li>
        ))}
      </ul>
      <p className="dash-note">
        {entry && entry.profile.days === null
          ? 'This batch did not record days by cause. Run it again to see them.'
          : 'Mean days per run, with every item’s days added together, so the total can exceed the length of the project.'}
      </p>
    </Tile>
  );
}

// ---------------------------------------------------------------------------
// Team load, milestones, checks
// ---------------------------------------------------------------------------

function TeamTile({ scenario, entry }: { scenario: Scenario; entry: BatchEntry | undefined }) {
  const load = useMemo(() => teamLoad(scenario, entry?.result.meanUtilization, TEAM_LIMIT), [scenario, entry]);
  return (
    <Tile id="team" title="Team load" className="dash-team">
      {load.rows.length === 0 ? (
        <p className="dash-note">This organization has no people yet.</p>
      ) : (
        <ul className="dash-list dash-team-list">
          {load.rows.map((p) => (
            <li key={p.id} className="dash-team-row">
              <span className="dash-variant-name">
                <span className="dash-clip">{p.name}</span>
                <span className="dash-sub dash-clip">{p.skill}</span>
              </span>
              <Bar share={p.share} tone={p.over ? 'alert' : undefined} />
              <span className={`dash-num ${p.over ? 'is-over' : ''}`}>
                {p.over ? <span aria-hidden="true">△ </span> : null}
                {p.share !== null ? formatPercent(p.share) : '–'}
                {p.over ? <span className="sr-only"> (90% or more)</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="dash-note">
        Mean share of the project each person spent working, busiest first. △ marks 90% or more.
        {load.hidden > 0 ? ` ${load.hidden} more ${load.hidden === 1 ? 'person is' : 'people are'} not listed.` : ''}
      </p>
    </Tile>
  );
}

function MilestonesTile({ scenario, entry }: { scenario: Scenario; entry: BatchEntry | undefined }) {
  const rows = useMemo(() => milestoneRows(scenario, entry), [scenario, entry]);
  return (
    <Tile id="milestones" title="Milestones" className="dash-milestones">
      <table className="dash-table">
        <thead>
          <tr>
            <th scope="col">Milestone</th>
            <th scope="col" className="is-num">
              P50
            </th>
            <th scope="col" className="is-num">
              P80
            </th>
            <th scope="col">Target</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                {row.name}
                {row.unreached > 0 ? (
                  <span className="dash-sub dash-block">not reached in {formatInt(row.unreached)} runs</span>
                ) : null}
              </th>
              <td className="is-num">{row.p50}</td>
              <td className="is-num">{row.p80}</td>
              <td>
                {row.target}
                <Verdict ok={row.onTarget} yes="P80 in time" no="P80 late" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dash-note">P50: half of the runs got there by then. P80: four in five did.</p>
    </Tile>
  );
}

function ChecksTile({ scenario }: { scenario: Scenario }) {
  const openProblem = useAppStore((s) => s.openProblem);
  const summary = useMemo(() => checkSummary(validateScenario(scenario)), [scenario]);
  const allPass = summary.passed === summary.total;
  return (
    <Tile
      id="checks"
      title="Checks"
      className="dash-checks"
      aside={
        <span className={`dash-pill ${allPass ? 'is-ok' : 'is-miss'}`}>
          {summary.passed} of {summary.total} pass
        </span>
      }
    >
      <ul className="dash-list dash-check-list">
        {summary.areas.map((area) => (
          <li key={area.id} className={area.errors > 0 ? 'is-miss' : ''}>
            <span aria-hidden="true">{area.errors > 0 ? '✕' : '✓'}</span>
            <span>{area.label}</span>
            <span className="dash-sub">
              {area.errors > 0
                ? `${area.errors} ${area.errors === 1 ? 'error' : 'errors'}`
                : area.warnings > 0
                  ? `${area.warnings} ${area.warnings === 1 ? 'warning' : 'warnings'}`
                  : 'no problems'}
            </span>
          </li>
        ))}
      </ul>
      <p className="dash-note">
        {summary.errors > 0
          ? 'Fix the errors before running a batch.'
          : summary.warnings > 0
            ? 'The scenario runs, but check the warnings.'
            : 'Ready to run.'}
      </p>
      <button type="button" className="btn btn-small dash-tile-action" onClick={() => openProblem()}>
        Open Setup
      </button>
    </Tile>
  );
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

export function DashboardView() {
  const scenario = useActiveScenario();
  const entry = useResultsStore((s) => s.entries[scenario.id]);
  const running = useResultsStore((s) => s.status === 'running');
  const stale = useMemo(() => entry !== undefined && isStale(entry, scenario), [entry, scenario]);
  const tiles = useMemo(() => objectiveTiles(scenario, entry), [scenario, entry]);
  const errorCount = useMemo(
    () => validateScenario(scenario).filter((i) => i.level === 'error').length,
    [scenario],
  );

  return (
    <div className="dash" role="region" aria-label="Dashboard">
      <div className="dash-grid">
        <Banner scenario={scenario} entry={entry} stale={stale} errorCount={errorCount} />
        <ScoreTile scenario={scenario} entry={entry} tiles={tiles} />
        <Tile
          id="objectives"
          title="Objectives"
          className="dash-objectives"
          aside={
            <span className="dash-sub" role="status">
              {entry && !running
                ? `${entry.restored ? 'From your last session' : 'Last batch'}: ${formatInt(entry.result.n)} runs${
                    entry.restored ? '' : ` in ${formatDuration(entry.durationMs)}`
                  }`
                : ''}
            </span>
          }
        >
          {tiles.length === 0 ? (
            <p className="dash-note">The scorecard has no objectives. Add some in Setup.</p>
          ) : (
            <div className="dash-stats">
              {tiles.map((t) => (
                <StatTile key={t.id} tile={t} />
              ))}
            </div>
          )}
        </Tile>
        <WhatMattersTile scenario={scenario} />
        <CompareTile scenario={scenario} />
        <TimeTile entry={entry} />
        <ChecksTile scenario={scenario} />
        <TeamTile scenario={scenario} entry={entry} />
        <MilestonesTile scenario={scenario} entry={entry} />
      </div>
    </div>
  );
}
