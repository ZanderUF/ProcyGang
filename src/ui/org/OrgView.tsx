import { useEffect, useMemo, useRef, useState } from 'react';
import type { OrgPreset } from '../../engine/types';
import { structureStats, validateScenario } from '../../model';
import type { PresetName } from '../../model';
import {
  ChangedFilter,
  InputsProvider,
  ScrollArea,
  Switch,
  countChangedWhere,
  formatNumber,
  structureLabel,
  useInputs,
} from '../components';
import { MarksLegend } from '../sensitivity/ImpactProvider';
import { usePrefs } from '../shell/prefs';
import { useActiveScenario, useAppStore, useUpdateActive } from '../store';
import { EffectsPanel, GroupPanel, PersonPanel } from './OrgPanels';
import { MatrixChart, TreeChart } from './StructureChart';
import type { Selection } from './StructureChart';
import { isStale, useResultsStore } from '../results/resultsStore';
import { addGroup, addPerson, movePerson, usesMatrixLayout } from './orgEdits';
import { approvalSummary, countNoun } from './orgStats';
import './org.css';

const PRESETS: { id: PresetName; label: string; sub: string }[] = (
  [
    ['product', 'One dedicated team per project'],
    ['functional', 'A hierarchy grouped by discipline'],
    ['matrix', 'Function and project leads'],
    ['hybrid', 'Dedicated core, shared specialists'],
  ] as const
).map(([id, sub]) => ({ id, label: structureLabel(id), sub }));

/** What follows the structure's name in the heading of the chart. */
const TITLE_TAIL: Record<OrgPreset, string> = {
  product: 'one dedicated team',
  functional: 'a hierarchy grouped by discipline',
  matrix: 'functions across, projects down',
  hybrid: 'dedicated core, shared specialists',
  custom: 'edited by hand',
};

/** The count of changed organization inputs with "Only changed", and "Show all settings". */
function SideSettings({
  onlyChanged,
  onOnlyChanged,
  showAll,
  onShowAll,
}: {
  onlyChanged: boolean;
  onOnlyChanged: (on: boolean) => void;
  showAll: boolean;
  onShowAll: (on: boolean) => void;
}) {
  const { catalog } = useInputs();
  const count = countChangedWhere(catalog, (def) => def.where.view === 'org');
  return (
    <div className="side-settings">
      <ChangedFilter count={count} onlyChanged={onlyChanged} onOnlyChanged={onOnlyChanged} where="in the organization" />
      <Switch
        label="Show all settings"
        checked={showAll}
        onChange={onShowAll}
        hint="Opens every “More settings” here and in Setup"
      />
      <MarksLegend />
    </div>
  );
}

