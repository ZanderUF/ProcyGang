import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine/types';
import { validateScenario } from '../../model';
import { dropIndex, reworkArcs } from './ProcessDiagram';
import { fixtureScenario } from './fixture';
import {
  addDeliverable,
  addFirstPrototype,
  addMilestone,
  addObjective,
  addProcess,
  addStage,
  firstPrototypeMilestone,
  insertStage,
  moveStage,
  moveStageTo,
  needsFirstPrototype,
  patchDeliverable,
  patchMilestone,
  patchObjective,
  patchProcess,
  patchProject,
  patchStage,
  removeDeliverable,
  removeMilestone,
  removeObjective,
  removeProcess,
  removeStage,
  setDeliverableProcess,
  setProcessKind,
  setReworkTarget,
  setStageKind,
} from './setupEdits';

const errors = (s: Scenario) => validateScenario(s).filter((i) => i.level === 'error');
const stageIds = (s: Scenario, processId: string) => s.processes.find((p) => p.id === processId)!.stages.map((x) => x.id);
const deliverable = (s: Scenario, id: string) => s.project.deliverables.find((d) => d.id === id)!;
const stage = (s: Scenario, processId: string, id: string) =>
  s.processes.find((p) => p.id === processId)!.stages.find((x) => x.id === id)!;

describe('fixture', () => {
  it('is a valid scenario', () => {
    expect(errors(fixtureScenario())).toEqual([]);
  });
});

