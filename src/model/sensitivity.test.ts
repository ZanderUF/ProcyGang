import { describe, expect, it } from 'vitest';
import { runBatch } from '../engine/batch';
import { listInputs, setInput } from './inputs';
import { sampleScenario } from './sample';
import {
  INPUT_GROUP_LABELS,
  rollupByEntity,
  rollupByGroup,
  runSensitivity,
  sensitivitySteps,
  sensitivityRanks,
} from './sensitivity';
import type { SensitivityProgress, SensitivityResult } from './sensitivity';

const SMALL = { runs: 40, screenRuns: 10, refineTop: 6, noiseBlocks: 2 };
const scenario = sampleScenario();
const before = JSON.stringify(scenario);
const small = runSensitivity(scenario, SMALL);
const byPath = (r: SensitivityResult, path: string) => {
  const found = r.inputs.find((i) => i.def.path === path);
  if (!found) throw new Error(`no result for ${path}`);
  return found;
};

describe('runSensitivity', () => {
  it('leaves the scenario alone and gives the same answer every time', () => {
    expect(JSON.stringify(scenario)).toBe(before);
    expect(runSensitivity(scenario, SMALL)).toEqual(small);
  });

  it('scores the baseline as a batch of the same runs does', () => {
    expect(small.baseScore).toBeCloseTo(runBatch(scenario, SMALL.runs).score.total, 9);
    expect(small.runs).toBe(40);
    expect(small.screenRuns).toBe(10);
    expect(small.baseSeed).toBe(scenario.seed);
    expect(small.percentile).toBe(scenario.scorecard.percentile);
  });

  it('tries every rankable input that can be nudged and names the rest', () => {
    const rankable = listInputs(scenario).filter((d) => d.rankable);
    expect(small.inputs.length + small.skipped.length).toBe(rankable.length);
    expect(small.inputs.length).toBeGreaterThan(100);
    expect(small.skipped.every((s) => s.reason === 'not a number')).toBe(true);
    expect(small.skipped.some((s) => s.def.kind === 'choice')).toBe(true);
    expect(small.inputs.every((i) => i.def.rankable)).toBe(true);
  });

  it('sorts by swing, largest first, and derives the swing from the two scores', () => {
    for (let i = 1; i < small.inputs.length; i++) {
      expect(small.inputs[i - 1]!.swing).toBeGreaterThanOrEqual(small.inputs[i]!.swing);
    }
    for (const i of small.inputs) {
      expect(i.swing).toBeCloseTo(Math.abs(i.scoreHigh - i.scoreLow), 9);
      expect(i.scoreLow).toBeCloseTo(small.baseScore + i.deltaLow, 9);
      expect(i.scoreHigh).toBeCloseTo(small.baseScore + i.deltaHigh, 9);
      expect(Number.isFinite(i.swing)).toBe(true);
    }
  });

  it('runs the inputs that moved the score most in full and the rest only on the screen', () => {
    const sim = small.inputs.filter((i) => i.def.affectsSimulation);
    expect(sim.filter((i) => i.n === 40)).toHaveLength(6);
    expect(sim.filter((i) => i.n === 10)).toHaveLength(sim.length - 6);
    const scoring = small.inputs.filter((i) => !i.def.affectsSimulation);
    expect(scoring.length).toBeGreaterThan(0);
    expect(scoring.every((i) => i.n === 40)).toBe(true);
  });

  it('gives a refined input the score a batch of the nudged scenario gets on the same seeds', () => {
    const refined = small.inputs.filter((i) => i.def.affectsSimulation && i.n === 40);
    for (const input of refined.slice(0, 3)) {
      const low = setInput(scenario, input.def.path, input.low, { recordSource: false });
      const high = setInput(scenario, input.def.path, input.high, { recordSource: false });
      expect(input.scoreLow).toBeCloseTo(runBatch(low, 40, { baseSeed: scenario.seed }).score.total, 9);
      expect(input.scoreHigh).toBeCloseTo(runBatch(high, 40, { baseSeed: scenario.seed }).score.total, 9);
    }
  });

  it('re-scores scorecard inputs from the baseline runs without simulating', () => {
    const path = 'scorecard.objectives.obj-prototype.worst';
    const input = byPath(small, path);
    expect(input.def.affectsSimulation).toBe(false);
    const base = runBatch(scenario, 40);
    const rescored = (value: unknown) =>
      runBatch(setInput(scenario, path, value, { recordSource: false }), 40).score.total;
    expect(input.scoreLow).toBeCloseTo(rescored(input.low), 9);
    expect(input.scoreHigh).toBeCloseTo(rescored(input.high), 9);
    // A worse "worst" is easier to stay under: raising it helps.
    expect(input.direction).toBe('helps');
    // The runs are the same, so no metric moves.
    expect(input.topMetric).toBeNull();
    for (const m of input.metrics) {
      expect(m.low).toBe(m.base);
      expect(m.high).toBe(m.base);
    }
    expect(base.score.total).toBeCloseTo(small.baseScore, 9);

    // Simulated runs: baseline, noise blocks, the screen and the refinement only.
    const sides = small.inputs
      .filter((i) => i.def.affectsSimulation)
      .reduce((n, i) => n + (i.low === i.value ? 0 : 1) + (i.high === i.value ? 0 : 1), 0);
    expect(small.simulated).toBeLessThanOrEqual(40 * 3 + sides * 10 + 6 * 2 * 30);
    expect(small.simulated).toBeGreaterThan(40 * 3 + sides * 10);
  });

  it('marks swings at or under the noise floor as not clear', () => {
    expect(small.noiseFloor).toBeGreaterThan(0);
    expect(small.screenNoiseFloor).toBeGreaterThan(0);
    for (const i of small.inputs) {
      const floor = i.n === 40 ? small.noiseFloor : small.screenNoiseFloor;
      expect(i.clear).toBe(i.swing > floor + 1e-9);
    }
    const none = runSensitivity(scenario, { ...SMALL, noiseBlocks: 0, refineTop: 0 });
    expect(none.noiseFloor).toBe(0);
    expect(none.inputs.every((i) => i.clear === i.swing > 1e-9)).toBe(true);
  });

  it('makes one pass when the screen is as large as the full batch', () => {
    const one = runSensitivity(scenario, { runs: 12, screenRuns: 12, noiseBlocks: 1 });
    expect(one.inputs.every((i) => i.n === 12)).toBe(true);
    expect(one.screenNoiseFloor).toBe(one.noiseFloor);
  });

  it('finds that more design effort hurts and more of a busy person helps', () => {
    const full = runSensitivity(scenario, { runs: 120, screenRuns: 30, refineTop: 20, noiseBlocks: 2 });
    const effort = full.inputs.find((i) => i.def.field === 'effort' && i.def.entityLabel.includes('Schematic'));
    expect(effort?.direction).toBe('hurts');
    expect(effort?.topMetric).not.toBeNull();
    expect(effort!.topMetric!.meanHigh).toBeGreaterThan(effort!.topMetric!.meanLow);
    const allocation = byPath(full, 'org.people.p-electrical-2.allocation');
    expect(allocation.direction).toBe('helps');
    expect(allocation.clear).toBe(true);
    // A longer hand-off never makes the project finish sooner on average.
    const handoff = byPath(full, 'org.effects.handoffDelayDays');
    const finish = handoff.metrics.find((m) => m.metric === 'finishDay')!;
    expect(finish.meanHigh).toBeGreaterThanOrEqual(finish.meanLow);
  });
});

