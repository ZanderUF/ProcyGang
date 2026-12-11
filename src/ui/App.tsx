import { DashboardView } from './dashboard/DashboardView';
import { ScheduleView } from './schedule/ScheduleView';
import { OrgView } from './org/OrgView';
import { ResultsPanel } from './results/ResultsPanel';
import { RunView } from './run/RunView';
import { ProjectHost } from './saves/ProjectUi';
import { ImpactProvider } from './sensitivity/ImpactProvider';
import { SetupView } from './setup/SetupView';
import { Sidebar } from './shell/Sidebar';
import { TopBar } from './shell/TopBar';
import { sidebarCollapsed, useApplyTheme, usePrefs, useWindowWidth } from './shell/prefs';
import { useEffect } from 'react';
import { useAppStore, useUndoShortcuts } from './store';
import { useFocusedInput } from './useFocusedInput';
import './shell/shell.css';

export function App() {
  const view = useAppStore((s) => s.view);
  // Remount the editors when the active scenario changes, so no local
  // selection or half-typed value carries over to another scenario.
  const activeId = useAppStore((s) => s.activeId);
  useUndoShortcuts();
  useApplyTheme();
  useFocusedInput();

  const width = useWindowWidth();
  const choice = usePrefs((s) => s.sidebar);
  const setCollapsed = usePrefs((s) => s.setCollapsed);
  const collapsed = sidebarCollapsed(choice, view, width);

  // Ctrl/Cmd+B collapses and shows the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'b') return;
      e.preventDefault();
      setCollapsed(view, !collapsed);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, collapsed, setCollapsed]);

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <TopBar />
      <div className="app-frame" data-side={collapsed ? 'rail' : 'open'}>
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(view, !collapsed)} />
      <main className="app-body" id="main" tabIndex={-1}>
        {/* The ranking of the active scenario, for the impact marks on inputs in every view. */}
        <ImpactProvider>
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
        </ImpactProvider>
      </main>
      </div>
      <ProjectHost />
    </div>
  );
}
