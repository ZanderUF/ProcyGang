import { beforeEach, describe, expect, it } from 'vitest';
import { sampleScenario } from '../model';
import { summariseImpact } from './components/ImpactContext';
import type { ImpactState } from './components/ImpactContext';
import { focusTarget } from './focusTarget';
import { useAppStore } from './store';

const s = sampleScenario();
const st = () => useAppStore.getState();

describe('focusTarget', () => {
  it('finds the view, section and selection of an input of every kind', () => {
    expect(focusTarget(s, 'processes.hw-board.stages.hw-review.catchProb')).toEqual({
      view: 'setup',
      tab: 'processes',
      processId: 'hw-board',
      stageId: 'hw-review',
      field: 'processes.hw-board.stages.hw-review.catchProb',
    });
    expect(focusTarget(s, 'processes.fw.name')).toMatchObject({ view: 'setup', tab: 'processes', processId: 'fw' });
    expect(focusTarget(s, 'deliverables.main-board.size')).toEqual({
      view: 'setup',
      tab: 'deliverables',
      field: 'deliverables.main-board.size',
    });
    expect(focusTarget(s, 'scorecard.objectives.obj-cost.worst')).toMatchObject({ view: 'setup', tab: 'scorecard' });
    expect(focusTarget(s, 'rules.wipPerPerson')).toMatchObject({ view: 'setup', tab: 'rules' });
    const person = s.org.people[0]!;
    expect(focusTarget(s, `org.people.${person.id}.level`)).toEqual({
      view: 'org',
      org: { kind: 'person', id: person.id },
      field: `org.people.${person.id}.level`,
    });
    const group = s.org.groups[1]!;
    expect(focusTarget(s, `org.groups.${group.id}.leadTitle`)).toMatchObject({
      view: 'org',
      org: { kind: 'group', id: group.id },
    });
    // Structure effects belong to nobody: the selection is left alone.
    expect(focusTarget(s, 'org.effects.handoffDelayDays')).toEqual({ view: 'org', field: 'org.effects.handoffDelayDays' });
  });

  it('takes the path of an entity, of a place inside an input and of a section', () => {
    expect(focusTarget(s, 'processes.hw-board.stages.hw-fab')).toEqual({
      view: 'setup',
      tab: 'processes',
      processId: 'hw-board',
      stageId: 'hw-fab',
      field: null,
    });
    // A validation issue inside a list: the list is the field.
    expect(focusTarget(s, 'deliverables.main-board.dependsOn.0')?.field).toBe('deliverables.main-board.dependsOn');
    expect(focusTarget(s, 'scorecard.weights')).toEqual({ view: 'setup', tab: 'scorecard', field: null });
    expect(focusTarget(s, 'processes.gone.stages.gone.effort')).toMatchObject({ tab: 'processes', field: null });
    expect(focusTarget(s, 'nothing.at.all')).toBeNull();
  });
});

describe('focusInput', () => {
  beforeEach(() => st().resetToSample());

  it('opens the view and section, selects the entity and asks for the field', () => {
    const id = st().activeId;
    expect(st().focusInput('processes.fw.stages.fw-review.catchProb')).toBe(true);
    expect(st()).toMatchObject({
      view: 'setup',
      setupTab: 'processes',
      setupSelection: { scenarioId: id, processId: 'fw', stageId: 'fw-review' },
    });
    expect(st().focus?.path).toBe('processes.fw.stages.fw-review.catchProb');
    const first = st().focus?.seq;
    // The same input again is a new request.
    st().focusInput('processes.fw.stages.fw-review.catchProb');
    expect(st().focus?.seq).not.toBe(first);

    const person = st().scenarios[0]!.org.people[2]!;
    st().focusInput(`org.people.${person.id}.costPerDay`);
    expect(st().view).toBe('org');
    expect(st().orgSelection).toEqual({ scenarioId: id, selection: { kind: 'person', id: person.id } });
    // Leaving Setup forgot what was open there, as when the view kept it itself.
    expect(st().setupSelection).toBeNull();
    st().clearFocus();
    expect(st().focus).toBeNull();
  });

  it('keeps the selection for an input that belongs to no entity, and refuses a path that names nothing', () => {
    const person = st().scenarios[0]!.org.people[1]!;
    st().setView('org');
    st().selectOrg({ kind: 'person', id: person.id });
    st().focusInput('org.effects.switchingCost');
    expect(st().orgSelection?.selection).toEqual({ kind: 'person', id: person.id });
    const before = st();
    expect(st().focusInput('nothing.at.all')).toBe(false);
    expect(st()).toBe(before);
  });

  it('selection lasts while the view is open and is forgotten when it changes', () => {
    st().setView('setup');
    st().selectProcess('fw');
    st().selectStage('fw-code');
    expect(st().setupSelection).toMatchObject({ processId: 'fw', stageId: 'fw-code' });
    st().selectProcess('doc');
    expect(st().setupSelection).toMatchObject({ processId: 'doc', stageId: null });
    st().setView('setup');
    expect(st().setupSelection).not.toBeNull();
    st().setView('flow');
    expect(st().setupSelection).toBeNull();
  });

  it('openProblem lands on the input the first error is about', () => {
    const id = st().activeId;
    // Past the catalog's own limits, as a hand-edited file could be.
    st().updateScenario(id, (x) => ({
      ...x,
      processes: x.processes.map((p) =>
        p.id !== 'fw' ? p : { ...p, stages: p.stages.map((g) => (g.id === 'fw-review' ? { ...g, catchProb: 7 } : g)) },
      ),
    }));
    st().openProblem();
    expect(st()).toMatchObject({ view: 'setup', setupTab: 'processes' });
    expect(st().setupSelection).toMatchObject({ processId: 'fw', stageId: 'fw-review' });
    expect(st().focus?.path).toBe('processes.fw.stages.fw-review.catchProb');
  });
});

describe('summariseImpact', () => {
  const ranks = new Map([
    ['processes.fw.stages.fw-code.effort', { rank: 1, swing: 30 }],
    ['processes.fw.stages.fw-code.defectProb', { rank: 4, swing: 9 }],
    ['processes.fw.stages.fw-review.catchProb', { rank: 12, swing: 2 }],
    ['processes.fw.kind', { rank: 3, swing: 10 }],
  ]);
  const state: ImpactState = { ranks, stale: false };

  it('counts the top-10 inputs of an entity, not of what is under it', () => {
    expect(summariseImpact(state, { under: 'processes.fw.stages.fw-code' })).toEqual({ high: 2, best: 1, stale: false });
    expect(summariseImpact(state, { under: 'processes.fw.stages.fw-review' }).high).toBe(0);
    expect(summariseImpact(state, { under: 'processes.fw' })).toMatchObject({ high: 1, best: 3 });
    expect(summariseImpact(null, { under: 'processes.fw' }).high).toBe(0);
  });

  it('counts among given paths and passes on that the ranking is stale', () => {
    const paths = ['processes.fw.stages.fw-code.defectProb', 'processes.fw.stages.fw-review.catchProb', 'missing'];
    expect(summariseImpact({ ranks, stale: true }, { paths })).toEqual({ high: 1, best: 4, stale: true });
  });
});