export function OrgView() {
  const scenario = useActiveScenario();
  const update = useUpdateActive();
  const scenarios = useAppStore((s) => s.scenarios);
  const setActive = useAppStore((s) => s.setActive);
  const applyPreset = useAppStore((s) => s.applyPreset);
  const { org } = scenario;

  // The selection lives in the app store, so a jump to an input can select its person or group.
  const stored = useAppStore((s) => s.orgSelection);
  const setSelection = useAppStore((s) => s.selectOrg);
  const focus = useAppStore((s) => s.focus);
  // The first person to start with, as chosen when the view opened: not whoever is first after an edit.
  const [firstId] = useState(() => org.people[0]?.id ?? null);
  const selection: Selection =
    stored?.scenarioId === scenario.id ? stored.selection : firstId !== null ? { kind: 'person', id: firstId } : null;
  const [dragId, setDragId] = useState<string | null>(null);
  const [pending, setPending] = useState<PresetName | null>(null);
  const [announce, setAnnounce] = useState('');
  const showAll = usePrefs((s) => s.showAllSettings) ?? false;
  const setShowAll = usePrefs((s) => s.setShowAllSettings);
  const [onlyChanged, setOnlyChanged] = useState(false);
  // A jump to an input shows its field whatever was filtered away.
  const focusSeq = focus?.seq;
  useEffect(() => {
    if (focusSeq !== undefined) setOnlyChanged(false);
  }, [focusSeq]);

  const stats = useMemo(() => structureStats(scenario), [scenario]);
  const issues = useMemo(() => validateScenario(scenario), [scenario]);
  const approval = useMemo(() => approvalSummary(scenario), [scenario]);
  const entries = useResultsStore((s) => s.entries);
  // A matrix drawing shows every group directly under the top group, so it is
  // only used when that is true; deeper hierarchies are drawn as a tree.
  const hasProjects = org.groups.some((g) => g.kind === 'project');
  const isMatrix = usesMatrixLayout(org);
  const chart = useRef<HTMLDivElement>(null);
  const root = org.groups.find((g) => g.parentId === null);

  // A selection can go stale after undo or a preset change.
  const selected: Selection =
    selection?.kind === 'person' && org.people.some((p) => p.id === selection.id)
      ? selection
      : selection?.kind === 'group' && org.groups.some((g) => g.id === selection.id)
        ? selection
        : null;

  // Bring a newly selected person or group into view (it may have been added off-screen).
  const selectedKey = selected ? `${selected.kind}:${selected.id}` : '';
  useEffect(() => {
    if (!selected || !chart.current) return;
    const attr = selected.kind === 'person' ? 'data-person' : 'data-group';
    for (const el of chart.current.querySelectorAll(`[${attr}]`)) {
      if (el.getAttribute(attr) === selected.id) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        break;
      }
    }
    // Only when the selection itself changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  /** Rebuild the structure as a preset. The status line goes back to its default: what it said is about the old structure. */
  const replaceWith = (preset: PresetName) => {
    applyPreset(scenario.id, preset);
    setAnnounce('');
    setDragId(null);
  };

  const choosePreset = (preset: PresetName) => {
    if (org.preset === 'custom') {
      setPending(preset);
    } else if (org.preset !== preset) {
      replaceWith(preset);
    }
  };

  const onMove = (personId: string, groupId: string, secondLead?: string | null) => {
    const person = org.people.find((p) => p.id === personId);
    const group = org.groups.find((g) => g.id === groupId);
    update((s) => movePerson(s, personId, groupId, secondLead));
    setSelection({ kind: 'person', id: personId });
    if (person && group) setAnnounce(`${person.name} moved to ${group.name}.`);
  };

  const onAddGroup = () => {
    if (!root) return;
    const parent = selected?.kind === 'group' ? selected.id : root.id;
    const parentGroup = org.groups.find((g) => g.id === parent);
    const res = addGroup(scenario, parentGroup?.kind === 'project' ? root.id : parent, 'function');
    update(() => res.scenario);
    setSelection({ kind: 'group', id: res.id });
    setAnnounce('Group added. Rename it in the panel on the right.');
  };

  const onAddPerson = () => {
    const selectedGroup = selected?.kind === 'group' ? org.groups.find((g) => g.id === selected.id) : undefined;
    const selectedPerson = selected?.kind === 'person' ? org.people.find((p) => p.id === selected.id) : undefined;
    const firstProject = org.groups.find((g) => g.kind === 'project');
    let groupId: string | undefined;
    let second: string | null = isMatrix && firstProject ? firstProject.id : null;
    if (selectedGroup && selectedGroup.kind !== 'project') {
      groupId = selectedGroup.id;
    } else if (selectedPerson) {
      groupId = selectedPerson.groupId;
      second = selectedPerson.secondLeadGroupId ?? null;
    }
    if (selectedGroup?.kind === 'project') second = selectedGroup.id;
    groupId ??= org.groups.find((g) => g.parentId !== null && g.kind !== 'project')?.id ?? root?.id;
    if (!groupId) return;
    const res = addPerson(scenario, groupId, second);
    update(() => res.scenario);
    setSelection({ kind: 'person', id: res.id });
    const g = org.groups.find((x) => x.id === groupId);
    setAnnounce(`Person added to ${g?.name ?? 'the group'}.`);
  };

  const chartProps = { org, selection: selected, onSelect: setSelection, dragId, onDragChange: setDragId, onMove };
  const orgIssues = issues.filter((i) => i.level === 'error' && i.path?.startsWith('org.groups') && !i.path.includes('.parentId'));

  return (
    <InputsProvider scenario={scenario} issues={issues} update={update} showAll={showAll} onlyChanged={onlyChanged} focus={focus}>
    <div className="org">
      <aside className="org-rail" aria-label="Structure presets and saved structures">
        <div className="org-rail-group">
          <h2 className="section-title">Start from</h2>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="preset-btn"
              aria-pressed={org.preset === p.id}
              onClick={() => choosePreset(p.id)}
            >
              {p.label}
              <span>{p.sub}</span>
            </button>
          ))}
          {org.preset === 'custom' && pending === null ? (
            <div className="rail-note">
              This structure was edited by hand, so it matches no preset. The same people stay when you pick one.
            </div>
          ) : null}
          {pending ? (
            <div className="rail-confirm" role="alertdialog" aria-label="Replace hand-edited structure">
              <span>
                Replace your hand-edited structure with the{' '}
                <b>{PRESETS.find((p) => p.id === pending)?.label}</b> preset? Groups, reporting lines and
                who is a shared specialist are rebuilt; the people and their allocations stay. You can undo this.
              </span>
              <div>
                <button
                  type="button"
                  className="btn btn-small btn-primary"
                  onClick={() => {
                    replaceWith(pending);
                    setPending(null);
                  }}
                >
                  Replace structure
                </button>
                <button type="button" className="btn btn-small" onClick={() => setPending(null)}>
                  Keep mine
                </button>
              </div>
            </div>
          ) : null}
        </div>
        {/* The open sidebar lists the same variants with the same scores. */}
        <div className="org-rail-group org-saved">
          <h2 className="section-title">Saved structures</h2>
          <div>
            {scenarios.map((s) => {
              const entry = entries[s.id];
              const stale = entry ? isStale(entry, s) : false;
              const score = entry ? Math.round(entry.result.score.total) : null;
              return (
                <button
                  key={s.id}
                  type="button"
                  className="saved-btn"
                  aria-current={s.id === scenario.id ? 'true' : undefined}
                  onClick={() => setActive(s.id)}
                >
                  <span className="saved-name">
                    {s.name}
                    {s.id === scenario.id ? ' (editing)' : ''}
                    <small>{structureLabel(s.org.preset)}</small>
                  </span>
                  {score === null ? (
                    <span className="mono saved-none" title="No batch has been run for this variant yet">
                      <span aria-hidden="true">–</span>
                      <span className="sr-only">not run yet</span>
                    </span>
                  ) : (
                    <span
                      className="mono"
                      title={
                        stale
                          ? `Score ${score} of 100 from the last batch. Edited since: run a batch again.`
                          : `Score ${score} of 100 from the last batch`
                      }
                    >
                      <span className="sr-only">score </span>
                      {score}
                      {stale ? (
                        <>
                          <span aria-hidden="true">*</span>
                          <span className="sr-only"> (edited since)</span>
                        </>
                      ) : null}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="rail-note">
            Score from the last batch of each: – means not run yet, * means edited since. Run a batch from the top bar.
            Add or duplicate variants under Scenarios in the sidebar.
          </div>
        </div>
      </aside>

      <section className="org-centre" aria-label="Organization structure">
        <div className="org-head">
          <h2>
            {structureLabel(org.preset)}: {TITLE_TAIL[org.preset]}
          </h2>
          <button type="button" className="btn" onClick={onAddGroup} disabled={!root}>
            Add group
          </button>
          <button type="button" className="btn" onClick={onAddPerson} disabled={org.groups.length === 0}>
            Add person
          </button>
        </div>
        <div className="org-live" role="status" aria-live="polite">
          {orgIssues.length > 0 ? (
            <span className="field-error">{orgIssues[0]?.message}</span>
          ) : (
            announce ||
            (hasProjects && !isMatrix
              ? 'Drawn as a tree because a group reports to a group other than the top one. Dashed outline = two leads; a project group is a second lead.'
              : 'Drag a person to another group, or select them and change “Primary group” on the right. Dashed outline = two leads.')
          )}
        </div>
        <ScrollArea className="org-chart-area" viewClassName="org-chart" viewRef={chart} label="Organization chart">
          {isMatrix ? <MatrixChart {...chartProps} /> : <TreeChart {...chartProps} />}
        </ScrollArea>
        <div className="org-stats" role="group" aria-label="Structure summary">
          <div className="stat">
            <b>{formatNumber(stats.handoffs, 1)}</b>
            <span>{countNoun(stats.handoffs, 'hand-off')} between groups</span>
          </div>
          <div className="stat">
            <b className={stats.peopleWithTwoLeads > 0 ? 'stat-warm' : undefined}>{stats.peopleWithTwoLeads}</b>
            <span>{countNoun(stats.peopleWithTwoLeads, 'person', 'people')} with two leads</span>
          </div>
          <div className="stat">
            <b>{formatNumber(approval.typical, 1)}</b>
            <span>
              approval {countNoun(approval.typical, 'level')} for a typical gate
              <small>
                highest for any person: {approval.max} {countNoun(approval.max, 'level')}
              </small>
            </span>
          </div>
          <div className="stat">
            <b>{stats.sharedPeople}</b>
            <span>shared {countNoun(stats.sharedPeople, 'specialist')}</span>
          </div>
        </div>
      </section>

      <aside className="org-side" aria-label="Selection and structure effects">
        <SideSettings onlyChanged={onlyChanged} onOnlyChanged={setOnlyChanged} showAll={showAll} onShowAll={setShowAll} />
        {selected?.kind === 'person' ? (
          <PersonPanel
            key={selected.id}
            scenario={scenario}
            personId={selected.id}
            update={update}
            onRemoved={() => setSelection(null)}
          />
        ) : null}
        {selected?.kind === 'group' ? (
          <GroupPanel
            key={selected.id}
            scenario={scenario}
            groupId={selected.id}
            update={update}
            onRemoved={() => setSelection(null)}
          />
        ) : null}
        {selected === null ? (
          <div className="side-block">
            <h2 className="section-title">Nothing selected</h2>
            <div className="field-hint">Select a person or a group in the chart to edit it here.</div>
          </div>
        ) : null}
        <EffectsPanel />
      </aside>
    </div>
    </InputsProvider>
  );
}