describe('edits that change nothing return the same object', () => {
  const s = fixtureScenario();
  const cases: [string, (x: Scenario) => Scenario][] = [
    ['patchProject, same value', (x) => patchProject(x, { name: x.project.name, budget: x.project.budget })],
    ['patchDeliverable, same value', (x) => patchDeliverable(x, 'board', { name: 'Board', size: 1 })],
    ['patchDeliverable, unknown id', (x) => patchDeliverable(x, 'nope', { name: 'X' })],
    ['setDeliverableProcess, same process', (x) => setDeliverableProcess(x, 'board', 'hw')],
    ['setDeliverableProcess, unknown process', (x) => setDeliverableProcess(x, 'board', 'nope')],
    ['removeDeliverable, unknown id', (x) => removeDeliverable(x, 'nope')],
    ['patchProcess, same value', (x) => patchProcess(x, 'hw', { name: 'Hardware process' })],
    ['patchProcess, unknown id', (x) => patchProcess(x, 'nope', { name: 'X' })],
    ['setProcessKind, same kind', (x) => setProcessKind(x, 'hw', 'hardware')],
    ['removeProcess, in use', (x) => removeProcess(x, 'hw')],
    ['removeProcess, unknown id', (x) => removeProcess(x, 'nope')],
    ['patchStage, same value', (x) => patchStage(x, 'hw', 'design', { name: 'Design', defectProb: 0.2 })],
    ['patchStage, clearing a field that is not set', (x) => patchStage(x, 'hw', 'design', { wipLimit: undefined })],
    ['patchStage, unknown stage', (x) => patchStage(x, 'hw', 'nope', { name: 'X' })],
    ['patchStage, unknown process', (x) => patchStage(x, 'nope', 'design', { name: 'X' })],
    ['setStageKind, same kind', (x) => setStageKind(x, 'hw', 'design', 'work', 'ee')],
    ['removeStage, unknown stage', (x) => removeStage(x, 'hw', 'nope')],
    ['moveStage, first stage earlier', (x) => moveStage(x, 'hw', 'design', -1)],
    ['moveStage, last stage later', (x) => moveStage(x, 'hw', 'test', 1)],
    ['moveStage, unknown stage', (x) => moveStage(x, 'hw', 'nope', 1)],
    ['moveStageTo, same position', (x) => moveStageTo(x, 'hw', 'fab', 2)],
    ['setReworkTarget, same target', (x) => setReworkTarget(x, 'hw', 'test', 'design')],
    ['setReworkTarget, later stage', (x) => setReworkTarget(x, 'hw', 'review', 'fab')],
    ['setReworkTarget, itself', (x) => setReworkTarget(x, 'hw', 'review', 'review')],
    ['setReworkTarget, on a work stage', (x) => setReworkTarget(x, 'hw', 'fab', 'design')],
    ['patchMilestone, same value', (x) => patchMilestone(x, 'built', { name: 'Built' })],
    ['removeMilestone, unknown id', (x) => removeMilestone(x, 'nope')],
    ['patchObjective, same value', (x) => patchObjective(x, 'o-finish', { weight: 1 })],
    ['removeObjective, unknown id', (x) => removeObjective(x, 'nope')],
  ];
  it.each(cases)('%s', (_name, edit) => {
    expect(edit(s)).toBe(s);
  });

  it('no edit mutates its argument', () => {
    const before = JSON.stringify(s);
    removeStage(s, 'hw', 'fab');
    removeDeliverable(s, 'board');
    setDeliverableProcess(s, 'manual', 'hw');
    moveStageTo(s, 'hw', 'test', 0);
    insertStage(s, 'hw', 'ee', 1);
    setProcessKind(s, 'doc', 'hardware');
    addFirstPrototype(removeMilestone(s, 'built'));
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('removing a stage', () => {
  it('switches off rework that pointed at it and keeps the rest', () => {
    const s = fixtureScenario();
    const next = removeStage(s, 'hw', 'design');
    expect(stageIds(next, 'hw')).toEqual(['review', 'fab', 'test']);
    expect(stage(next, 'hw', 'review')).not.toHaveProperty('reworkTo');
    expect(stage(next, 'hw', 'test')).not.toHaveProperty('reworkTo');
    expect(stage(next, 'hw', 'test').catchProb).toBe(0.8);
    // The other process is the same object.
    expect(next.processes[1]).toBe(s.processes[1]);
    expect(next.project).toBe(s.project);
    expect(errors(next)).toEqual([]);
  });

  it('makes dependencies and milestone conditions that named it fall back to start / finished', () => {
    const next = removeStage(fixtureScenario(), 'hw', 'fab');
    // manual waited for board to complete fab: now for board to finish. The blocked stage (in another process) stays.
    expect(deliverable(next, 'manual').dependsOn).toEqual([
      { deliverableId: 'board', blockedStageId: 'check' },
      { deliverableId: 'spec' },
    ]);
    expect(next.project.milestones[0]!.conditions).toEqual([
      { deliverableId: 'board' },
      { deliverableId: 'manual', stageId: 'check' },
      { deliverableId: 'spec' },
    ]);
    expect(errors(next)).toEqual([]);
  });

  it('clears the blocked stage of dependencies of the deliverables that use the process', () => {
    const s = fixtureScenario();
    const next = removeStage(s, 'doc', 'check');
    expect(deliverable(next, 'manual').dependsOn).toEqual([
      { deliverableId: 'board', upstreamStageId: 'fab' },
      { deliverableId: 'spec' },
    ]);
    expect(next.project.milestones[0]!.conditions[1]).toEqual({ deliverableId: 'manual' });
    // Untouched deliverables keep their identity.
    expect(deliverable(next, 'board')).toBe(deliverable(s, 'board'));
    expect(deliverable(next, 'spec')).toBe(deliverable(s, 'spec'));
    expect(errors(next)).toEqual([]);
  });

  it('does not touch a stage with the same id in another process', () => {
    const s = fixtureScenario();
    // Give the doc process a stage that is also called "fab".
    const withTwin = patchProcess(s, 'doc', {
      stages: [...s.processes[1]!.stages, { id: 'fab', name: 'Print', kind: 'wait', leadTime: { kind: 'fixed', value: 1 } }],
    });
    const next = removeStage(withTwin, 'doc', 'fab');
    // The dependency on board's fab is still there.
    expect(deliverable(next, 'manual').dependsOn[0]).toEqual({
      deliverableId: 'board',
      upstreamStageId: 'fab',
      blockedStageId: 'check',
    });
    expect(next.project.milestones[0]!.conditions[0]).toEqual({ deliverableId: 'board', stageId: 'fab' });
  });
});

describe('deliverables', () => {
  it('removing one removes the dependencies on it and the milestone conditions that name it', () => {
    const next = removeDeliverable(fixtureScenario(), 'board');
    expect(next.project.deliverables.map((d) => d.id)).toEqual(['spec', 'manual']);
    expect(deliverable(next, 'manual').dependsOn).toEqual([{ deliverableId: 'spec' }]);
    expect(next.project.milestones[0]!.conditions.map((c) => c.deliverableId)).toEqual(['manual', 'spec']);
    expect(errors(next)).toEqual([]);
  });

  it('changing the process takes the kind of the process and clears stage references into the old one', () => {
    const next = setDeliverableProcess(fixtureScenario(), 'board', 'doc');
    expect(deliverable(next, 'board')).toMatchObject({ processId: 'doc', kind: 'digital' });
    // manual waited for board's "fab", which the document process does not have.
    expect(deliverable(next, 'manual').dependsOn[0]).toEqual({ deliverableId: 'board', blockedStageId: 'check' });
    expect(next.project.milestones[0]!.conditions[0]).toEqual({ deliverableId: 'board' });
    expect(errors(next)).toEqual([]);

    // The blocked stage of its own dependencies is cleared too; references that still exist are kept.
    const moved = setDeliverableProcess(fixtureScenario(), 'manual', 'hw');
    expect(deliverable(moved, 'manual').dependsOn[0]).toEqual({ deliverableId: 'board', upstreamStageId: 'fab' });
    expect(moved.project.milestones[0]!.conditions[1]).toEqual({ deliverableId: 'manual' });
    expect(errors(moved)).toEqual([]);
  });

  it('a new deliverable follows the first process', () => {
    const { scenario, id } = addDeliverable(fixtureScenario());
    expect(deliverable(scenario, id)).toMatchObject({ processId: 'hw', kind: 'hardware', size: 1, dependsOn: [] });
    expect(errors(scenario)).toEqual([]);
  });
});

describe('processes', () => {
  it('changing the kind changes the kind of the deliverables that use it, in the same edit', () => {
    const s = fixtureScenario();
    const next = setProcessKind(s, 'doc', 'hardware');
    expect(next.processes[1]!.kind).toBe('hardware');
    expect(next.project.deliverables.map((d) => d.kind)).toEqual(['hardware', 'hardware', 'hardware']);
    expect(deliverable(next, 'board')).toBe(deliverable(s, 'board'));
  });

  it('only an unused process can be removed, and never the last', () => {
    const { scenario, id } = addProcess(fixtureScenario(), 'ee');
    expect(scenario.processes).toHaveLength(3);
    expect(removeProcess(scenario, id).processes.map((p) => p.id)).toEqual(['hw', 'doc']);
    const one = { ...scenario, processes: [scenario.processes[2]!] };
    expect(removeProcess(one, id)).toBe(one);
  });

  it('inserts a stage at a position and appends by default', () => {
    const s = fixtureScenario();
    const first = insertStage(s, 'hw', 'ee', 0);
    expect(stageIds(first.scenario, 'hw')).toEqual([first.id, 'design', 'review', 'fab', 'test']);
    const mid = insertStage(s, 'hw', 'ee', 2);
    expect(stageIds(mid.scenario, 'hw')).toEqual(['design', 'review', mid.id, 'fab', 'test']);
    expect(stage(mid.scenario, 'hw', mid.id)).toMatchObject({ kind: 'work', skill: 'ee' });
    const end = addStage(s, 'hw', 'ee');
    expect(stageIds(end.scenario, 'hw')).toEqual(['design', 'review', 'fab', 'test', end.id]);
    expect(stageIds(insertStage(s, 'hw', 'ee', 99).scenario, 'hw')).toHaveLength(5);
    expect(insertStage(s, 'nope', 'ee', 0).scenario).toBe(s);
    for (const r of [first, mid, end]) expect(errors(r.scenario)).toEqual([]);
  });

  it('moves a stage by one or to a position, keeping rework targets', () => {
    const s = fixtureScenario();
    expect(stageIds(moveStage(s, 'hw', 'fab', -1), 'hw')).toEqual(['design', 'fab', 'review', 'test']);
    expect(stageIds(moveStage(s, 'hw', 'fab', 1), 'hw')).toEqual(['design', 'review', 'test', 'fab']);
    expect(stageIds(moveStageTo(s, 'hw', 'test', 0), 'hw')).toEqual(['test', 'design', 'review', 'fab']);
    expect(stageIds(moveStageTo(s, 'hw', 'design', 99), 'hw')).toEqual(['review', 'fab', 'test', 'design']);
    // A rework target that ends up later is kept and reported, not dropped.
    const broken = moveStageTo(s, 'hw', 'design', 3);
    expect(stage(broken, 'hw', 'review').reworkTo).toBe('design');
    expect(errors(broken).map((i) => i.path)).toContain('processes.hw.stages.review.reworkTo');
  });

  it('sets and clears a rework target, only to an earlier stage', () => {
    const s = fixtureScenario();
    const cleared = setReworkTarget(s, 'hw', 'test', undefined);
    expect(stage(cleared, 'hw', 'test')).not.toHaveProperty('reworkTo');
    const moved = setReworkTarget(s, 'hw', 'test', 'fab');
    expect(stage(moved, 'hw', 'test').reworkTo).toBe('fab');
    expect(errors(moved)).toEqual([]);
  });

  it('changing a stage kind drops the fields the new kind does not use', () => {
    const s = fixtureScenario();
    const gate = setStageKind(s, 'hw', 'test', 'gate', 'ee');
    expect(stage(gate, 'hw', 'test')).toEqual({ id: 'test', name: 'Test', kind: 'gate', catchProb: 0.8, reworkTo: 'design' });
    const wait = setStageKind(s, 'hw', 'test', 'wait', 'ee');
    expect(Object.keys(stage(wait, 'hw', 'test')).sort()).toEqual(['id', 'kind', 'leadTime', 'name']);
    const work = setStageKind(s, 'hw', 'fab', 'work', 'ee');
    expect(stage(work, 'hw', 'fab')).toMatchObject({ kind: 'work', skill: 'ee', defectProb: 0.1, materialCost: 1000 });
    expect(stage(work, 'hw', 'fab')).not.toHaveProperty('leadTime');
    for (const x of [gate, wait, work]) expect(errors(x)).toEqual([]);
  });
});

describe('milestones and scorecard', () => {
  it('adds, patches and removes', () => {
    let s = addMilestone(fixtureScenario());
    const added = s.project.milestones[1]!;
    expect(added.conditions).toEqual([{ deliverableId: 'board' }]);
    s = patchMilestone(s, added.id, { name: 'Ship' });
    expect(s.project.milestones[1]!.name).toBe('Ship');
    expect(removeMilestone(s, added.id).project.milestones.map((m) => m.id)).toEqual(['built']);

    let c = addObjective(fixtureScenario());
    const o = c.scorecard.objectives[2]!;
    expect(o).toMatchObject({ metric: 'finishDay', target: 40, worst: 60 });
    c = patchObjective(c, o.id, { weight: 3 });
    expect(c.scorecard.objectives[2]!.weight).toBe(3);
    expect(removeObjective(c, o.id).scorecard.objectives.map((x) => x.id)).toEqual(['o-finish', 'o-built']);
  });

  it('adds a first prototype for hardware: the last test stage of each hardware item', () => {
    const s = fixtureScenario();
    expect(firstPrototypeMilestone(s)).toBeUndefined();
    expect(needsFirstPrototype(s)).toBe(true);
    const next = addFirstPrototype(s);
    const m = firstPrototypeMilestone(next)!;
    expect(m).toEqual({ id: 'first-prototype', name: 'First prototype', conditions: [{ deliverableId: 'board', stageId: 'test' }] });
    expect(needsFirstPrototype(next)).toBe(false);
    expect(addFirstPrototype(next)).toBe(next);
    expect(errors(next)).toEqual([]);

    // A hardware process without a test stage: the item must be finished.
    const noTest = addFirstPrototype(removeStage(s, 'hw', 'test'));
    expect(firstPrototypeMilestone(noTest)!.conditions).toEqual([{ deliverableId: 'board' }]);

    // Recognised by name as well as by id.
    const renamed = patchMilestone(s, 'built', { name: 'First Prototype build' });
    expect(firstPrototypeMilestone(renamed)?.id).toBe('built');

    // No hardware, nothing to add.
    const digital = removeDeliverable(s, 'board');
    expect(needsFirstPrototype(digital)).toBe(false);
    expect(addFirstPrototype(digital)).toBe(digital);
  });
});

describe('process drawing', () => {
  it('nests rework loops: the wider loop is drawn higher', () => {
    const stages = fixtureScenario().processes[0]!.stages;
    expect(reworkArcs(stages)).toEqual([
      { from: 1, to: 0, level: 1 },
      { from: 3, to: 0, level: 2 },
    ]);
    // Loops that do not overlap share the lowest level; forward or missing targets are not drawn.
    expect(
      reworkArcs([
        { id: 'a', name: 'A', kind: 'work' },
        { id: 'b', name: 'B', kind: 'review', reworkTo: 'a' },
        { id: 'c', name: 'C', kind: 'work' },
        { id: 'd', name: 'D', kind: 'review', reworkTo: 'c' },
        { id: 'e', name: 'E', kind: 'gate', reworkTo: 'zzz' },
        { id: 'f', name: 'F', kind: 'gate', reworkTo: 'f' },
      ]),
    ).toEqual([
      { from: 1, to: 0, level: 1 },
      { from: 3, to: 2, level: 1 },
    ]);
  });

  it('turns the gap a stage is dropped on into its new position', () => {
    // Stage 1 of [0 1 2 3]: gaps 0..4.
    expect([0, 1, 2, 3, 4].map((gap) => dropIndex(1, gap))).toEqual([0, 1, 1, 2, 3]);
    const s = fixtureScenario();
    expect(stageIds(moveStageTo(s, 'hw', 'review', dropIndex(1, 4)), 'hw')).toEqual(['design', 'fab', 'test', 'review']);
    expect(moveStageTo(s, 'hw', 'review', dropIndex(1, 1))).toBe(s);
    expect(moveStageTo(s, 'hw', 'review', dropIndex(1, 2))).toBe(s);
  });
});
