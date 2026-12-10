import { describe, expect, it } from 'vitest';
import { LOAD_WINDOW_DAYS, simulate, toSummary } from './simulate';
import { snapshotAt } from './snapshot';
import {
  DEFAULT_EFFECTS,
  deliverable,
  exactScenario,
  fixed,
  group,
  mixedScenario,
  person,
  scenarioOf,
  stage,
  tri,
} from './testFixtures';
import type { ProcessFlow, RunResult, Scenario, Segment } from './types';

const segsOf = (run: RunResult, itemId: string): Segment[] => run.segments.filter((s) => s.itemId === itemId);
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const seeds = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

const oneStage = (extra: Parameters<typeof stage>[2] = {}): ProcessFlow => ({
  id: 'p',
  name: 'P',
  kind: 'digital',
  stages: [stage('do', 'work', { skill: 'dev', effort: fixed(4), ...extra })],
});

describe('determinism', () => {
  it('same scenario and seed give a deep-equal result', () => {
    const s = mixedScenario('matrix');
    expect(simulate(s, 11)).toEqual(simulate(s, 11));
    expect(simulate(structuredClone(s), 11)).toEqual(simulate(s, 11));
  });

  it('different seeds give different results', () => {
    const s = mixedScenario('matrix');
    expect(simulate(s, 11).finishDay).not.toBe(simulate(s, 12).finishDay);
  });

  it('uses scenario.seed by default and reports the seed', () => {
    const s = mixedScenario();
    expect(simulate(s)).toEqual(simulate(s, s.seed));
    expect(simulate(s, 99).seed).toBe(99);
  });

  it('does not modify the scenario', () => {
    const s = mixedScenario('matrix');
    const copy = structuredClone(s);
    simulate(s, 3);
    expect(s).toEqual(copy);
  });

  it('adding an unrelated deliverable with its own person leaves the others unchanged', () => {
    const a = scenarioOf({
      processes: [oneStage({ effort: tri(2, 4, 9), defectProb: 0.5 })],
      deliverables: [deliverable('x', 'p')],
      people: [person('dev', 'dev', 'root')],
    });
    const b = structuredClone(a);
    b.processes.push({ ...oneStage({ skill: 'other', effort: tri(1, 2, 3) }), id: 'q' });
    b.project.deliverables.unshift(deliverable('y', 'q'));
    b.org.people.unshift(person('o', 'other', 'root'));
    for (const seed of seeds(10)) {
      expect(simulate(b, seed).itemFinishDays['x']).toBe(simulate(a, seed).itemFinishDays['x']);
    }
  });
});

describe('no-variance scenario', () => {
  const run = simulate(exactScenario());

  it('finishes on exactly day 23', () => {
    expect(run.finishDay).toBe(23);
    expect(run.itemFinishDays).toEqual({ A: 15, B: 23 });
  });

  it('costs exactly labor + material', () => {
    expect(run.materialCost).toBe(200);
    expect(run.laborCost).toBe((100 + 80) * 23);
    expect(run.cost).toBe(200 + 180 * 23);
  });

  it('has exactly the expected segments', () => {
    expect(segsOf(run, 'A')).toEqual([
      { itemId: 'A', stageId: 'design', state: 'active', from: 0, to: 3, personId: 'dev', pass: 1 },
      { itemId: 'A', stageId: 'fab', state: 'waiting', from: 3, to: 13, pass: 1 },
      { itemId: 'A', stageId: 'test', state: 'active', from: 13, to: 15, personId: 'qa', pass: 1 },
    ]);
    expect(segsOf(run, 'B')).toEqual([
      { itemId: 'B', stageId: 'design', state: 'queued', from: 0, to: 3, pass: 1 },
      { itemId: 'B', stageId: 'design', state: 'active', from: 3, to: 9, personId: 'dev', pass: 1 },
      { itemId: 'B', stageId: 'fab', state: 'waiting', from: 9, to: 19, pass: 1 },
      { itemId: 'B', stageId: 'test', state: 'active', from: 19, to: 23, personId: 'qa', pass: 1 },
    ]);
  });

  it('reports utilization, waits and counters', () => {
    expect(run.utilization['dev']).toBeCloseTo(9 / 23, 12);
    expect(run.utilization['qa']).toBeCloseTo(6 / 23, 12);
    expect(run.waitDaysByStage).toEqual({ 'p/design': 3, 'p/fab': 0, 'p/test': 0 });
    expect(run.stageDays).toEqual({
      'p/design': { queued: 3, blocked: 0, handoff: 0, active: 9, approval: 0, leadTime: 0 },
      'p/fab': { queued: 0, blocked: 0, handoff: 0, active: 0, approval: 0, leadTime: 20 },
      'p/test': { queued: 0, blocked: 0, handoff: 0, active: 6, approval: 0, leadTime: 0 },
    });
    expect(run.causeDays).toEqual({ queued: 3, blocked: 0, handoff: 0, active: 15, approval: 0, leadTime: 20 });
    // no hand-offs: committed time is exactly the working time
    expect(run.committed).toEqual(run.utilization);
    expect(run.handoffs).toBe(0);
    expect(run.reworkLoops).toBe(0);
    expect(run.escapedDefects).toBe(0);
  });

  it('reports peak load over the busiest twenty days, queued work included', () => {
    expect(LOAD_WINDOW_DAYS).toBe(20);
    // dev: holds work on days 0-9 (9 days) and B queues behind A for 3 days -> 12 item-days in 20 days
    expect(run.peakLoad!['dev']).toBeCloseTo(0.6, 12);
    // qa: 2 + 4 working days between day 13 and day 23
    expect(run.peakLoad!['qa']).toBeCloseTo(0.3, 12);
    expect(run.peakUtilization).toBeCloseTo(0.6, 12);
  });

  it('peak load exceeds 1 when more work is on hand than the person can hold', () => {
    const s = exactScenario();
    for (let i = 0; i < 6; i++) s.project.deliverables.push(deliverable(`C${i}`, 'p', { size: 2 }));
    const busy = simulate(s);
    // dev works 45 days without a break, with up to seven items waiting
    expect(busy.utilization['dev']).toBeLessThanOrEqual(1);
    expect(busy.peakLoad!['dev']).toBeGreaterThan(4);
    expect(busy.peakUtilization).toBe(busy.peakLoad!['dev']);
  });

  it('peak load shows an early crunch that the whole-run average hides', () => {
    const s = exactScenario();
    s.processes[0]!.stages[1]!.leadTime = fixed(200);
    const long = simulate(s);
    expect(long.utilization['dev']).toBeLessThan(0.05);
    expect(long.peakLoad!['dev']).toBeCloseTo(0.6, 12);
  });

  it('a run shorter than the window is measured over its own length', () => {
    const s = scenarioOf({
      processes: [oneStage()],
      deliverables: [deliverable('a', 'p'), deliverable('b', 'p')],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
    });
    const short = simulate(s);
    expect(short.finishDay).toBe(8);
    // 8 days held + 4 days of b queued, over 8 days
    expect(short.peakLoad!['dev']).toBeCloseTo(1.5, 12);
  });

  it('is the same for every seed', () => {
    expect(simulate(exactScenario(), 999).finishDay).toBe(23);
  });

  it('scales with level and allocation', () => {
    const s = exactScenario();
    const dev = s.org.people[0]!;
    dev.level = 2;
    dev.allocation = 0.5; // net speed 1: unchanged schedule, half the labor cost for dev
    const r = simulate(s);
    expect(r.finishDay).toBe(23);
    expect(r.laborCost).toBe((50 + 80) * 23);
    dev.allocation = 1; // twice as fast: A 0-1.5, B 1.5-4.5, fab to 14.5, test to 18.5
    expect(simulate(s).finishDay).toBe(18.5);
  });
});

