import { describe, expect, it } from 'vitest';
import { aggregateBatch, histogram, metricStats, percentile, runBatch } from './batch';
import { metricValue, scoreSummary, scoreValues } from './score';
import { simulate, toSummary } from './simulate';
import { exactScenario, largeScenario, mixedScenario } from './testFixtures';
import type { RunSummary, Scorecard } from './types';

const summary = (extra: Partial<RunSummary>): RunSummary => ({
  seed: 0,
  finishDay: 10,
  cost: 100,
  laborCost: 80,
  materialCost: 20,
  escapedDefects: 1,
  reworkLoops: 0,
  handoffs: 0,
  milestoneDays: { m1: 7 },
  utilization: { a: 0.5 },
  peakUtilization: 0.5,
  waitDaysByStage: {},
  ...extra,
});

describe('scoring', () => {
  it('metricValue reads each metric; an unreached milestone is Infinity', () => {
    const s = summary({});
    expect(metricValue(s, 'finishDay')).toBe(10);
    expect(metricValue(s, 'cost')).toBe(100);
    expect(metricValue(s, 'escapedDefects')).toBe(1);
    expect(metricValue(s, 'peakUtilization')).toBe(0.5);
    expect(metricValue(s, 'milestone:m1')).toBe(7);
    expect(metricValue(s, 'milestone:never')).toBe(Infinity);
  });

  const card = (objectives: Scorecard['objectives']): Scorecard => ({ percentile: 80, objectives });
  const obj = (target: number, worst: number, weight = 1, metric: Scorecard['objectives'][number]['metric'] = 'finishDay') => ({
    id: `o${target}-${worst}-${metric}`,
    label: 'x',
    metric,
    target,
    worst,
    weight,
  });

  it('is 100 at target, 0 at worst and linear between', () => {
    const score = (v: number): number => scoreValues(card([obj(10, 20)]), () => v).total;
    expect(score(5)).toBe(100);
    expect(score(10)).toBe(100);
    expect(score(12.5)).toBe(75);
    expect(score(15)).toBe(50);
    expect(score(20)).toBe(0);
    expect(score(99)).toBe(0);
    expect(score(Infinity)).toBe(0);
    expect(score(NaN)).toBe(0);
  });

  it('treats worst <= target as a step', () => {
    const score = (v: number): number => scoreValues(card([obj(10, 10)]), () => v).total;
    expect(score(10)).toBe(100);
    expect(score(10.01)).toBe(0);
    expect(scoreValues(card([obj(10, 5)]), () => 7).total).toBe(100);
    expect(scoreValues(card([obj(10, 5)]), () => 11).total).toBe(0);
  });

  it('total is the weighted mean; zero total weight gives 0', () => {
    const c = card([obj(10, 20, 3), obj(0, 200, 1, 'cost')]);
    const result = scoreSummary(c, summary({ finishDay: 15, cost: 100 }));
    expect(result.objectives.map((o) => o.score)).toEqual([50, 50]);
    expect(result.objectives[0]).toMatchObject({ value: 15, weight: 3, metric: 'finishDay' });
    const r2 = scoreSummary(c, summary({ finishDay: 10, cost: 200 }));
    expect(r2.total).toBe((3 * 100 + 1 * 0) / 4);
    expect(scoreSummary(card([obj(10, 20, 0)]), summary({})).total).toBe(0);
    expect(scoreSummary(card([]), summary({})).total).toBe(0);
  });

  it('an unreached milestone scores 0', () => {
    const c = card([obj(10, 20, 1, 'milestone:never')]);
    expect(scoreSummary(c, summary({})).total).toBe(0);
  });
});

