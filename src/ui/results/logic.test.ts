import { describe, expect, it } from 'vitest';
import { runBatch } from '../../engine';
import type { MetricStats, RunSummary, Scenario } from '../../engine/types';
import { applyOrgPreset, sampleScenario } from '../../model';
import { runChunked } from './batchCore';
import {
  allMetricStats,
  batchCsv,
  batchJsonSummary,
  buildChart,
  buildOverlay,
  countUnreached,
  defaultMetric,
  loadBySkill,
  metricOptions,
  nearestRun,
  primaryMetric,
  scenarioFingerprint,
  shareAtOrUnder,
  shareOnScheduleAndBudget,
  stepPath,
  targetFor,
  topWaits,
  worstRun,
} from './logic';

function run(seed: number, finishDay: number, extra: Partial<RunSummary> = {}): RunSummary {
  return {
    seed,
    finishDay,
    cost: 1000 * seed,
    laborCost: 0,
    materialCost: 0,
    escapedDefects: 0,
    reworkLoops: 0,
    handoffs: 0,
    milestoneDays: {},
    utilization: {},
    peakUtilization: 0,
    waitDaysByStage: {},
    ...extra,
  };
}

describe('scenarioFingerprint', () => {
  const base = sampleScenario();

  it('is the same for equal content and for a fresh copy', () => {
    expect(scenarioFingerprint(base)).toBe(scenarioFingerprint(sampleScenario()));
    expect(scenarioFingerprint(base)).toBe(scenarioFingerprint(structuredClone(base)));
  });

  it('ignores the scenario name, id and origin', () => {
    const renamed: Scenario = { ...base, id: 'other', name: 'Renamed', basedOn: base.id };
    expect(scenarioFingerprint(renamed)).toBe(scenarioFingerprint(base));
  });

  it('ignores display names inside the scenario and key order', () => {
    const edited = structuredClone(base);
    edited.project.name = 'Another project';
    const firstDeliverable = edited.project.deliverables[0];
    const firstPerson = edited.org.people[0];
    const firstGroup = edited.org.groups[0];
    if (!firstDeliverable || !firstPerson || !firstGroup) throw new Error('sample is empty');
    firstDeliverable.name = 'Renamed board';
    firstPerson.name = 'Someone else';
    firstGroup.leadTitle = 'Chief';
    edited.effects = Object.fromEntries(Object.entries(edited.effects).reverse()) as unknown as Scenario['effects'];
    expect(scenarioFingerprint(edited)).toBe(scenarioFingerprint(base));
  });

  it('changes when something that affects results changes', () => {
    const fp = scenarioFingerprint(base);
    expect(scenarioFingerprint({ ...base, seed: base.seed + 1 })).not.toBe(fp);
    expect(scenarioFingerprint({ ...base, effects: { ...base.effects, handoffDelayDays: 9 } })).not.toBe(fp);
    expect(scenarioFingerprint({ ...base, project: { ...base.project, targetDay: 1 } })).not.toBe(fp);
    expect(scenarioFingerprint(applyOrgPreset(base, 'product'))).not.toBe(fp);
    const faster = structuredClone(base);
    const p = faster.org.people[0];
    if (!p) throw new Error('sample is empty');
    p.level = 2;
    expect(scenarioFingerprint(faster)).not.toBe(fp);
    const rescored = structuredClone(base);
    rescored.scorecard.percentile = 50;
    expect(scenarioFingerprint(rescored)).not.toBe(fp);
  });
});

describe('nearestRun and worstRun', () => {
  const runs = [run(1, 40), run(2, 55), run(3, 47), run(4, 70), run(5, 47)];

  it('finds the run closest to a value', () => {
    expect(nearestRun(runs, 'finishDay', 54)?.seed).toBe(2);
    expect(nearestRun(runs, 'finishDay', 0)?.seed).toBe(1);
    expect(nearestRun(runs, 'finishDay', 1000)?.seed).toBe(4);
  });

  it('breaks ties towards the earlier run', () => {
    expect(nearestRun(runs, 'finishDay', 47)?.seed).toBe(3);
    expect(nearestRun(runs, 'finishDay', 51)?.seed).toBe(2);
  });

  it('uses the metric asked for', () => {
    expect(nearestRun(runs, 'cost', 3900)?.seed).toBe(4);
  });

  it('skips runs where a milestone was never reached', () => {
    const withMilestone = [
      run(1, 40, { milestoneDays: { m: 20 } }),
      run(2, 40),
      run(3, 40, { milestoneDays: { m: 30 } }),
    ];
    expect(nearestRun(withMilestone, 'milestone:m', 100)?.seed).toBe(3);
    expect(nearestRun(withMilestone, 'milestone:m', Infinity)).toBeNull();
    expect(nearestRun([run(1, 40)], 'milestone:m', 10)).toBeNull();
    expect(nearestRun([], 'finishDay', 10)).toBeNull();
  });

  it('finds the worst run, counting an unreached milestone as worst', () => {
    expect(worstRun(runs, 'finishDay')?.seed).toBe(4);
    expect(worstRun([run(1, 40, { milestoneDays: { m: 20 } }), run(2, 40), run(3, 40)], 'milestone:m')?.seed).toBe(2);
    expect(worstRun([], 'finishDay')).toBeNull();
  });
});

