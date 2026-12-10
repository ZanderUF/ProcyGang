import { describe, expect, it } from 'vitest';
import { runBatch } from '../../engine';
import type { HistogramBin, Scenario } from '../../engine';
import { applyOrgPreset, sampleScenario, validateScenario } from '../../model';
import { allMetricStats, causeProfile, scoringFingerprint, shareOnScheduleAndBudget, simulationFingerprint } from '../results/logic';
import type { BatchEntry } from '../results/resultsStore';
import {
  bannerKind,
  checkSummary,
  clampShare,
  milestoneRows,
  objectiveTiles,
  percentileKey,
  sparkPaths,
  targetMark,
  teamLoad,
  timeParts,
  variantFigureLabel,
  variantRows,
} from './dashboardLogic';

function entryFor(scenario: Scenario, n = 24): BatchEntry {
  const result = runBatch(scenario, n);
  return {
    scenarioId: scenario.id,
    result,
    stats: allMetricStats(scenario, result),
    fingerprint: simulationFingerprint(scenario),
    scoreFingerprint: scoringFingerprint(scenario),
    profile: causeProfile(result, scenario),
    both: shareOnScheduleAndBudget(scenario, result.summaries),
    restored: false,
    durationMs: 1,
    usedWorker: false,
  };
}

const scenario = sampleScenario();
const entry = entryFor(scenario);

const bins = (counts: number[], from = 0, width = 10): HistogramBin[] =>
  counts.map((count, i) => ({ from: from + i * width, to: from + (i + 1) * width, count }));

describe('percentileKey and clampShare', () => {
  it('follows the scorecard and falls back to P80', () => {
    expect(percentileKey(scenario)).toBe('p80');
    expect(percentileKey({ ...scenario, scorecard: { ...scenario.scorecard, percentile: 50 } })).toBe('p50');
    expect(percentileKey({ ...scenario, scorecard: { ...scenario.scorecard, percentile: 75 as 80 } })).toBe('p80');
  });
  it('clamps to 0..1 and treats non-numbers as 0', () => {
    expect(clampShare(1.4)).toBe(1);
    expect(clampShare(-1)).toBe(0);
    expect(clampShare(NaN)).toBe(0);
    expect(clampShare(0.25)).toBe(0.25);
  });
});

describe('sparkPaths', () => {
  it('draws one point per bin, the tallest at the top, closed along the baseline', () => {
    const paths = sparkPaths(bins([1, 4, 2]), 300, 40);
    expect(paths?.line).toBe('M0 40 L50 30 L150 0 L250 20 L300 40');
    expect(paths?.area).toBe(`${paths?.line} Z`);
  });
  it('draws nothing for no bins, one bin or empty bins', () => {
    expect(sparkPaths([], 100, 10)).toBeNull();
    expect(sparkPaths([{ from: 5, to: 5, count: 9 }], 100, 10)).toBeNull();
    expect(sparkPaths(bins([0, 0]), 100, 10)).toBeNull();
  });
});

describe('targetMark', () => {
  const b = bins([1, 2, 3, 4], 100, 10); // 100..140
  it('places a target inside the range', () => {
    expect(targetMark(b, 110, 200)).toEqual({ side: 'inside', x: 50 });
    expect(targetMark(b, 140, 200)).toEqual({ side: 'inside', x: 200 });
  });
  it('says which side a target outside the range is on', () => {
    expect(targetMark(b, 90, 200)).toEqual({ side: 'below' });
    expect(targetMark(b, 141, 200)).toEqual({ side: 'above' });
  });
  it('gives null when it cannot be placed', () => {
    expect(targetMark([], 10, 200)).toBeNull();
    expect(targetMark(b, Infinity, 200)).toBeNull();
    expect(targetMark([{ from: 5, to: 5, count: 3 }], 5, 200)).toBeNull();
  });
});