describe('dependencies', () => {
  it('a blocked item does not start the blocked stage before the upstream stage completes', () => {
    const s = mixedScenario('product');
    for (const seed of seeds(30)) {
      const run = simulate(s, seed);
      const fabDone = segsOf(run, 'board').find((x) => x.stageId === 'fab' && x.state === 'waiting')!.to;
      const integrate = segsOf(run, 'firmware').filter((x) => x.stageId === 'integrate');
      const firstStart = integrate.find((x) => x.state !== 'blocked')!.from;
      expect(firstStart).toBeGreaterThanOrEqual(fabDone);
      for (const b of integrate.filter((x) => x.state === 'blocked')) expect(b.to).toBeLessThanOrEqual(fabDone);
    }
  });

  it('an item waiting on a dependency at day 0 is blocked at its first stage until upstream finishes', () => {
    const s = scenarioOf({
      processes: [oneStage()],
      deliverables: [deliverable('down', 'p', { dependsOn: [{ deliverableId: 'up' }] }), deliverable('up', 'p')],
      people: [person('d1', 'dev', 'root', { variability: 0 }), person('d2', 'dev', 'root', { variability: 0 })],
    });
    const run = simulate(s);
    expect(segsOf(run, 'down')[0]).toEqual({ itemId: 'down', stageId: 'do', state: 'blocked', from: 0, to: 4, pass: 1 });
    expect(run.itemFinishDays).toEqual({ down: 8, up: 4 });
    expect(run.waitDaysByStage['p/do']).toBe(4);
    expect(snapshotAt(s, run, 0).items['down']).toEqual({ stageId: 'do', state: 'blocked', rework: false });
  });

  it('throws a clear error for a dependency cycle', () => {
    const s = scenarioOf({
      processes: [oneStage()],
      deliverables: [
        deliverable('a', 'p', { dependsOn: [{ deliverableId: 'b' }] }),
        deliverable('b', 'p', { dependsOn: [{ deliverableId: 'a' }] }),
      ],
      people: [person('d1', 'dev', 'root')],
    });
    expect(() => simulate(s)).toThrow(/cannot make progress.*blocked waiting for "b" finishing/);
  });
});

describe('errors', () => {
  it('names the stage and skill when nobody has the skill', () => {
    const s = scenarioOf({
      processes: [oneStage({ skill: 'ghost' })],
      deliverables: [deliverable('a', 'p')],
      people: [person('d1', 'dev', 'root')],
    });
    expect(() => simulate(s)).toThrow(/stage "do".*skill "ghost"/);
  });

  it('names a missing process', () => {
    const s = scenarioOf({ processes: [], deliverables: [deliverable('a', 'nope')], people: [] });
    expect(() => simulate(s)).toThrow(/process "nope"/);
  });

  it('handles an empty project', () => {
    const r = simulate(scenarioOf({ processes: [], deliverables: [], people: [person('d', 'dev', 'root')] }));
    expect(r.finishDay).toBe(0);
    expect(r.cost).toBe(0);
    expect(r.utilization).toEqual({ d: 0 });
  });
});

