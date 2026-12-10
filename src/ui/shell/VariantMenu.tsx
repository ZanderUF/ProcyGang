import { Fragment, useEffect, useRef, useState } from 'react';
import type { Scenario } from '../../engine/types';
import { TextField } from '../components';
import { scenarioFamilies, useAppStore } from '../store';

const PRESET_LABEL: Record<string, string> = {
  product: 'product team',
  functional: 'functional hierarchy',
  matrix: 'matrix',
  hybrid: 'hybrid',
  custom: 'custom structure',
};

/**
 * Scenarios grouped into families (a scenario and the variants copied from
 * it), in order of first appearance: the same grouping the results panel
 * compares and runs together. The heading is the project the first variant
 * describes.
 */
export function groupByFamily(scenarios: readonly Scenario[]): { key: string; project: string; variants: Scenario[] }[] {
  return scenarioFamilies(scenarios).map(({ key, variants }) => ({
    key,
    project: variants[0]?.project.name.trim() || 'Unnamed project',
    variants,
  }));
}

/**
 * Lists the scenarios to switch between, grouped as project > variants, with
 * new, duplicate, rename and delete.
 *
 * Choosing a variant, duplicating one or starting a new scenario closes the
 * menu. Focus then goes back to the Variants button, or, when a scenario was
 * just made, to wherever `onNewVariant` puts it (the top bar puts it in the
 * name field, so the copy can be named at once).
 */
export function VariantMenu({ onNewVariant }: { onNewVariant?: () => void }) {
  const scenarios = useAppStore((s) => s.scenarios);
  const activeId = useAppStore((s) => s.activeId);
  const setActive = useAppStore((s) => s.setActive);
  const duplicateScenario = useAppStore((s) => s.duplicateScenario);
  const newScenario = useAppStore((s) => s.newScenario);
  const renameScenario = useAppStore((s) => s.renameScenario);
  const deleteScenario = useAppStore((s) => s.deleteScenario);
  const resetToSample = useAppStore((s) => s.resetToSample);

  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'delete'; id: string } | { kind: 'reset' } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setRenaming(null);
      setConfirm(null);
    }
  }, [open]);

  /** Close the menu and put the focus somewhere that still exists. */
  const close = (made: boolean) => {
    setOpen(false);
    if (made && onNewVariant) onNewVariant();
    else trigger.current?.focus();
  };

  const toDelete = confirm?.kind === 'delete' ? scenarios.find((s) => s.id === confirm.id) : undefined;

  return (
    <div className="variant-wrap" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className="bar-btn bar-tag"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        Variants ({scenarios.length}) <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="variant-menu" role="group" aria-label="Scenarios and their variants">
          {groupByFamily(scenarios).map((group) => (
            <Fragment key={group.key}>
              <h2 className="section-title variant-project">
                {group.project} <span>· {group.variants.length === 1 ? '1 variant' : `${group.variants.length} variants`}</span>
              </h2>
              <ul className="variant-list">
                {group.variants.map((s) => (
                  <li key={s.id} className="variant-row">
                    {renaming === s.id ? (
                      <div style={{ flex: 1 }}>
                        <TextField
                          label={`New name for ${s.name}`}
                          hideLabel
                          required
                          value={s.name}
                          onCommit={(name) => {
                            renameScenario(s.id, name);
                            setRenaming(null);
                          }}
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="variant-pick"
                        aria-current={s.id === activeId ? 'true' : undefined}
                        onClick={() => {
                          setActive(s.id);
                          close(false);
                        }}
                      >
                        <span>
                          {s.name}
                          {s.id === activeId ? ' (editing)' : ''}
                        </span>
                        <small>{PRESET_LABEL[s.org.preset] ?? s.org.preset}</small>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Duplicate ${s.name}`}
                      title="Copy as a new variant of the same project, to change and compare"
                      onClick={() => {
                        if (duplicateScenario(s.id) !== '') close(true);
                      }}
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={renaming === s.id ? `Stop renaming ${s.name}` : `Rename ${s.name}`}
                      onClick={() => setRenaming(renaming === s.id ? null : s.id)}
                    >
                      {renaming === s.id ? 'Done' : 'Rename'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      aria-label={`Delete ${s.name}`}
                      disabled={scenarios.length <= 1}
                      title={scenarios.length <= 1 ? 'The last scenario cannot be deleted' : undefined}
                      onClick={() => setConfirm({ kind: 'delete', id: s.id })}
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            </Fragment>
          ))}
          {toDelete ? (
            <div className="variant-confirm" role="alertdialog" aria-label="Confirm delete">
              <span>
                Delete “{toDelete.name}”? Its edit history goes with it and this cannot be undone.
              </span>
              <div>
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  onClick={() => {
                    deleteScenario(toDelete.id);
                    setConfirm(null);
                  }}
                >
                  Delete variant
                </button>
                <button type="button" className="btn btn-small" onClick={() => setConfirm(null)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : null}
          {confirm?.kind === 'reset' ? (
            <div className="variant-confirm" role="alertdialog" aria-label="Confirm reset">
              <span>
                Replace all {scenarios.length} scenarios with the two sample variants? Everything you
                have edited is lost. Export first if you want to keep it.
              </span>
              <div>
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  onClick={() => {
                    resetToSample();
                    setConfirm(null);
                    close(false);
                  }}
                >
                  Reset to sample
                </button>
                <button type="button" className="btn btn-small" onClick={() => setConfirm(null)}>
                  Keep my scenarios
                </button>
              </div>
            </div>
          ) : null}
          <div className="field-hint">
            Duplicate makes a variant of the same project to compare. New scenario starts a different project.
          </div>
          <div className="variant-foot">
            <button
              type="button"
              className="btn btn-small btn-primary"
              title="Start a different project: one deliverable, one process and one person to build on"
              onClick={() => {
                newScenario();
                close(true);
              }}
            >
              New scenario
            </button>
            <button type="button" className="btn btn-small" onClick={() => setConfirm({ kind: 'reset' })}>
              Reset to sample…
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
