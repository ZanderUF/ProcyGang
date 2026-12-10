/**
 * Small scenarios for the engine's own tests. Not used by the application
 * (the product's sample scenario lives in src/model).
 */
import type {
  Deliverable,
  Distribution,
  Group,
  OrgEffects,
  Person,
  ProcessFlow,
  Scenario,
  Stage,
} from './types';

export const fixed = (value: number): Distribution => ({ kind: 'fixed', value });
export const tri = (min: number, mode: number, max: number): Distribution => ({
  kind: 'triangular',
  min,
  mode,
  max,
});

export function person(id: string, skill: string, groupId: string, extra: Partial<Person> = {}): Person {
  return {
    id,
    name: id,
    skill,
    level: 1,
    variability: 0.2,
    errorFactor: 1,
    allocation: 1,
    costPerDay: 100,
    groupId,
    secondLeadGroupId: null,
    shared: false,
    ...extra,
  };
}

export function group(id: string, parentId: string | null, extra: Partial<Group> = {}): Group {
  return {
    id,
    name: id,
    kind: parentId === null ? 'root' : 'team',
    parentId,
    leadTitle: 'Lead',
    canApproveGates: true,
    ...extra,
  };
}

export function deliverable(id: string, processId: string, extra: Partial<Deliverable> = {}): Deliverable {
  return { id, name: id, kind: 'hardware', type: 'item', processId, size: 1, dependsOn: [], ...extra };
}

export function stage(id: string, kind: Stage['kind'], extra: Partial<Stage> = {}): Stage {
  return { id, name: id, kind, ...extra };
}

export const NO_EFFECTS: OrgEffects = {
  handoffDelayDays: 0,
  handoffDefectProb: 0,
  approvalDaysPerLevel: 0,
  switchingCost: 0,
  pooledWaitDays: 0,
  multitaskPenalty: 0,
};

export const DEFAULT_EFFECTS: OrgEffects = {
  handoffDelayDays: 2,
  handoffDefectProb: 0.1,
  approvalDaysPerLevel: 1.5,
  switchingCost: 0.2,
  pooledWaitDays: 3,
  multitaskPenalty: 0.15,
};

/** Wraps parts into a complete scenario with harmless defaults. */
export function scenarioOf(parts: {
  processes: ProcessFlow[];
  deliverables: Deliverable[];
  people: Person[];
  groups?: Group[];
  effects?: Partial<OrgEffects>;
  rules?: Partial<Scenario['rules']>;
  milestones?: Scenario['project']['milestones'];
  scorecard?: Scenario['scorecard'];
  targetDay?: number;
  budget?: number;
  seed?: number;
}): Scenario {
  return {
    schemaVersion: 1,
    id: 'fixture',
    name: 'Fixture',
    seed: parts.seed ?? 1,
    project: {
      name: 'Fixture project',
      targetDay: parts.targetDay ?? 100,
      budget: parts.budget ?? 100000,
      deliverables: parts.deliverables,
      milestones: parts.milestones ?? [],
    },
    processes: parts.processes,
    org: { preset: 'custom', groups: parts.groups ?? [group('root', null)], people: parts.people },
    effects: { ...NO_EFFECTS, ...parts.effects },
    rules: { assignment: 'fifo', wipPerPerson: 1, ...parts.rules },
    scorecard: parts.scorecard ?? { percentile: 80, objectives: [] },
  };
}

/** Hardware process: design, review, release gate, fabrication (wait), bring-up test with rework. */
export function hardwareProcess(): ProcessFlow {
  return {
    id: 'hw',
    name: 'Hardware',
    kind: 'hardware',
    stages: [
      stage('design', 'work', { skill: 'ee', effort: tri(3, 5, 9), defectProb: 0.3 }),
      stage('review', 'review', { skill: 'ee', effort: tri(0.5, 1, 2), catchProb: 0.5, reworkTo: 'design' }),
      stage('release', 'gate', { catchProb: 0.2, reworkTo: 'design' }),
      stage('fab', 'wait', { leadTime: { kind: 'lognormal', median: 10, sigma: 0.2 }, materialCost: 500 }),
      stage('bringup', 'test', {
        skill: 'test',
        effort: tri(1, 2, 4),
        catchProb: 0.7,
        reworkTo: 'design',
        wipLimit: 1,
      }),
    ],
  };
}