describe('rework', () => {
  const reworkScenario = (defectProb: number): Scenario =>
    scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'hardware',
          stages: [
            stage('build', 'work', { skill: 'dev', effort: fixed(2), defectProb }),
            stage('fab', 'wait', { leadTime: fixed(1), materialCost: 100 }),
            stage('test', 'test', { skill: 'dev', effort: fixed(1), catchProb: 1, reworkTo: 'build' }),
          ],
        },
      ],
      deliverables: [deliverable('a', 'p')],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
    });

  it('a certain defect that is always caught loops until the cap, re-paying material each pass', () => {
    const run = simulate(reworkScenario(1));
    expect(run.reworkLoops).toBe(50);
    expect(run.materialCost).toBe(51 * 100);
    expect(run.escapedDefects).toBe(1);
    // first pass 2 + 1 + 1 = 4 days; each of 50 rework passes 1 + 1 + 0.5 = 2.5 days
    expect(run.finishDay).toBeCloseTo(4 + 50 * 2.5, 9);
    const passes = segsOf(run, 'a').filter((x) => x.stageId === 'build').map((x) => x.pass);
    expect(passes).toEqual(Array.from({ length: 51 }, (_, i) => i + 1));
  });

  it('pays material once per pass, catches every defect, and halves rework effort', () => {
    let looped = 0;
    for (const seed of seeds(40)) {
      const run = simulate(reworkScenario(0.5), seed);
      expect(run.materialCost).toBe(100 * (run.reworkLoops + 1));
      expect(run.escapedDefects).toBe(0);
      expect(run.finishDay).toBeCloseTo(4 + run.reworkLoops * 2.5, 9);
      if (run.reworkLoops > 0) {
        looped++;
        const second = segsOf(run, 'a').find((x) => x.stageId === 'build' && x.pass === 2)!;
        expect(second.to - second.from).toBeCloseTo(1, 9);
        expect(snapshotAt(reworkScenario(0.5), run, second.from).items['a']!.rework).toBe(true);
      }
    }
    expect(looped).toBeGreaterThan(5);
    expect(looped).toBeLessThan(40);
  });

  it('pass counts entries: stages after the catching stage are on pass 1 when first reached', () => {
    const s = scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [
            stage('spec', 'work', { skill: 'dev', effort: fixed(1), defectProb: 1 }),
            stage('build', 'work', { skill: 'dev', effort: fixed(2) }),
            stage('review', 'review', { skill: 'dev', effort: fixed(1), catchProb: 1, reworkTo: 'build' }),
            stage('pack', 'work', { skill: 'dev', effort: fixed(4) }),
            stage('ship', 'wait', { leadTime: fixed(1) }),
          ],
        },
      ],
      deliverables: [deliverable('a', 'p')],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
    });
    const run = simulate(s);
    expect(run.reworkLoops).toBe(1);
    expect(segsOf(run, 'a').map((x) => [x.stageId, x.pass, x.to - x.from])).toEqual([
      ['spec', 1, 1],
      ['build', 1, 2],
      ['review', 1, 1],
      ['build', 2, 1], // rework at half effort
      ['review', 2, 0.5],
      ['pack', 1, 4], // first visit: full effort, not rework
      ['ship', 1, 1],
    ]);
    const pack = segsOf(run, 'a').find((x) => x.stageId === 'pack')!;
    expect(snapshotAt(s, run, pack.from).items['a']!.rework).toBe(false);
    expect(snapshotAt(s, run, 4.5).items['a']!.rework).toBe(true);
  });

  it('reworkEffortFactor overrides the default 0.5', () => {
    const s = reworkScenario(1);
    s.processes[0]!.stages[0]!.reworkEffortFactor = 1;
    s.processes[0]!.stages[2]!.reworkEffortFactor = 1;
    expect(simulate(s).finishDay).toBeCloseTo(51 * 4, 9);
  });

  it('without reworkTo caught defects are removed and nothing loops; uncaught ones escape', () => {
    const s = reworkScenario(1);
    delete s.processes[0]!.stages[2]!.reworkTo;
    const caught = simulate(s);
    expect(caught.reworkLoops).toBe(0);
    expect(caught.escapedDefects).toBe(0);
    s.processes[0]!.stages[2]!.catchProb = 0;
    expect(simulate(s).escapedDefects).toBe(1);
  });

  it('errorFactor scales the defect probability', () => {
    const s = reworkScenario(0.5);
    delete s.processes[0]!.stages[2]!.reworkTo;
    s.processes[0]!.stages[2]!.catchProb = 0;
    s.org.people[0]!.errorFactor = 0;
    expect(seeds(30).every((seed) => simulate(s, seed).escapedDefects === 0)).toBe(true);
    s.org.people[0]!.errorFactor = 2;
    expect(seeds(30).every((seed) => simulate(s, seed).escapedDefects === 1)).toBe(true);
  });
});