describe('percentiles and histograms', () => {
  it('interpolates linearly', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4], 100)).toBe(4);
    expect(percentile([10, 20, 30, 40, 50], 80)).toBeCloseTo(42, 12);
    expect(percentile([10, 20, 30, 40, 50], 90)).toBeCloseTo(46, 12);
    expect(percentile([7], 80)).toBe(7);
    expect(percentile([], 50)).toBe(Infinity);
  });

  it('metricStats ignores non-finite values and sorts its input', () => {
    const st = metricStats([5, 1, Infinity, 3, 2, 4]);
    expect(st).toMatchObject({ mean: 3, min: 1, max: 5, p50: 3 });
    expect(st.p10).toBeCloseTo(1.4, 12);
    expect(st.p80).toBeCloseTo(4.2, 12);
    expect(st.p90).toBeCloseTo(4.6, 12);
    expect(metricStats([Infinity]).p50).toBe(Infinity);
    expect(metricStats([]).histogram).toEqual([]);
  });

  it('builds 12-16 equal-width bins that hold every value', () => {
    const values = Array.from({ length: 500 }, (_, i) => 3 + ((i * 37) % 101) / 7).sort((a, b) => a - b);
    for (const integer of [false, true]) {
      const bins = histogram(values, integer);
      expect(bins.length).toBeGreaterThanOrEqual(12);
      expect(bins.length).toBeLessThanOrEqual(16);
      expect(bins.reduce((n, b) => n + b.count, 0)).toBe(500);
      expect(bins[0]!.from).toBeLessThanOrEqual(values[0]!);
      expect(bins[bins.length - 1]!.to).toBeGreaterThanOrEqual(values[499]!);
      const width = bins[0]!.to - bins[0]!.from;
      bins.forEach((b, i) => {
        expect(b.to - b.from).toBeCloseTo(width, 9);
        if (i > 0) expect(b.from).toBeCloseTo(bins[i - 1]!.to, 9);
      });
    }
  });

  it('aligns day bins to whole days when the range allows', () => {
    for (const [lo, hi] of [[10.3, 22.9], [3.2, 40.7], [100.5, 351.2], [0, 17]] as const) {
      const bins = histogram([lo, (lo + hi) / 2, hi], true);
      expect(bins.length).toBeGreaterThanOrEqual(12);
      expect(bins.length).toBeLessThanOrEqual(16);
      for (const b of bins) {
        expect(Number.isInteger(b.from)).toBe(true);
        expect(Number.isInteger(b.to)).toBe(true);
      }
      expect(bins.reduce((n, b) => n + b.count, 0)).toBe(3);
      expect(bins[bins.length - 1]!.to).toBeGreaterThanOrEqual(hi);
    }
    expect(histogram([1, 2.5, 4], true)).toHaveLength(12); // range too small for whole-day bins
  });

  it('uses a single bin when all values are equal', () => {
    expect(histogram([4, 4, 4], true)).toEqual([{ from: 4, to: 4, count: 3 }]);
  });
});