describe('shares', () => {
  const runs = [run(1, 40), run(2, 55), run(3, 47), run(4, 70)];
  it('counts runs at or under a target', () => {
    expect(shareAtOrUnder(runs, 'finishDay', 47)).toBe(0.5);
    expect(shareAtOrUnder(runs, 'milestone:none', 1e9)).toBe(0);
    expect(shareAtOrUnder([], 'finishDay', 47)).toBe(0);
    expect(countUnreached(runs, 'milestone:none')).toBe(4);
    expect(countUnreached(runs, 'finishDay')).toBe(0);
  });
  it('counts runs on schedule and on budget together', () => {
    const s = sampleScenario();
    const scenario: Scenario = { ...s, project: { ...s.project, targetDay: 50, budget: 2500 } };
    // on schedule: seeds 1, 3; on budget: seeds 1, 2
    expect(shareOnScheduleAndBudget(scenario, runs)).toBe(0.25);
  });
});

describe('metrics of a scenario', () => {
  const scenario = sampleScenario();
  it('lists every milestone and the four project metrics', () => {
    expect(metricOptions(scenario).map((o) => o.key)).toEqual([
      'milestone:design-freeze',
      'milestone:first-prototype',
      'milestone:release',
      'finishDay',
      'cost',
      'escapedDefects',
      'peakUtilization',
    ]);
  });
  it('picks default and primary metrics from the scorecard', () => {
    expect(defaultMetric(scenario)).toBe('milestone:first-prototype');
    expect(primaryMetric(scenario)).toBe('milestone:first-prototype');
    const bare: Scenario = { ...scenario, scorecard: { percentile: 80, objectives: [] } };
    expect(defaultMetric(bare)).toBe('finishDay');
    expect(primaryMetric(bare)).toBe('finishDay');
  });
  it('finds targets from objectives, then the project', () => {
    expect(targetFor(scenario, 'milestone:first-prototype')?.value).toBe(50);
    expect(targetFor(scenario, 'finishDay')?.source).toBe('objective');
    expect(targetFor(scenario, 'milestone:release')).toBeNull();
    const bare: Scenario = { ...scenario, scorecard: { percentile: 80, objectives: [] } };
    expect(targetFor(bare, 'finishDay')).toEqual({ value: 100, source: 'project' });
    expect(targetFor(bare, 'cost')).toEqual({ value: 180000, source: 'project' });
    expect(targetFor(bare, 'escapedDefects')).toBeNull();
  });
});

