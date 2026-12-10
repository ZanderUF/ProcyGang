/**
 * "What matters most": the scenario's inputs ranked by how much they move the
 * score, as a tornado chart that is a real table. `WhatMattersTile` is the
 * dashboard tile (top 8) and opens the full list in a dialog over the page.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Scenario } from '../../engine';
import { INPUT_GROUP_LABELS, validateScenario } from '../../model';
import type { InputDef, InputGroup, SensitivityLevel } from '../../model';
import { formatDuration, formatInt } from '../results/format';
import { useAppStore } from '../store';
import { isRankingStale, useSensitivityStore } from './sensitivityStore';
import type { SensitivityEntry } from './sensitivityStore';
import {
  NO_FILTER,
  barShare,
  editPlace,
  headings,
  matterList,
  nounFor,
  points,
  progressText,
  signed,
} from './whatMattersLogic';
import type { ListFilter, MatterRow } from './whatMattersLogic';
import './whatMatters.css';

const TILE_ROWS = 8;
const TOP_ROWS = 10;
const LEVELS: { id: SensitivityLevel; label: string }[] = [
  { id: 'inputs', label: 'Inputs' },
  { id: 'items', label: 'Items' },
  { id: 'groups', label: 'Groups' },
];

// ---------------------------------------------------------------------------
// Chart table
// ---------------------------------------------------------------------------

function BarCell({ value, scale, side }: { value: number; scale: number; side: 'left' | 'right' }) {
  const share = barShare(value, scale);
  const tone = value > 0 ? 'is-gain' : 'is-loss';
  return (
    <td className={`wm-bar-cell is-${side}`}>
      <span className="wm-bar-wrap">
        <span className="wm-val">{signed(value)}</span>
        <span className="wm-bar" aria-hidden="true">
          {share > 0 ? <span className={`wm-fill ${tone}`} style={{ width: `${(share * 100).toFixed(1)}%` }} /> : null}
        </span>
      </span>
    </td>
  );
}

interface TableProps {
  caption: string;
  level: SensitivityLevel;
  rows: MatterRow[];
  scale: number;
  compact: boolean;
  /** Number the rows from 1 (the ranked part of the list). */
  ranked: boolean;
  onEdit: (where: InputDef['where']) => void;
  onShowGroup: (group: InputGroup) => void;
}

