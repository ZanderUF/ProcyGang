import { describe, expect, it } from 'vitest';
import { approvalLevels } from '../engine/org';
import type { Scenario } from '../engine/types';
import {
  applyOrgPreset,
  isScenarioLike,
  makeVariant,
  newId,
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

  it('is a matrix organization of about ten people with hardware and digital work', () => {
    expect(s.org.preset).toBe('matrix');
    expect(s.org.people.length).toBeGreaterThanOrEqual(9);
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
      approvalDaysPerLevel: 2,
      switchingCost: 0.12,
      pooledWaitDays: 2,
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
    x.org.people.map(({ id, name, skill, level, variability, errorFactor, costPerDay }) => ({
      id,
      name,
      skill,
      level,
      variability,
      errorFactor,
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
    expect(o.people.every((p) => p.allocation === 1 && !p.shared && !p.secondLeadGroupId)).toBe(true);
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
    expect(o.people.every((p) => p.allocation === 1 && !p.secondLeadGroupId)).toBe(true);
  });

  it('matrix: everyone has the project as second lead; first of each multi-person skill is split', () => {
    const o = applyOrgPreset(s, 'matrix').org;
    const project = o.groups.find((g) => g.kind === 'project');
    expect(project?.name).toBe('Sensor module rev B');
    expect(o.people.every((p) => p.secondLeadGroupId === project?.id)).toBe(true);
    expect(o.people.filter((p) => p.allocation === 0.6).map((p) => p.name)).toEqual([
      'Electrical 1',
      'Mechanical 1',
      'Firmware 1',
    ]);
    expect(o.people.filter((p) => p.allocation !== 0.6).every((p) => p.allocation === 1)).toBe(true);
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
    expect(o.people.filter((p) => p.groupId === team?.id)).toHaveLength(8);
    expect(o.people.filter((p) => p.shared).map((p) => p.name)).toEqual(['Test 1', 'Systems 1']);
    expect(o.people.every((p) => p.allocation === 1 && !p.secondLeadGroupId)).toBe(true);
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
    // In this scenario every cross-skill hand-off involves Test or Systems, the
    // two pooled specialists, so the hybrid has as many hand-offs as functional.
    expect(f.handoffs).toBeGreaterThanOrEqual(h.handoffs);
    expect(m.handoffs).toBeGreaterThan(0);
    expect(h.handoffs).toBeGreaterThan(0);
  });

  it('counts hand-offs per deliverable, halved through a shared project lead', () => {
    // Boards: systems -> electrical -> test = 2 each (x2). Mechanical: systems -> mechanical -> mechanical = 1 (x2).
    // Firmware: firmware -> firmware -> firmware -> test -> firmware = 2 (x3). Documents: 0.
    expect(stats('functional').handoffs).toBe(12);
    expect(stats('matrix').handoffs).toBe(6);
  });

  it('reports two leads, shared people, approval levels and group count', () => {
    expect(stats('matrix')).toMatchObject({
      peopleWithTwoLeads: 10,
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

describe('validateScenario', () => {
  const expectError = (s: Scenario, pattern: RegExp, path?: string) => {
    const found = errorsOf(s).filter((i) => pattern.test(i.message));
    expect(found.length, `no error matching ${pattern} in ${JSON.stringify(errorsOf(s))}`).toBeGreaterThan(0);
    if (path !== undefined) expect(found.map((i) => i.path)).toContain(path);
  };

  it('unknown processId', () => {
    expectError(
      mutate((s) => (s.project.deliverables[0]!.processId = 'nope')),
      /process that does not exist/,
      'deliverables.req-spec.processId',
    );
  });

  it('stage skill nobody has', () => {
    expectError(
      mutate((s) => (s.processes[0]!.stages[1]!.skill = 'optics')),
      /skill "optics", which nobody has/,
      'processes.hw-board.stages.hw-schematic.skill',
    );
    expectError(
      mutate((s) => (s.org.people = s.org.people.filter((p) => p.skill !== 'test'))),
      /skill "test", which nobody has/,
    );
    expectError(
      mutate((s) => delete s.processes[0]!.stages[1]!.skill),
      /needs a skill/,
    );
  });

  it('reworkTo that is not an earlier stage of the same process', () => {
    expectError(
      mutate((s) => (s.processes[0]!.stages[2]!.reworkTo = 'hw-bringup')),
      /earlier stage/,
      'processes.hw-board.stages.hw-review.reworkTo',
    );
    expectError(
      mutate((s) => (s.processes[0]!.stages[2]!.reworkTo = 'hw-review')),
      /earlier stage/,
    );
    expectError(
      mutate((s) => (s.processes[0]!.stages[2]!.reworkTo = 'fw-code')),
      /not in this process/,
    );
  });

  it('dependency on an unknown deliverable or stage', () => {
    expectError(
      mutate((s) => s.project.deliverables[2]!.dependsOn.push({ deliverableId: 'ghost' })),
      /depends on a deliverable that does not exist/,
      'deliverables.main-board.dependsOn.1',
    );
    expectError(
      mutate((s) =>
        s.project.deliverables[2]!.dependsOn.push({ deliverableId: 'req-spec', upstreamStageId: 'hw-fab' }),
      ),
      /waits for a stage that "Requirements spec" does not have/,
    );
    expectError(
      mutate((s) =>
        s.project.deliverables[2]!.dependsOn.push({ deliverableId: 'req-spec', blockedStageId: 'fw-code' }),
      ),
      /blocks a stage that is not in its process/,
    );
  });

  it('dependency cycles', () => {
    // req-spec now waits for the main board, which waits for req-spec.
    const s = mutate((x) => x.project.deliverables[0]!.dependsOn.push({ deliverableId: 'main-board' }));
    expectError(s, /Dependency cycle/, 'deliverables.req-spec.dependsOn');
    expectError(s, /Dependency cycle/, 'deliverables.main-board.dependsOn');
    expectError(
      mutate((x) => x.project.deliverables[0]!.dependsOn.push({ deliverableId: 'req-spec' })),
      /depends on itself/,
    );
  });

  it('does not report a cycle when two deliverables wait on different stages of each other', () => {
    // Main board's bring-up waits for the drivers' code review; the drivers'
    // integration test already waits for the main board's fabrication.
    const s = mutate((x) =>
      x.project.deliverables[2]!.dependsOn.push({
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

describe('isScenarioLike', () => {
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
