import { describe, expect, it } from 'vitest';
import { runBatch } from '../../engine';
import type { MetricStats, RunSummary, Scenario } from '../../engine';
import { applyOrgPreset, sampleScenario } from '../../model';
import { approvalSummary } from '../org/orgStats';
import { runChunked } from './batchCore';
import {
  allMetricStats,
  batchBaseSeed,
  batchCsv,
  batchJsonSummary,
  buildChart,
  buildOverlay,
  causeProfile,
  countUnreached,
  defaultMetric,
  differenceRows,
  formatDifference,
  formatDifferenceDelta,
  loadBySkill,
  mainDifferences,
  meanThroughput,
  metricOptions,
  nearestRun,
  openRunBlocker,
  onTargetShare,
  primaryMetric,
  runValue,
  scenarioFingerprint,
  scoringFingerprint,
  shareAtOrUnder,
  shareOnScheduleAndBudget,
  simulationFingerprint,
  stepPath,
  targetFor,
  topWaits,
  unreachedFromStats,
  valuesFromHistogram,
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

  it('separates what changes the runs from what only changes the scoring', () => {
    const sim = simulationFingerprint(base);
    const score = scoringFingerprint(base);

    // Scoring only: scorecard objectives and percentile, target day, budget.
    const rescored = structuredClone(base);
    rescored.scorecard.percentile = 50;
    const firstObjective = rescored.scorecard.objectives[0];
    if (!firstObjective) throw new Error('sample has no objectives');
    firstObjective.target += 5;
    rescored.project.targetDay += 10;
    rescored.project.budget += 1000;
    expect(simulationFingerprint(rescored)).toBe(sim);
    expect(scoringFingerprint(rescored)).not.toBe(score);
    for (const edit of [
      { ...base, project: { ...base.project, targetDay: 1 } },
      { ...base, project: { ...base.project, budget: 1 } },
      { ...base, scorecard: { ...base.scorecard, objectives: [] } },
    ]) {
      expect(simulationFingerprint(edit)).toBe(sim);
      expect(scoringFingerprint(edit)).not.toBe(score);
    }

    // Runs: seed, organization, effects, rules, processes, deliverables, milestones, model constants.
    const fewerMilestones = { ...base, project: { ...base.project, milestones: base.project.milestones.slice(1) } };
    const bigger = structuredClone(base);
    const d = bigger.project.deliverables[0];
    if (!d) throw new Error('sample is empty');
    d.size *= 2;
    for (const edit of [
      { ...base, seed: base.seed + 1 },
      { ...base, effects: { ...base.effects, switchingCost: 0.5 } },
      { ...base, rules: { ...base.rules, wipPerPerson: base.rules.wipPerPerson + 1 } },
      { ...base, constants: { gateVariability: 0.9 } },
      applyOrgPreset(base, 'product'),
      fewerMilestones,
      bigger,
    ]) {
      expect(simulationFingerprint(edit)).not.toBe(sim);
      expect(scoringFingerprint(edit)).toBe(score);
    }

    // Recorded input sources are documentation: neither changes.
    const sourced: Scenario = { ...base, sources: { '*': { source: 'manual', note: 'guess' } } };
    expect(simulationFingerprint(sourced)).toBe(sim);
    expect(scoringFingerprint(sourced)).toBe(score);
  });
});

