import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Scenario } from '../../engine/types';
import { validateScenario } from '../../model';
import { plural, structureLabel } from '../components';
import { isStale, useResultsStore } from '../results/resultsStore';
import { scenarioFamilies, useActiveScenario, useAppStore } from '../store';
import type { View } from '../store';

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

/** Two letters to stand for a variant on the icon rail: "Product team" → "PT", "Matrix" → "Ma". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const second = words[1] ?? '';
  if (first === '') return '?';
  if (second !== '') return (first.charAt(0) + second.charAt(0)).toUpperCase();
  return first.charAt(0).toUpperCase() + first.charAt(1).toLowerCase();
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="side-icon"
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const VIEWS: { id: View; label: string; icon: ReactNode }[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: (
      <>
        <rect x="3" y="3" width="6" height="7" rx="1.2" />
        <rect x="11" y="3" width="6" height="4" rx="1.2" />
        <rect x="3" y="12" width="6" height="5" rx="1.2" />
        <rect x="11" y="9" width="6" height="8" rx="1.2" />
      </>
    ),
  },
  {
    id: 'flow',
    label: 'Flow map',
    icon: (
      <>
        <rect x="2.5" y="4" width="5" height="4" rx="1" />
        <rect x="12.5" y="4" width="5" height="4" rx="1" />
        <rect x="7.5" y="12.5" width="5" height="4" rx="1" />
        <path d="M7.5 6h5M15 8v3.5a1 1 0 0 1-1 1h-1.5" />
      </>
    ),
  },
  {
    id: 'schedule',
    label: 'Schedule',
    icon: (
      <>
        <path d="M3 3v14M6 5.5h7M8 10h8M6 14.5h5" />
      </>
    ),
  },
  {
    id: 'org',
    label: 'Organization',
    icon: (
      <>
        <rect x="7.5" y="2.5" width="5" height="4" rx="1" />
        <rect x="2.5" y="13.5" width="5" height="4" rx="1" />
        <rect x="12.5" y="13.5" width="5" height="4" rx="1" />
        <path d="M10 6.5V10M5 13.5V10h10v3.5" />
      </>
    ),
  },
  {
    id: 'setup',
    label: 'Setup',
    icon: (
      <>
        <path d="M3 5.5h8M15 5.5h2M3 10h2M9 10h8M3 14.5h9M16 14.5h1" />
        <circle cx="13" cy="5.5" r="1.8" />
        <circle cx="7" cy="10" r="1.8" />
        <circle cx="14" cy="14.5" r="1.8" />
      </>
    ),
  },
];

interface Figure {
  text: string;
  /** What the figure is, for the tooltip and for screen readers. */
  meaning: string;
  alert?: boolean;
}