describe('hand-offs', () => {
  const handoffOnly = { ...DEFAULT_EFFECTS, approvalDaysPerLevel: 0, switchingCost: 0, pooledWaitDays: 0 };

  it('one team has no hand-offs; a functional organization has some and finishes later on average', () => {
    const team = mixedScenario('one-team', handoffOnly);
    const functional = mixedScenario('functional', handoffOnly);
    const teamRuns = seeds(200).map((seed) => simulate(team, seed));
    const fnRuns = seeds(200).map((seed) => simulate(functional, seed));
    expect(teamRuns.every((r) => r.handoffs === 0)).toBe(true);
    expect(teamRuns.every((r) => r.segments.every((x) => x.state !== 'handoff'))).toBe(true);
    expect(fnRuns.every((r) => r.handoffs > 0)).toBe(true);
    expect(mean(fnRuns.map((r) => r.finishDay))).toBeGreaterThan(mean(teamRuns.map((r) => r.finishDay)) + 1);
  });

  const twoStep = (reviewers: ReturnType<typeof person>[], effects = {}): Scenario =>
    scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [
            stage('make', 'work', { skill: 'a', effort: fixed(1) }),
            stage('finish', 'work', { skill: 'b', effort: fixed(1) }),
          ],
        },
      ],
      deliverables: [deliverable('x', 'p')],
      groups: [group('root', null), group('g1', 'root'), group('g2', 'root'), group('proj', 'root')],
      people: [person('maker', 'a', 'g1', { variability: 0 }), ...reviewers],
      effects,
    });

  it('prefers a person in the same group as the previous performer', () => {
    const s = twoStep([person('far', 'b', 'g2'), person('near', 'b', 'g1')], { handoffDelayDays: 5 });
    const run = simulate(s);
    expect(run.handoffs).toBe(0);
    expect(segsOf(run, 'x')[1]!.personId).toBe('near');
  });

  it('a full hand-off delays by Exp(handoffDelayDays) on average and a half hand-off by half that', () => {
    const full = twoStep([person('far', 'b', 'g2', { variability: 0 })], { handoffDelayDays: 4 });
    const half = twoStep(
      [person('far', 'b', 'g2', { variability: 0, secondLeadGroupId: 'proj' })],
      { handoffDelayDays: 4 },
    );
    half.org.people[0]!.secondLeadGroupId = 'proj';
    const fullMean = mean(seeds(2000).map((seed) => simulate(full, seed).finishDay - 2));
    const halfMean = mean(seeds(2000).map((seed) => simulate(half, seed).finishDay - 2));
    expect(fullMean).toBeGreaterThan(3.6);
    expect(fullMean).toBeLessThan(4.4);
    expect(halfMean).toBeCloseTo(fullMean / 2, 9); // same draws, half the factor
    const run = simulate(full, 1);
    expect(run.handoffs).toBe(1);
    expect(segsOf(run, 'x').map((x) => x.state)).toEqual(['active', 'handoff', 'active']);
    expect(run.waitDaysByStage['p/finish']).toBeCloseTo(run.finishDay - 2, 9);
  });

  it('a hand-off adds defect probability on the receiving work stage', () => {
    const s = twoStep([person('far', 'b', 'g2')], { handoffDefectProb: 1 });
    expect(simulate(s).escapedDefects).toBe(1);
    const none = twoStep([person('near', 'b', 'g1')], { handoffDefectProb: 1 });
    expect(simulate(none).escapedDefects).toBe(0);
  });

  it('a shared specialist adds a pooled wait that is not counted as a hand-off', () => {
    const s = scenarioOf({
      processes: [oneStage({ effort: fixed(2) })],
      deliverables: [deliverable('x', 'p')],
      people: [person('spec', 'dev', 'root', { variability: 0, shared: true })],
      effects: { pooledWaitDays: 3 },
    });
    const runs = seeds(2000).map((seed) => simulate(s, seed));
    const extra = mean(runs.map((r) => r.finishDay - 2));
    expect(extra).toBeGreaterThan(2.7);
    expect(extra).toBeLessThan(3.3);
    expect(runs.every((r) => r.handoffs === 0)).toBe(true);
    expect(segsOf(runs[0]!, 'x').map((x) => x.state)).toEqual(['handoff', 'active']);
    s.org.people[0]!.shared = false;
    expect(simulate(s).finishDay).toBe(2);
  });
});