function MatterTable({ caption, level, rows, scale, compact, ranked, onEdit, onShowGroup }: TableProps) {
  const head = headings(level);
  return (
    <table className={`wm-table ${compact ? 'is-compact' : ''}`}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {ranked ? (
            <th scope="col" className="wm-col-rank">
              <span className="sr-only">Rank</span>
            </th>
          ) : (
            <td className="wm-col-rank" />
          )}
          <th scope="col">{head.name}</th>
          <th scope="col">{head.detail}</th>
          <th scope="col" className="wm-bar-head is-left">
            {head.left}
          </th>
          <th scope="col" className="wm-bar-head is-right">
            {head.right}
          </th>
          <th scope="col" className="is-num">
            {head.swing}
          </th>
          {!compact && level === 'inputs' ? <th scope="col">Raising it</th> : null}
          {!compact ? <th scope="col">{head.moved}</th> : null}
          {!compact ? (
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={row.key}>
            <td className="wm-col-rank">{ranked ? index + 1 : null}</td>
            <th scope="row" className="wm-name">
              <span className="wm-label">{row.label}</span>
              {row.sub ? <span className="wm-sub">{row.sub}</span> : null}
            </th>
            <td className={level === 'inputs' ? 'wm-detail' : 'wm-count'}>{row.detail}</td>
            <BarCell value={row.left} scale={scale} side="left" />
            <BarCell value={row.right} scale={scale} side="right" />
            <td className="is-num wm-swing">{points(row.swing)}</td>
            {!compact && level === 'inputs' ? <td>{row.raising}</td> : null}
            {!compact ? <td className="wm-moved">{row.moved}</td> : null}
            {!compact ? (
              <td className="wm-action">
                {row.edit ? (
                  <button
                    type="button"
                    className="btn btn-small"
                    title={`Opens ${editPlace(row.edit)}`}
                    onClick={() => row.edit && onEdit(row.edit)}
                  >
                    Edit<span className="sr-only"> {row.label}, {row.sub}: opens {editPlace(row.edit)}</span>
                  </button>
                ) : row.group ? (
                  <button type="button" className="btn btn-small" onClick={() => row.group && onShowGroup(row.group)}>
                    Show inputs<span className="sr-only"> of {row.label}</span>
                  </button>
                ) : null}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Legend({ level }: { level: SensitivityLevel }) {
  const head = headings(level);
  return (
    <p className="wm-legend">
      <span>
        Bars are score points: left for {head.left.toLowerCase()}, right for {head.right.toLowerCase()}.
      </span>
      <span className="wm-key">
        <span className="wm-swatch is-gain" aria-hidden="true" /> score goes up
      </span>
      <span className="wm-key">
        <span className="wm-swatch is-loss" aria-hidden="true" /> score goes down
      </span>
    </p>
  );
}

// ---------------------------------------------------------------------------
// Run, progress, cancel
// ---------------------------------------------------------------------------

function useRanking(scenario: Scenario) {
  const entry = useSensitivityStore((s) => s.entries[scenario.id]);
  const status = useSensitivityStore((s) => s.status);
  const runningId = useSensitivityStore((s) => s.runningId);
  const error = useSensitivityStore((s) => (s.status === 'error' && s.errorId === scenario.id ? s.error : null));
  const stale = useMemo(() => entry !== undefined && isRankingStale(entry, scenario), [entry, scenario]);
  const errorCount = useMemo(
    () => validateScenario(scenario).filter((i) => i.level === 'error').length,
    [scenario],
  );
  return {
    entry,
    stale,
    error,
    errorCount,
    running: status === 'running' && runningId === scenario.id,
    busyElsewhere: status === 'running' && runningId !== scenario.id,
  };
}

function RunControl({ scenario, primary }: { scenario: Scenario; primary: boolean }) {
  const { entry, running, busyElsewhere, errorCount } = useRanking(scenario);
  const progress = useSensitivityStore((s) => s.progress);
  const run = useSensitivityStore((s) => s.run);
  const cancel = useSensitivityStore((s) => s.cancel);
  const share = progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0;
  // One button for both jobs, so the keyboard focus stays put when it changes.
  return (
    <div className="wm-run">
      <button
        type="button"
        className={`btn btn-small ${primary && !running ? 'btn-primary' : ''}`}
        disabled={!running && (busyElsewhere || errorCount > 0)}
        onClick={() => (running ? cancel() : run(scenario.id))}
      >
        {running ? 'Cancel' : entry ? 'Rank again' : 'Rank inputs'}
      </button>
      {running ? (
        <span className="wm-progress">
          <span
            className="wm-progress-bar"
            role="progressbar"
            aria-label="Ranking inputs"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </span>
          <span className="wm-progress-text">{progressText(progress)}</span>
        </span>
      ) : busyElsewhere ? (
        <span className="wm-note">Another scenario is being ranked.</span>
      ) : errorCount > 0 ? (
        <span className="wm-note">
          The scenario has {errorCount === 1 ? '1 error' : `${errorCount} errors`}. Fix {errorCount === 1 ? 'it' : 'them'} in
          Setup first.
        </span>
      ) : null}
    </div>
  );
}

/** Says out loud what a sighted user sees happen. */
function Announcer({ scenario }: { scenario: Scenario }) {
  const { entry, running, error } = useRanking(scenario);
  const clear = entry ? entry.ranks.size : 0;
  const text = running
    ? 'Ranking inputs.'
    : error
      ? ''
      : entry
        ? `Ranking ready: ${clear} ${clear === 1 ? 'input has' : 'inputs have'} a clear effect.`
        : '';
  return (
    <span className="sr-only" role="status">
      {text}
    </span>
  );
}

function summaryLine(entry: SensitivityEntry): string {
  const r = entry.result;
  return `Score now ${points(r.baseScore)} (P${r.percentile} of ${formatInt(r.runs)} runs). Swings of ${points(
    r.noiseFloor,
  )} points or less are within run-to-run noise.`;
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

interface WhatMattersProps {
  scenario: Scenario;
  /** The dashboard tile: top 8 inputs, no filters. */
  compact?: boolean;
  /** Called before the app jumps to where an input is edited. */
  onLeave?: () => void;
}

export function WhatMatters({ scenario, compact = false, onLeave }: WhatMattersProps) {
  const { entry, stale, error, running } = useRanking(scenario);
  const setView = useAppStore((s) => s.setView);
  const setSetupTab = useAppStore((s) => s.setSetupTab);
  const [level, setLevel] = useState<SensitivityLevel>('inputs');
  const [filter, setFilter] = useState<ListFilter>(NO_FILTER);
  const [showAll, setShowAll] = useState(false);
  const [showUnclear, setShowUnclear] = useState(false);
  const unclearId = useId();

  const shownLevel = compact ? 'inputs' : level;
  const list = useMemo(
    () => (entry ? matterList(entry.result, shownLevel, compact ? NO_FILTER : filter) : null),
    [entry, shownLevel, compact, filter],
  );

  const edit = (where: InputDef['where']) => {
    onLeave?.();
    if (where.view === 'setup' && where.tab) setSetupTab(where.tab);
    setView(where.view);
  };
  const showGroup = (group: InputGroup) => {
    setFilter((f) => ({ ...f, group }));
    setLevel('inputs');
    setShowAll(false);
  };

  const limit = compact ? TILE_ROWS : TOP_ROWS;
  const rows = list ? (showAll && !compact ? list.rows : list.rows.slice(0, limit)) : [];
  const noun = (count: number) => nounFor(shownLevel, count);
  const result = entry?.result;
  const screened = result ? result.inputs.filter((i) => i.n < result.runs).length : 0;

  return (
    <div className={`wm ${compact ? 'is-compact' : ''}`}>
      <Announcer scenario={scenario} />
      <div className="wm-controls">
        <RunControl scenario={scenario} primary={!entry || stale} />
        {!compact && entry ? (
          <>
            <div className="wm-seg" role="group" aria-label="Level">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="wm-seg-btn"
                  aria-pressed={level === l.id}
                  onClick={() => {
                    setLevel(l.id);
                    setShowAll(false);
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={filter.basicOnly}
                onChange={(e) => setFilter((f) => ({ ...f, basicOnly: e.target.checked }))}
              />
              Basic only
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={filter.scorecard}
                onChange={(e) => setFilter((f) => ({ ...f, scorecard: e.target.checked }))}
              />
              Scorecard settings
            </label>
          </>
        ) : null}
      </div>

      {error ? (
        <p className="wm-error" role="alert">
          {error}
        </p>
      ) : null}

      {!entry && !error ? (
        <p className="wm-note">
          {running
            ? 'Each input is moved a little down and a little up, one at a time, and the batch is run again on the same random draws.'
            : 'Find the few inputs that move the score most. Each input is moved about 20% down and up, one at a time, and the batch is run again. It takes a few seconds and does not change the scenario.'}
        </p>
      ) : null}

      {entry && list ? (
        <>
          {stale ? (
            <p className="wm-stale">
              <span aria-hidden="true">△</span> The scenario has changed since this ranking. Rank again to bring it up to
              date.
            </p>
          ) : null}
          <p className="wm-note">{summaryLine(entry)}</p>
          {!compact && filter.group !== null ? (
            <p className="wm-chip">
              Only {INPUT_GROUP_LABELS[filter.group].toLowerCase()}
              <button type="button" className="btn btn-small" onClick={() => setFilter((f) => ({ ...f, group: null }))}>
                Show all groups
              </button>
            </p>
          ) : null}

          {rows.length > 0 ? (
            <div className="wm-scroll">
              <MatterTable
                caption={`${shownLevel === 'inputs' ? 'Inputs' : shownLevel === 'items' ? 'Items' : 'Groups'} ranked by how much they move the score, largest first. Figures are score points.`}
                level={shownLevel}
                rows={rows}
                scale={list.scale}
                compact={compact}
                ranked
                onEdit={edit}
                onShowGroup={showGroup}
              />
            </div>
          ) : (
            <p className="wm-note">No {noun(2)} here moved the score by more than run-to-run noise.</p>
          )}
          {rows.length > 0 ? <Legend level={shownLevel} /> : null}

          {!compact && list.rows.length > TOP_ROWS ? (
            <button type="button" className="btn btn-small wm-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? `Show top ${TOP_ROWS}` : `Show all ${list.rows.length}`}
            </button>
          ) : null}

          {compact ? (
            <p className="wm-note">
              {list.rows.length > rows.length ? `${list.rows.length - rows.length} more with a clear effect. ` : ''}
              {list.unclear.length > 0 ? `No clear effect: ${list.unclear.length} ${noun(list.unclear.length)}.` : ''}
            </p>
          ) : list.unclear.length > 0 ? (
            <div className="wm-unclear">
              <button
                type="button"
                className="btn btn-small"
                aria-expanded={showUnclear}
                aria-controls={unclearId}
                onClick={() => setShowUnclear(!showUnclear)}
              >
                <span aria-hidden="true">{showUnclear ? '▾' : '▸'}</span> No clear effect ({list.unclear.length}{' '}
                {noun(list.unclear.length)})
              </button>
              <div id={unclearId} hidden={!showUnclear}>
                {showUnclear ? (
                  <div className="wm-scroll">
                    <MatterTable
                      caption="No clear effect: the score moved no more than it does by chance."
                      level={shownLevel}
                      rows={list.unclear}
                      scale={list.scale}
                      compact={false}
                      ranked={false}
                      onEdit={edit}
                      onShowGroup={showGroup}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {!compact && result ? (
            <p className="wm-note wm-method">
              {formatInt(result.inputs.length)} inputs tried in {formatDuration(entry.durationMs)}, each moved about 20%
              down and up on the same random draws as the scenario itself.
              {screened > 0
                ? ` The ${formatInt(result.inputs.length - screened)} that looked largest were run ${formatInt(result.runs)} times per nudge; the other ${formatInt(screened)} were run ${formatInt(result.screenRuns)} times, where noise is ${points(result.screenNoiseFloor)} points.`
                : ''}
              {result.skipped.length > 0
                ? ` ${formatInt(result.skipped.length)} inputs were not tried: choices, yes or no settings and lists have no number to nudge.`
                : ''}
              {shownLevel !== 'inputs'
                ? ' A combined figure adds up the clear inputs of the row, each at its worse and at its better nudge.'
                : ''}{' '}
              Edit opens the section where the input lives; it does not pick the item for you.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard tile and full list
// ---------------------------------------------------------------------------

export function WhatMattersTile({ scenario }: { scenario: Scenario }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const dialogTitleId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <section className="dash-tile dash-matters" aria-labelledby={titleId}>
      <div className="dash-tile-head">
        <h2 className="section-title" id={titleId}>
          What matters most
        </h2>
        <button type="button" className="btn btn-small" onClick={() => setOpen(true)}>
          Open the full list<span className="sr-only">: what matters most</span>
        </button>
      </div>
      {/* While the full list is open it takes over; the same controls are not shown twice. */}
      {open ? null : <WhatMatters scenario={scenario} compact />}
      <dialog
        ref={dialog}
        className="wm-dialog"
        aria-labelledby={dialogTitleId}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          // A click on the backdrop lands on the dialog element itself.
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        {open ? (
          <div className="wm-dialog-body">
            <div className="wm-dialog-head">
              <h2 className="wm-dialog-title" id={dialogTitleId}>
                What matters most
                <span className="wm-sub">{scenario.name}</span>
              </h2>
              <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <WhatMatters scenario={scenario} onLeave={() => setOpen(false)} />
          </div>
        ) : null}
      </dialog>
    </section>
  );
}
