/**
 * "Setup differences": what was changed in the active variant compared with
 * another variant of its family. A picker, a grouped two-column table with a
 * way to the editor and a "copy value" action per row, and, for families of
 * three or more, a dialog with one column per variant.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Scenario } from '../../engine';
import { familyOf, useAppStore } from '../store';
import { useResultsStore } from './resultsStore';
import { applyCopy, buildSetupDiff, buildSetupMatrix, whereLabel } from './setupDiff';
import type { SetupDiff, SetupRow, SetupWhere } from './setupDiff';

/** The other variants of the active scenario's family, in list order. */
function useOthers(active: Scenario): Scenario[] {
  const scenarios = useAppStore((s) => s.scenarios);
  return useMemo(() => familyOf(active, scenarios).filter((s) => s.id !== active.id), [active, scenarios]);
}

/** One summary per other variant, by scenario id. For the compact lines pinned under the score. */
export function useSetupSummaries(active: Scenario): Map<string, SetupDiff> {
  const others = useOthers(active);
  return useMemo(
    () => new Map(others.map((o) => [o.id, buildSetupDiff(active, o, { copy: false })])),
    [active, others],
  );
}

/** Open a row where it is edited: on its field when the row is one input, otherwise on its section. */
function useOpenRow(): (row: SetupRow) => void {
  const setView = useAppStore((s) => s.setView);
  const setSetupTab = useAppStore((s) => s.setSetupTab);
  const focusInput = useAppStore((s) => s.focusInput);
  return (row) => {
    if (row.focus !== undefined && focusInput(row.focus)) return;
    const where: SetupWhere | null = row.where;
    if (!where) return;
    if (where.view === 'setup' && where.tab) setSetupTab(where.tab);
    setView(where.view);
  };
}

/** "Defect chance of Board process › Layout": a row named in full, for button labels. */
function rowName(row: SetupRow): string {
  return row.entity ? `${row.label} of ${row.entity}` : row.label;
}

/** Why a row has no copy action, in a few words. */
function noCopyReason(row: SetupRow): string {
  const place = row.where ? whereLabel(row.where) : 'the editor';
  switch (row.kind) {
    case 'preset':
      return 'Not copied here: pick a structure in Organization.';
    case 'onlyIn':
      return `Not copied here: add or remove it in ${place}.`;
    case 'order':
      return `Not copied here: reorder the stages in ${place}.`;
    case 'moved':
      return 'Cannot be copied: this variant does not have that group.';
    case 'value':
      return 'Cannot be copied: it depends on something this variant does not have.';
  }
}

interface CopyStatus {
  text: string;
  /** The scenario object the copy produced: Undo is offered only while it is still the current one. */
  result: Scenario | null;
}