/** Digital process: implement, code review, integrate, system test with rework. */
export function digitalProcess(): ProcessFlow {
  return {
    id: 'sw',
    name: 'Digital',
    kind: 'digital',
    stages: [
      stage('implement', 'work', { skill: 'fw', effort: tri(2, 4, 8), defectProb: 0.25 }),
      stage('code-review', 'review', { skill: 'fw', effort: tri(0.3, 0.5, 1), catchProb: 0.5, reworkTo: 'implement' }),
      stage('integrate', 'work', { skill: 'fw', effort: tri(1, 2, 4), defectProb: 0.1 }),
      stage('system-test', 'test', { skill: 'test', effort: tri(1, 2, 3), catchProb: 0.6, reworkTo: 'implement' }),
    ],
  };
}

export type FixtureOrg = 'one-team' | 'product' | 'functional' | 'matrix';

/** Seven people (3 ee, 2 fw, 2 test). Same ids, skills and cost in every shape; only the grouping changes. */
export function fixtureOrg(shape: FixtureOrg): { groups: Group[]; people: Person[] } {
  const base: [string, string, 'hw' | 'sw'][] = [
    ['ee1', 'ee', 'hw'],
    ['ee2', 'ee', 'hw'],
    ['ee3', 'ee', 'hw'],
    ['fw1', 'fw', 'sw'],
    ['fw2', 'fw', 'sw'],
    ['test1', 'test', 'hw'],
    ['test2', 'test', 'sw'],
  ];
  switch (shape) {
    case 'one-team':
      return { groups: [group('root', null)], people: base.map(([id, skill]) => person(id, skill, 'root')) };
    case 'product':
      return {
        groups: [group('root', null), group('team-hw', 'root'), group('team-sw', 'root')],
        people: base.map(([id, skill, team]) => person(id, skill, `team-${team}`)),
      };
    case 'functional':
      return {
        groups: [
          group('root', null),
          group('fn-ee', 'root', { kind: 'function', canApproveGates: false }),
          group('fn-fw', 'root', { kind: 'function', canApproveGates: false }),
          group('fn-test', 'root', { kind: 'function', canApproveGates: false }),
        ],
        people: base.map(([id, skill]) => person(id, skill, `fn-${skill}`)),
      };
    case 'matrix':
      return {
        groups: [
          group('root', null),
          group('fn-ee', 'root', { kind: 'function', canApproveGates: false }),
          group('fn-fw', 'root', { kind: 'function', canApproveGates: false }),
          group('fn-test', 'root', { kind: 'function', canApproveGates: false }),
          group('proj-hw', 'root', { kind: 'project', canApproveGates: false }),
          group('proj-sw', 'root', { kind: 'project', canApproveGates: false }),
        ],
        people: base.map(([id, skill, team]) =>
          person(id, skill, `fn-${skill}`, { secondLeadGroupId: `proj-${team}` }),
        ),
      };
  }
}

/**
 * Two boards and two digital items. Firmware integration is blocked until the
 * main board has completed fabrication.
 */