describe('organization effects on speed and approvals', () => {
  it('two leads cost capacity (switching cost)', () => {
    const s = scenarioOf({
      processes: [oneStage()],
      deliverables: [deliverable('x', 'p')],
      groups: [group('root', null), group('proj', 'root')],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
      effects: { switchingCost: 0.2 },
    });
    expect(simulate(s).finishDay).toBe(4);
    s.org.people[0]!.secondLeadGroupId = 'proj';
    expect(simulate(s).finishDay).toBeCloseTo(5, 12);
  });

  it('more approval levels lengthen gates in proportion', () => {
    const build = (canApprove: boolean, second: string | null): Scenario =>
      scenarioOf({
        processes: [
          {
            id: 'p',
            name: 'P',
            kind: 'hardware',
            stages: [stage('do', 'work', { skill: 'dev', effort: fixed(1) }), stage('gate', 'gate')],
          },
        ],
        deliverables: [deliverable('x', 'p')],
        groups: [group('root', null), group('g', 'root', { canApproveGates: canApprove }), group('proj', 'root')],
        people: [person('dev', 'dev', 'g', { variability: 0, secondLeadGroupId: second })],
        effects: { approvalDaysPerLevel: 2 },
      });
    for (const seed of seeds(5)) {
      const one = simulate(build(true, null), seed).finishDay - 1;
      const two = simulate(build(false, null), seed).finishDay - 1;
      const three = simulate(build(false, 'proj'), seed).finishDay - 1;
      expect(one).toBeGreaterThan(0);
      expect(two).toBeCloseTo(2 * one, 9);
      expect(three).toBeCloseTo(3 * one, 9);
    }
    const gates = seeds(2000).map((seed) => simulate(build(true, null), seed).finishDay - 1);
    // lognormal sigma 0.3 around 2 days: mean 2 x exp(0.045)
    expect(mean(gates)).toBeGreaterThan(1.95);
    expect(mean(gates)).toBeLessThan(2.25);
    const run = simulate(build(true, null), 1);
    expect(segsOf(run, 'x')[1]).toMatchObject({ stageId: 'gate', state: 'waiting' });
  });

  it('a gate before any person stage takes one level', () => {
    const s = scenarioOf({
      processes: [{ id: 'p', name: 'P', kind: 'hardware', stages: [stage('gate', 'gate')] }],
      deliverables: [deliverable('x', 'p')],
      people: [],
      effects: { approvalDaysPerLevel: 2 },
    });
    const days = seeds(500).map((seed) => simulate(s, seed).finishDay);
    expect(mean(days)).toBeGreaterThan(1.9);
    expect(mean(days)).toBeLessThan(2.3);
  });
});

describe('work in progress', () => {
  const two = (wipPerPerson: number, multitaskPenalty: number, sizes = [1, 1]): Scenario =>
    scenarioOf({
      processes: [oneStage()],
      deliverables: sizes.map((size, i) => deliverable(`i${i}`, 'p', { size })),
      people: [person('dev', 'dev', 'root', { variability: 0 })],
      rules: { wipPerPerson },
      effects: { multitaskPenalty },
    });

  it('wipPerPerson 1 works items one after another', () => {
    expect(simulate(two(1, 0.25)).itemFinishDays).toEqual({ i0: 4, i1: 8 });
  });

  it('wipPerPerson 2 splits the person evenly, with no loss at penalty 0', () => {
    const run = simulate(two(2, 0));
    expect(run.itemFinishDays).toEqual({ i0: 8, i1: 8 });
    expect(run.utilization['dev']).toBe(1);
    expect(snapshotAt(two(2, 0), run, 1).people['dev']).toEqual(['i0', 'i1']);
  });

  it('the multitask penalty slows concurrent work', () => {
    const run = simulate(two(2, 0.25));
    expect(run.itemFinishDays['i0']).toBeCloseTo(4 / 0.375, 9);
    expect(run.itemFinishDays['i1']).toBeCloseTo(4 / 0.375, 9);
  });

  it('speeds up again when one of the concurrent items finishes', () => {
    // work 2 and 6 days: both at half speed until day 4, then the rest (4 days) at full speed
    const s = two(2, 0, [0.5, 1.5]);
    const run = simulate(s);
    expect(run.itemFinishDays['i0']).toBeCloseTo(4, 9);
    expect(run.itemFinishDays['i1']).toBeCloseTo(8, 9);
    expect(run.segments.filter((x) => x.state === 'active')).toHaveLength(2);
  });

  it("a person's total output never drops below 10% of nominal, however many items", () => {
    // two items of 4 days share 10% of one person: 8 / 0.1
    expect(simulate(two(2, 5)).finishDay).toBeCloseTo(80, 9);
    expect(simulate(two(4, 5, [1, 1, 1, 1])).finishDay).toBeCloseTo(160, 9);
  });

  it('more items at once never finishes sooner, and never beats single-tasking', () => {
    const many = (wipPerPerson: number, multitaskPenalty: number): Scenario =>
      scenarioOf({
        processes: [{ id: 'p', name: 'P', kind: 'digital', stages: [stage('do', 'work', { skill: 'dev', effort: fixed(1) })] }],
        deliverables: Array.from({ length: 24 }, (_, i) => deliverable(`d${i}`, 'p')),
        people: [person('dev', 'dev', 'root', { variability: 0 })],
        rules: { wipPerPerson },
        effects: { multitaskPenalty },
      });
    for (const penalty of [0, 0.15, 0.5]) {
      let previous = 0;
      // limits that divide 24, so every batch is full and the limit is what is compared
      for (const k of [1, 2, 3, 4, 6, 8, 12, 24]) {
        const finish = simulate(many(k, penalty)).finishDay;
        expect(finish).toBeGreaterThanOrEqual(24 - 1e-9);
        expect(finish).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = finish;
      }
    }
    expect(simulate(many(24, 0)).finishDay).toBeCloseTo(24, 9);
    // a limit that leaves a short last batch still never beats one item at a time
    for (const k of [5, 7, 10]) expect(simulate(many(k, 0.15)).finishDay).toBeGreaterThanOrEqual(24 - 1e-9);
    // the reported case: 10 at once used to finish sooner than 5 at once
    expect(simulate(many(10, 0.15)).finishDay).toBeGreaterThan(simulate(many(5, 0.15)).finishDay);
  });

  it('stage.wipLimit holds excess items in the queue', () => {
    const build = (wipLimit?: number): Scenario =>
      scenarioOf({
        processes: [
          { id: 'p', name: 'P', kind: 'hardware', stages: [stage('oven', 'wait', { leadTime: fixed(5), wipLimit })] },
        ],
        deliverables: [deliverable('a', 'p'), deliverable('b', 'p'), deliverable('c', 'p')],
        people: [],
      });
    expect(simulate(build()).itemFinishDays).toEqual({ a: 5, b: 5, c: 5 });
    const limited = simulate(build(1));
    expect(limited.itemFinishDays).toEqual({ a: 5, b: 10, c: 15 });
    expect(limited.waitDaysByStage['p/oven']).toBe(15);
    expect(segsOf(limited, 'c')[0]).toMatchObject({ state: 'queued', from: 0, to: 10 });
    expect(simulate(build(2)).itemFinishDays).toEqual({ a: 5, b: 5, c: 10 });
  });

  it('stage.wipLimit also caps a person stage with several people', () => {
    const s = scenarioOf({
      processes: [oneStage({ wipLimit: 1 })],
      deliverables: [deliverable('a', 'p'), deliverable('b', 'p')],
      people: [person('d1', 'dev', 'root', { variability: 0 }), person('d2', 'dev', 'root', { variability: 0 })],
    });
    expect(simulate(s).itemFinishDays).toEqual({ a: 4, b: 8 });
    delete s.processes[0]!.stages[0]!.wipLimit;
    expect(simulate(s).itemFinishDays).toEqual({ a: 4, b: 4 });
  });
});

