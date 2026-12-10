import { describe, expect, it } from 'vitest';
import { approvalLevels } from '../engine/org';
import type { Scenario } from '../engine/types';
import {
  applyOrgPreset,
  isScenarioLike,
  distributionIssue,
  makeVariant,
  newId,
  PRESET_DESCRIPTIONS,
  PRESET_NAMES,
  sampleScenario,
  structureStats,
  validateScenario,
} from './index';

const errorsOf = (s: Scenario) => validateScenario(s).filter((i) => i.level === 'error');
const warningsOf = (s: Scenario) => validateScenario(s).filter((i) => i.level === 'warning');

function mutate(fn: (s: Scenario) => void): Scenario {
  const s = structuredClone(sampleScenario());
  fn(s);
  return s;
}

describe('sampleScenario', () => {
  const s = sampleScenario();

  it('validates with no errors and no warnings', () => {
    expect(validateScenario(s)).toEqual([]);
  });

  it('is a matrix organization of eight people with hardware and digital work', () => {
    expect(s.org.preset).toBe('matrix');
    expect(s.org.people).toHaveLength(8);
    expect(s.project.deliverables.length).toBeGreaterThanOrEqual(10);
    expect(s.project.deliverables.some((d) => d.kind === 'hardware')).toBe(true);
    expect(s.project.deliverables.some((d) => d.kind === 'digital')).toBe(true);
  });

  it('has the three milestones and the default effects and rules', () => {
    expect(s.project.milestones.map((m) => m.id).sort()).toEqual([
      'design-freeze',
      'first-prototype',
      'release',
    ]);
    expect(s.effects).toEqual({
      handoffDelayDays: 1.5,
      handoffDefectProb: 0.05,
      approvalDaysPerLevel: 3,
      switchingCost: 0.12,
      pooledWaitDays: 1,
      multitaskPenalty: 0.15,
    });
    expect(s.rules).toEqual({ assignment: 'fifo', wipPerPerson: 1 });
    expect(s.scorecard.percentile).toBe(80);
    expect(s.scorecard.objectives.map((o) => o.metric)).toEqual([
      'milestone:first-prototype',
      'finishDay',
      'cost',
      'escapedDefects',
      'peakUtilization',
    ]);
  });

  it('has one finish target: the scorecard objective is the project target day', () => {
    const finish = s.scorecard.objectives.find((o) => o.metric === 'finishDay')!;
    expect(finish.target).toBe(s.project.targetDay);
    const cost = s.scorecard.objectives.find((o) => o.metric === 'cost')!;
    expect(cost.target).toBeLessThanOrEqual(s.project.budget);
  });

  it('records its inputs as template values', () => {
    expect(s.sources).toEqual({ '*': { source: 'template', note: expect.any(String) } });
  });

  it('returns an independent copy each call', () => {
    const a = sampleScenario();
    const b = sampleScenario();
    expect(a).toEqual(b);
    a.project.deliverables[0]!.name = 'changed';
    a.org.people[0]!.name = 'changed';
    expect(sampleScenario()).toEqual(b);
  });

  it('survives a JSON round trip and passes the shape check', () => {
    const round: unknown = JSON.parse(JSON.stringify(s));
    expect(isScenarioLike(round)).toBe(true);
    expect(round).toEqual(s);
  });
});