export function mixedScenario(shape: FixtureOrg = 'product', effects: Partial<OrgEffects> = DEFAULT_EFFECTS): Scenario {
  const org = fixtureOrg(shape);
  return scenarioOf({
    processes: [hardwareProcess(), digitalProcess()],
    deliverables: [
      deliverable('board', 'hw'),
      deliverable('sensor', 'hw', { size: 0.6 }),
      deliverable('firmware', 'sw', {
        kind: 'digital',
        dependsOn: [{ deliverableId: 'board', upstreamStageId: 'fab', blockedStageId: 'integrate' }],
      }),
      deliverable('app', 'sw', { kind: 'digital', size: 0.8 }),
    ],
    people: org.people,
    groups: org.groups,
    effects,
    milestones: [
      { id: 'boards-back', name: 'Boards back', conditions: [{ deliverableId: 'board', stageId: 'fab' }, { deliverableId: 'sensor', stageId: 'fab' }] },
      { id: 'all-done', name: 'All done', conditions: [{ deliverableId: 'board' }, { deliverableId: 'firmware' }] },
    ],
    scorecard: {
      percentile: 80,
      objectives: [
        { id: 'time', label: 'Finish', metric: 'finishDay', target: 40, worst: 80, weight: 2 },
        { id: 'cost', label: 'Cost', metric: 'cost', target: 30000, worst: 60000, weight: 1 },
        { id: 'quality', label: 'Escapes', metric: 'escapedDefects', target: 0, worst: 3, weight: 1 },
        { id: 'boards', label: 'Boards back', metric: 'milestone:boards-back', target: 25, worst: 50, weight: 1 },
      ],
    },
    targetDay: 45,
    budget: 35000,
    seed: 7,
  });
}

/**
 * No variance anywhere. Two deliverables (size 1 and 2) share one designer and
 * one tester in one group:
 *   A: design 0-3, fab 3-13, test 13-15
 *   B: queued 0-3, design 3-9, fab 9-19, test 19-23
 * finishDay = 23; material = 2 x 100; labor = (100 + 80) x 23.
 */
export function exactScenario(): Scenario {
  return scenarioOf({
    processes: [
      {
        id: 'p',
        name: 'Exact',
        kind: 'hardware',
        stages: [
          stage('design', 'work', { skill: 'dev', effort: fixed(3) }),
          stage('fab', 'wait', { leadTime: fixed(10), materialCost: 100 }),
          stage('test', 'test', { skill: 'qa', effort: fixed(2) }),
        ],
      },
    ],
    deliverables: [deliverable('A', 'p'), deliverable('B', 'p', { size: 2 })],
    people: [
      person('dev', 'dev', 'root', { variability: 0 }),
      person('qa', 'qa', 'root', { variability: 0, costPerDay: 80 }),
    ],
  });
}

/** Larger generated scenario for timing: alternating hardware and digital items with some cross dependencies. */
export function largeScenario(deliverables: number, people: number): Scenario {
  const skills = ['ee', 'fw', 'test'];
  const groups = [group('root', null), group('team-0', 'root'), group('team-1', 'root'), group('team-2', 'root'), group('team-3', 'root')];
  const staff: Person[] = [];
  for (let i = 0; i < people; i++) {
    staff.push(
      person(`p${i}`, skills[i % skills.length] ?? 'ee', `team-${i % 4}`, {
        level: 0.8 + (i % 5) * 0.1,
        shared: i % 9 === 8,
        secondLeadGroupId: i % 6 === 5 ? `team-${(i + 1) % 4}` : null,
      }),
    );
  }
  const items: Deliverable[] = [];
  for (let i = 0; i < deliverables; i++) {
    const hw = i % 2 === 0;
    const d = deliverable(`d${i}`, hw ? 'hw' : 'sw', { kind: hw ? 'hardware' : 'digital', size: 0.5 + (i % 4) * 0.3 });
    if (!hw && i >= 3) {
      d.dependsOn.push({ deliverableId: `d${i - 3}`, upstreamStageId: 'fab', blockedStageId: 'integrate' });
    }
    if (i >= 10 && i % 5 === 0) d.dependsOn.push({ deliverableId: `d${i - 10}` });
    items.push(d);
  }
  return scenarioOf({
    processes: [hardwareProcess(), digitalProcess()],
    deliverables: items,
    people: staff,
    groups,
    effects: DEFAULT_EFFECTS,
    targetDay: 400,
    budget: 2_000_000,
    scorecard: {
      percentile: 80,
      objectives: [{ id: 'time', label: 'Finish', metric: 'finishDay', target: 300, worst: 600, weight: 1 }],
    },
  });
}