describe('assignment policy', () => {
  const build = (assignment: Scenario['rules']['assignment']): Scenario =>
    scenarioOf({
      processes: [oneStage({ effort: fixed(1) })],
      deliverables: [
        deliverable('big', 'p', { size: 3 }),
        deliverable('small', 'p', { size: 1 }),
        deliverable('key', 'p', { size: 2 }),
        deliverable('late', 'p', { size: 1, dependsOn: [{ deliverableId: 'key' }] }),
      ],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
      rules: { assignment },
    });

  it('fifo takes the longest waiting (deliverable order on ties)', () => {
    expect(simulate(build('fifo')).itemFinishDays).toEqual({ big: 3, small: 4, key: 6, late: 7 });
  });

  it('smallest-first takes the least remaining effort', () => {
    expect(simulate(build('smallest-first')).itemFinishDays).toEqual({ small: 1, key: 3, late: 4, big: 7 });
  });

  it('most-blocking-first takes the item others depend on', () => {
    expect(simulate(build('most-blocking-first')).itemFinishDays).toEqual({ key: 2, big: 5, small: 6, late: 7 });
  });

  it('gives work to the person who has been free longest', () => {
    const s = scenarioOf({
      processes: [oneStage({ effort: fixed(1) })],
      deliverables: [deliverable('a', 'p', { size: 3 }), deliverable('b', 'p'), deliverable('c', 'p')],
      people: [person('d1', 'dev', 'root', { variability: 0 }), person('d2', 'dev', 'root', { variability: 0 })],
    });
    const run = simulate(s);
    // a -> d1 (array order), b -> d2, c -> d2 when it frees at day 1
    expect(run.segments.filter((x) => x.state === 'active').map((x) => [x.itemId, x.personId])).toEqual([
      ['a', 'd1'],
      ['b', 'd2'],
      ['c', 'd2'],
    ]);
  });
});

