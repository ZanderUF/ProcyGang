import { DashboardView } from './dashboard/DashboardView';
import { ScheduleView } from './schedule/ScheduleView';
import { OrgView } from './org/OrgView';
import { ResultsPanel } from './results/ResultsPanel';
import { RunView } from './run/RunView';
import { SetupView } from './setup/SetupView';
import { TopBar } from './shell/TopBar';
import { useAppStore, useUndoShortcuts } from './store';
import './shell/shell.css';

export function App() {
  const view = useAppStore((s) => s.view);
  // Remount the editors when the active scenario changes, so no local
  // selection or half-typed value carries over to another scenario.
  const activeId = useAppStore((s) => s.activeId);
  useUndoShortcuts();

  return (
    <div className="app">
      <TopBar />
      <main className="app-body" id="main">
        {view === 'flow' ? (
          <div className="flow-layout">
            <section className="flow-main" aria-label="Flow map">
              <RunView />
            </section>
            <aside className="flow-side" aria-label="Results">
              <ResultsPanel />
            </aside>
          </div>
        ) : null}
        {view === 'dashboard' ? <DashboardView key={activeId} /> : null}
        {view === 'schedule' ? <ScheduleView key={activeId} /> : null}
        {view === 'org' ? <OrgView key={activeId} /> : null}
        {view === 'setup' ? <SetupView key={activeId} /> : null}
      </main>
    </div>
  );
}
