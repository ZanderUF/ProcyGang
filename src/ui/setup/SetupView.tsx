import { useMemo, useState } from 'react';
import type { ValidationIssue } from '../../model';
import { validateScenario } from '../../model';
import { ChangedFilter, InputsProvider, Switch, countChangedWhere, useInputs } from '../components';
import { usePrefs } from '../shell/prefs';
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
import { locateIssue } from './shared';
import type { SetupTab } from './shared';
import './setup.css';

const locate = locateIssue;

const RULES_STAGE_FIELDS: readonly string[] = ['catchProb', 'reworkTo', 'wipLimit'];

/** How many inputs of a tab differ from their default, with the switch that hides the others. */
function TabChanged({ tab, onlyChanged, onOnlyChanged }: { tab: SetupTab; onlyChanged: boolean; onOnlyChanged: (on: boolean) => void }) {
  const { catalog } = useInputs();
  // The Rules tab also edits three inputs of every stage, which the catalog files under Processes.
  const count = countChangedWhere(
    catalog,
    (def) =>
      def.where.view === 'setup' &&
      (def.where.tab === tab || (tab === 'rules' && def.group === 'stage' && RULES_STAGE_FIELDS.includes(def.field))),
  );
  return (
    <div className={tab === 'processes' ? 'tab-changed' : 'tab-changed tab-changed-float'}>
      <ChangedFilter count={count} onlyChanged={onlyChanged} onOnlyChanged={onOnlyChanged} where="on this tab" />
    </div>
  );
}

export function SetupView() {
  const scenario = useActiveScenario();
  const update = useUpdateActive();
  const setView = useAppStore((s) => s.setView);
  // The open section lives in the app store, so other views can open Setup
  // where a problem is. After an import the store puts it on Import / export.
  const tab = useAppStore((s) => s.setupTab);
  const setTab = useAppStore((s) => s.setSetupTab);
  const [processId, setProcessId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [processMode, setProcessMode] = useState<ProcessMode>('form');
  // The text editor needs the width of the Checks panel; it is folded away there until asked for.
  const [checksInText, setChecksInText] = useState(false);
  // "Show all settings" is remembered with the other preferences; "Only changed" lasts while Setup is open.
  const showAll = usePrefs((s) => s.showAllSettings) ?? false;
  const setShowAll = usePrefs((s) => s.setShowAllSettings);
  const [onlyChanged, setOnlyChanged] = useState(false);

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
    <InputsProvider scenario={scenario} issues={issues} update={update} showAll={showAll} onlyChanged={onlyChanged}>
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
        <div className="setup-nav-foot">
          <Switch
            label="Show all settings"
            checked={showAll}
            onChange={setShowAll}
            hint="Opens every “More settings” in Setup and in the Organization view"
          />
        </div>
      </nav>

      <section className="setup-main" id="setup-panel" role="tabpanel" aria-labelledby={`setup-tab-${tab}`}>
        {tab !== 'io' && tab !== 'processes' ? (
          <TabChanged tab={tab} onlyChanged={onlyChanged} onOnlyChanged={setOnlyChanged} />
        ) : null}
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
            filter={<TabChanged tab="processes" onlyChanged={onlyChanged} onOnlyChanged={setOnlyChanged} />}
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
    </InputsProvider>
  );
}