describe('invariants over many seeds', () => {
  it.each(['product', 'functional', 'matrix'] as const)('segments are contiguous and never overlap (%s)', (shape) => {
    for (const wip of [1, 2]) {
      const s = mixedScenario(shape);
      s.rules.wipPerPerson = wip;
      for (const seed of seeds(50)) {
        const run = simulate(s, seed);
        for (let i = 1; i < run.segments.length; i++) {
          expect(run.segments[i]!.from).toBeGreaterThanOrEqual(run.segments[i - 1]!.from);
        }
        for (const d of s.project.deliverables) {
          const segs = segsOf(run, d.id);
          expect(segs.length).toBeGreaterThan(0);
          expect(segs[0]!.from).toBe(0);
          expect(segs[segs.length - 1]!.to).toBe(run.itemFinishDays[d.id]);
          segs.forEach((seg, i) => {
            expect(seg.to).toBeGreaterThan(seg.from);
            expect(seg.pass).toBeGreaterThanOrEqual(1);
            if (i > 0) expect(seg.from).toBe(segs[i - 1]!.to);
            expect(seg.personId !== undefined).toBe(seg.state === 'active');
          });
        }
        // nobody holds more than wipPerPerson items, and only stages matching their skill
        for (const p of s.org.people) {
          const mine = run.segments.filter((x) => x.personId === p.id);
          for (const a of mine) {
            const overlapping = mine.filter((b) => b.from < a.to && a.from < b.to).length;
            expect(overlapping).toBeLessThanOrEqual(wip);
            const proc = s.processes.find((pr) => pr.stages.some((st) => st.id === a.stageId))!;
            expect(proc.stages.find((st) => st.id === a.stageId)!.skill).toBe(p.skill);
          }
          const u = run.utilization[p.id]!;
          expect(u).toBeGreaterThanOrEqual(0);
          expect(u).toBeLessThanOrEqual(1 + 1e-9);
          expect(run.committed![p.id]!).toBeGreaterThanOrEqual(u - 1e-9);
          expect(run.committed![p.id]!).toBeLessThanOrEqual(1 + 1e-9);
          expect(run.peakLoad![p.id]!).toBeGreaterThanOrEqual(0);
        }
        for (const p of s.org.people) {
          // time holding an item = union of the person's active segments and the hand-offs before them
          const held: [number, number][] = [];
          for (const d of s.project.deliverables) {
            const segs = segsOf(run, d.id);
            segs.forEach((seg, i) => {
              if (seg.personId !== p.id) return;
              const before = segs[i - 1];
              held.push([before && before.state === 'handoff' ? before.from : seg.from, seg.to]);
            });
          }
          held.sort((a, b) => a[0] - b[0]);
          let total = 0;
          let end = 0;
          for (const [from, to] of held) {
            if (to > end) {
              total += to - Math.max(from, end);
              end = to;
            }
          }
          expect(run.committed![p.id]! * run.finishDay).toBeCloseTo(total, 6);
        }
        expect(run.peakUtilization).toBe(Math.max(...Object.values(run.peakLoad!)));
        expect(run.finishDay).toBe(Math.max(...Object.values(run.itemFinishDays)));
        expect(run.cost).toBeCloseTo(run.laborCost + run.materialCost, 6);
        // waits by stage equal the queued/blocked/handoff time in the segments
        const waits: Record<string, number> = {};
        for (const seg of run.segments) {
          if (seg.state === 'active' || seg.state === 'waiting') continue;
          const proc = s.processes.find((pr) => pr.stages.some((st) => st.id === seg.stageId))!;
          const key = `${proc.id}/${seg.stageId}`;
          waits[key] = (waits[key] ?? 0) + seg.to - seg.from;
        }
        for (const key of Object.keys(run.waitDaysByStage)) {
          expect(run.waitDaysByStage[key]).toBeCloseTo(waits[key] ?? 0, 6);
        }
        // every item-day is in exactly one cause
        const byCause = { queued: 0, blocked: 0, handoff: 0, active: 0, waiting: 0 };
        for (const seg of run.segments) byCause[seg.state] += seg.to - seg.from;
        const c = run.causeDays!;
        expect(c.queued).toBeCloseTo(byCause.queued, 6);
        expect(c.blocked).toBeCloseTo(byCause.blocked, 6);
        expect(c.handoff).toBeCloseTo(byCause.handoff, 6);
        expect(c.active).toBeCloseTo(byCause.active, 6);
        expect(c.approval + c.leadTime).toBeCloseTo(byCause.waiting, 6);
        // the bring-up stage has wipLimit 1
        const bringup = run.segments.filter((x) => x.stageId === 'bringup' && (x.state === 'active' || x.state === 'handoff'));
        for (const a of bringup) {
          expect(bringup.filter((b) => b.itemId !== a.itemId && b.from < a.to && a.from < b.to)).toHaveLength(0);
        }
      }
    }
  });
});

describe('milestones', () => {
  const s = exactScenario();
  s.project.milestones = [
    { id: 'a-fab', name: '', conditions: [{ deliverableId: 'A', stageId: 'fab' }] },
    { id: 'both-fab', name: '', conditions: [{ deliverableId: 'A', stageId: 'fab' }, { deliverableId: 'B', stageId: 'fab' }] },
    { id: 'mixed', name: '', conditions: [{ deliverableId: 'A' }, { deliverableId: 'B', stageId: 'design' }] },
    { id: 'done', name: '', conditions: [{ deliverableId: 'A' }, { deliverableId: 'B' }] },
    { id: 'unknown-item', name: '', conditions: [{ deliverableId: 'nope' }] },
    { id: 'unknown-stage', name: '', conditions: [{ deliverableId: 'A', stageId: 'nope' }] },
    { id: 'empty', name: '', conditions: [] },
  ];
  const run = simulate(s);

  it('is reached when every condition first holds; unreachable ones are absent', () => {
    expect(run.milestoneDays).toEqual({ 'a-fab': 13, 'both-fab': 19, mixed: 15, done: 23, empty: 0 });
  });

  it('a stage that cannot send the item back counts from its first completion, not a rework pass', () => {
    const r = scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [
            stage('build', 'work', { skill: 'dev', effort: fixed(2), defectProb: 1 }),
            stage('test', 'test', { skill: 'dev', effort: fixed(1), catchProb: 1, reworkTo: 'build' }),
          ],
        },
      ],
      deliverables: [deliverable('a', 'p')],
      people: [person('dev', 'dev', 'root', { variability: 0 })],
      milestones: [{ id: 'built', name: '', conditions: [{ deliverableId: 'a', stageId: 'build' }] }],
    });
    const out = simulate(r);
    expect(out.reworkLoops).toBe(50);
    expect(out.milestoneDays['built']).toBe(2);
  });

  it('a failed test does not reach the milestone; the first pass that succeeds does', () => {
    // build puts one defect on the item; test catches it and sends it back to fix, which adds none
    const r = scenarioOf({
      processes: [
        {
          id: 'p',
          name: 'P',
          kind: 'digital',
          stages: [
            stage('build', 'work', { skill: 'dev', effort: fixed(2), defectProb: 1 }),
            stage('fix', 'work', { skill: 'dev', effort: fixed(1), reworkEffortFactor: 1 }),
            stage('test', 'test', { skill: 'dev', effort: fixed(1), catchProb: 1, reworkTo: 'fix', reworkEffortFactor: 1 }),
          ],
        },
        { id: 'q', name: 'Q', kind: 'digital', stages: [stage('use', 'work', { skill: 'ops', effort: fixed(1) })] },
      ],
      deliverables: [
        deliverable('a', 'p'),
        deliverable('b', 'q', { dependsOn: [{ deliverableId: 'a', upstreamStageId: 'test' }] }),
      ],
      people: [person('dev', 'dev', 'root', { variability: 0 }), person('ops', 'ops', 'root', { variability: 0 })],
      milestones: [
        { id: 'tested', name: '', conditions: [{ deliverableId: 'a', stageId: 'test' }] },
        { id: 'fixed', name: '', conditions: [{ deliverableId: 'a', stageId: 'fix' }] },
      ],
    });
    const out = simulate(r);
    expect(out.reworkLoops).toBe(1);
    // test first completes (and fails) on day 4, passes on day 6
    expect(out.milestoneDays['tested']).toBe(6);
    expect(out.milestoneDays['fixed']).toBe(3);
    expect(out.finishDay).toBe(6);
    // the dependency is released by the first completion, as documented
    expect(segsOf(out, 'b').find((x) => x.state === 'active')!.from).toBe(4);
  });

  it('snapshot lists milestones reached at or before t', () => {
    expect(snapshotAt(s, run, 12.9).milestonesReached).toEqual(['empty']);
    expect(snapshotAt(s, run, 13).milestonesReached).toEqual(['a-fab', 'empty']);
    expect(snapshotAt(s, run, 100).milestonesReached).toEqual(['a-fab', 'both-fab', 'mixed', 'done', 'empty']);
  });
});