describe('runBatch', () => {
  const scenario = mixedScenario('matrix');

  it('runs seeds baseSeed + i and matches single runs exactly', () => {
    const batch = runBatch(scenario, 30, { baseSeed: 100 });
    expect(batch.n).toBe(30);
    expect(batch.baseSeed).toBe(100);
    expect(batch.summaries.map((s) => s.seed)).toEqual(Array.from({ length: 30 }, (_, i) => 100 + i));
    for (const i of [0, 7, 29]) expect(batch.summaries[i]).toEqual(toSummary(simulate(scenario, 100 + i)));
  });

  it('defaults baseSeed to scenario.seed and is reproducible', () => {
    const a = runBatch(scenario, 20);
    expect(a.baseSeed).toBe(scenario.seed);
    expect(runBatch(scenario, 20)).toEqual(a);
  });

  it('aggregates stats, probabilities, score and bottleneck', () => {
    const batch = runBatch(scenario, 120);
    expect(Object.keys(batch.stats).sort()).toEqual(
      ['cost', 'escapedDefects', 'finishDay', 'milestone:boards-back'].sort(),
    );
    const days = batch.summaries.map((s) => s.finishDay).sort((a, b) => a - b);
    const st = batch.stats['finishDay']!;
    expect(st.min).toBe(days[0]);
    expect(st.max).toBe(days[119]);
    expect(st.mean).toBeCloseTo(days.reduce((a, b) => a + b, 0) / 120, 9);
    expect(st.p50).toBeCloseTo((days[59]! + days[60]!) / 2, 9);
    expect(st.p80).toBe(percentile(days, 80));
    expect(st.p10).toBeLessThanOrEqual(st.p50);
    expect(st.p50).toBeLessThanOrEqual(st.p80);
    expect(st.p80).toBeLessThanOrEqual(st.p90);
    expect(st.histogram.reduce((n, b) => n + b.count, 0)).toBe(120);

    const share = (test: (s: RunSummary) => boolean): number => batch.summaries.filter(test).length / 120;
    expect(batch.probOnSchedule).toBe(share((s) => s.finishDay <= scenario.project.targetDay));
    expect(batch.probOnBudget).toBe(share((s) => s.cost <= scenario.project.budget));
    expect(batch.probOnTarget).toEqual({
      time: share((s) => s.finishDay <= 40),
      cost: share((s) => s.cost <= 30000),
      quality: share((s) => s.escapedDefects <= 0),
      boards: share((s) => (s.milestoneDays['boards-back'] ?? Infinity) <= 25),
    });

    expect(batch.score).toEqual(scoreValues(scenario.scorecard, (key) => batch.stats[key]!.p80));
    expect(batch.score.total).toBeGreaterThanOrEqual(0);
    expect(batch.score.total).toBeLessThanOrEqual(100);
    const p50card = { ...scenario, scorecard: { ...scenario.scorecard, percentile: 50 as const } };
    expect(aggregateBatch(p50card, batch.summaries, 7).score.objectives[0]!.value).toBe(st.p50);

    for (const p of scenario.org.people) {
      const m = batch.summaries.reduce((a, s) => a + s.utilization[p.id]!, 0) / 120;
      expect(batch.meanUtilization[p.id]).toBeCloseTo(m, 9);
    }
    const waits = batch.meanWaitDaysByStage;
    const top = Object.keys(waits).sort((a, b) => waits[b]! - waits[a]!)[0]!;
    expect(batch.bottleneck).toBe(top);
    expect(waits[top]).toBeGreaterThan(0);
    expect(waits[top]).toBeCloseTo(batch.summaries.reduce((a, s) => a + s.waitDaysByStage[top]!, 0) / 120, 9);
  });

  it('has no bottleneck when nothing waits, and handles identical runs', () => {
    const s = exactScenario();
    s.project.deliverables.pop();
    const batch = runBatch(s, 10);
    expect(batch.bottleneck).toBeNull();
    expect(batch.stats['finishDay']!.histogram).toEqual([{ from: 15, to: 15, count: 10 }]);
    expect(batch.probOnSchedule).toBe(1);
  });

  it('reports progress at least every 25 runs and at the end', () => {
    const calls: [number, number][] = [];
    runBatch(scenario, 60, { onProgress: (done, total) => calls.push([done, total]) });
    expect(calls).toEqual([[25, 60], [50, 60], [60, 60]]);
  });

  it('can be cancelled and aggregates the completed runs', () => {
    let checks = 0;
    const batch = runBatch(scenario, 500, { shouldCancel: () => ++checks > 13 });
    expect(batch.n).toBe(13);
    expect(batch.summaries).toHaveLength(13);
    expect(batch.stats['finishDay']!.histogram.reduce((n, b) => n + b.count, 0)).toBe(13);
    const none = runBatch(scenario, 500, { shouldCancel: () => true });
    expect(none.n).toBe(0);
    expect(none.score.total).toBe(0);
    expect(none.probOnSchedule).toBe(0);
    expect(none.bottleneck).toBeNull();
  });
});

describe('performance', () => {
  // Uses performance.now(), which exists in browsers, workers and Node; the engine itself never reads a clock.
  it('runs 1,000 runs of a 12-deliverable scenario in well under 5 seconds', () => {
    const s = largeScenario(12, 7);
    const t0 = performance.now();
    const batch = runBatch(s, 1000);
    const ms = performance.now() - t0;
    console.log(`[perf] 12 deliverables / 7 people: 1000 runs in ${ms.toFixed(0)} ms (${(ms / 1000).toFixed(3)} ms per run)`);
    expect(batch.n).toBe(1000);
    expect(ms).toBeLessThan(2500);
  });

  it('times 200 runs of a 100-deliverable / 20-person scenario', () => {
    const s = largeScenario(100, 20);
    const one = simulate(s);
    const t0 = performance.now();
    const batch = runBatch(s, 200);
    const ms = performance.now() - t0;
    console.log(
      `[perf] 100 deliverables / 20 people: 200 runs in ${ms.toFixed(0)} ms (${(ms / 200).toFixed(2)} ms per run); ` +
        `one run has ${one.segments.length} segments, finish day ${one.finishDay.toFixed(0)}`,
    );
    expect(batch.n).toBe(200);
    expect(ms).toBeLessThan(10000);
  });

  it('times 20 runs of a 500-deliverable / 50-person scenario (NFR-4 size)', () => {
    const s = largeScenario(500, 50);
    const t0 = performance.now();
    const batch = runBatch(s, 20);
    const ms = performance.now() - t0;
    console.log(`[perf] 500 deliverables / 50 people: 20 runs in ${ms.toFixed(0)} ms (${(ms / 20).toFixed(1)} ms per run)`);
    expect(batch.n).toBe(20);
    expect(ms).toBeLessThan(20000);
  });
});
