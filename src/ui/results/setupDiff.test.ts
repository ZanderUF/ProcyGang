import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import { applyOrgPreset, makeVariant, sampleScenario } from '../../model';
import { listInputs, setInput } from '../../model/inputs';
import type { InputDef } from '../../model/inputs';
import { SETUP_AREAS, applyCopy, buildSetupDiff, buildSetupMatrix, formatSetupDelta, whereLabel } from './setupDiff';

const base: Scenario = { ...sampleScenario(), name: 'Matrix' };
const variant = (name: string): Scenario => makeVariant(base, name);

function inputOf(s: Scenario, test: (d: InputDef) => boolean): InputDef {
  const def = listInputs(s).find(test);
  if (!def) throw new Error('input not found');
  return def;
}
const defectChance = inputOf(base, (d) => d.group === 'stage' && d.field === 'defectProb');
const handoff = inputOf(base, (d) => d.path === 'org.effects.handoffDelayDays');
const weight = inputOf(base, (d) => d.group === 'scorecard' && d.field === 'weight');
const rows = (diff: ReturnType<typeof buildSetupDiff>) => diff.areas.flatMap((a) => a.rows);

describe('buildSetupDiff', () => {
  it('says plainly when two setups are the same', () => {
    const diff = buildSetupDiff(base, variant('Copy'));
    expect(diff.identical).toBe(true);
    expect(diff.summary).toBe('Same setup');
    expect(diff.areas).toEqual([]);
    expect(diff.scoringOnly).toBe(false);
    expect(diff.counts).toEqual({ peopleMoved: 0, settings: 0, onlyInOne: 0, scoringOnly: 0, rows: 0 });
  });

  it('shows the structure first, folds people of a group that moved alike, and folds groups only one side has', () => {
    const product = applyOrgPreset(variant('Product team'), 'product');
    const diff = buildSetupDiff(base, product);
    expect(diff.summary).toBe('Structure: Matrix vs Product team · 8 people moved · 7 parts only in one of them');
    expect(diff.presetDiffers).toBe(true);
    expect(diff.areas.map((a) => a.label)).toEqual(['Organization structure', 'People']);

    const structure = diff.areas[0]?.rows ?? [];
    expect(structure[0]).toMatchObject({ kind: 'preset', label: 'Structure', aText: 'Matrix', bText: 'Product team', changesRuns: true });
    expect(structure[1]).toMatchObject({ kind: 'onlyIn', label: '6 groups', entity: 'Only in this variant', bText: 'Not there', count: 6 });
    expect(structure[1]?.aText).toContain('Electrical, Mechanical');
    expect(structure[2]).toMatchObject({ label: 'Group', entity: 'Sensor module rev B team', aText: 'Not there', bText: 'Exists' });

    const people = diff.areas[1]?.rows ?? [];
    expect(people.map((r) => r.entity)).toEqual([
      'All 2 Electrical people',
      'All 2 Mechanical people',
      'All 2 Firmware people',
      'Test 1',
      'Systems 1',
    ]);
    expect(people[2]).toMatchObject({
      label: 'Place in the organization',
      aText: 'Firmware, second lead Sensor module rev B',
      bText: 'Sensor module rev B team',
      count: 2,
      // The team does not exist in the matrix, so the move cannot be copied.
      edits: [],
    });
    expect(diff.counts.peopleMoved).toBe(8);
    expect(diff.scoringOnly).toBe(false);
  });

  it('names part of a group when only some of its people moved alike', () => {
    const functional = applyOrgPreset(variant('Functional'), 'functional');
    const person = functional.org.people.find((p) => p.name === 'Electrical 2');
    if (!person) throw new Error('no person');
    const other = setInput(functional, `org.people.${person.id}.secondLeadGroupId`, 'g-fn-mechanical');
    const people = buildSetupDiff(base, other).areas.find((a) => a.id === 'people')?.rows ?? [];
    expect(people.slice(0, 2).map((r) => r.entity)).toEqual(['Electrical 1', 'Electrical 2']);
    // Copying a move within groups this variant has is possible.
    const mech = people.find((r) => r.entity === 'All 2 Mechanical people');
    expect(mech?.edits.map((e) => e.value)).toEqual([null, null]);
    const copied = applyCopy(base, mech?.edits ?? []);
    expect(copied.org.people.filter((p) => p.skill === 'mechanical').every((p) => p.secondLeadGroupId === null)).toBe(true);
  });

  it('groups value differences by area in the fixed order, with sizes, and copies a value across', () => {
    let other = variant('Tuned');
    other = setInput(other, weight.path, 5);
    other = setInput(other, defectChance.path, 0.5);
    other = setInput(other, handoff.path, base.effects.handoffDelayDays + 2);
    const diff = buildSetupDiff(base, other);
    expect(diff.areas.map((a) => a.id)).toEqual(['effects', 'processes', 'scorecard']);
    expect(diff.summary).toBe('3 settings differ');
    expect(diff.counts.scoringOnly).toBe(1);

    const [effect, stage, score] = rows(diff);
    expect(effect).toMatchObject({ key: handoff.path, label: handoff.label, entity: handoff.entityLabel, changesRuns: true, where: { view: 'org' } });
    expect(effect?.delta).toMatch(/^\+2 d/);
    expect(stage).toMatchObject({ bText: '50%', where: { view: 'setup', tab: 'processes' } });
    expect(stage?.delta).toMatch(/^\+\d+(\.\d)? pts$/);
    expect(score).toMatchObject({ changesRuns: false, bText: '5' });

    const copied = applyCopy(base, stage?.edits ?? []);
    expect(copied).not.toBe(base);
    expect(rows(buildSetupDiff(copied, other)).map((r) => r.key)).toEqual([handoff.path, weight.path]);
  });

  it('flags a difference that only changes the scoring', () => {
    const diff = buildSetupDiff(base, setInput(variant('Scored'), weight.path, 5));
    expect(diff.scoringOnly).toBe(true);
    expect(diff.summary).toBe('1 setting differs · same simulated runs');
  });

  it('reports stages in a different order', () => {
    const process = base.processes[0];
    if (!process) throw new Error('no process');
    const other: Scenario = {
      ...variant('Reordered'),
      processes: base.processes.map((p) => (p.id === process.id ? { ...p, stages: [...p.stages].reverse() } : p)),
    };
    const diff = buildSetupDiff(base, other);
    const row = rows(diff).find((r) => r.kind === 'order');
    expect(row).toMatchObject({ area: 'processes', label: 'Order of stages', entity: process.name, edits: [] });
    expect(row?.aText).toBe(process.stages.map((s) => s.name).join(' → '));
    expect(row?.bText).toBe([...process.stages].reverse().map((s) => s.name).join(' → '));
    expect(diff.counts.settings).toBeGreaterThanOrEqual(1);
  });

  it('skips the copy check when asked to, keeping summary and counts', () => {
    const other = setInput(variant('Tuned'), defectChance.path, 0.5);
    const full = buildSetupDiff(base, other);
    const light = buildSetupDiff(base, other, { copy: false });
    expect(light.summary).toBe(full.summary);
    expect(light.counts).toEqual(full.counts);
    expect(rows(full)[0]?.edits).toHaveLength(1);
    expect(rows(light)[0]?.edits).toEqual([]);
  });

  it('lists the areas in the agreed order', () => {
    expect(SETUP_AREAS.map((a) => a.label)).toEqual([
      'Organization structure',
      'People',
      'Structure effects',
      'Rules',
      'Project',
      'Deliverables',
      'Processes and stages',
      'Milestones',
      'Scorecard',
    ]);
  });
});