describe('objectiveTiles', () => {
  it('shows a dash for every objective without a batch, but keeps the target', () => {
    const tiles = objectiveTiles(scenario, undefined);
    expect(tiles.map((t) => t.id)).toEqual(scenario.scorecard.objectives.map((o) => o.id));
    for (const t of tiles) {
      expect(t.value).toBe('–');
      expect(t.score).toBeNull();
      expect(t.onTarget).toBeNull();
      expect(t.onTargetShare).toBeNull();
      expect(t.low).toBeNull();
      expect(t.bins).toEqual([]);
      expect(t.sparkText).toBe('No batch yet.');
    }
    expect(tiles[0]?.target).toBe('end of week 26 (day 130)');
  });

  it('reads value, score, share and spread from the batch', () => {
    const tiles = objectiveTiles(scenario, entry);
    const first = tiles[0];
    const scored = entry.result.score.objectives[0];
    expect(first?.percentile).toBe('P80');
    expect(first?.value).toMatch(/^week \d+$/);
    expect(first?.score).toBe(scored?.score);
    expect(first?.onTarget).toBe((scored?.value ?? Infinity) <= 130);
    expect(first?.onTargetShare).toMatch(/^\d+%$/);
    expect(first?.low).toMatch(/^wk \d+$/);
    expect(first?.high).toMatch(/^wk \d+$/);
    expect(first?.bins).toBe(entry.stats['milestone:first-prototype']?.histogram);
    expect(first?.sparkText).toMatch(/^Spread of 24 runs from wk \d+ to wk \d+, most often near wk \d+\. Target end of week 26 \(day 130\) is /);
    const cost = tiles.find((t) => t.metric === 'cost');
    expect(cost?.value).toMatch(/^[\d,]+$/);
  });
});

describe('variantRows', () => {
  const other: Scenario = { ...applyOrgPreset(scenario, 'product'), id: 'other', name: 'Product' };
  const third: Scenario = { ...scenario, id: 'third', name: 'Third' };
  const otherEntry = entryFor(other);

  it('puts scored variants first, best score first, and keeps the rest in order', () => {
    const rows = variantRows(
      [
        { scenario: third, entry: undefined, stale: false },
        { scenario, entry, stale: true },
        { scenario: other, entry: otherEntry, stale: false },
      ],
      scenario,
    );
    const scores = rows.map((r) => r.score);
    expect(scores[2]).toBeNull();
    expect(scores[0]).toBeGreaterThanOrEqual(scores[1] ?? 0);
    expect(rows[2]).toMatchObject({ id: 'third', figure: '–', active: false });
    const mine = rows.find((r) => r.id === scenario.id);
    expect(mine).toMatchObject({ active: true, stale: true, structure: 'Matrix' });
    expect(mine?.figure).toMatch(/^wk \d+$/);
    expect(rows.find((r) => r.id === 'other')?.structure).toBe('Product team');
  });

  it('names the figure after the first scored milestone', () => {
    expect(variantFigureLabel(scenario)).toBe('P80 of first prototype');
  });
});

describe('teamLoad', () => {
  it('lists everyone without figures before a batch', () => {
    const load = teamLoad(scenario, undefined, 100);
    expect(load.rows.map((r) => r.id)).toEqual(scenario.org.people.map((p) => p.id));
    expect(load.rows.every((r) => r.share === null && !r.over)).toBe(true);
    expect(load.hidden).toBe(0);
  });

  it('sorts busiest first, flags 90% or more and counts who is cut off', () => {
    const [a, b, c] = scenario.org.people;
    const load = teamLoad(scenario, { [a?.id ?? '']: 0.5, [b?.id ?? '']: 0.95, [c?.id ?? '']: 0.9 }, 3);
    expect(load.rows.map((r) => r.id)).toEqual([b?.id, c?.id, a?.id]);
    expect(load.rows.map((r) => r.over)).toEqual([true, true, false]);
    expect(load.hidden).toBe(scenario.org.people.length - 3);
  });
});

