/** Bad or extreme numbers must give a result or a clear error, never a hang or a silently different model. */
import { describe, expect, it } from 'vitest';
import { lognormalNoise } from './distributions';
import { approvalLevels, effectiveCapacity, hasTwoLeads } from './org';
import { createRng } from './rng';
import { simulate } from './simulate';
import { deliverable, fixed, group, person, scenarioOf, stage } from './testFixtures';
import type { Scenario } from './types';

/** One person, work 2 d with a certain defect, review 1 d that always catches it: 50 rework loops. */
const looping = (): Scenario =>
  scenarioOf({
    processes: [
      {
        id: 'p',
        name: 'P',
        kind: 'digital',
        stages: [
          stage('work', 'work', { skill: 'a', effort: fixed(2), defectProb: 1 }),
          stage('review', 'review', { skill: 'a', effort: fixed(1), catchProb: 1, reworkTo: 'work' }),
        ],
      },
    ],
    deliverables: [deliverable('d', 'p')],
    groups: [group('root', null), group('g1', 'root'), group('g2', 'root')],
    people: [person('x', 'a', 'g1', { variability: 0 })],
  });

describe('numbers that are not usable', () => {
  it('the baseline takes 3 + 50 x 1.5 days', () => {
    expect(simulate(looping()).finishDay).toBe(78);
  });

  it.each([NaN, Infinity, -1, 'fast' as unknown as number])(
    'reworkEffortFactor %s falls back to the default instead of hanging',
    (value) => {
      const s = looping();
      for (const st of s.processes[0]!.stages) st.reworkEffortFactor = value;
      expect(simulate(s).finishDay).toBe(78);
    },
  );

  it.each([
    [NaN, 78],
    [-3, 78],
    [0.5, 156],
    [2, 7800],
  ])('switchingCost %s is read as a fraction in 0..1', (cost, finish) => {
    const s = looping();
    s.org.people[0]!.secondLeadGroupId = 'g2';
    s.effects.switchingCost = cost;
    expect(simulate(s).finishDay).toBeCloseTo(finish, 6);
  });

  it('effectiveCapacity stays within 0.01..1', () => {
    const p = person('x', 'a', 'g1', { secondLeadGroupId: 'g2' });
    expect(effectiveCapacity(p, NaN)).toBe(1);
    expect(effectiveCapacity(p, -3)).toBe(1);
    expect(effectiveCapacity(p, 0.25)).toBe(0.75);
    expect(effectiveCapacity(p, 9)).toBe(0.01);
    expect(effectiveCapacity({ ...p, allocation: NaN }, 0)).toBe(0.01);
    expect(effectiveCapacity({ ...p, allocation: 7 }, 0)).toBe(1);
  });

  it('huge person variability with multitasking finishes with finite numbers', () => {
    const s = scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [
            stage('work', 'work', { skill: 'a', effort: fixed(2) }),
            stage('review', 'review', { skill: 'a', effort: fixed(1) }),
          ],
        },
      ],
      deliverables: [deliverable('d1', 'p'), deliverable('d2', 'p'), deliverable('d3', 'p')],
      people: [person('x', 'a', 'root', { variability: 1000 })],
      rules: { wipPerPerson: 2 },
    });
    for (let seed = 1; seed <= 30; seed++) {
      const run = simulate(s, seed);
      expect(Number.isFinite(run.finishDay)).toBe(true);
      expect(Number.isFinite(run.cost)).toBe(true);
    }
  });

  it('an infinite delay stops the run with an error that names the item and stage', () => {
    const s = looping();
    s.org.people[0]!.shared = true;
    s.effects.pooledWaitDays = Infinity;
    expect(() => simulate(s)).toThrow(/"d" at stage "work".*not a finite number/);
  });

  it('a non-number effort is read as no effort, not NaN', () => {
    const s = looping();
    s.processes[0]!.stages[0]!.effort = { kind: 'lognormal', median: NaN, sigma: NaN };
    expect(Number.isFinite(simulate(s).finishDay)).toBe(true);
  });
});

