import { useMemo, useState } from 'react';
import type { OrgPreset } from '../../engine/types';
import { structureStats, validateScenario } from '../../model';
import type { PresetName } from '../../model';
import { formatNumber } from '../components';
import { useActiveScenario, useAppStore, useUpdateActive } from '../store';
import { EffectsPanel, GroupPanel, PersonPanel } from './OrgPanels';
import { MatrixChart, TreeChart } from './StructureChart';
import type { Selection } from './StructureChart';
import { addGroup, addPerson, movePerson } from './orgEdits';
import './org.css';

const PRESETS: { id: PresetName; label: string; sub: string }[] = [
  { id: 'product', label: 'Product team', sub: 'One dedicated team per project' },
  { id: 'functional', label: 'Functional hierarchy', sub: 'Grouped by discipline' },
  { id: 'matrix', label: 'Matrix', sub: 'Function and project leads' },
  { id: 'hybrid', label: 'Hybrid', sub: 'Dedicated core, shared specialists' },
];

const TITLES: Record<OrgPreset, string> = {
  product: 'Product team: one dedicated team',
  functional: 'Functional hierarchy: grouped by discipline',
  matrix: 'Matrix: functions across, projects down',
  hybrid: 'Hybrid: dedicated core, shared specialists',
  custom: 'Custom structure',
};

const SHORT: Record<OrgPreset, string> = {
  product: 'product',
  functional: 'functional',
  matrix: 'matrix',
  hybrid: 'hybrid',
  custom: 'custom',
};

export function OrgView() {
  const scenario = useActiveScenario();
  const update = useUpdateActive();
  const scenarios = useAppStore((s) => s.scenarios);
  const setActive = useAppStore((s) => s.setActive);
  const applyPreset = useAppStore((s) => s.applyPreset);
  const { org } = scenario;

  const [selection, setSelection] = useState<Selection>(() => {
    const first = org.people[0];
    return first ? { kind: 'person', id: first.id } : null;
  });
  const [dragId, setDragId] = useState<string | null>(null);
  const [pending, setPending] = useState<PresetName | null>(null);
  const [announce, setAnnounce] = useState('');

  const stats = useMemo(() => structureStats(scenario), [scenario]);
  const issues = useMemo(() => validateScenario(scenario), [scenario]);
  const isMatrix = org.groups.some((g) => g.kind === 'project');
  const root = org.groups.find((g) => g.parentId === null);

  // A selection can go stale after undo or a preset change.
  const selected: Selection =
    selection?.kind === 'person' && org.people.some((p) => p.id === selection.id)
      ? selection
      : selection?.kind === 'group' && org.groups.some((g) => g.id === selection.id)
        ? selection
        : null;

  const choosePreset = (preset: PresetName) => {
    if (org.preset === 'custom') {
      setPending(preset);
    } else if (org.preset !== preset) {
      applyPreset(scenario.id, preset);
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
                allocations are rebuilt; the people stay. You can undo this.
              </span>
              <div>
                <button
                  type="button"
                  className="btn btn-small btn-primary"
                  onClick={() => {
                    applyPreset(scenario.id, pending);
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
        <div className="org-rail-group">
          <h2 className="section-title">Saved structures</h2>
          <div>
            {scenarios.map((s) => (
              <button
                key={s.id}
                type="button"
                className="saved-btn"
                aria-current={s.id === scenario.id ? 'true' : undefined}
                onClick={() => setActive(s.id)}
              >
                <span>
                  {s.name}
                  {s.id === scenario.id ? ' (editing)' : ''}
                </span>
                <span className="mono">{SHORT[s.org.preset]}</span>
              </button>
            ))}
          </div>
          <div className="rail-note">
            Each is a variant of the scenario. Add or duplicate variants from the Variants menu in the top bar.
          </div>
        </div>
      </aside>

      <section className="org-centre" aria-label="Organization structure">
        <div className="org-head">
          <h2>{TITLES[org.preset]}</h2>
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
            announce || 'Drag a person to another group, or select them and use “Move to…” on the right. Dashed outline = two leads.'
          )}
        </div>
        <div className="org-chart">{isMatrix ? <MatrixChart {...chartProps} /> : <TreeChart {...chartProps} />}</div>
        <div className="org-stats" role="group" aria-label="Structure summary">
          <div className="stat">
            <b>{formatNumber(stats.handoffs, 1)}</b>
            <span>hand-offs between groups</span>
          </div>
          <div className="stat">
            <b className={stats.peopleWithTwoLeads > 0 ? 'stat-warm' : undefined}>{stats.peopleWithTwoLeads}</b>
            <span>people with two leads</span>
          </div>
          <div className="stat">
            <b>{stats.maxApprovalLevels}</b>
            <span>levels to approve a gate</span>
          </div>
          <div className="stat">
            <b>{stats.sharedPeople}</b>
            <span>shared specialists</span>
          </div>
        </div>
      </section>

      <aside className="org-side" aria-label="Selection and structure effects">
        {selected?.kind === 'person' ? (
          <PersonPanel
            key={selected.id}
            scenario={scenario}
            personId={selected.id}
            issues={issues}
            update={update}
            onRemoved={() => setSelection(null)}
          />
        ) : null}
        {selected?.kind === 'group' ? (
          <GroupPanel
            key={selected.id}
            scenario={scenario}
            groupId={selected.id}
            issues={issues}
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
        <EffectsPanel effects={scenario.effects} update={update} />
      </aside>
    </div>
  );
}
