import { useMemo, useState } from 'react';
import { validateScenario } from '../../model';
import { useActiveScenario, useAppStore, useCanRedo, useCanUndo } from '../store';
import type { View } from '../store';
import { VariantMenu } from './VariantMenu';

const VIEWS: { id: View; label: string }[] = [
  { id: 'flow', label: 'Flow map' },
  { id: 'org', label: 'Organization' },
  { id: 'setup', label: 'Setup' },
];

export function TopBar() {
  const scenario = useActiveScenario();
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const renameScenario = useAppStore((s) => s.renameScenario);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const [draft, setDraft] = useState<string | null>(null);

  const errorCount = useMemo(
    () => validateScenario(scenario).filter((i) => i.level === 'error').length,
    [scenario],
  );

  const commit = () => {
    if (draft === null) return;
    if (draft.trim() !== '') renameScenario(scenario.id, draft);
    setDraft(null);
  };

  return (
    <header className="topbar">
      <span className="wordmark">ProcyGang</span>
      <span className="topbar-rule" aria-hidden="true" />
      <h1>
        <input
          className="scenario-name"
          type="text"
          aria-label="Scenario name"
          title="Scenario name (click to rename)"
          value={draft ?? scenario.name}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') setDraft(null);
          }}
        />
      </h1>
      <VariantMenu />
      <nav className="views" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            className="view-tab"
            aria-current={view === v.id ? 'page' : undefined}
            onClick={() => setView(v.id)}
          >
            {v.label}
            {v.id === 'setup' && errorCount > 0 ? (
              <span className="view-badge" aria-label={`${errorCount} ${errorCount === 1 ? 'error' : 'errors'}`}>
                {errorCount}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <span className="topbar-spacer" />
      <button
        type="button"
        className="bar-btn"
        disabled={!canUndo}
        title="Undo the last edit (Ctrl+Z)"
        onClick={() => undo()}
      >
        <span aria-hidden="true">↶</span> Undo
      </button>
      <button
        type="button"
        className="bar-btn"
        disabled={!canRedo}
        title="Redo (Ctrl+Shift+Z)"
        onClick={() => redo()}
      >
        <span aria-hidden="true">↷</span> Redo
      </button>
    </header>
  );
}
