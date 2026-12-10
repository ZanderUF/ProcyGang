import { describe, expect, it } from 'vitest';
import { approvalLevels } from '../../engine/org';
import type { Scenario } from '../../engine/types';
import { applyOrgPreset, validateScenario } from '../../model';
import { fixtureScenario } from '../setup/fixture';
import { groupByFamily } from '../shell/VariantMenu';
import {
  addGroup,
  addPerson,
  approvalChain,
  deleteBlocker,
  deleteGroup,
  leadLabel,
  movePerson,
  patchGroup,
  patchPerson,
  removePerson,
  setEffect,
  subtreeIds,
  usesMatrixLayout,
} from './orgEdits';
import { approvalSummary, countNoun } from './orgStats';

const errors = (s: Scenario) => validateScenario(s).filter((i) => i.level === 'error');
const person = (s: Scenario, id: string) => s.org.people.find((p) => p.id === id)!;
const group = (s: Scenario, id: string) => s.org.groups.find((g) => g.id === id)!;

describe('edits that change nothing return the same object', () => {
  const s = fixtureScenario();
  const cases: [string, (x: Scenario) => Scenario][] = [
    ['patchPerson, same value', (x) => patchPerson(x, 'ee-1', { name: 'EE 1', allocation: 1 })],
    ['patchPerson, unknown id', (x) => patchPerson(x, 'nope', { name: 'X' })],
    ['movePerson, same group', (x) => movePerson(x, 'ee-1', 'g-ee')],
    ['movePerson, same group and same second lead', (x) => movePerson(x, 'ee-1', 'g-ee', 'g-proj')],
    ['movePerson, unknown group', (x) => movePerson(x, 'ee-1', 'nope')],
    ['movePerson, unknown person', (x) => movePerson(x, 'nope', 'g-ee')],
    ['removePerson, unknown id', (x) => removePerson(x, 'nope')],
    ['patchGroup, same value', (x) => patchGroup(x, 'g-ee', { name: 'Electrical', canApproveGates: false })],
    ['patchGroup, unknown id', (x) => patchGroup(x, 'nope', { name: 'X' })],
    ['deleteGroup, has people', (x) => deleteGroup(x, 'g-ee')],
    ['deleteGroup, the top group', (x) => deleteGroup(x, 'top')],
    ['deleteGroup, unknown id', (x) => deleteGroup(x, 'nope')],
  ];
  it.each(cases)('%s', (_name, edit) => {
    expect(edit(s)).toBe(s);
  });

  it('no edit mutates its argument', () => {
    const before = JSON.stringify(s);
    movePerson(s, 'ee-1', 'g-sys', null);
    patchPerson(s, 'ee-2', { shared: true });
    addPerson(s, 'g-ee', 'g-proj');
    addGroup(s, 'g-sys', 'function');
    removePerson(s, 'sys-1');
    patchGroup(s, 'g-ee', { canApproveGates: true });
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('the preset label', () => {
  it("stays for a person's own fields and turns 'custom' for anything structural", () => {
    const s = fixtureScenario();
    expect(s.org.preset).toBe('matrix');
    const identity = patchPerson(s, 'ee-1', { name: 'Ada', level: 1.3, variability: 0.1, errorFactor: 0.9, costPerDay: 900 });
    expect(identity.org.preset).toBe('matrix');
    expect(person(identity, 'ee-1')).toMatchObject({ name: 'Ada', level: 1.3, costPerDay: 900, groupId: 'g-ee' });

    const structural: Scenario[] = [
      patchPerson(s, 'ee-1', { allocation: 0.5 }),
      patchPerson(s, 'ee-1', { skill: 'sys' }),
      patchPerson(s, 'ee-1', { shared: true }),
      patchPerson(s, 'ee-1', { secondLeadGroupId: null }),
      patchPerson(s, 'ee-1', { name: 'Ada', allocation: 0.5 }),
      movePerson(s, 'ee-1', 'g-sys'),
      addPerson(s, 'g-ee', null).scenario,
      removePerson(s, 'ee-2'),
      addGroup(s, 'top', 'function').scenario,
      patchGroup(s, 'g-ee', { name: 'EE' }),
      patchGroup(s, 'g-ee', { canApproveGates: true }),
    ];
    for (const x of structural) expect(x.org.preset).toBe('custom');
    // Nothing but the organization changes.
    for (const x of structural) expect(x.project).toBe(s.project);
  });
});

describe('movePerson', () => {
  it('keeps the second lead by default, sets it, or removes it', () => {
    const s = fixtureScenario();
    expect(person(movePerson(s, 'ee-1', 'g-sys'), 'ee-1')).toMatchObject({ groupId: 'g-sys', secondLeadGroupId: 'g-proj' });
    expect(person(movePerson(s, 'ee-1', 'g-sys', null), 'ee-1')).toMatchObject({ groupId: 'g-sys', secondLeadGroupId: null });
    expect(person(movePerson(s, 'ee-2', 'g-ee', 'g-proj'), 'ee-2')).toMatchObject({ groupId: 'g-ee', secondLeadGroupId: 'g-proj' });
    expect(person(movePerson(s, 'ee-1', 'g-ee', null), 'ee-1').secondLeadGroupId).toBeNull();
  });

  it('never leaves the new primary group as the second lead too', () => {
    const s = fixtureScenario();
    // Kept second lead equals the new group.
    const kept = movePerson(s, 'ee-1', 'g-proj');
    expect(person(kept, 'ee-1')).toMatchObject({ groupId: 'g-proj', secondLeadGroupId: null });
    // Asked-for second lead equals the new group.
    const asked = movePerson(s, 'ee-2', 'g-sys', 'g-sys');
    expect(person(asked, 'ee-2')).toMatchObject({ groupId: 'g-sys', secondLeadGroupId: null });
    // One lead means one approval level fewer than two.
    expect(approvalLevels(kept.org, person(kept, 'ee-1'))).toBe(approvalLevels(s.org, person(s, 'ee-1')) - 1);
    expect(errors(kept)).toEqual([]);
  });
});

describe('people and groups', () => {
  it('a new person takes the skill of the group and a free name', () => {
    const s = fixtureScenario();
    const a = addPerson(s, 'g-ee', 'g-proj');
    const added = person(a.scenario, a.id);
    expect(added).toMatchObject({ skill: 'ee', groupId: 'g-ee', secondLeadGroupId: 'g-proj', allocation: 1 });
    expect(s.org.people.map((p) => p.name)).not.toContain(added.name);
    const b = addPerson(a.scenario, 'g-ee', 'g-ee');
    expect(person(b.scenario, b.id).secondLeadGroupId).toBeNull();
    expect(person(b.scenario, b.id).name).not.toBe(added.name);
    expect(errors(b.scenario)).toEqual([]);
  });

  it('a new group gets a free name; only an empty leaf group can be deleted', () => {
    const s = fixtureScenario();
    const a = addGroup(s, 'g-sys', 'function');
    const b = addGroup(a.scenario, a.id, 'function');
    expect(group(a.scenario, a.id)).toMatchObject({ name: 'New group', parentId: 'g-sys', canApproveGates: false });
    expect(group(b.scenario, b.id)).toMatchObject({ name: 'New group 2', parentId: a.id });
    expect([...subtreeIds(b.scenario.org, 'g-sys')].sort()).toEqual([a.id, b.id, 'g-sys'].sort());

    expect(deleteBlocker(b.scenario.org, 'top')).toMatch(/top group/);
    expect(deleteBlocker(b.scenario.org, 'g-ee')).toMatch(/2 people/);
    expect(deleteBlocker(b.scenario.org, 'g-sys')).toMatch(/1 person/);
    expect(deleteBlocker(b.scenario.org, a.id)).toMatch(/groups under it/);
    expect(deleteBlocker(b.scenario.org, b.id)).toBeNull();
    expect(deleteGroup(b.scenario, b.id).org.groups.map((g) => g.id)).not.toContain(b.id);
  });

  it('deleting a group that is a second lead removes that lead from its people', () => {
    const s = fixtureScenario();
    expect(deleteBlocker(s.org, 'g-proj')).toBeNull();
    const next = deleteGroup(s, 'g-proj');
    expect(person(next, 'ee-1').secondLeadGroupId).toBeNull();
    expect(person(next, 'ee-2')).toBe(person(s, 'ee-2'));
    expect(errors(next)).toEqual([]);
  });
});

describe('approval chain', () => {
  it('lists own lead, then the second lead, then up the line, and is as long as the engine counts', () => {
    const s = fixtureScenario();
    expect(approvalChain(s.org, person(s, 'ee-1'))).toEqual(['Electrical lead', 'Gateway project lead', 'Head of engineering']);
    expect(approvalChain(s.org, person(s, 'ee-2'))).toEqual(['Electrical lead', 'Head of engineering']);
    const deeper = addGroup(s, 'g-sys', 'function');
    const moved = movePerson(deeper.scenario, 'ee-1', deeper.id);
    const approving = patchGroup(s, 'g-ee', { canApproveGates: true });
    for (const x of [s, moved, approving]) {
      for (const p of x.org.people) expect(approvalChain(x.org, p)).toHaveLength(approvalLevels(x.org, p));
    }
    expect(approvalChain(approving.org, person(approving, 'ee-2'))).toEqual(['Electrical lead']);
    expect(approvalChain(s.org, { ...person(s, 'ee-2'), groupId: 'nope' })).toEqual(['(unknown group)']);
  });

  it('does not repeat the group name in a lead title that already has it', () => {
    const g = fixtureScenario().org.groups;
    expect(leadLabel(g[1]!)).toBe('Electrical lead');
    expect(leadLabel(g[3]!)).toBe('Gateway project lead');
    expect(leadLabel({ ...g[1]!, name: 'Firmware', leadTitle: 'Firmware lead' })).toBe('Firmware lead');
    expect(leadLabel({ ...g[1]!, name: 'Firmware', leadTitle: 'FIRMWARE Lead' })).toBe('FIRMWARE Lead');
    expect(leadLabel({ ...g[1]!, leadTitle: '' })).toBe('Electrical lead');
    // The functional preset with a function as second lead: no "Firmware firmware lead".
    const s = applyOrgPreset(fixtureScenario(), 'functional');
    const second = s.org.groups.find((x) => x.id !== s.org.people[0]!.groupId && x.parentId !== null)!;
    const chain = approvalChain(s.org, { ...s.org.people[0]!, secondLeadGroupId: second.id });
    expect(chain[1]).toBe(second.leadTitle);
  });
});

describe('usesMatrixLayout', () => {
  it('is true only when there is a project group and every group reports to the top', () => {
    const s = fixtureScenario();
    expect(usesMatrixLayout(s.org)).toBe(true);
    // A group under a function group would be drawn as a sibling of its parent.
    const nested = addGroup(s, 'g-ee', 'function').scenario;
    expect(usesMatrixLayout(nested.org)).toBe(false);
    // A project group under another group, likewise.
    expect(usesMatrixLayout(patchGroup(s, 'g-proj', { parentId: 'g-sys' }).org)).toBe(false);
    // No project group: a tree.
    expect(usesMatrixLayout(deleteGroup(s, 'g-proj').org)).toBe(false);
    expect(usesMatrixLayout({ ...s.org, groups: [] })).toBe(false);
    for (const preset of ['product', 'functional', 'hybrid'] as const) {
      expect(usesMatrixLayout(applyOrgPreset(s, preset).org)).toBe(false);
    }
    expect(usesMatrixLayout(applyOrgPreset(s, 'matrix').org)).toBe(true);
  });
});

describe('approvalSummary', () => {
  it('tells a hybrid from a functional structure with the same maximum', () => {
    const s = fixtureScenario();
    const functional = approvalSummary(applyOrgPreset(s, 'functional'));
    const hybrid = approvalSummary(applyOrgPreset(s, 'hybrid'));
    const product = approvalSummary(applyOrgPreset(s, 'product'));
    expect(functional).toEqual({ typical: 2, max: 2 });
    // The fixture's one gate follows work by the two "ee" people, who are in the dedicated team.
    expect(hybrid).toEqual({ typical: 1, max: 2 });
    expect(product).toEqual({ typical: 1, max: 1 });
  });

  it('averages over the people who can do the stage before each gate', () => {
    const s = fixtureScenario();
    // ee-1 has two leads (3 levels), ee-2 one (2 levels): a typical gate takes 2.5.
    expect(approvalSummary(s)).toEqual({ typical: 2.5, max: 3 });
    // Without gates it is the mean over all people: (3 + 2 + 2) / 3.
    const noGates = { ...s, processes: s.processes.map((p) => ({ ...p, stages: p.stages.filter((x) => x.kind !== 'gate') })) };
    expect(approvalSummary(noGates)).toEqual({ typical: 2.3, max: 3 });
    expect(approvalSummary({ ...s, org: { ...s.org, people: [] } })).toEqual({ typical: 1, max: 0 });
  });
});

describe('groupByFamily', () => {
  it('lists variants under the scenario they were copied from, in order of first appearance', () => {
    const a = fixtureScenario();
    const b = { ...a, id: 'b', name: 'B', basedOn: a.id };
    const c = { ...a, id: 'c', name: 'C' };
    const d = { ...a, id: 'd', name: 'D', basedOn: 'b', project: { ...a.project, name: '  ' } };
    const groups = groupByFamily([a, c, b, d]);
    expect(groups.map((g) => g.variants.map((v) => v.id))).toEqual([['fx', 'b', 'd'], ['c']]);
    expect(groups.map((g) => g.project)).toEqual(['Fixture project', 'Fixture project']);
    expect(groupByFamily([d])[0]?.project).toBe('Unnamed project');
  });
});

describe('recorded sources of people and effects', () => {
  const recorded = (): Scenario => ({ ...fixtureScenario(), sources: { '*': { source: 'template' } } });

  it('an edited number of a person or an effect becomes a manual entry', () => {
    let s = recorded();
    const id = s.org.people[0]!.id;
    s = patchPerson(s, id, { costPerDay: 1234, name: 'Renamed' });
    s = patchPerson(s, id, { allocation: 0.4 });
    s = setEffect(s, 'switchingCost', 0.2);
    expect(s.effects.switchingCost).toBe(0.2);
    expect(s.sources).toEqual({
      '*': { source: 'template' },
      [`org.people.${id}.costPerDay`]: { source: 'manual' },
      [`org.people.${id}.allocation`]: { source: 'manual' },
      'org.effects.switchingCost': { source: 'manual' },
    });
  });

  it('a rename, a move or an unchanged value records nothing', () => {
    const s = recorded();
    const p = s.org.people[0]!;
    expect(patchPerson(s, p.id, { name: 'Other' }).sources).toBe(s.sources);
    expect(patchPerson(s, p.id, { shared: !p.shared }).sources).toBe(s.sources);
    expect(setEffect(s, 'switchingCost', s.effects.switchingCost)).toBe(s);
  });
});

describe('countNoun', () => {
  it('is singular only for exactly 1', () => {
    expect(countNoun(1, 'level')).toBe('level');
    expect(countNoun(0, 'level')).toBe('levels');
    expect(countNoun(2, 'level')).toBe('levels');
    expect(countNoun(1.5, 'level')).toBe('levels');
    expect(countNoun(1, 'person', 'people')).toBe('person');
    expect(countNoun(3, 'person', 'people')).toBe('people');
  });
});