describe('sensitivitySteps', () => {
  it('reports progress that only grows and ends complete', () => {
    const steps = sensitivitySteps(scenario, SMALL);
    const seen: SensitivityProgress[] = [];
    let result: SensitivityResult | undefined;
    for (;;) {
      const step = steps.next();
      if (step.done) {
        result = step.value;
        break;
      }
      seen.push(step.value);
    }
    expect(result).toEqual(small);
    expect(seen.length).toBeGreaterThan(50);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!.done).toBeGreaterThanOrEqual(seen[i - 1]!.done);
    for (const p of seen) expect(p.done).toBeLessThanOrEqual(p.total);
    expect(seen.map((p) => p.phase).filter((p, i, all) => p !== all[i - 1])).toEqual([
      'baseline',
      'noise',
      'screen',
      'refine',
    ]);
    const last = seen[seen.length - 1]!;
    expect(last.done).toBe(last.total);
    expect(last.done).toBe(small.simulated);
  });

  it('can be dropped part-way', () => {
    const steps = sensitivitySteps(scenario, SMALL);
    for (let i = 0; i < 5; i++) expect(steps.next().done).toBe(false);
    expect(steps.return(undefined as never).done).toBe(true);
  });
});

describe('rollups and ranks', () => {
  it('rolls inputs up by item and by group', () => {
    const items = rollupByEntity(small);
    const groups = rollupByGroup(small);
    const total = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);
    expect(total(items)).toBe(small.inputs.length);
    expect(total(groups)).toBe(small.inputs.length);
    expect(groups.map((g) => g.label)).toContain(INPUT_GROUP_LABELS.person);
    for (const rows of [items, groups]) {
      for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.swing).toBeGreaterThanOrEqual(rows[i]!.swing);
      for (const row of rows) {
        const clear = row.inputs.filter((i) => i.clear);
        expect(row.clearCount).toBe(clear.length);
        expect(row.swing).toBeCloseTo(row.loss + row.gain, 9);
        expect(row.top === null).toBe(clear.length === 0);
        if (row.top) expect(row.top.swing).toBe(Math.max(...clear.map((i) => i.swing)));
      }
    }
    const person = items.find((r) => r.key === 'org.people.p-electrical-1');
    expect(person?.label).toBe('Electrical 1');
    expect(person?.sub).toBe('People');
  });

  it('ranks the clear inputs from 1', () => {
    const ranks = sensitivityRanks(small);
    const clear = small.inputs.filter((i) => i.clear);
    expect(ranks.size).toBe(clear.length);
    expect(ranks.get(clear[0]!.def.path)).toEqual({ rank: 1, swing: clear[0]!.swing });
    expect(ranks.get(clear[clear.length - 1]!.def.path)?.rank).toBe(clear.length);
  });
});