describe('with a real batch of the sample scenario', () => {
  const scenario = sampleScenario();
  const result = runBatch(scenario, 60);
  const stats = allMetricStats(scenario, result);

  it('has stats for every metric the picker offers', () => {
    for (const { key } of metricOptions(scenario)) {
      const s = stats[key];
      expect(s, key).toBeDefined();
      expect(Number.isFinite(s?.p50), key).toBe(true);
      expect(s?.histogram.reduce((sum, b) => sum + b.count, 0), key).toBe(60);
    }
    // Metrics the engine already computed are passed through untouched.
    expect(stats['finishDay']).toBe(result.stats['finishDay']);
  });

  it('agrees with the engine on the share on target', () => {
    for (const o of scenario.scorecard.objectives) {
      expect(shareAtOrUnder(result.summaries, o.metric, o.target)).toBe(result.probOnTarget[o.id]);
    }
  });

  it('lays out a histogram inside the axis, with bars that add up', () => {
    for (const { key } of metricOptions(scenario)) {
      const s = stats[key] as MetricStats;
      const target = targetFor(scenario, key);
      const values = result.summaries.map((r) => (key === 'escapedDefects' ? r.escapedDefects : NaN));
      const chart = buildChart(key, s, target ? target.value : null, values);
      expect(chart.bars.length, key).toBeGreaterThan(0);
      expect(chart.bars.reduce((sum, b) => sum + b.count, 0), key).toBe(60);
      expect(Math.max(...chart.bars.map((b) => b.height)), key).toBe(1);
      let previous = 0;
      for (const bar of chart.bars) {
        expect(bar.x0, key).toBeGreaterThanOrEqual(previous - 1e-9);
        expect(bar.x1, key).toBeGreaterThan(bar.x0);
        expect(bar.x1, key).toBeLessThanOrEqual(1 + 1e-9);
        expect(bar.onTarget === null, key).toBe(target === null);
        previous = bar.x1;
      }
      for (const m of chart.markers) {
        expect(m.x, key).toBeGreaterThanOrEqual(0);
        expect(m.x, key).toBeLessThanOrEqual(1);
      }
      expect(chart.markers.map((m) => m.label)).toEqual(['P50', 'P80', 'P90']);
    }
  });

  it('groups load by skill and ranks waits', () => {
    const groups = loadBySkill(scenario, result.meanUtilization);
    expect(groups.map((g) => g.skill)).toEqual(['electrical', 'mechanical', 'firmware', 'test', 'systems']);
    expect(groups.map((g) => g.people.length)).toEqual([3, 2, 3, 1, 1]);
    const electrical = groups[0];
    if (!electrical) throw new Error('no groups');
    const mean = electrical.people.reduce((sum, p) => sum + p.utilization, 0) / 3;
    expect(electrical.utilization).toBeCloseTo(mean, 12);

    const waits = topWaits(scenario, result.meanWaitDaysByStage);
    expect(waits.length).toBeLessThanOrEqual(5);
    expect(waits.length).toBeGreaterThan(0);
    expect(waits[0]?.key).toBe(result.bottleneck);
    for (let i = 1; i < waits.length; i++) {
      expect(waits[i - 1]?.days ?? 0).toBeGreaterThanOrEqual(waits[i]?.days ?? 0);
    }
    // Names are resolved, not ids.
    expect(waits[0]?.stageName).not.toBe(waits[0]?.key.split('/')[1]);
  });

  it('exports one CSV row per run and a JSON summary that parses', () => {
    const lines = batchCsv(result).split('\n');
    expect(lines.length).toBe(61);
    const header = (lines[0] ?? '').split(',');
    expect(header.slice(0, 3)).toEqual(['seed', 'finishDay', 'cost']);
    expect(header).toContain('milestone:first-prototype');
    expect(header).toContain('utilization:p-test-1');
    const firstRow = (lines[1] ?? '').split(',');
    expect(firstRow.length).toBe(header.length);
    expect(Number(firstRow[0])).toBe(result.summaries[0]?.seed);
    expect(Number(firstRow[1])).toBe(result.summaries[0]?.finishDay);

    const parsed = JSON.parse(batchJsonSummary(scenario, result, stats)) as {
      runs: number;
      scenario: { name: string };
      metrics: Record<string, { p80: number; histogram?: unknown }>;
      summaries?: unknown;
    };
    expect(parsed.runs).toBe(60);
    expect(parsed.scenario.name).toBe(scenario.name);
    expect(parsed.metrics['finishDay']?.p80).toBe(result.stats['finishDay']?.p80);
    expect(parsed.metrics['finishDay']?.histogram).toBeUndefined();
    expect(parsed.summaries).toBeUndefined();
  });

  it('gives the same summaries when run in chunks', async () => {
    const progress: number[] = [];
    const summaries = await runChunked(scenario, 60, scenario.seed, {
      budgetMs: 5,
      isCancelled: () => false,
      onProgress: (done) => progress.push(done),
    });
    expect(summaries).toEqual(result.summaries);
    expect(progress[progress.length - 1]).toBe(60);
  });

  it('stops when cancelled', async () => {
    let calls = 0;
    const summaries = await runChunked(scenario, 5000, scenario.seed, {
      budgetMs: 1,
      isCancelled: () => calls >= 2,
      onProgress: () => {
        calls++;
      },
    });
    expect(summaries).toBeNull();
    expect(calls).toBe(2);
  });
});