describe('formatSetupDelta', () => {
  const { unit: _unit, ...plainDef } = handoff;
  const kind = (k: InputDef['kind']): InputDef => ({ ...plainDef, kind: k });
  it('gives the direction and size in the unit of the input', () => {
    expect(formatSetupDelta(kind('duration'), 4, 6)).toBe('+2 d (×1.5)');
    expect(formatSetupDelta(kind('duration'), 0, 2)).toBe('+2 d');
    expect(formatSetupDelta(kind('chance'), 0.2, 0.15)).toBe('-5 pts');
    expect(formatSetupDelta(kind('number'), 2, 1)).toBe('-1 (×0.5)');
    expect(formatSetupDelta(kind('money'), 1000, 2500)).toBe('+1,500 (×2.5)');
    expect(formatSetupDelta(kind('choice'), 'a', 'b')).toBeNull();
    expect(formatSetupDelta(kind('number'), 2, 2)).toBeNull();
    expect(formatSetupDelta(kind('number'), null, 2)).toBeNull();
  });
  it('compares estimates by scale, or by their most likely value', () => {
    const tri = (min: number, mode: number, max: number) => ({ kind: 'triangular', min, mode, max });
    expect(formatSetupDelta(kind('distribution'), tri(2, 4, 8), tri(3, 6, 12))).toBe('×1.5');
    expect(formatSetupDelta({ ...kind('distribution'), unit: 'working days' }, tri(2, 4, 8), tri(2, 5, 8))).toBe('most likely +1 d');
    expect(formatSetupDelta(kind('distribution'), tri(2, 4, 8), { kind: 'fixed', value: 4 })).toBeNull();
  });
});

