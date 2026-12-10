import { useEffect, useRef, useState } from 'react';
import { TextField } from '../components';
import { useAppStore } from '../store';

const PRESET_LABEL: Record<string, string> = {
  product: 'product team',
  functional: 'functional hierarchy',
  matrix: 'matrix',
  hybrid: 'hybrid',
  custom: 'custom structure',
};

/** Lists the scenarios (variants) to switch between, with add, duplicate, rename and delete. */
export function VariantMenu() {
  const scenarios = useAppStore((s) => s.scenarios);
  const activeId = useAppStore((s) => s.activeId);
  const setActive = useAppStore((s) => s.setActive);
  const addVariant = useAppStore((s) => s.addVariant);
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

  const active = scenarios.find((s) => s.id === activeId);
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
        <div className="variant-menu" role="group" aria-label="Scenario variants">
          <h2 className="section-title">Scenario variants</h2>
          <ul className="variant-list">
            {scenarios.map((s) => (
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
                      setOpen(false);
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
                  onClick={() => addVariant(s.id, `${s.name} copy`)}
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
                Replace all {scenarios.length} variants with the two sample scenarios? Everything you
                have edited is lost. Export first if you want to keep it.
              </span>
              <div>
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  onClick={() => {
                    resetToSample();
                    setConfirm(null);
                    setOpen(false);
                  }}
                >
                  Reset to sample
                </button>
                <button type="button" className="btn btn-small" onClick={() => setConfirm(null)}>
                  Keep my variants
                </button>
              </div>
            </div>
          ) : null}
          <div className="variant-foot">
            <button
              type="button"
              className="btn btn-small btn-primary"
              onClick={() => {
                if (active) addVariant(active.id, `${active.name} variant`);
              }}
            >
              Add variant of current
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