describe('buildChart edge cases', () => {
  const stats = (histogram: MetricStats['histogram'], min: number, max: number): MetricStats => ({
    mean: (min + max) / 2,
    min,
    max,
    p10: min,
    p50: (min + max) / 2,
    p80: max,
    p90: max,
    histogram,
  });

  it('marks bars at or under the target and places the target line', () => {
    const s = stats(
      [
        { from: 10, to: 20, count: 4 },
        { from: 20, to: 30, count: 8 },
        { from: 30, to: 40, count: 2 },
      ],
      10,
      40,
    );
    const chart = buildChart('finishDay', s, 20, []);
    expect(chart.bars.map((b) => b.onTarget)).toEqual([true, false, false]);
    expect(chart.bars.map((b) => b.height)).toEqual([0.5, 1, 0.25]);
    expect(chart.targetX).toBeCloseTo(1 / 3, 12);
    expect(chart.targetOff).toBeNull();
    expect(chart.markers[0]?.x).toBeCloseTo(0.5, 12);
    expect(chart.axisFrom).toBe(10);
    expect(chart.axisTo).toBe(40);
  });

  it('clamps a target beyond the axis and says which side', () => {
    const s = stats([{ from: 10, to: 20, count: 4 }], 10, 20);
    expect(buildChart('finishDay', s, 5, [])).toMatchObject({ targetX: 0, targetOff: 'below' });
    expect(buildChart('finishDay', s, 50, [])).toMatchObject({ targetX: 1, targetOff: 'above' });
    expect(buildChart('finishDay', s, null, [])).toMatchObject({ targetX: null, targetOff: null });
  });

  it('draws one centred bar when every run gave the same value', () => {
    const chart = buildChart('finishDay', stats([{ from: 23, to: 23, count: 9 }], 23, 23), 23, []);
    expect(chart.bars).toHaveLength(1);
    expect(chart.bars[0]).toMatchObject({ x0: 0.4, x1: 0.6, height: 1, onTarget: true });
    expect(chart.targetX).toBeCloseTo(0.5, 12);
    expect(chart.markers[0]?.x).toBeCloseTo(0.5, 12);
  });

  it('uses one bar per whole number for defect counts', () => {
    const values = [0, 0, 0, 1, 1, 3];
    const s = stats([{ from: 0, to: 3, count: 6 }], 0, 3);
    const chart = buildChart('escapedDefects', s, 1, values);
    expect(chart.discrete).toBe(true);
    expect(chart.bars.map((b) => b.count)).toEqual([3, 2, 0, 1]);
    expect(chart.bars.map((b) => b.onTarget)).toEqual([true, true, false, false]);
    expect(chart.bars.map((b) => b.rangeLabel)).toEqual(['0 defects', '1 defect', '2 defects', '3 defects']);
    expect(chart.targetX).toBe(0.5);
    expect(chart.axisTo).toBe(3);
  });

  it('is empty when no run has a value', () => {
    const none: MetricStats = {
      mean: Infinity,
      min: Infinity,
      max: Infinity,
      p10: Infinity,
      p50: Infinity,
      p80: Infinity,
      p90: Infinity,
      histogram: [],
    };
    expect(buildChart('milestone:x', none, 10, []).bars).toEqual([]);
  });
});

describe('buildOverlay', () => {
  it('bins several batches on one axis as shares of their runs', () => {
    const overlay = buildOverlay(
      'finishDay',
      [
        { id: 'a', values: [0, 0, 10, 10] },
        { id: 'b', values: [10, 20, 20, 20, Infinity] },
      ],
      2,
    );
    expect(overlay.from).toBe(0);
    expect(overlay.to).toBe(20);
    expect(overlay.series).toEqual([
      { id: 'a', shares: [0.5, 0.5] },
      { id: 'b', shares: [0, 0.8] },
    ]);
    expect(overlay.maxShare).toBe(0.8);
  });

  it('handles no data and a single value', () => {
    expect(buildOverlay('finishDay', [{ id: 'a', values: [Infinity] }]).series).toEqual([]);
    const one = buildOverlay('finishDay', [{ id: 'a', values: [5, 5] }], 4);
    expect(one.to).toBeGreaterThan(one.from);
    expect(one.series[0]?.shares.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('draws a step path that starts and ends on the baseline', () => {
    expect(stepPath([0.5, 1], 1, 100, 40)).toBe('M0 40 V20 H50 V0 H100 V40');
    expect(stepPath([], 1, 100, 40)).toBe('');
  });
});