function InlineRename({ scenario, onDone }: { scenario: Scenario; onDone: () => void }) {
  const renameScenario = useAppStore((s) => s.renameScenario);
  const [draft, setDraft] = useState(scenario.name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const commit = () => {
    if (draft.trim() !== '' && draft !== scenario.name) renameScenario(scenario.id, draft);
    onDone();
  };
  return (
    <input
      ref={input}
      className="input scen-rename"
      type="text"
      aria-label={`New name for ${scenario.name}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') onDone();
      }}
    />
  );
}

export interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

/**
 * The left sidebar: the five views on top, the scenarios underneath, grouped
 * as project > variants. A variant row shows its structure and the score of
 * its last batch; its "…" button opens rename, duplicate and delete. Collapsed,
 * the sidebar is a rail of icons.
 */
export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const scenario = useActiveScenario();
  const scenarios = useAppStore((s) => s.scenarios);
  const activeId = useAppStore((s) => s.activeId);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const setActive = useAppStore((s) => s.setActive);
  const duplicateScenario = useAppStore((s) => s.duplicateScenario);
  const newScenario = useAppStore((s) => s.newScenario);
  const deleteScenario = useAppStore((s) => s.deleteScenario);
  const resetToSample = useAppStore((s) => s.resetToSample);
  const entries = useResultsStore((s) => s.entries);

  /** Variant whose actions are open. */
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'delete'; id: string } | { kind: 'reset' } | null>(null);
  const [more, setMore] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);

  const errorCount = useMemo(
    () => validateScenario(scenario).filter((i) => i.level === 'error').length,
    [scenario],
  );
  const scores = useMemo(() => {
    const map = new Map<string, { score: number; stale: boolean }>();
    for (const s of scenarios) {
      const entry = entries[s.id];
      if (entry) map.set(s.id, { score: Math.round(entry.result.score.total), stale: isStale(entry, s) });
    }
    return map;
  }, [scenarios, entries]);
  const families = useMemo(() => groupByFamily(scenarios), [scenarios]);

  // Escape closes whatever is open in the list.
  useEffect(() => {
    if (menuFor === null && confirm === null && !more) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuFor(null);
      setConfirm(null);
      setMore(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuFor, confirm, more]);

  const activeScore = scores.get(activeId);
  const figures: Partial<Record<View, Figure>> = {
    dashboard: activeScore
      ? {
          text: `${activeScore.score}${activeScore.stale ? '*' : ''}`,
          meaning: activeScore.stale
            ? `Score ${activeScore.score} of 100 from the last batch; edited since`
            : `Score ${activeScore.score} of 100 from the last batch`,
        }
      : undefined,
    org: { text: String(scenario.org.people.length), meaning: plural(scenario.org.people.length, 'person', 'people') },
    setup: errorCount > 0 ? { text: String(errorCount), meaning: plural(errorCount, 'error'), alert: true } : undefined,
  };

  /** After New or Duplicate the new variant's name is ready to be typed over. */
  const nameNew = (id: string) => {
    setMenuFor(null);
    if (id === '') return;
    if (!collapsed) {
      setRenaming(id);
      return;
    }
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>('.scenario-name');
      input?.focus();
      input?.select();
    });
  };

  const scoreOf = (s: Scenario): { text: string; title: string; spoken: string } => {
    const got = scores.get(s.id);
    if (!got) return { text: '–', title: 'No batch has been run for this variant yet', spoken: 'not run yet' };
    return got.stale
      ? {
          text: `${got.score}*`,
          title: `Score ${got.score} of 100 from the last batch. Edited since: run a batch again.`,
          spoken: `score ${got.score}, edited since`,
        }
      : { text: String(got.score), title: `Score ${got.score} of 100 from the last batch`, spoken: `score ${got.score}` };
  };

  const toDelete = confirm?.kind === 'delete' ? scenarios.find((s) => s.id === confirm.id) : undefined;
  const toggleTitle = collapsed ? 'Show the sidebar (Ctrl+B)' : 'Collapse the sidebar to icons (Ctrl+B)';

  return (
    <div className={`side${collapsed ? ' side-collapsed' : ''}`} id="sidebar">
      <nav className="side-views" aria-label="Views">
        <ul>
          {VIEWS.map((v) => {
            const figure = figures[v.id];
            return (
              <li key={v.id}>
                <button
                  type="button"
                  className="side-item"
                  aria-current={view === v.id ? 'page' : undefined}
                  title={collapsed ? (figure ? `${v.label}: ${figure.meaning}` : v.label) : undefined}
                  onClick={() => setView(v.id)}
                >
                  {v.icon ? <Icon>{v.icon}</Icon> : null}
                  <span className="side-label">{v.label}</span>
                  {figure ? (
                    <span className={`side-count mono${figure.alert ? ' is-alert' : ''}`} title={figure.meaning}>
                      <span aria-hidden="true">{figure.text}</span>
                      <span className="sr-only">, {figure.meaning}</span>
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <section className="side-scen" aria-labelledby="side-scen-title">
        <div className="side-head">
          <h2 className="section-title" id="side-scen-title">
            Scenarios
          </h2>
          <button
            type="button"
            className="side-tool"
            aria-label="New scenario"
            title="Start a different project: one deliverable, one process and one person to build on"
            onClick={() => nameNew(newScenario())}
          >
            <Icon>
              <path d="M10 4v12M4 10h12" />
            </Icon>
          </button>
          <button
            type="button"
            className="side-tool side-only-open"
            aria-label="More scenario actions"
            aria-expanded={more}
            onClick={() => setMore((on) => !on)}
          >
            <Icon>
              <circle cx="4.5" cy="10" r="0.9" />
              <circle cx="10" cy="10" r="0.9" />
              <circle cx="15.5" cy="10" r="0.9" />
            </Icon>
          </button>
        </div>

        {more && !collapsed ? (
          <div className="scen-actions">
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setConfirm({ kind: 'reset' });
                setMore(false);
              }}
            >
              Reset to sample…
            </button>
          </div>
        ) : null}

        {confirm?.kind === 'reset' && !collapsed ? (
          <div className="scen-confirm" role="alertdialog" aria-label="Confirm reset">
            <span>
              Replace all {scenarios.length} scenarios with the two sample variants? Everything you have edited is
              lost. Export first if you want to keep it.
            </span>
            <div>
              <button
                type="button"
                className="btn btn-small btn-danger"
                onClick={() => {
                  resetToSample();
                  setConfirm(null);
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

        <div className="side-list" ref={list}>
          {families.map((group) => {
            const open = collapsed || !closed.has(group.key);
            return (
              <div key={group.key} className="scen-family">
                <button
                  type="button"
                  className="scen-family-head side-only-open"
                  aria-expanded={open}
                  title={`Project: ${group.project}`}
                  onClick={() =>
                    setClosed((prev) => {
                      const next = new Set(prev);
                      if (next.has(group.key)) next.delete(group.key);
                      else next.add(group.key);
                      return next;
                    })
                  }
                >
                  <svg className="scen-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
                    <path d="M4 2.5 8 6l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="scen-family-name">{group.project}</span>
                  <span className="mono scen-family-count" aria-label={plural(group.variants.length, 'variant')}>
                    {group.variants.length}
                  </span>
                </button>
                {open ? (
                  <ul className="scen-list" aria-label={`Variants of ${group.project}`}>
                    {group.variants.map((s) => {
                      const score = scoreOf(s);
                      const active = s.id === activeId;
                      const structure = structureLabel(s.org.preset);
                      if (collapsed) {
                        return (
                          <li key={s.id}>
                            <button
                              type="button"
                              className="scen-mini"
                              aria-current={active ? 'true' : undefined}
                              aria-label={`${s.name}, ${structure}, ${score.spoken}`}
                              title={`${s.name} · ${structure} · ${score.title}`}
                              onClick={() => setActive(s.id)}
                            >
                              {initials(s.name)}
                            </button>
                          </li>
                        );
                      }
                      return (
                        <li key={s.id}>
                          <div className={`scen-row${active ? ' is-active' : ''}`}>
                            {renaming === s.id ? (
                              <InlineRename scenario={s} onDone={() => setRenaming(null)} />
                            ) : (
                              <button
                                type="button"
                                className="scen-pick"
                                aria-current={active ? 'true' : undefined}
                                title={`${s.name} · ${structure}`}
                                onClick={() => setActive(s.id)}
                              >
                                <span className="scen-name">{s.name}</span>
                                <span className="scen-chip">{structure}</span>
                                <span className="mono scen-score" title={score.title}>
                                  <span aria-hidden="true">{score.text}</span>
                                  <span className="sr-only">, {score.spoken}</span>
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="scen-more"
                              aria-label={`Actions for ${s.name}`}
                              aria-expanded={menuFor === s.id}
                              onClick={() => setMenuFor(menuFor === s.id ? null : s.id)}
                            >
                              <Icon>
                                <circle cx="4.5" cy="10" r="0.9" />
                                <circle cx="10" cy="10" r="0.9" />
                                <circle cx="15.5" cy="10" r="0.9" />
                              </Icon>
                            </button>
                          </div>
                          {menuFor === s.id ? (
                            <div className="scen-actions" role="group" aria-label={`Actions for ${s.name}`}>
                              <button
                                type="button"
                                className="btn btn-small"
                                onClick={() => {
                                  setMenuFor(null);
                                  setRenaming(s.id);
                                }}
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                className="btn btn-small"
                                title="Copy as a new variant of the same project, to change and compare"
                                onClick={() => nameNew(duplicateScenario(s.id))}
                              >
                                Duplicate
                              </button>
                              <button
                                type="button"
                                className="btn btn-small btn-danger"
                                disabled={scenarios.length <= 1}
                                title={scenarios.length <= 1 ? 'The last scenario cannot be deleted' : undefined}
                                onClick={() => {
                                  setMenuFor(null);
                                  setConfirm({ kind: 'delete', id: s.id });
                                }}
                              >
                                Delete
                              </button>
                            </div>
                          ) : null}
                          {toDelete?.id === s.id ? (
                            <div className="scen-confirm" role="alertdialog" aria-label="Confirm delete">
                              <span>Delete “{s.name}”? Its edit history goes with it and this cannot be undone.</span>
                              <div>
                                <button
                                  type="button"
                                  className="btn btn-small btn-danger"
                                  onClick={() => {
                                    deleteScenario(s.id);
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
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
        <p className="side-note side-only-open">
          Right: score of the last batch. – not run, * edited since.
        </p>
      </section>

      <button
        type="button"
        className="side-item side-toggle"
        aria-expanded={!collapsed}
        aria-controls="sidebar"
        aria-label={collapsed ? 'Show the sidebar' : 'Collapse the sidebar'}
        title={toggleTitle}
        onClick={onToggle}
      >
        <Icon>
          <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
          <path d="M7.5 3.5v13" />
          {collapsed ? <path d="m11 8 2 2-2 2" /> : <path d="m13 8-2 2 2 2" />}
        </Icon>
        <span className="side-label">Collapse</span>
      </button>
    </div>
  );
}
