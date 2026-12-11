import { useMemo, useState } from 'react';
import { validateScenario } from '../../model';
import { plural } from '../components';
import { isStale, useResultsStore } from '../results/resultsStore';
import { FileStateBadge, ProjectMenu } from '../saves/ProjectUi';
import { useActiveScenario, useAppStore, useCanRedo, useCanUndo } from '../store';
import { usePrefs } from './prefs';
import type { ThemeChoice } from './prefs';

const THEMES: { id: ThemeChoice; label: string; title: string; path: string }[] = [
  {
    id: 'light',
    label: 'Light',
    title: 'Light theme',
    path: 'M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM10 2v1.8M10 16.2V18M2 10h1.8M16.2 10H18M4.3 4.3l1.3 1.3M14.4 14.4l1.3 1.3M4.3 15.7l1.3-1.3M14.4 5.6l1.3-1.3',
  },
  {
    id: 'dark',
    label: 'Dark',
    title: 'Dark theme',
    path: 'M16.5 11.6A6.8 6.8 0 0 1 8.4 3.5a6.8 6.8 0 1 0 8.1 8.1Z',
  },
  {
    id: 'system',
    label: 'System',
    title: 'Follow the system setting',
    path: 'M3 4.5h14v9H3zM7.5 16.5h5M10 13.5v3',
  },
];

/** Light, Dark or System. The choice is saved and applied by `useApplyTheme`. */
function ThemeToggle() {
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  return (
    <div className="theme-toggle" role="radiogroup" aria-label="Theme">
      {THEMES.map((t, index) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          className="theme-btn"
          aria-checked={theme === t.id}
          aria-label={t.label}
          title={t.title}
          tabIndex={theme === t.id ? 0 : -1}
          onClick={() => setTheme(t.id)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (step === 0) return;
            e.preventDefault();
            const next = THEMES[(index + step + THEMES.length) % THEMES.length];
            if (!next) return;
            setTheme(next.id);
            const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button');
            buttons?.[THEMES.indexOf(next)]?.focus();
          }}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d={t.path} />
          </svg>
        </button>
      ))}
    </div>
  );
}

export function TopBar() {
  const scenario = useActiveScenario();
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
      <div className="topbar-names">
        <div className="project-line">
          <h1 className="project-name" title={`Project: ${scenario.project.name}`}>
            {scenario.project.name}
          </h1>
          <FileStateBadge />
        </div>
        <input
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
      </div>
      <ProjectMenu />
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
                  : `Score of the last batch (${plural(entry?.result.n ?? 0, 'run')}). Details are on the Dashboard and the Flow map.`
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
      <ThemeToggle />
    </header>
  );
}
