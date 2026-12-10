import { useMemo, useState } from 'react';
import type { ValidationIssue } from '../../model';
import { validateScenario } from '../../model';
import { useActiveScenario, useAppStore, useUpdateActive } from '../store';
import { DeliverablesEditor } from './DeliverablesEditor';
import { ImportExport } from './ImportExport';
import { MilestonesEditor } from './MilestonesEditor';
import { ProcessesEditor } from './ProcessesEditor';
import type { ProcessMode } from './ProcessesEditor';
import { ProjectEditor } from './ProjectEditor';
import { RulesEditor } from './RulesEditor';
import { ScorecardEditor } from './ScorecardEditor';
import { addFirstPrototype, needsFirstPrototype } from './setupEdits';
import type { SetupTab } from './shared';
import './setup.css';

/** Which part of the app an issue's path points at. */
function locate(
  path: string | undefined,
): { tab: SetupTab | 'org'; label: string; processId?: string; stageId?: string } | null {
  if (!path) return null;
  const [head, id, sub, subId] = path.split('.');
  switch (head) {
    case 'processes':
      return { tab: 'processes', label: 'Processes', processId: id, stageId: sub === 'stages' ? subId : undefined };
    case 'deliverables':
      return { tab: 'deliverables', label: 'Deliverables' };
    case 'milestones':
      return { tab: 'milestones', label: 'Milestones' };
    case 'rules':
      return { tab: 'rules', label: 'Rules' };
    case 'scorecard':
      return { tab: 'scorecard', label: 'Scorecard' };
    case 'project':
    case 'seed':
      return { tab: 'project', label: 'Project' };
    case 'org':
      return { tab: 'org', label: 'Organization view' };
    default:
      return null;
  }
}

export function SetupView() {
  const scenario = useActiveScenario();
  const update = useUpdateActive();
  const setView = useAppStore((s) => s.setView);
  // This view is remounted when the active scenario changes. After an import
  // (which makes the imported scenario active) it reopens on Import / export,
  // where the import is confirmed.
  const justImported = useAppStore((s) => s.lastImport?.id === scenario.id);
  const [tab, setTab] = useState<SetupTab>(justImported ? 'io' : 'project');
  const [processId, setProcessId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [processMode, setProcessMode] = useState<ProcessMode>('form');
  // The text editor needs the width of the Checks panel; it is folded away there until asked for.
  const [checksInText, setChecksInText] = useState(false);

  const issues = useMemo(() => validateScenario(scenario), [scenario]);
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  const flagged = new Set(errors.map((i) => locate(i.path)?.tab));

  const tabs: { id: SetupTab; label: string; count?: number }[] = [
    { id: 'project', label: 'Project' },
    { id: 'deliverables', label: 'Deliverables', count: scenario.project.deliverables.length },
    { id: 'processes', label: 'Processes', count: scenario.processes.length },
    { id: 'milestones', label: 'Milestones', count: scenario.project.milestones.length },
    { id: 'rules', label: 'Rules' },
    { id: 'scorecard', label: 'Scorecard', count: scenario.scorecard.objectives.length },
    { id: 'io', label: 'Import / export' },
  ];

  const goTo = (issue: ValidationIssue) => {
    const where = locate(issue.path);
    if (!where) return;
    if (where.tab === 'org') {
      setView('org');
      return;
    }
    setTab(where.tab);
    if (where.processId) {
      setProcessId(where.processId);
      setStageId(where.stageId ?? null);
    }
  };

  const props = { scenario, issues, update };

  const renderIssue = (issue: ValidationIssue, i: number) => {
    const where = locate(issue.path);
    return (
      <li key={`${issue.level}-${i}`} className={`issue issue-${issue.level}`}>
        <span className="issue-level">{issue.level === 'error' ? '✕ Error' : '△ Warning'}</span>
        <span>{issue.message}</span>
        {where ? (
          <button type="button" className="link-btn" onClick={() => goTo(issue)}>
            Go to {where.label}
          </button>
        ) : null}
      </li>
    );
  };

  return (
    <div className="setup">
      <nav className="setup-nav" aria-label="Setup sections">
        <h2 className="section-title">Setup</h2>
        <div role="tablist" aria-orientation="vertical" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`setup-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="setup-panel"
              className="setup-tab"
              onClick={() => setTab(t.id)}
            >
              <span>
                {t.label}
                {flagged.has(t.id) ? <span className="tab-flag"> (!)</span> : null}
              </span>
              {t.count !== undefined ? <span className="mono">{t.count}</span> : null}
            </button>
          ))}
        </div>
      </nav>

      <section className="setup-main" id="setup-panel" role="tabpanel" aria-labelledby={`setup-tab-${tab}`}>
        {tab === 'project' ? <ProjectEditor {...props} /> : null}
        {tab === 'deliverables' ? <DeliverablesEditor {...props} /> : null}
        {tab === 'processes' ? (
          <ProcessesEditor
            {...props}
            selectedId={processId}
            onSelect={setProcessId}
            stageId={stageId}
            onSelectStage={setStageId}
            mode={processMode}
            onMode={setProcessMode}
            checks={{
              errors: errors.length,
              warnings: warnings.length,
              shown: checksInText,
              onToggle: () => setChecksInText((on) => !on),
            }}
          />
        ) : null}
        {tab === 'milestones' ? <MilestonesEditor {...props} /> : null}
        {tab === 'rules' ? <RulesEditor {...props} /> : null}
        {tab === 'scorecard' ? <ScorecardEditor {...props} /> : null}
        {tab === 'io' ? <ImportExport scenario={scenario} /> : null}
      </section>

      <aside className="setup-side" aria-label="Validation" hidden={tab === 'processes' && processMode === 'text' && !checksInText}>
        <h2 className="section-title">Checks</h2>
        <div role="status" aria-live="polite" className="issue-ok">
          {errors.length === 0 && warnings.length === 0 ? (
            <>
              <b>✓ Ready to run.</b> No problems found.
            </>
          ) : (
            <>
              <b>
                {errors.length} {errors.length === 1 ? 'error' : 'errors'}, {warnings.length}{' '}
                {warnings.length === 1 ? 'warning' : 'warnings'}.
              </b>{' '}
              {errors.length > 0
                ? 'Fix the errors before running. Your edits are saved as they are, errors included.'
                : 'The scenario runs, but check the warnings.'}
            </>
          )}
        </div>
        {issues.length > 0 ? (
          <ul className="issue-list">
            {errors.map(renderIssue)}
            {warnings.map(renderIssue)}
          </ul>
        ) : null}
        {needsFirstPrototype(scenario) && !issues.some((i) => /first prototype/i.test(i.message)) ? (
          <div className="issue issue-warning">
            <span className="issue-level">△ Suggestion</span>
            <span>
              This project builds hardware but has no “First prototype” milestone, so time to first prototype cannot
              be shown or scored.
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                update((s) => addFirstPrototype(s));
                setTab('milestones');
              }}
            >
              Add first prototype
            </button>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