describe('buildSetupMatrix', () => {
  it('has one column per variant and only rows where one differs, marking the cells that do', () => {
    const tuned = setInput(variant('Tuned'), defectChance.path, 0.5);
    const scored = setInput(setInput(variant('Scored'), weight.path, 5), defectChance.path, 0.6);
    const same = variant('Same');
    const matrix = buildSetupMatrix(base, [tuned, scored, same]);
    expect(matrix.variants.map((v) => v.name)).toEqual(['Matrix', 'Tuned', 'Scored', 'Same']);
    expect(matrix.areas.map((a) => a.id)).toEqual(['processes', 'scorecard']);
    const stage = matrix.areas[0]?.rows[0];
    expect(stage?.cells.map((c) => c.differs)).toEqual([false, true, true, false]);
    expect(stage?.cells[1]?.text).toBe('50%');
    expect(stage?.cells[3]?.text).toBe(stage?.cells[0]?.text);
    const score = matrix.areas[1]?.rows[0];
    expect(score?.cells.map((c) => c.differs)).toEqual([false, false, true, false]);
    expect(score?.changesRuns).toBe(false);
    expect(buildSetupMatrix(base, [same]).identical).toBe(true);
  });

  it('never claims a variant matches on people or groups it differs on, and folds rows that read alike', () => {
    const product = applyOrgPreset(variant('Product team'), 'product');
    const hybrid = applyOrgPreset(variant('Hybrid'), 'hybrid');
    const matrix = buildSetupMatrix(hybrid, [base, product]);
    const structure = matrix.areas.find((a) => a.id === 'structure')?.rows ?? [];
    // The team exists in the hybrid and the product team, not in the matrix.
    const team = structure.find((r) => r.entity === 'Sensor module rev B team');
    expect(team?.cells.map((c) => `${c.differs}:${c.text}`)).toEqual(['false:Exists', 'true:Not there', 'false:Exists']);
    const pools = structure.find((r) => r.entity === 'Test pool, Systems pool');
    expect(pools?.cells.map((c) => c.differs)).toEqual([false, true, true]);
    const people = matrix.areas.find((a) => a.id === 'people')?.rows ?? [];
    expect(people.map((r) => r.entity)).toEqual([
      'Electrical 1, Electrical 2',
      'Mechanical 1, Mechanical 2',
      'Firmware 1, Firmware 2',
      'Test 1',
      'Systems 1',
    ]);
    expect(people[0]?.cells.map((c) => c.differs)).toEqual([false, true, false]);
    expect(people[3]?.cells.map((c) => c.differs)).toEqual([false, true, true]);
  });
});

describe('whereLabel', () => {
  it('names the place in plain words', () => {
    expect(whereLabel({ view: 'org' })).toBe('Organization');
    expect(whereLabel({ view: 'setup', tab: 'processes' })).toBe('Setup › Processes');
  });
});