describe('a second lead in the primary group', () => {
  it('counts as one lead: no switching cost and no extra approval level', () => {
    const same = person('x', 'a', 'g1', { secondLeadGroupId: 'g1' });
    const one = person('x', 'a', 'g1');
    const two = person('x', 'a', 'g1', { secondLeadGroupId: 'g2' });
    expect(hasTwoLeads(same)).toBe(false);
    expect(hasTwoLeads(two)).toBe(true);
    expect(effectiveCapacity(same, 0.5)).toBe(1);
    const org = { preset: 'custom' as const, groups: [group('root', null), group('g1', 'root', { canApproveGates: false }), group('g2', 'root')], people: [] };
    expect(approvalLevels(org, same)).toBe(approvalLevels(org, one));
    expect(approvalLevels(org, two)).toBe(approvalLevels(org, one) + 1);

    const s = looping();
    s.effects.switchingCost = 0.5;
    s.org.people[0]!.secondLeadGroupId = 'g1';
    expect(simulate(s).finishDay).toBe(78);
  });
});

describe('person noise', () => {
  it('has mean 1 at any sigma, so variability does not change average speed', () => {
    for (const sigma of [0.1, 0.3, 0.6]) {
      const rng = createRng(7);
      let sum = 0;
      const n = 200_000;
      for (let i = 0; i < n; i++) sum += lognormalNoise(sigma, rng);
      expect(sum / n).toBeCloseTo(1, 2);
    }
  });

  it('is exactly 1 for no or unusable sigma and is capped at sigma 2', () => {
    expect(lognormalNoise(0, createRng(1))).toBe(1);
    expect(lognormalNoise(NaN, createRng(1))).toBe(1);
    expect(lognormalNoise(-1, createRng(1))).toBe(1);
    expect(lognormalNoise(1000, createRng(1))).toBe(lognormalNoise(2, createRng(1)));
  });

  it('a noisier person takes as long on average over many tasks', () => {
    const one = (variability: number): Scenario =>
      scenarioOf({
        processes: [{ id: 'p', name: 'P', kind: 'digital', stages: [stage('w', 'work', { skill: 'a', effort: fixed(1) })] }],
        deliverables: Array.from({ length: 400 }, (_, i) => deliverable(`d${i}`, 'p')),
        people: [person('x', 'a', 'root', { variability })],
      });
    expect(simulate(one(0)).finishDay).toBe(400);
    const noisy = simulate(one(0.5)).finishDay;
    expect(noisy).toBeGreaterThan(400 * 0.94);
    expect(noisy).toBeLessThan(400 * 1.06);
  });
});

describe('build quantity', () => {
  it('multiplies material cost on every pass; omitted means 1', () => {
    const s = scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'hardware',
          stages: [
            stage('build', 'work', { skill: 'a', effort: fixed(1), defectProb: 1 }),
            stage('fix', 'work', { skill: 'a', effort: fixed(1) }),
            stage('fab', 'wait', { leadTime: fixed(1), materialCost: 100 }),
            stage('test', 'test', { skill: 'a', effort: fixed(1), catchProb: 1, reworkTo: 'fix' }),
          ],
        },
      ],
      deliverables: [deliverable('a', 'p')],
      people: [person('x', 'a', 'root', { variability: 0 })],
    });
    expect(simulate(s).materialCost).toBe(200);
    s.project.deliverables[0]!.buildQuantity = 5;
    expect(simulate(s).materialCost).toBe(1000);
    s.project.deliverables[0]!.buildQuantity = NaN;
    expect(simulate(s).materialCost).toBe(200);
  });
});

describe('gate time', () => {
  const gated = (): Scenario =>
    scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [stage('w', 'work', { skill: 'a', effort: fixed(1) }), stage('ok', 'gate')],
        },
      ],
      deliverables: [deliverable('d', 'p')],
      people: [person('x', 'a', 'root', { variability: 0 })],
      effects: { approvalDaysPerLevel: 4 },
    });

  it('is reported as approval days at the gate, not as waiting for people', () => {
    const run = simulate(gated());
    const gate = run.stageDays!['p/ok']!;
    expect(gate.approval).toBeCloseTo(run.finishDay - 1, 9);
    expect(gate.approval).toBeGreaterThan(0);
    expect(gate.queued + gate.blocked + gate.handoff + gate.leadTime).toBe(0);
    expect(run.waitDaysByStage['p/ok']).toBe(0);
    expect(run.causeDays!.approval).toBe(gate.approval);
  });

  it('averages approvalDaysPerLevel per level, and its spread is replaceable', () => {
    const s = gated();
    let sum = 0;
    for (let seed = 1; seed <= 2000; seed++) sum += simulate(s, seed).finishDay - 1;
    expect(sum / 2000).toBeCloseTo(4, 1);
    s.constants = { gateVariability: 0 };
    expect(simulate(s, 5).finishDay).toBe(5);
  });
});