export function SetupDifferences({ active }: { active: Scenario }) {
  const others = useOthers(active);
  const entries = useResultsStore((s) => s.entries);
  const updateScenario = useAppStore((s) => s.updateScenario);
  const undo = useAppStore((s) => s.undo);
  const openRow = useOpenRow();

  const [picked, setPicked] = useState<string | null>(null);
  const [status, setStatus] = useState<CopyStatus | null>(null);
  const [matrixOpen, setMatrixOpen] = useState(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  // Default: the best scoring other variant; without results, the first one.
  const fallback = useMemo(() => {
    let best: Scenario | undefined;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const o of others) {
      const score = entries[o.id]?.result.score.total;
      if (score !== undefined && score > bestScore) {
        best = o;
        bestScore = score;
      }
    }
    return best ?? others[0];
  }, [others, entries]);
  const other = others.find((o) => o.id === picked) ?? fallback;

  const diff = useMemo(() => (other ? buildSetupDiff(active, other) : null), [active, other]);

  // A message about a copy belongs to the variant it was made in.
  const activeId = active.id;
  useEffect(() => setStatus(null), [activeId]);
  // The row that was copied is gone: keep the keyboard on what just happened.
  useEffect(() => {
    if (!status) return;
    (undoRef.current ?? statusRef.current)?.focus({ preventScroll: true });
  }, [status]);

  if (!other || !diff) return null;

  const copy = (row: SetupRow) => {
    updateScenario(active.id, (s) => applyCopy(s, row.edits));
    const now = useAppStore.getState().scenarios.find((s) => s.id === active.id);
    if (!now || now === active) {
      setStatus({ text: `Nothing changed: ${rowName(row)} could not be copied.`, result: null });
      return;
    }
    setStatus({ text: `Copied ${rowName(row)} from ${other.name}.`, result: now });
  };
  const canUndo = status?.result != null && status.result === active;
  // A copy that was undone or edited over elsewhere is no longer news.
  const shownStatus = status && (status.result === null || status.result === active) ? status : null;

  return (
    <div className="sd-block">
      <h3 className="res-subtitle" id="res-setup-title" tabIndex={-1}>
        Setup differences
      </h3>
      <label className="sd-picker">
        <span className="field-label">
          Compare the setup of <b>{active.name}</b> with
        </span>
        <select
          className="select"
          value={other.id}
          onChange={(e) => {
            setPicked(e.target.value);
            setStatus(null);
          }}
        >
          {others.map((o) => {
            const score = entries[o.id]?.result.score.total;
            return (
              <option key={o.id} value={o.id}>
                {o.name}
                {score !== undefined ? ` (score ${Math.round(score)})` : ' (no results yet)'}
              </option>
            );
          })}
        </select>
      </label>

      {shownStatus ? (
        <p className="sd-status" role="status" ref={statusRef} tabIndex={-1}>
          <span>{shownStatus.text}</span>
          {canUndo ? (
            <button
              type="button"
              className="btn btn-small"
              ref={undoRef}
              onClick={() => {
                undo(active.id);
                setStatus({ text: 'Copy undone.', result: null });
              }}
            >
              Undo
            </button>
          ) : null}
        </p>
      ) : null}

      {diff.identical ? (
        <p className="sd-same">
          <b>{active.name}</b> and <b>{other.name}</b> have the same setup: nothing differs between them.
        </p>
      ) : (
        <>
          <p className="sd-summary">{diff.summary}</p>
          {diff.scoringOnly ? (
            <p className="res-note">
              None of these differences changes the simulation: both variants play the same runs and only score or name
              them differently.
            </p>
          ) : null}
          <table className="res-table sd-table">
            <caption className="sr-only">
              Settings that differ between {active.name} and {other.name}, by area. Under each row, where to edit it
              and a way to copy the value from {other.name}.
            </caption>
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">
                  {active.name}
                  <span className="res-diff-ref">this variant</span>
                </th>
                <th scope="col">
                  {other.name}
                  <span className="res-diff-ref">compared with</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {diff.areas.map((area) => (
                <Fragment key={area.id}>
                  <tr className="res-diff-group">
                    <th scope="colgroup" colSpan={3}>
                      {area.label}
                    </th>
                  </tr>
                  {area.rows.map((row) => (
                    <Fragment key={row.key}>
                      <tr className="sd-row">
                        <th scope="row">
                          <span className="sd-label">{row.label}</span>
                          {row.entity ? <span className="sd-entity">{row.entity}</span> : null}
                          {row.changesRuns ? null : <span className="sd-flag">Does not change the runs</span>}
                        </th>
                        <td>{row.aText}</td>
                        <td>
                          <span className="sd-other">{row.bText}</span>
                          {row.delta ? <span className="res-diff-delta is-changed">{row.delta}</span> : null}
                        </td>
                      </tr>
                      <tr className="sd-actions">
                        <td colSpan={3}>
                          <span className="sd-actions-line">
                            {row.where ? (
                              <button
                                type="button"
                                className="sd-link"
                                aria-label={`Edit ${rowName(row)} in ${whereLabel(row.where)}`}
                                onClick={() => openRow(row)}
                              >
                                Edit in {whereLabel(row.where)}
                              </button>
                            ) : null}
                            {row.edits.length > 0 ? (
                              <button
                                type="button"
                                className="sd-link"
                                aria-label={`Copy ${rowName(row)} from ${other.name} into ${active.name}`}
                                title={
                                  row.kind === 'moved'
                                    ? `Moves ${row.count === 1 ? 'this person' : 'these people'} in ${active.name}; its structure then counts as custom`
                                    : undefined
                                }
                                onClick={() => copy(row)}
                              >
                                Copy value from {other.name}
                              </button>
                            ) : (
                              <span className="sd-nocopy">{noCopyReason(row)}</span>
                            )}
                          </span>
                        </td>
                      </tr>
                    </Fragment>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="res-note">
            Under a value of {other.name}: how far it is from <b>{active.name}</b>. Copying changes {active.name} only
            and can be undone; its results are then out of date until the batch is run again.
          </p>
        </>
      )}

      {others.length >= 2 ? (
        <>
          <button type="button" className="btn btn-small sd-matrix-open" onClick={() => setMatrixOpen(true)}>
            Show all {others.length + 1} variants side by side
          </button>
          {matrixOpen ? <SetupMatrixDialog active={active} others={others} onClose={() => setMatrixOpen(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Matrix: one column per variant, in a dialog (the side panel is too narrow)
// ---------------------------------------------------------------------------

function SetupMatrixDialog({
  active,
  others,
  onClose,
}: {
  active: Scenario;
  others: Scenario[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const matrix = useMemo(() => buildSetupMatrix(active, others), [active, others]);
  const columns = matrix.variants.length + 1;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="sd-dialog"
      aria-labelledby="sd-dialog-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="sd-dialog-body">
        <div className="sd-dialog-head">
          <h2 className="sd-dialog-title" id="sd-dialog-title">
            Setup differences: all {matrix.variants.length} variants
          </h2>
          <button type="button" className="btn btn-small" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
        {matrix.identical ? (
          <p className="sd-same">All {matrix.variants.length} variants have the same setup: nothing differs.</p>
        ) : (
          <>
            <p className="res-note">
              Only settings where at least one variant differs from <b>{active.name}</b>. A value marked{' '}
              <span className="sd-mark" aria-hidden="true">
                ≠
              </span>{' '}
              and in bold differs from {active.name}; an unmarked value is the same.
            </p>
            <div className="sd-scroll" role="region" aria-label="Setup differences, all variants" tabIndex={0}>
              <table className="res-table sd-matrix" style={{ minWidth: 240 + matrix.variants.length * 160 }}>
                <caption className="sr-only">
                  Settings that differ from {active.name} in at least one variant, by area. One column per variant.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Setting</th>
                    {matrix.variants.map((v, i) => (
                      <th key={v.id} scope="col">
                        {v.name}
                        {i === 0 ? <span className="res-diff-ref">this variant</span> : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.areas.map((area) => (
                    <Fragment key={area.id}>
                      <tr className="res-diff-group">
                        <th scope="colgroup" colSpan={columns}>
                          {area.label}
                        </th>
                      </tr>
                      {area.rows.map((row) => (
                        <tr key={row.key} className="sd-row">
                          <th scope="row">
                            <span className="sd-label">{row.label}</span>
                            {row.entity ? <span className="sd-entity">{row.entity}</span> : null}
                            {row.changesRuns ? null : <span className="sd-flag">Does not change the runs</span>}
                          </th>
                          {row.cells.map((cell, i) => (
                            <td key={matrix.variants[i]?.id ?? i} className={cell.differs ? 'sd-differs' : undefined}>
                              {cell.differs ? (
                                <>
                                  <span className="sd-mark" aria-hidden="true">
                                    ≠
                                  </span>
                                  <span className="sr-only">Differs: </span>
                                </>
                              ) : null}
                              <span className="sd-cell-text">{cell.text}</span>
                              {cell.delta ? <span className="res-diff-delta is-changed">{cell.delta}</span> : null}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