describe('snapshotAt', () => {
  const s = exactScenario();
  const run = simulate(s);

  it('reports each item and person at several times', () => {
    expect(snapshotAt(s, run, 1)).toEqual({
      t: 1,
      items: {
        A: { stageId: 'design', state: 'active', rework: false, personId: 'dev' },
        B: { stageId: 'design', state: 'queued', rework: false },
      },
      people: { dev: ['A'], qa: [] },
      milestonesReached: [],
    });
    const at5 = snapshotAt(s, run, 5);
    expect(at5.items['A']).toEqual({ stageId: 'fab', state: 'waiting', rework: false });
    expect(at5.items['B']).toEqual({ stageId: 'design', state: 'active', rework: false, personId: 'dev' });
    expect(at5.people).toEqual({ dev: ['B'], qa: [] });
    const at14 = snapshotAt(s, run, 14);
    expect(at14.items['A']).toEqual({ stageId: 'test', state: 'active', rework: false, personId: 'qa' });
    expect(at14.people).toEqual({ dev: [], qa: ['A'] });
  });

  it('uses from <= t < to at boundaries', () => {
    expect(snapshotAt(s, run, 0).items['A']!.state).toBe('active');
    expect(snapshotAt(s, run, 3).items['A']!.stageId).toBe('fab');
    expect(snapshotAt(s, run, 3).items['B']!.state).toBe('active');
  });

  it('is done after the finish and not-started before day 0', () => {
    expect(snapshotAt(s, run, 15).items['A']).toEqual({ stageId: null, state: 'done', rework: false });
    expect(snapshotAt(s, run, 15).items['B']!.state).toBe('waiting');
    const end = snapshotAt(s, run, 23);
    expect(end.items['B']).toEqual({ stageId: null, state: 'done', rework: false });
    expect(end.people).toEqual({ dev: [], qa: [] });
    expect(snapshotAt(s, run, -1).items['A']).toEqual({ stageId: 'design', state: 'not-started', rework: false });
  });

  it('agrees with the segments at random times of a noisy run', () => {
    const noisy = mixedScenario('matrix');
    const r = simulate(noisy, 5);
    for (let k = 0; k <= 40; k++) {
      const t = (r.finishDay * k) / 40;
      const snap = snapshotAt(noisy, r, t);
      for (const d of noisy.project.deliverables) {
        const seg = r.segments.find((x) => x.itemId === d.id && x.from <= t && t < x.to);
        const item = snap.items[d.id]!;
        if (seg) {
          expect(item.stageId).toBe(seg.stageId);
          expect(item.state).toBe(seg.state);
          expect(item.rework).toBe(seg.pass > 1);
        } else {
          expect(item.state).toBe('done');
        }
      }
      for (const p of noisy.org.people) {
        const working = r.segments.filter((x) => x.personId === p.id && x.from <= t && t < x.to).map((x) => x.itemId);
        expect([...snap.people[p.id]!].sort()).toEqual(working.sort());
      }
    }
  });
});

describe('toSummary', () => {
  it('drops segments and itemFinishDays only', () => {
    const run = simulate(mixedScenario());
    const { segments: _segments, itemFinishDays: _finish, ...rest } = run;
    expect(toSummary(run)).toEqual(rest);
    expect(toSummary(run)).not.toHaveProperty('segments');
  });
});
