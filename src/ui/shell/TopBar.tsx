import { useMemo, useRef, useState } from 'react';
import { validateScenario } from '../../model';
import { plural } from '../components';
import { isStale, useResultsStore } from '../results/resultsStore';
import { useActiveScenario, useAppStore, useCanRedo, useCanUndo } from '../store';
import type { View } from '../store';
import { VariantMenu } from './VariantMenu';

const VIEWS: { id: View; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'flow', label: 'Flow map' },
  { id: 'schedule', label: 'Schedule' },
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
  const nameInput = useRef<HTMLInputElement>(null);
  // After Duplicate or New scenario the menu closes and the new variant's name is ready to be typed over.
  const focusName = () => {
    // Once the top bar shows the new variant.
    requestAnimationFrame(() => {
      nameInput.current?.focus();
      nameInput.current?.select();
    });
  };

  const errorCount = useMemo(
    () => validateScenario(scenario).filter((i) => i.level === 'error').length,
    [scenario],
  );

  // Batch for the scenario being edited, so any view can score a change where it is made.
  const entry = useResultsStore((s) => s.entries[scenario.id]);
  const status = useResultsStore((s) => s.status);
  const runningId = useResultsStore((s) => s.runningId);
  const progress = useResultsStore((s) => s.progress);
  const batchSize = useResultsStore((s) => s.batchSize);
  const batchError = useResultsStore((s) => (s.errorId === scenario.id ? s.error : null));
  const runBatch = useResultsStore((s) => s.runBatch);
  const cancel = useResultsStore((s) => s.cancel);
  const running = status === 'running';
  const runningThis = running && runningId === scenario.id;
  const runningName = useAppStore((s) => (running ? s.scenarios.find((x) => x.id === runningId)?.name : undefined));
  const percent = progress.total > 0 ? Math.floor((progress.done / progress.total) * 100) : 0;
  const stale = useMemo(() => (entry ? isStale(entry, scenario) : false), [entry, scenario]);
  const score = entry ? Math.round(entry.result.score.total) : null;
  const size = batchSize.toLocaleString('en-US');

  const commit = () => {
    if (draft === null) return;
    if (draft.trim() !== '') renameScenario(scenario.id, draft);
    setDraft(null);
  };

  return (
    <header className="topbar">
      <span className="wordmark">ProcyGang</span>
      <span className="topbar-rule" aria-hidden="true" />
      <h1 className="topbar-names">
        <span className="project-name" title={`Project: ${scenario.project.name}`}>
          {scenario.project.name}
        </span>
        <input
          ref={nameInput}
          className="scenario-name"
          type="text"
          aria-label="Variant name"
          title="Name of this variant of the scenario (click to rename)"
          value={draft ?? scenario.name}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') setDraft(null);
          }}
        />
      </h1>
      <VariantMenu onNewVariant={focusName} />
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
      <div className="batch" role="group" aria-label="Batch">
        <span className="batch-status" role="status" aria-live="polite">
          {running ? (
            <>
              {runningThis ? 'Running' : `Running “${runningName ?? 'another variant'}”`} <b className="mono">{percent}%</b>
            </>
          ) : batchError ? (
            <span className="batch-error" title={batchError}>
              ✕ Batch failed
            </span>
          ) : score !== null ? (
            <span
              title={
                stale
                  ? 'Score of the last batch. The scenario was edited since: run a batch again.'
                  : `Score of the last batch (${plural(entry?.result.n ?? 0, 'run')}). Details are on the Flow map.`
              }
            >
              Score <b className="mono">{score}</b>
              {stale ? <span className="batch-stale"> · edited since</span> : null}
            </span>
          ) : null}
        </span>
        {running ? (
          <button type="button" className="bar-btn" onClick={() => cancel()}>
            Cancel batch
          </button>
        ) : (
          <button
            type="button"
            className="bar-btn bar-primary"
            disabled={errorCount > 0}
            title={
              errorCount > 0
                ? `Fix the ${plural(errorCount, 'error')} listed in Setup before running`
                : `Simulate this variant ${size} times and score it`
            }
            onClick={() => runBatch(scenario.id, batchSize)}
          >
            Run batch of {size}
          </button>
        )}
      </div>
      <button
        type="button"
        className="bar-btn"
        disabled={!canUndo}
        title="Undo the last edit (Ctrl+Z)"
        aria-label="Undo"
        onClick={() => undo()}
      >
        <span aria-hidden="true">↶</span> <span className="bar-btn-text">Undo</span>
      </button>
      <button
        type="button"
        className="bar-btn"
        disabled={!canRedo}
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
        onClick={() => redo()}
      >
        <span aria-hidden="true">↷</span> <span className="bar-btn-text">Redo</span>
      </button>
    </header>
  );
}
