import { describe, expect, it } from 'vitest';
import { listInputs, readInputs, runSensitivity, sampleScenario } from '../../model';
import type { InputSensitivity } from '../../model';
import {
  NO_FILTER,
  barShare,
  editPlace,
  filterInputs,
  headings,
  matterList,
  movedText,
  nudgeText,
  progressText,
  signed,
} from './whatMattersLogic';

const scenario = sampleScenario();
const result = runSensitivity(scenario, { runs: 40, screenRuns: 10, refineTop: 8, noiseBlocks: 2 });
const defs = listInputs(scenario);
const values = readInputs(scenario);
const def = (path: string) => {
  const found = defs.find((d) => d.path === path);
  if (!found) throw new Error(path);
  return found;
};

describe('text', () => {
  it('signs score points', () => {
    expect(signed(13.06)).toBe('+13.1');
    expect(signed(-9.52)).toBe('−9.5');
    expect(signed(0.04)).toBe('0');
    expect(signed(-0.04)).toBe('0');
    expect(signed(NaN)).toBe('–');
  });

  it('says what was tried', () => {
    const delay = def('org.effects.approvalDaysPerLevel');
    expect(nudgeText({ def: delay, value: 3, low: 2.4, high: 3.6 })).toBe('3 d → 2.4 d / 3.6 d');
    expect(nudgeText({ def: delay, value: 0, low: 0, high: 1 })).toBe('0 d → 1 d (cannot go lower)');
    const share = def('org.people.p-electrical-1.allocation');
    expect(nudgeText({ def: share, value: 1, low: 0.9, high: 1 })).toBe('100% → 90% (cannot go higher)');
    const effort = defs.find((d) => d.kind === 'distribution')!;
    expect(nudgeText({ def: effort, value: values.get(effort.path), low: null, high: null })).toMatch(/ → ×0\.8 \/ ×1\.2$/);
  });

  it('names the metric that moved most in its own unit', () => {
    const base = { metric: 'finishDay' as const, label: 'Finish date', base: 270, meanBase: 250 };
    const sim = def('org.effects.approvalDaysPerLevel');
    expect(movedText({ def: sim, topMetric: { ...base, low: 262.4, high: 281, meanLow: 240, meanHigh: 260 } })).toBe(
      'Finish date: day 262 → day 281',
    );
    expect(movedText({ def: sim, topMetric: { ...base, low: 262, high: 262, meanLow: 240, meanHigh: 260 } })).toBe(
      'Finish date, mean: day 240 → day 260',
    );
    expect(
      movedText({ def: sim, topMetric: { ...base, metric: 'cost', label: 'Cost', low: 1200000, high: 1310000, meanLow: 1, meanHigh: 2 } }),
    ).toBe('Cost: 1,200,000 → 1,310,000');
    expect(movedText({ def: sim, topMetric: null })).toBe('No metric moved');
    expect(movedText({ def: def('scorecard.objectives.obj-cost.weight'), topMetric: null })).toBe(
      'Same runs, scored differently',
    );
  });

  it('describes progress and places', () => {
    expect(progressText({ phase: 'screen', done: 12300, total: 49800 })).toBe('Trying each input: 12,300 of 49,800 runs');
    expect(progressText({ phase: 'baseline', done: 0, total: 0 })).toBe('Starting');
    expect(editPlace({ view: 'org' })).toBe('Organization');
    expect(editPlace({ view: 'setup', tab: 'processes' })).toBe('Setup, Processes');
    expect(headings('inputs').left).toBe('Lower value');
    expect(headings('groups').name).toBe('Group');
  });
});

describe('matterList', () => {
  it('splits the inputs at the noise floor and keeps the order', () => {
    const list = matterList(result, 'inputs', NO_FILTER);
    expect(list.rows.length + list.unclear.length).toBe(result.inputs.length);
    expect(list.rows.length).toBe(result.inputs.filter((i) => i.clear).length);
    expect(list.rows.length).toBeGreaterThan(0);
    for (let i = 1; i < list.rows.length; i++) expect(list.rows[i - 1]!.swing).toBeGreaterThanOrEqual(list.rows[i]!.swing);
    const top = result.inputs[0] as InputSensitivity;
    expect(list.rows[0]).toMatchObject({ key: top.def.path, label: top.def.label, sub: top.def.entityLabel, left: top.deltaLow, right: top.deltaHigh });
    expect(list.rows[0]!.edit).toEqual(top.def.where);
    for (const row of [...list.rows, ...list.unclear]) {
      expect(barShare(row.left, list.scale)).toBeLessThanOrEqual(1);
      expect(barShare(row.right, list.scale)).toBeLessThanOrEqual(1);
    }
  });

  it('filters by tier, scorecard and group', () => {
    const basic = filterInputs(result.inputs, { ...NO_FILTER, basicOnly: true });
    expect(basic.length).toBeGreaterThan(0);
    expect(basic.length).toBeLessThan(result.inputs.length);
    expect(basic.every((i) => i.def.tier === 'basic')).toBe(true);
    expect(filterInputs(result.inputs, { ...NO_FILTER, scorecard: false }).some((i) => i.def.group === 'scorecard')).toBe(false);
    const people = matterList(result, 'inputs', { ...NO_FILTER, group: 'person' });
    expect([...people.rows, ...people.unclear].every((r) => r.key.startsWith('org.people.'))).toBe(true);
  });

  it('rolls up to items and groups', () => {
    const items = matterList(result, 'items', NO_FILTER);
    const groups = matterList(result, 'groups', NO_FILTER);
    expect(groups.rows.length + groups.unclear.length).toBeLessThan(items.rows.length + items.unclear.length);
    const row = groups.rows[0]!;
    expect(row.left).toBeLessThanOrEqual(0);
    expect(row.right).toBeGreaterThanOrEqual(0);
    expect(row.swing).toBeCloseTo(row.right - row.left, 9);
    expect(row.group).not.toBeNull();
    expect(row.edit).toBeNull();
    expect(row.detail).toMatch(/^\d+ of \d+ inputs? with a clear effect$/);
    expect(items.rows[0]!.edit).not.toBeNull();
    expect(items.rows[0]!.group).toBeNull();
  });
});