describe('batchBaseSeed', () => {
  it('leaves a seed that can be counted up from unchanged', () => {
    expect(batchBaseSeed(7, 1000)).toBe(7);
    expect(batchBaseSeed(0, 5000)).toBe(0);
    expect(batchBaseSeed(-5, 100)).toBe(-5);
    expect(batchBaseSeed(2 ** 31, 5000)).toBe(2 ** 31);
  });

  it('replaces a seed too large to count up from, so runs differ', () => {
    for (const seed of [1e20, 2 ** 53, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 10, -1e20, 1.5, Infinity, NaN]) {
      const base = batchBaseSeed(seed, 1000);
      expect(Number.isSafeInteger(base), String(seed)).toBe(true);
      expect(base, String(seed)).toBeGreaterThanOrEqual(0);
      expect(base, String(seed)).toBeLessThan(2 ** 31);
      const seeds = new Set(Array.from({ length: 1000 }, (_, i) => base + i));
      expect(seeds.size, String(seed)).toBe(1000);
    }
    // The same seed always gives the same batch.
    expect(batchBaseSeed(1e20, 1000)).toBe(batchBaseSeed(1e20, 1000));
  });

  it('gives a batch of distinct runs for a seed of 1e20', async () => {
    const scenario: Scenario = { ...sampleScenario(), seed: 1e20 };
    const summaries = await runChunked(scenario, 30, batchBaseSeed(scenario.seed, 30), {
      budgetMs: 50,
      isCancelled: () => false,
      onProgress: () => undefined,
    });
    expect(new Set(summaries?.map((s) => s.seed)).size).toBe(30);
    expect(new Set(summaries?.map((s) => s.finishDay)).size).toBeGreaterThan(10);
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
  it('lists every milestone, the four project metrics and the flow measures', () => {
    // Expected values come from the sample itself, so retuning it does not break this.
    expect(scenario.project.milestones.length).toBeGreaterThan(0);
    expect(metricOptions(scenario).map((o) => o.key)).toEqual([
      ...scenario.project.milestones.map((m) => `milestone:${m.id}`),
      'finishDay',
      'cost',
      'escapedDefects',
      'peakUtilization',
      'reworkLoops',
      'handoffs',
      'days:queued',
      'days:blocked',
      'days:handoff',
      'days:approval',
    ]);
  });
  it('reads flow measures from a run, and scorecard metrics as the engine does', () => {
    const r = run(1, 40, {
      reworkLoops: 3,
      handoffs: 7,
      milestoneDays: { m: 12 },
      causeDays: { queued: 10, blocked: 20, handoff: 30, active: 40, approval: 50, leadTime: 60 },
    });
    expect(runValue(r, 'reworkLoops')).toBe(3);
    expect(runValue(r, 'handoffs')).toBe(7);
    expect(runValue(r, 'days:queued')).toBe(10);
    expect(runValue(r, 'days:blocked')).toBe(20);
    expect(runValue(r, 'days:handoff')).toBe(30);
    expect(runValue(r, 'days:approval')).toBe(50);
    expect(runValue(r, 'finishDay')).toBe(40);
    expect(runValue(r, 'milestone:m')).toBe(12);
    expect(runValue(r, 'milestone:other')).toBe(Infinity);
    expect(runValue(run(1, 40), 'days:queued')).toBeNaN();
  });
  it('picks default and primary metrics from the scorecard', () => {
    const objectives = scenario.scorecard.objectives;
    expect(objectives.length).toBeGreaterThan(0);
    expect(defaultMetric(scenario)).toBe(objectives[0]?.metric);
    const firstMilestoneObjective = objectives.find((o) => o.metric.startsWith('milestone:'));
    expect(primaryMetric(scenario)).toBe(firstMilestoneObjective?.metric ?? 'finishDay');
    // A milestone objective further down the scorecard is still the headline date of the comparison.
    const milestone = scenario.project.milestones[0];
    if (!milestone) throw new Error('the sample has no milestones');
    const costFirst: Scenario = {
      ...scenario,
      scorecard: {
        percentile: 80,
        objectives: [
          { id: 'c', label: 'Cost', metric: 'cost', target: 1, worst: 2, weight: 1 },
          { id: 'm', label: 'M', metric: `milestone:${milestone.id}`, target: 1, worst: 2, weight: 1 },
        ],
      },
    };
    expect(defaultMetric(costFirst)).toBe('cost');
    expect(primaryMetric(costFirst)).toBe(`milestone:${milestone.id}`);
    const bare: Scenario = { ...scenario, scorecard: { percentile: 80, objectives: [] } };
    expect(defaultMetric(bare)).toBe('finishDay');
    expect(primaryMetric(bare)).toBe('finishDay');
  });
  it('finds targets from objectives, then the project', () => {
    // Every objective is the target of its metric; a milestone no objective scores has none.
    const scored = new Set<string>();
    for (const o of scenario.scorecard.objectives) {
      if (scored.has(o.metric)) continue;
      scored.add(o.metric);
      expect(targetFor(scenario, o.metric), o.metric).toMatchObject({ value: o.target, source: 'objective' });
    }
    expect(scored.size).toBeGreaterThan(0);
    for (const m of scenario.project.milestones) {
      if (!scored.has(`milestone:${m.id}`)) expect(targetFor(scenario, `milestone:${m.id}`), m.id).toBeNull();
    }
    const unscored: Scenario = {
      ...scenario,
      scorecard: { percentile: 80, objectives: [{ id: 'c', label: 'Cost', metric: 'cost', target: 7, worst: 9, weight: 1 }] },
    };
    for (const m of scenario.project.milestones) expect(targetFor(unscored, `milestone:${m.id}`)).toBeNull();
    expect(targetFor(unscored, 'cost')).toMatchObject({ value: 7, source: 'objective' });
    const bare: Scenario = { ...scenario, scorecard: { percentile: 80, objectives: [] } };
    expect(targetFor(bare, 'finishDay')).toEqual({ value: scenario.project.targetDay, source: 'project' });
    expect(targetFor(bare, 'cost')).toEqual({ value: scenario.project.budget, source: 'project' });
    expect(targetFor(bare, 'reworkLoops')).toBeNull();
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

  it('gives the same on-target shares and unreached counts without the runs', () => {
    const restored = { ...result, summaries: [] };
    for (const { key } of metricOptions(scenario)) {
      const target = targetFor(scenario, key);
      if (target) expect(onTargetShare(restored, key, target), key).toBe(onTargetShare(result, key, target));
      expect(unreachedFromStats(result.n, stats[key]), key).toBe(countUnreached(result.summaries, key));
    }
    const bare: Scenario = { ...scenario, scorecard: { percentile: 80, objectives: [] } };
    const finish = targetFor(bare, 'finishDay');
    const cost = targetFor(bare, 'cost');
    if (!finish || !cost) throw new Error('no project targets');
    expect(onTargetShare(restored, 'finishDay', finish)).toBe(result.probOnSchedule);
    expect(onTargetShare(restored, 'cost', cost)).toBe(result.probOnBudget);
    expect(onTargetShare(restored, 'escapedDefects', { value: 1, source: 'project' })).toBeNull();
    expect(unreachedFromStats(10, { ...(stats['finishDay'] as MetricStats), histogram: [{ from: 0, to: 1, count: 7 }] })).toBe(3);
    expect(unreachedFromStats(10, undefined)).toBe(0);
  });

  it('charts counts from the histogram when the runs are gone', () => {
    const s = stats['reworkLoops'] as MetricStats;
    const live = buildChart('reworkLoops', s, null, result.summaries.map((r) => r.reworkLoops));
    const restored = buildChart('reworkLoops', s, null, []);
    expect(restored.discrete).toBe(false);
    expect(restored.bars.reduce((sum, b) => sum + b.count, 0)).toBe(60);
    expect(live.bars.reduce((sum, b) => sum + b.count, 0)).toBe(60);
  });

  it('lays out a histogram inside the axis, with bars that add up', () => {
    for (const { key } of metricOptions(scenario)) {
      const s = stats[key] as MetricStats;
      const target = targetFor(scenario, key);
      const values = result.summaries.map((r) => runValue(r, key));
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
      expect(chart.markers.map((m) => m.label)).toEqual(['P10', 'P50', 'P80', 'P90']);
      expect(chart.markers[0]?.value, key).toBe(s.p10);
    }
  });

  it('groups load by skill and ranks waits', () => {
    const groups = loadBySkill(scenario, result.meanUtilization, result.meanPeakLoad);
    // One group per skill, in the order the skills first appear among the people, each with all its people.
    const people = scenario.org.people;
    const skills = [...new Set(people.map((p) => p.skill))];
    expect(skills.length).toBeGreaterThan(1);
    expect(groups.map((g) => g.skill)).toEqual(skills);
    expect(groups.map((g) => g.people.map((p) => p.id))).toEqual(
      skills.map((skill) => people.filter((p) => p.skill === skill).map((p) => p.id)),
    );
    for (const g of groups) {
      const mean = g.people.reduce((sum, p) => sum + p.utilization, 0) / g.people.length;
      expect(g.utilization, g.skill).toBeCloseTo(mean, 12);
    }
    // Peak four-week load: per person from the batch, per group the highest member.
    for (const g of groups) {
      for (const p of g.people) expect(p.peakLoad).toBe(result.meanPeakLoad?.[p.id]);
      expect(g.peakLoad).toBe(Math.max(...g.people.map((p) => p.peakLoad ?? 0)));
    }
    expect(loadBySkill(scenario, result.meanUtilization)[0]?.peakLoad).toBeNull();

    const waits = topWaits(scenario, result);
    expect(waits.length).toBeLessThanOrEqual(5);
    expect(waits.length).toBeGreaterThan(0);
    // The engine's bottleneck (most queued days) is tagged, wherever it ranks by total wait.
    expect(result.bottleneck).not.toBeNull();
    expect(waits.filter((w) => w.bottleneck).map((w) => w.key)).toEqual([result.bottleneck]);
    for (const w of waits) {
      expect(w.parts).not.toBeNull();
      expect((w.parts?.queued ?? 0) + (w.parts?.blocked ?? 0) + (w.parts?.handoff ?? 0)).toBeCloseTo(w.days, 6);
    }
    const untagged = waits.filter((w) => !w.bottleneck);
    for (let i = 1; i < untagged.length; i++) {
      expect(untagged[i - 1]?.days ?? 0).toBeGreaterThanOrEqual(untagged[i]?.days ?? 0);
    }
    // Names are resolved, not ids.
    expect(waits[0]?.stageName).not.toBe(waits[0]?.key.split('/')[1]);
  });

  it('exports one CSV row per run and a JSON summary that parses', () => {
    const lines = batchCsv(result).split('\n');
    expect(lines.length).toBe(61);
    const header = (lines[0] ?? '').split(',');
    expect(header.slice(0, 3)).toEqual(['seed', 'finishDay', 'cost']);
    for (const m of scenario.project.milestones) expect(header).toContain(`milestone:${m.id}`);
    for (const person of scenario.org.people) expect(header).toContain(`utilization:${person.id}`);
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

describe('topWaits', () => {
  const scenario = sampleScenario();
  const days = (queued: number, blocked: number) => ({ queued, blocked, handoff: 0, active: 0, approval: 0, leadTime: 0 });

  it('tags the stage with the most queued days, not the longest wait', () => {
    const waits = topWaits(scenario, {
      meanWaitDaysByStage: { 'p/a': 50, 'p/b': 20, 'p/c': 5 },
      meanStageDays: { 'p/a': days(2, 48), 'p/b': days(18, 2), 'p/c': days(5, 0) },
      bottleneck: 'p/b',
    });
    expect(waits.map((w) => w.key)).toEqual(['p/a', 'p/b', 'p/c']);
    expect(waits.map((w) => w.bottleneck)).toEqual([false, true, false]);
    expect(waits[0]?.parts).toEqual({ queued: 2, blocked: 48, handoff: 0 });
  });

  it('keeps the bottleneck in a shortened list and tags nothing when nothing queues', () => {
    const waits = topWaits(
      scenario,
      {
        meanWaitDaysByStage: { 'p/a': 50, 'p/b': 20, 'p/c': 5 },
        meanStageDays: { 'p/a': days(0, 50), 'p/b': days(0, 20), 'p/c': days(5, 0) },
        bottleneck: 'p/c',
      },
      2,
    );
    expect(waits.map((w) => w.key)).toEqual(['p/a', 'p/c']);
    expect(waits[1]?.bottleneck).toBe(true);
    const none = topWaits(scenario, { meanWaitDaysByStage: { 'p/a': 50, 'p/z': 0 }, bottleneck: null });
    expect(none.map((w) => [w.key, w.bottleneck, w.parts])).toEqual([['p/a', false, null]]);
  });
});

describe('why variants differ', () => {
  const matrix = sampleScenario();
  const product = applyOrgPreset(matrix, 'product');
  const matrixProfile = causeProfile(runBatch(matrix, 40));
  const productProfile = causeProfile(runBatch(product, 40));

  it('takes the means of a batch', () => {
    const result = runBatch(matrix, 40);
    const profile = causeProfile(result);
    const mean = (f: (r: RunSummary) => number) => result.summaries.reduce((sum, r) => sum + f(r), 0) / 40;
    expect(profile.handoffs).toBeCloseTo(mean((r) => r.handoffs), 9);
    expect(profile.reworkLoops).toBeCloseTo(mean((r) => r.reworkLoops), 9);
    expect(profile.peakLoad).toBeCloseTo(mean((r) => r.peakUtilization), 9);
    expect(profile.days?.handoff).toBeCloseTo(mean((r) => r.causeDays?.handoff ?? NaN), 9);
    expect(profile.days?.approval).toBeCloseTo(mean((r) => r.causeDays?.approval ?? NaN), 9);
    // Runs without cause totals (older data) give no day figures rather than zeros.
    const bare = { ...result, summaries: [run(1, 40), run(2, 50)] };
    expect(causeProfile(bare).days).toBeNull();
  });

  it('shows the product team has no hand-offs and fewer approval days than the matrix', () => {
    expect(productProfile.handoffs).toBe(0);
    expect(matrixProfile.handoffs).toBeGreaterThan(0);
    expect(productProfile.days?.approval ?? NaN).toBeLessThan(matrixProfile.days?.approval ?? NaN);

    const rows = differenceRows([
      { scenario: matrix, profile: matrixProfile },
      { scenario: product, profile: productProfile },
    ]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect([...byId.keys()]).toEqual([
      'throughput',
      'handoffs',
      'handoffDays',
      'approvalDays',
      'queuedDays',
      'blockedDays',
      'reworkLoops',
      'peakLoad',
      'structureHandoffs',
      'twoLeads',
      'shared',
      'approvalTypical',
      'approvalLevels',
    ]);
    // Both approval rows say which figure they are; the typical one is the Organization view's.
    expect(byId.get('approvalTypical')?.label).toBe('Approval levels, typical');
    expect(byId.get('approvalLevels')?.label).toBe('Approval levels, highest');
    expect(byId.get('approvalTypical')?.values).toEqual([approvalSummary(matrix).typical, approvalSummary(product).typical]);
    expect(byId.get('approvalLevels')?.values).toEqual([approvalSummary(matrix).max, approvalSummary(product).max]);
    for (const row of rows) {
      if (row.id.startsWith('approval') && row.group === 'Structure') {
        expect(row.values[1] ?? NaN, row.id).toBeLessThanOrEqual(row.values[0] ?? NaN);
      }
    }
    // Throughput comes from the batch; profiles without it (older saved batches) give no figure.
    expect(byId.get('throughput')?.values).toEqual([NaN, NaN]);
    const handoffs = byId.get('handoffs');
    expect(handoffs?.values).toEqual([matrixProfile.handoffs, 0]);
    expect(handoffs?.deltas[0]).toBeNaN();
    expect(handoffs?.deltas[1]).toBe(-matrixProfile.handoffs);
    expect(byId.get('handoffDays')?.deltas[1]).toBeCloseTo(-(matrixProfile.days?.handoff ?? NaN), 9);
    expect(byId.get('approvalDays')?.deltas[1] ?? NaN).toBeLessThan(0);
    // Structure: the matrix gives people two leads, the product team none.
    expect(byId.get('twoLeads')?.values[0] ?? 0).toBeGreaterThan(0);
    expect(byId.get('twoLeads')?.values[1]).toBe(0);
    expect(byId.get('structureHandoffs')?.values[1]).toBe(0);
  });

  it('derives throughput from the finish day of every run', () => {
    const items = matrix.project.deliverables.length;
    const result = runBatch(matrix, 40);
    const profile = causeProfile(result, matrix);
    const expected = result.summaries.reduce((sum, r) => sum + items / (r.finishDay / 5), 0) / 40;
    expect(profile.throughput).toBeCloseTo(expected, 9);
    expect(profile.throughput ?? 0).toBeGreaterThan(0);
    // Without the scenario there is no item count, so no figure.
    expect(causeProfile(result).throughput).toBeUndefined();
    // 10 items in 50 days (10 weeks) is 1 a week; in 25 days, 2 a week.
    expect(meanThroughput([run(1, 50)], 10)).toBe(1);
    expect(meanThroughput([run(1, 50), run(2, 25)], 10)).toBe(1.5);
    expect(meanThroughput([], 10)).toBeNaN();
    expect(meanThroughput([run(1, 50)], 0)).toBeNaN();

    const fast = causeProfile(runBatch(product, 40), product);
    const row = differenceRows([
      { scenario: matrix, profile },
      { scenario: product, profile: fast },
    ]).find((r) => r.id === 'throughput');
    expect(row?.unit).toBe('perWeek');
    expect(row?.values).toEqual([profile.throughput, fast.throughput]);
    expect(row?.deltas[1]).toBeCloseTo((fast.throughput ?? NaN) - (profile.throughput ?? NaN), 12);
  });

  it('says why single runs cannot be opened', () => {
    expect(openRunBlocker(false, false)).toBeNull();
    expect(openRunBlocker(false, true)).toMatch(/restored after a reload/);
    expect(openRunBlocker(true, false)).toMatch(/before it was edited/);
    // An edited scenario is the more pressing reason.
    expect(openRunBlocker(true, true)).toMatch(/before it was edited/);
  });

  it('names the biggest differences in words', () => {
    const why = mainDifferences(productProfile, matrixProfile, 4);
    expect(why.length).toBeGreaterThan(0);
    expect(why.some((w) => /^\d+ fewer hand-off days$/.test(w))).toBe(true);
    expect(why.some((w) => /^\d+ fewer approval days$/.test(w))).toBe(true);
    expect(mainDifferences(matrixProfile, productProfile, 4).some((w) => /^\d+ more hand-off days$/.test(w))).toBe(true);
    expect(mainDifferences(productProfile, matrixProfile, 1)).toHaveLength(1);
    expect(mainDifferences(matrixProfile, matrixProfile)).toEqual([]);
    expect(mainDifferences({ ...productProfile, days: null }, matrixProfile)).toEqual([]);

    const zero = { queued: 0, blocked: 0, handoff: 0, active: 0, approval: 0, leadTime: 0 };
    const a = { handoffs: 0, reworkLoops: 0, peakLoad: 1, days: { ...zero, handoff: 2, approval: 30.4, queued: 10.4 } };
    const b = { handoffs: 0, reworkLoops: 0, peakLoad: 1, days: { ...zero, handoff: 50, approval: 20, queued: 10 } };
    expect(mainDifferences(a, b, 4)).toEqual(['48 fewer hand-off days', '10 more approval days']);
    // Blocked days are a knock-on effect: named only when no direct cause differs.
    const c = { ...a, days: { ...a.days, blocked: 500 } };
    expect(mainDifferences(c, b)).toEqual(['48 fewer hand-off days', '10 more approval days']);
    expect(mainDifferences({ ...b, days: { ...b.days, blocked: 12.6 } }, b)).toEqual(['13 more blocked days']);
  });

  it('formats values and differences', () => {
    expect(formatDifference('count', 13.94)).toBe('13.9');
    expect(formatDifference('itemDays', 55.3)).toBe('55 d');
    expect(formatDifference('share', 4.1)).toBe('410%');
    expect(formatDifference('itemDays', NaN)).toBe('–');
    expect(formatDifference('perWeek', 0.846)).toBe('0.85/wk');
    expect(formatDifference('perWeek', NaN)).toBe('–');
    expect(formatDifferenceDelta('perWeek', 0.118)).toBe('+0.12/wk');
    expect(formatDifferenceDelta('perWeek', -0.2)).toBe('-0.20/wk');
    expect(formatDifferenceDelta('perWeek', 0.004)).toBe('same');
    expect(formatDifferenceDelta('itemDays', -55.3)).toBe('-55 d');
    expect(formatDifferenceDelta('count', 2.52)).toBe('+2.5');
    expect(formatDifferenceDelta('share', 0.3)).toBe('+30 pts');
    expect(formatDifferenceDelta('count', 0.01)).toBe('same');
    expect(formatDifferenceDelta('itemDays', 0)).toBe('same');
    expect(formatDifferenceDelta('count', NaN)).toBe('');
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
    expect(chart.markers.map((m) => m.label)).toEqual(['P10', 'P50', 'P80', 'P90']);
    expect(chart.markers[0]?.x).toBe(0);
    expect(chart.markers[1]?.x).toBeCloseTo(0.5, 12);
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

  it('stands a histogram in for the runs of a restored batch', () => {
    const values = valuesFromHistogram({
      mean: 0,
      min: 0,
      max: 20,
      p10: 0,
      p50: 0,
      p80: 0,
      p90: 0,
      histogram: [
        { from: 0, to: 10, count: 2 },
        { from: 10, to: 20, count: 1 },
        { from: 20, to: 20, count: 1 },
      ],
    });
    expect(values).toEqual([2.5, 7.5, 15, 20]);
    expect(valuesFromHistogram(undefined)).toEqual([]);
  });

  it('draws a step path that starts and ends on the baseline', () => {
    expect(stepPath([0.5, 1], 1, 100, 40)).toBe('M0 40 V20 H50 V0 H100 V40');
    expect(stepPath([], 1, 100, 40)).toBe('');
  });
});