describe('applyOrgPreset', () => {
  const s = sampleScenario();
  const identity = (x: Scenario) =>
    x.org.people.map(({ id, name, skill, level, variability, errorFactor, allocation, costPerDay }) => ({
      id,
      name,
      skill,
      level,
      variability,
      errorFactor,
      allocation,
      costPerDay,
    }));

  for (const preset of PRESET_NAMES) {
    it(`${preset}: keeps the people, is idempotent, validates`, () => {
      const once = applyOrgPreset(s, preset);
      expect(once.org.preset).toBe(preset);
      expect(identity(once)).toEqual(identity(s));
      expect(applyOrgPreset(once, preset)).toEqual(once);
      expect(errorsOf(once)).toEqual([]);
      // Everything outside the organization is untouched.
      expect({ ...once, org: null }).toEqual({ ...s, org: null });
    });

    it(`${preset}: gives the same result whatever structure it starts from`, () => {
      for (const other of PRESET_NAMES) {
        expect(applyOrgPreset(applyOrgPreset(s, other), preset)).toEqual(applyOrgPreset(s, preset));
      }
    });
  }

  it('does not modify its input', () => {
    const before = structuredClone(s);
    applyOrgPreset(s, 'product');
    expect(s).toEqual(before);
  });

  it('product: one team, everyone dedicated with one lead', () => {
    const o = applyOrgPreset(s, 'product').org;
    expect(o.groups.map((g) => g.kind)).toEqual(['root', 'team']);
    expect(o.groups[1]!.name).toBe('Sensor module rev B team');
    expect(o.groups[1]!.canApproveGates).toBe(true);
    expect(o.people.every((p) => p.groupId === o.groups[1]!.id)).toBe(true);
    expect(o.people.every((p) => !p.shared && !p.secondLeadGroupId)).toBe(true);
  });

  it('changes structure only: allocations survive every preset, so capacity is the same', () => {
    const edited = structuredClone(s);
    edited.org.people[0]!.allocation = 0.35;
    const capacity = (x: Scenario) => x.org.people.map((p) => p.allocation);
    for (const preset of PRESET_NAMES) {
      expect(capacity(applyOrgPreset(edited, preset))).toEqual(capacity(edited));
      expect(PRESET_DESCRIPTIONS[preset].length).toBeGreaterThan(20);
    }
    // the sample has four part-time people, and the matrix does not cut anyone further
    expect(capacity(s)).toEqual([0.7, 0.5, 0.8, 0.5, 1, 1, 1, 1]);
  });

  it('gives every distinct skill its own group, even when the names differ only in case or punctuation', () => {
    const odd = structuredClone(s);
    odd.org.people[0]!.skill = 'C++';
    odd.org.people[1]!.skill = 'C#';
    odd.org.people[2]!.skill = 'Test';
    for (const preset of PRESET_NAMES) {
      const out = applyOrgPreset(odd, preset);
      const ids = out.org.groups.map((g) => g.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(validateScenario(out).filter((i) => /More than one group/.test(i.message))).toEqual([]);
      expect(applyOrgPreset(out, preset)).toEqual(out);
    }
    const fn = applyOrgPreset(odd, 'functional').org;
    expect(fn.groups.map((g) => g.id)).toEqual([
      'g-root', 'g-fn-c', 'g-fn-c-2', 'g-fn-test', 'g-fn-mechanical', 'g-fn-firmware', 'g-fn-test-2', 'g-fn-systems',
    ]);
    const group = (name: string) => fn.people.find((p) => p.name === name)!.groupId;
    expect(group('Electrical 1')).toBe('g-fn-c');
    expect(group('Electrical 2')).toBe('g-fn-c-2');
    expect(group('Mechanical 1')).toBe('g-fn-test');
    expect(group('Test 1')).toBe('g-fn-test-2');
    const pools = applyOrgPreset(odd, 'hybrid').org.groups.filter((g) => g.kind === 'pool').map((g) => g.id);
    expect(new Set(pools).size).toBe(pools.length);
  });

  it('functional: one group per skill, one-person skills are shared', () => {
    const o = applyOrgPreset(s, 'functional').org;
    expect(o.groups.filter((g) => g.kind === 'function').map((g) => g.name)).toEqual([
      'Electrical',
      'Mechanical',
      'Firmware',
      'Test',
      'Systems',
    ]);
    expect(o.groups.every((g) => g.kind === 'root' || !g.canApproveGates)).toBe(true);
    expect(o.people.filter((p) => p.shared).map((p) => p.name)).toEqual(['Test 1', 'Systems 1']);
    expect(o.people.every((p) => !p.secondLeadGroupId)).toBe(true);
  });

  it('matrix: everyone has the project as second lead; nobody loses allocation', () => {
    const o = applyOrgPreset(s, 'matrix').org;
    const project = o.groups.find((g) => g.kind === 'project');
    expect(project?.name).toBe('Sensor module rev B');
    expect(o.people.every((p) => p.secondLeadGroupId === project?.id)).toBe(true);
    expect(o.people.map((p) => p.allocation)).toEqual(s.org.people.map((p) => p.allocation));
    expect(o.people.filter((p) => p.shared).map((p) => p.name)).toEqual(['Test 1', 'Systems 1']);
  });

  it('hybrid: core skills in a team, one-person skills in shared pools', () => {
    const o = applyOrgPreset(s, 'hybrid').org;
    const team = o.groups.find((g) => g.kind === 'team');
    expect(team?.canApproveGates).toBe(true);
    expect(o.groups.filter((g) => g.kind === 'pool').map((g) => g.name)).toEqual([
      'Test pool',
      'Systems pool',
    ]);
    expect(o.people.filter((p) => p.groupId === team?.id)).toHaveLength(6);
    expect(o.people.filter((p) => p.shared).map((p) => p.name)).toEqual(['Test 1', 'Systems 1']);
    expect(o.people.every((p) => !p.secondLeadGroupId)).toBe(true);
  });

  it('approval levels are 1 / 2 / 3 for product / functional / matrix', () => {
    const levels = (preset: 'product' | 'functional' | 'matrix') => {
      const o = applyOrgPreset(s, preset).org;
      return [...new Set(o.people.map((p) => approvalLevels(o, p)))];
    };
    expect(levels('product')).toEqual([1]);
    expect(levels('functional')).toEqual([2]);
    expect(levels('matrix')).toEqual([3]);
  });
});

describe('structureStats', () => {
  const s = sampleScenario();
  const stats = (preset: 'product' | 'functional' | 'matrix' | 'hybrid') =>
    structureStats(applyOrgPreset(s, preset));

  it('product has no hand-offs and functional has the most', () => {
    const p = stats('product');
    const f = stats('functional');
    const m = stats('matrix');
    const h = stats('hybrid');
    expect(p.handoffs).toBe(0);
    expect(f.handoffs).toBeGreaterThan(m.handoffs);
    // The electrical fit check of a mechanical part stays inside the hybrid
    // team; only work passing to Test or Systems, the pooled specialists, is handed off.
    expect(f.handoffs).toBeGreaterThan(h.handoffs);
    expect(m.handoffs).toBeGreaterThan(0);
    expect(h.handoffs).toBeGreaterThan(0);
  });

  it('counts hand-offs per deliverable, halved through a shared project lead', () => {
    // Boards: electrical -> test = 1 each (x3). Mechanical: mechanical -> electrical -> mechanical = 2 (x3).
    // Firmware: firmware -> firmware -> firmware -> test = 1 (x3). Documents: systems -> test = 1 (x6).
    expect(stats('functional').handoffs).toBe(18);
    expect(stats('matrix').handoffs).toBe(9);
    // Hybrid: the mechanical parts stay inside the team.
    expect(stats('hybrid').handoffs).toBe(12);
  });

  it('reports two leads, shared people, approval levels and group count', () => {
    expect(stats('matrix')).toMatchObject({
      peopleWithTwoLeads: 8,
      sharedPeople: 2,
      maxApprovalLevels: 3,
      groups: 6,
    });
    expect(stats('functional')).toMatchObject({
      peopleWithTwoLeads: 0,
      sharedPeople: 2,
      maxApprovalLevels: 2,
      groups: 5,
    });
    expect(stats('product')).toMatchObject({
      peopleWithTwoLeads: 0,
      sharedPeople: 0,
      maxApprovalLevels: 1,
      groups: 1,
    });
    expect(stats('hybrid')).toMatchObject({ sharedPeople: 2, maxApprovalLevels: 2, groups: 3 });
  });
});

describe('structureStats with a second lead in the primary group', () => {
  it('does not count that person as having two leads', () => {
    const s = applyOrgPreset(sampleScenario(), 'functional');
    s.org.people[0]!.secondLeadGroupId = s.org.people[0]!.groupId;
    expect(structureStats(s).peopleWithTwoLeads).toBe(0);
    const issues = validateScenario(s);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(issues).toEqual([
      { level: 'warning', message: expect.stringMatching(/counts as one lead/), path: 'org.people.p-electrical-1.secondLeadGroupId' },
    ]);
  });
});

const expectError = (s: Scenario, pattern: RegExp, path?: string) => {
  const found = errorsOf(s).filter((i) => pattern.test(i.message));
  expect(found.length, `no error matching ${pattern} in ${JSON.stringify(errorsOf(s))}`).toBeGreaterThan(0);
  if (path !== undefined) expect(found.map((i) => i.path)).toContain(path);
};

describe('validateScenario', () => {

  it('unknown processId', () => {
    expectError(
      mutate((s) => (s.project.deliverables[0]!.processId = 'nope')),
      /process that does not exist/,
      'deliverables.req-spec.processId',
    );
  });

  it('stage skill nobody has', () => {
    expectError(
      mutate((s) => (s.processes[0]!.stages[0]!.skill = 'optics')),
      /skill "optics", which nobody has/,
      'processes.hw-board.stages.hw-schematic.skill',
    );
    expectError(
      mutate((s) => (s.org.people = s.org.people.filter((p) => p.skill !== 'test'))),
      /skill "test", which nobody has/,
    );
    expectError(
      mutate((s) => delete s.processes[0]!.stages[0]!.skill),
      /needs a skill/,
    );
  });

  it('reworkTo that is not an earlier stage of the same process', () => {
    expectError(
      mutate((s) => (s.processes[0]!.stages[1]!.reworkTo = 'hw-bringup')),
      /earlier stage/,
      'processes.hw-board.stages.hw-review.reworkTo',
    );
    expectError(
      mutate((s) => (s.processes[0]!.stages[1]!.reworkTo = 'hw-review')),
      /earlier stage/,
    );
    expectError(
      mutate((s) => (s.processes[0]!.stages[1]!.reworkTo = 'fw-code')),
      /not in this process/,
    );
  });

  it('dependency on an unknown deliverable or stage', () => {
    expectError(
      mutate((s) => s.project.deliverables[3]!.dependsOn.push({ deliverableId: 'ghost' })),
      /depends on a deliverable that does not exist/,
      'deliverables.main-board.dependsOn.1',
    );
    expectError(
      mutate((s) =>
        s.project.deliverables[3]!.dependsOn.push({ deliverableId: 'req-spec', upstreamStageId: 'hw-fab' }),
      ),
      /waits for a stage that "Requirements spec" does not have/,
    );
    expectError(
      mutate((s) =>
        s.project.deliverables[3]!.dependsOn.push({ deliverableId: 'req-spec', blockedStageId: 'fw-code' }),
      ),
      /blocks a stage that is not in its process/,
    );
  });

  it('dependency cycles', () => {
    // req-spec now waits for the main board, which waits for req-spec.
    const s = mutate((x) => x.project.deliverables[0]!.dependsOn.push({ deliverableId: 'main-board' }));
    // Reported once, at the first deliverable of the cycle, naming both.
    const cycles = errorsOf(s).filter((i) => /Dependency cycle/.test(i.message));
    expect(cycles.map((i) => i.path)).toEqual(['deliverables.req-spec.dependsOn']);
    expect(cycles[0]!.message).toBe(
      'Dependency cycle: "Requirements spec", "Main board" wait on each other and would never finish.',
    );
    expectError(
      mutate((x) => x.project.deliverables[0]!.dependsOn.push({ deliverableId: 'req-spec' })),
      /depends on itself/,
    );
  });

  it('reports two separate cycles separately, each once', () => {
    const s = mutate((x) => {
      const byId = (id: string) => x.project.deliverables.find((d) => d.id === id)!;
      // cycle 1: enclosure <-> test fixture
      byId('enclosure').dependsOn.push({ deliverableId: 'test-fixture' });
      byId('test-fixture').dependsOn.push({ deliverableId: 'enclosure' });
      // cycle 2: user guide -> design description -> user guide
      byId('user-guide').dependsOn.push({ deliverableId: 'design-desc' });
      byId('design-desc').dependsOn.push({ deliverableId: 'user-guide' });
    });
    const cycles = errorsOf(s).filter((i) => /Dependency cycle/.test(i.message));
    expect(cycles.map((i) => [i.path, i.message])).toEqual([
      [
        'deliverables.enclosure.dependsOn',
        'Dependency cycle: "Enclosure", "Test fixture" wait on each other and would never finish.',
      ],
      [
        'deliverables.design-desc.dependsOn',
        'Dependency cycle: "Design description", "User guide" wait on each other and would never finish.',
      ],
    ]);
  });

  it('warns about names used twice, once per name', () => {
    const s = mutate((x) => {
      x.project.deliverables[1]!.name = ' requirements SPEC ';
      x.project.deliverables[2]!.name = 'Requirements spec';
      x.processes[1]!.name = x.processes[0]!.name;
      x.processes[0]!.stages[1]!.name = x.processes[0]!.stages[0]!.name;
      x.project.milestones[1]!.name = x.project.milestones[0]!.name;
      x.org.people[1]!.name = x.org.people[0]!.name;
      x.org.groups[2]!.name = x.org.groups[1]!.name;
    });
    expect(errorsOf(s)).toEqual([]);
    expect(warningsOf(s).map((w) => w.path)).toEqual([
      'processes.hw-mech.name',
      'processes.hw-board.stages.hw-review.name',
      'deliverables.if-spec.name',
      'milestones.first-prototype.name',
      `org.groups.${s.org.groups[2]!.id}.name`,
      'org.people.p-electrical-2.name',
    ]);
    expect(warningsOf(s).find((w) => w.path === 'deliverables.if-spec.name')!.message).toBe(
      '3 deliverables are named "Requirements spec". Give each its own name so they can be told apart.',
    );
    // The same stage name in two different processes is fine, and so are empty names.
    const fine = mutate((x) => {
      x.processes[1]!.stages[0]!.name = x.processes[0]!.stages[0]!.name;
      x.org.people[0]!.name = '';
      x.org.people[1]!.name = ' ';
    });
    expect(warningsOf(fine)).toEqual([]);
  });

  it('does not report a cycle when two deliverables wait on different stages of each other', () => {
    // Main board's bring-up waits for the drivers' code review; the drivers'
    // integration test already waits for the main board's fabrication.
    const s = mutate((x) =>
      x.project.deliverables[3]!.dependsOn.push({
        deliverableId: 'fw-drivers',
        upstreamStageId: 'fw-review',
        blockedStageId: 'hw-bringup',
      }),
    );
    expect(errorsOf(s)).toEqual([]);
  });

  it('groups with a missing parent, no root or several roots', () => {
    expectError(
      mutate((s) => (s.org.groups[1]!.parentId = 'ghost')),
      /reports to a group that does not exist/,
      'org.groups.g-fn-electrical.parentId',
    );
    expectError(
      mutate((s) => (s.org.groups[1]!.parentId = null)),
      /2 top groups/,
      'org.groups',
    );
    expectError(
      mutate((s) => (s.org.groups[0]!.parentId = 'g-fn-electrical')),
      /no top group/,
    );
  });

  it('people in unknown groups', () => {
    expectError(
      mutate((s) => (s.org.people[0]!.groupId = 'ghost')),
      /in a group that does not exist/,
      'org.people.p-electrical-1.groupId',
    );
    expectError(
      mutate((s) => (s.org.people[0]!.secondLeadGroupId = 'ghost')),
      /second lead in a group that does not exist/,
    );
  });

  it('allocation outside (0, 1]', () => {
    for (const bad of [0, -0.2, 1.01, Number.NaN]) {
      expectError(
        mutate((s) => (s.org.people[0]!.allocation = bad)),
        /allocation must be above 0%/,
        'org.people.p-electrical-1.allocation',
      );
    }
    expect(errorsOf(mutate((s) => (s.org.people[0]!.allocation = 1)))).toEqual([]);
    expect(errorsOf(mutate((s) => (s.org.people[0]!.allocation = 0.05)))).toEqual([]);
  });

  it('empty processes', () => {
    expectError(
      mutate((s) => {
        s.processes.push({ id: 'empty', name: 'Empty', kind: 'digital', stages: [] });
      }),
      /has no stages/,
      'processes.empty.stages',
    );
    expectError(
      mutate((s) => {
        s.processes = [];
      }),
      /no processes/,
    );
  });

  it('objective scoring a milestone that does not exist', () => {
    expectError(
      mutate((s) => (s.project.milestones = s.project.milestones.filter((m) => m.id !== 'first-prototype'))),
      /scores a milestone that does not exist/,
      'scorecard.objectives.obj-prototype.metric',
    );
  });

  it('warns when worst <= target', () => {
    const s = mutate((x) => (x.scorecard.objectives[1]!.worst = x.scorecard.objectives[1]!.target));
    expect(errorsOf(s)).toEqual([]);
    expect(warningsOf(s).map((w) => w.path)).toEqual(['scorecard.objectives.obj-finish.worst']);
  });

  it('warns about milestones with no conditions', () => {
    const s = mutate((x) => (x.project.milestones[0]!.conditions = []));
    expect(errorsOf(s)).toEqual([]);
    expect(warningsOf(s).map((w) => w.path)).toEqual(['milestones.design-freeze.conditions']);
  });

  it('warns when every weight is zero', () => {
    const s = mutate((x) => x.scorecard.objectives.forEach((o) => (o.weight = 0)));
    expect(errorsOf(s)).toEqual([]);
    expect(warningsOf(s).map((w) => w.path)).toEqual(['scorecard.weights']);
  });
});

describe('validateScenario: numbers the simulation cannot use', () => {
  const pathsOf = (s: Scenario) => validateScenario(s).filter((i) => i.level === 'error').map((i) => i.path);
  const stage0 = (s: Scenario) => s.processes[0]!.stages[0]!; // Schematic & layout
  const person0 = (s: Scenario) => s.org.people[0]!;

  it('the imported file from the bug report is refused field by field', () => {
    const s = mutate((x) => {
      x.effects = {
        handoffDelayDays: -100,
        handoffDefectProb: 9,
        approvalDaysPerLevel: -50,
        switchingCost: 5,
        pooledWaitDays: 2,
        multitaskPenalty: -3,
      };
      x.seed = 1.5;
      x.project.targetDay = -5;
      x.project.budget = -1;
      stage0(x).effort = { kind: 'triangular', min: 5, mode: 1, max: 2 };
    });
    expect(pathsOf(s).sort()).toEqual(
      [
        'org.effects.handoffDelayDays',
        'org.effects.handoffDefectProb',
        'org.effects.approvalDaysPerLevel',
        'org.effects.switchingCost',
        'org.effects.multitaskPenalty',
        'seed',
        'project.targetDay',
        'project.budget',
        'processes.hw-board.stages.hw-schematic.effort',
      ].sort(),
    );
  });

  it.each([
    ['handoffDelayDays', NaN],
    ['handoffDelayDays', Infinity],
    ['approvalDaysPerLevel', -1],
    ['pooledWaitDays', Infinity],
    ['switchingCost', 2],
    ['switchingCost', -3],
    ['switchingCost', NaN],
    ['handoffDefectProb', 1.01],
    ['multitaskPenalty', 1.5],
  ] as const)('effects.%s = %s is an error', (key, value) => {
    expect(pathsOf(mutate((x) => (x.effects[key] = value)))).toEqual([`org.effects.${key}`]);
  });

  it('accepts the ends of the ranges', () => {
    const s = mutate((x) => {
      x.effects = { handoffDelayDays: 0, handoffDefectProb: 1, approvalDaysPerLevel: 0, switchingCost: 1, pooledWaitDays: 0, multitaskPenalty: 1 };
      x.seed = 0;
      x.project.budget = 0;
      stage0(x).effort = { kind: 'triangular', min: 0, mode: 0, max: 0 };
      stage0(x).reworkEffortFactor = 0;
      person0(x).variability = 0;
      person0(x).errorFactor = 0;
      person0(x).costPerDay = 0;
    });
    expect(errorsOf(s)).toEqual([]);
  });

  it.each([
    [{ kind: 'fixed', value: -1 }, /negative/],
    [{ kind: 'fixed', value: NaN }, /number/],
    [{ kind: 'triangular', min: 5, mode: -3, max: 1 }, /minimum ≤ most likely ≤ maximum/],
    [{ kind: 'triangular', min: 0, mode: 1e9, max: 1 }, /minimum ≤ most likely ≤ maximum/],
    [{ kind: 'triangular', min: -1, mode: 1, max: 2 }, /negative/],
    [{ kind: 'triangular', min: 1, mode: 2, max: Infinity }, /numbers/],
    [{ kind: 'lognormal', median: NaN, sigma: NaN }, /numbers/],
    [{ kind: 'lognormal', median: 0, sigma: 0.3 }, /above 0/],
    [{ kind: 'lognormal', median: 5, sigma: -0.1 }, /negative/],
  ] as const)('a malformed estimate %o is an error on the effort and on the lead time', (dist, pattern) => {
    expect(distributionIssue(dist)).toMatch(pattern);
    expectError(mutate((x) => (stage0(x).effort = dist)), pattern, 'processes.hw-board.stages.hw-schematic.effort');
    expectError(mutate((x) => (x.processes[0]!.stages[2]!.leadTime = dist)), pattern, 'processes.hw-board.stages.hw-fab.leadTime');
  });

  it('well-formed estimates have no issue', () => {
    expect(distributionIssue({ kind: 'fixed', value: 0 })).toBeUndefined();
    expect(distributionIssue({ kind: 'triangular', min: 1, mode: 1, max: 1 })).toBeUndefined();
    expect(distributionIssue({ kind: 'lognormal', median: 15, sigma: 0 })).toBeUndefined();
  });

  it.each([NaN, Infinity, -1, 'fast' as unknown as number])('reworkEffortFactor %s', (value) => {
    expect(pathsOf(mutate((x) => (stage0(x).reworkEffortFactor = value)))).toEqual([
      'processes.hw-board.stages.hw-schematic.reworkEffortFactor',
    ]);
  });

  it('material cost, stage kind and WIP limit', () => {
    expect(pathsOf(mutate((x) => (x.processes[0]!.stages[2]!.materialCost = -5)))).toEqual(['processes.hw-board.stages.hw-fab.materialCost']);
    expect(pathsOf(mutate((x) => (x.processes[0]!.stages[2]!.materialCost = NaN)))).toEqual(['processes.hw-board.stages.hw-fab.materialCost']);
    expect(pathsOf(mutate((x) => (stage0(x).wipLimit = Infinity)))).toEqual(['processes.hw-board.stages.hw-schematic.wipLimit']);
    expect(pathsOf(mutate((x) => (x.processes[0]!.stages[1]!.kind = 'bogus' as 'gate')))).toEqual(['processes.hw-board.stages.hw-review.kind']);
  });

  it('person variability, error factor, cost and level', () => {
    const base = 'org.people.p-electrical-1';
    expect(pathsOf(mutate((x) => (person0(x).variability = Infinity)))).toEqual([`${base}.variability`]);
    expect(pathsOf(mutate((x) => (person0(x).variability = -0.1)))).toEqual([`${base}.variability`]);
    expect(pathsOf(mutate((x) => (person0(x).errorFactor = -1)))).toEqual([`${base}.errorFactor`]);
    expect(pathsOf(mutate((x) => (person0(x).costPerDay = NaN)))).toEqual([`${base}.costPerDay`]);
    expect(pathsOf(mutate((x) => (person0(x).level = Infinity)))).toEqual([`${base}.level`]);
    // Above the engine's cap the stored value would not be the one simulated: refused.
    const wild = mutate((x) => (person0(x).variability = 2.01));
    expect(errorsOf(wild).map((i) => [i.path, i.message])).toEqual([
      [`${base}.variability`, expect.stringMatching(/at most 2\. The simulation uses nothing higher/)],
    ]);
    expect(errorsOf(mutate((x) => (person0(x).variability = 2)))).toEqual([]);
  });

  it('deliverable size and build quantity', () => {
    expect(pathsOf(mutate((x) => (x.project.deliverables[0]!.size = Infinity)))).toEqual(['deliverables.req-spec.size']);
    expect(pathsOf(mutate((x) => (x.project.deliverables[0]!.size = 0)))).toEqual(['deliverables.req-spec.size']);
    expect(pathsOf(mutate((x) => (x.project.deliverables[3]!.buildQuantity = 0)))).toEqual(['deliverables.main-board.buildQuantity']);
    expect(pathsOf(mutate((x) => (x.project.deliverables[3]!.buildQuantity = 5)))).toEqual([]);
  });

  it('rules', () => {
    expect(pathsOf(mutate((x) => (x.rules.assignment = 'bogus' as 'fifo')))).toEqual(['rules.assignment']);
    expect(pathsOf(mutate((x) => (x.rules.wipPerPerson = Infinity)))).toEqual(['rules.wipPerPerson']);
    expect(pathsOf(mutate((x) => (x.rules.wipPerPerson = NaN)))).toEqual(['rules.wipPerPerson']);
  });

  it('seed, target day and budget', () => {
    expect(pathsOf(mutate((x) => (x.seed = -1)))).toEqual(['seed']);
    expect(pathsOf(mutate((x) => (x.seed = 2 ** 60)))).toEqual(['seed']);
    const seedMessage = (seed: number) => errorsOf(mutate((x) => (x.seed = seed))).map((i) => i.message);
    expect(seedMessage(2 ** 60)).toEqual(['The seed is too large: use a whole number from 0 to 999,999,999.']);
    expect(seedMessage(1_000_000_000)).toEqual(['The seed is too large: use a whole number from 0 to 999,999,999.']);
    expect(seedMessage(999_999_999)).toEqual([]);
    expect(seedMessage(1.5)).toEqual(['The seed must be a whole number of 0 or more.']);
    expect(seedMessage(-3)).toEqual(['The seed must be a whole number of 0 or more.']);
    expect(seedMessage(NaN)).toEqual(['The seed must be a whole number of 0 or more.']);
    expect(seedMessage(Infinity)).toEqual(['The seed must be a whole number of 0 or more.']);
    expect(pathsOf(mutate((x) => (x.project.targetDay = 0)))).toEqual(['project.targetDay']);
    expect(pathsOf(mutate((x) => (x.project.budget = NaN)))).toEqual(['project.budget']);
  });

  it('gate variability constant', () => {
    expect(pathsOf(mutate((x) => (x.constants = { gateVariability: -1 })))).toEqual(['constants.gateVariability']);
    expect(pathsOf(mutate((x) => (x.constants = { gateVariability: 0.5 })))).toEqual([]);
  });

  it('scorecard: percentile, metric, duplicate ids and numbers', () => {
    expect(pathsOf(mutate((x) => (x.scorecard.percentile = 75 as 80)))).toEqual(['scorecard.percentile']);
    expect(pathsOf(mutate((x) => (x.scorecard.objectives[1]!.metric = 'bogus' as 'cost')))).toEqual(['scorecard.objectives.obj-finish.metric']);
    expect(pathsOf(mutate((x) => (x.scorecard.objectives[1]!.worst = NaN)))).toEqual(['scorecard.objectives.obj-finish.worst']);
    expect(pathsOf(mutate((x) => (x.scorecard.objectives[1]!.target = Infinity)))).toContain('scorecard.objectives.obj-finish.target');
    expect(pathsOf(mutate((x) => (x.scorecard.objectives[1]!.weight = NaN)))).toEqual(['scorecard.objectives.obj-finish.weight']);
    const dup = mutate((x) => x.scorecard.objectives.push({ ...x.scorecard.objectives[0]!, weight: -5 }));
    expect(pathsOf(dup)).toEqual(['scorecard.objectives.obj-prototype']);
    expect(warningsOf(dup).map((i) => i.path)).toEqual(['scorecard.objectives.obj-prototype.weight']);
  });
});

describe('isScenarioLike', () => {
  it('type-checks optional fields, so text in a numeric field is refused', () => {
    const edit = (fn: (x: Record<string, any>) => void): unknown => {
      const x = JSON.parse(JSON.stringify(sampleScenario())) as Record<string, any>;
      fn(x);
      return x;
    };
    expect(isScenarioLike(edit(() => undefined))).toBe(true);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[0].reworkEffortFactor = 'fast')))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[0].defectProb = '0.3')))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[0].effort = { kind: 'triangular', min: 1 })))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[0].effort = 'long')))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[2].leadTime = { kind: 'weibull' })))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.processes[0].stages[0].skill = 7)))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.project.deliverables[0].buildQuantity = 'many')))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.org.people[0].shared = 'yes')))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.org.people[0].secondLeadGroupId = 3)))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.constants = { gateVariability: 'wide' })))).toBe(false);
    expect(isScenarioLike(edit((x) => (x.sources = { '*': 'template' })))).toBe(false);
    expect(isScenarioLike(edit((x) => delete x.sources))).toBe(true);
  });

  it('rejects other schema versions and malformed data', () => {
    expect(isScenarioLike({ ...sampleScenario(), schemaVersion: 2 })).toBe(false);
    expect(isScenarioLike(null)).toBe(false);
    expect(isScenarioLike('text')).toBe(false);
    expect(isScenarioLike({ schemaVersion: 1 })).toBe(false);
    expect(isScenarioLike({ ...sampleScenario(), processes: 'x' })).toBe(false);
    expect(isScenarioLike({ ...sampleScenario(), org: { preset: 'matrix', groups: [], people: [{}] } })).toBe(false);
  });
});

describe('makeVariant and newId', () => {
  it('makes a deep copy with a new id that points back to the original', () => {
    const s = sampleScenario();
    const v = makeVariant(s, 'Copy');
    expect(v.id).not.toBe(s.id);
    expect(v.name).toBe('Copy');
    expect(v.basedOn).toBe(s.id);
    expect({ ...v, id: s.id, name: s.name, basedOn: s.basedOn }).toEqual(s);
    v.org.people[0]!.name = 'changed';
    v.processes[0]!.stages[0]!.name = 'changed';
    expect(s).toEqual(sampleScenario());
  });

  it('newId gives distinct ids with the prefix', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId('x')));
    expect(ids.size).toBe(500);
    expect([...ids].every((id) => id.startsWith('x-'))).toBe(true);
  });
});