describe('timeParts', () => {
  it('gives shares that add up to 1, in a fixed order', () => {
    const { parts, total } = timeParts({ queued: 10, blocked: 0, handoff: 5, active: 25, approval: 5, leadTime: 5 });
    expect(total).toBe(50);
    expect(parts.map((p) => p.cause)).toEqual(['active', 'queued', 'handoff', 'approval', 'blocked', 'leadTime']);
    expect(parts.map((p) => p.shareText)).toEqual(['50%', '20%', '10%', '10%', '0%', '10%']);
    expect(parts[0]?.daysText).toBe('25 d');
    expect(parts.reduce((sum, p) => sum + p.share, 0)).toBeCloseTo(1);
  });

  it('shows dashes without figures', () => {
    for (const days of [null, undefined]) {
      const { parts, total } = timeParts(days);
      expect(total).toBe(0);
      expect(parts.every((p) => p.daysText === '–' && p.shareText === '–' && p.share === 0)).toBe(true);
    }
  });

  it('reads the batch profile', () => {
    const { total } = timeParts(entry.profile.days);
    expect(total).toBeGreaterThan(0);
  });
});

describe('milestoneRows', () => {
  it('lists every milestone and the finish, with dashes before a batch', () => {
    const rows = milestoneRows(scenario, undefined);
    expect(rows.map((r) => r.name)).toEqual([...scenario.project.milestones.map((m) => m.name), 'Project finish']);
    expect(rows.every((r) => r.p50 === '–' && r.p80 === '–' && r.onTarget === null && r.unreached === 0)).toBe(true);
    expect(rows[rows.length - 1]?.target).toBe(`end of week ${scenario.project.targetDay / 5}`);
  });

  it('gives P50 and P80 and judges P80 against the target', () => {
    const rows = milestoneRows(scenario, entry);
    const proto = rows.find((r) => r.id === 'first-prototype');
    const stats = entry.stats['milestone:first-prototype'];
    expect(proto?.p50).toMatch(/^wk \d+$/);
    expect(proto?.target).toBe('end of week 26');
    expect(proto?.onTarget).toBe((stats?.p80 ?? Infinity) <= 130);
    const untargeted = rows.find((r) => r.target === 'none set');
    if (untargeted) expect(untargeted.onTarget).toBeNull();
  });
});

describe('checkSummary', () => {
  it('passes every part of a valid scenario', () => {
    const summary = checkSummary(validateScenario(scenario).filter((i) => i.level === 'error'));
    expect(summary).toMatchObject({ passed: 7, total: 7, errors: 0 });
  });

  it('groups issues by the first step of their path; only errors fail a part', () => {
    const summary = checkSummary([
      { level: 'error', message: 'a', path: 'processes.p1.stages.s1' },
      { level: 'error', message: 'b', path: 'processes.p2' },
      { level: 'warning', message: 'c', path: 'org' },
      { level: 'error', message: 'd', path: 'seed' },
    ]);
    expect(summary).toMatchObject({ passed: 5, total: 7, errors: 3, warnings: 1 });
    expect(summary.areas.find((a) => a.id === 'processes')).toMatchObject({ errors: 2, warnings: 0 });
    expect(summary.areas.find((a) => a.id === 'project')?.errors).toBe(1);
    expect(summary.areas.find((a) => a.id === 'org')).toMatchObject({ errors: 0, warnings: 1 });
  });

  it('adds "Other" only for issues that name no known part', () => {
    const summary = checkSummary([{ level: 'error', message: 'x' }, { level: 'warning', message: 'y', path: 'elsewhere.z' }]);
    expect(summary.total).toBe(8);
    expect(summary.passed).toBe(7);
    expect(summary.areas[7]).toEqual({ id: 'other', label: 'Other', errors: 1, warnings: 1 });
  });
});

describe('bannerKind', () => {
  const base = { hasEntry: true, stale: false, status: 'idle', errorIsMine: false } as const;
  it('shows nothing for current results', () => {
    expect(bannerKind(base)).toBeNull();
  });
  it('picks running, then error, then missing, then stale', () => {
    expect(bannerKind({ ...base, status: 'running', hasEntry: false })).toBe('running');
    expect(bannerKind({ ...base, status: 'error', errorIsMine: true, hasEntry: false })).toBe('error');
    expect(bannerKind({ ...base, status: 'error', errorIsMine: false, hasEntry: false })).toBe('missing');
    expect(bannerKind({ ...base, hasEntry: false, stale: true })).toBe('missing');
    expect(bannerKind({ ...base, stale: true })).toBe('stale');
  });
});
