import { describe, expect, it } from 'vitest';
import type { Distribution, Scenario } from '../engine/types';
import { addGroup, addPerson } from '../ui/org/orgEdits';
import { addDeliverable, addObjective, addStage, setStageKind } from '../ui/setup/setupEdits';
import {
  BASIC_FIELDS,
  applyOrgPreset,
  defaultValue,
  diffInputs,
  formatInputValue,
  getInput,
  isChanged,
  listInputs,
  numericVariants,
  readInputs,
  sampleScenario,
  setInput,
  validateScenario,
} from './index';
import type { InputDef, InputKind } from './index';

const NUMERIC: readonly InputKind[] = ['chance', 'share', 'duration', 'effort', 'money', 'count', 'factor', 'spread', 'number'];

/** The scenario without what an edit changes besides the value itself: recorded sources and the preset name. */
function bare(s: Scenario): unknown {
  const { sources: _sources, ...rest } = s;
  return { ...rest, org: { ...s.org, preset: 'custom' } };
}

function find(s: Scenario, path: string): InputDef {
  const def = listInputs(s).find((d) => d.path === path);
  if (!def) throw new Error(`no input at ${path}`);
  return def;
}

/** A value of the right kind that differs from the current one, or undefined when there is none. */
function another(def: InputDef, value: unknown): unknown {
  const nudged = numericVariants({ ...def, rankable: true }, value);
  if (nudged) return nudged.high !== value ? nudged.high : nudged.low;
  switch (def.kind) {
    case 'choice':
      return def.options?.find((o) => o.value !== value)?.value;
    case 'flag':
      return value !== true;
    case 'text':
      return `${String(value)} x`;
    case 'list':
      return Array.isArray(value) && value.length > 0 ? [] : undefined;
    case 'count':
      return 3;
    default:
      return undefined;
  }
}

describe('listInputs', () => {
  const s = sampleScenario();
  const defs = listInputs(s);

  it('has unique paths, each its entity path plus the field', () => {
    expect(new Set(defs.map((d) => d.path)).size).toBe(defs.length);
    for (const d of defs) expect(d.path).toBe(d.entityPath === '' ? d.field : `${d.entityPath}.${d.field}`);
  });

  it('uses the path format of the validation issues and the recorded sources', () => {
    const paths = new Set(defs.map((d) => d.path));
    for (const path of [
      'seed',
      'project.targetDay',
      'project.budget',
      'deliverables.main-board.size',
      'processes.hw-board.stages.hw-review.catchProb',
      'processes.hw-board.stages.hw-schematic.effort',
      'org.people.p-systems-1.allocation',
      'org.groups.g-project.parentId',
      'org.effects.switchingCost',
      'constants.gateVariability',
      'rules.wipPerPerson',
      'scorecard.percentile',
      'scorecard.objectives.obj-cost.worst',
    ]) {
      expect(paths.has(path), path).toBe(true);
    }
    // Every issue on a broken scenario that names a single field points at a catalog input.
    let broken = setInput(s, 'project.targetDay', -1);
    broken = setInput(broken, 'org.people.p-systems-1.allocation', 4);
    broken = setInput(broken, 'processes.hw-board.stages.hw-review.catchProb', 2);
    broken = setInput(broken, 'org.effects.switchingCost', 7);
    broken = setInput(broken, 'scorecard.objectives.obj-cost.worst', 1);
    const issuePaths = validateScenario(broken).map((i) => i.path);
    expect(issuePaths.length).toBe(5);
    for (const path of issuePaths) expect(paths.has(path ?? ''), path).toBe(true);
  });

  it('labels entities in plain words', () => {
    expect(find(s, 'processes.hw-board.stages.hw-review.catchProb').entityLabel).toBe('Board process › Design review');
    expect(find(s, 'org.people.p-electrical-1.allocation').entityLabel).toBe('Electrical 1');
    expect(find(s, 'org.effects.handoffDelayDays').entityLabel).toBe('How strongly structure matters');
  });

  it('says where each input is edited', () => {
    expect(find(s, 'processes.hw-board.stages.hw-review.catchProb').where).toEqual({
      view: 'setup',
      tab: 'processes',
      entityId: 'hw-review',
      parentId: 'hw-board',
    });
    expect(find(s, 'org.people.p-electrical-1.allocation').where).toEqual({ view: 'org', entityId: 'p-electrical-1' });
    expect(find(s, 'rules.assignment').where).toEqual({ view: 'setup', tab: 'rules' });
  });

  it('lists only the fields a stage of that kind has', () => {
    const fields = (stageId: string) =>
      defs.filter((d) => d.group === 'stage' && d.where.entityId === stageId).map((d) => d.field);
    expect(fields('hw-schematic')).toEqual([
      'name',
      'kind',
      'skill',
      'effort',
      'defectProb',
      'reworkEffortFactor',
      'materialCost',
      'wipLimit',
    ]);
    expect(fields('hw-review')).toEqual(['name', 'kind', 'catchProb', 'reworkTo', 'materialCost', 'wipLimit']);
    expect(fields('hw-fab')).toEqual(['name', 'kind', 'leadTime', 'materialCost', 'wipLimit']);
  });

  it('assigns tiers from the one table', () => {
    for (const d of defs) expect(d.tier).toBe(BASIC_FIELDS[d.group].includes(d.field) ? 'basic' : 'advanced');
    const basic = (path: string) => find(s, path).tier === 'basic';
    expect(basic('processes.hw-board.stages.hw-schematic.defectProb')).toBe(true);
    expect(basic('processes.hw-board.stages.hw-fab.leadTime')).toBe(true);
    expect(basic('processes.hw-board.stages.hw-fab.materialCost')).toBe(false);
    expect(basic('org.people.p-electrical-1.allocation')).toBe(true);
    expect(basic('org.people.p-electrical-1.level')).toBe(false);
    expect(basic('org.effects.approvalDaysPerLevel')).toBe(true);
    expect(basic('org.effects.switchingCost')).toBe(false);
    expect(basic('scorecard.objectives.obj-cost.target')).toBe(true);
    expect(basic('scorecard.objectives.obj-cost.worst')).toBe(false);
  });

  it('flags what does not change the runs and what is not ranked', () => {
    expect(find(s, 'seed')).toMatchObject({ affectsSimulation: true, rankable: false });
    expect(find(s, 'scorecard.objectives.obj-cost.weight')).toMatchObject({ affectsSimulation: false, rankable: true });
    expect(find(s, 'project.name')).toMatchObject({ affectsSimulation: false, rankable: false });
    expect(find(s, 'project.targetDay')).toMatchObject({ affectsSimulation: false, rankable: false });
    expect(find(s, 'org.effects.handoffDelayDays')).toMatchObject({ affectsSimulation: true, rankable: true });
    for (const d of defs) if (d.group === 'scorecard') expect(d.affectsSimulation, d.path).toBe(false);
  });
});

describe('getInput and setInput', () => {
  const s = sampleScenario();
  const defs = listInputs(s);
  const values = readInputs(s);

  it('every input round-trips', () => {
    for (const def of defs) {
      const value = getInput(s, def.path);
      expect(value, def.path).not.toBeUndefined();
      expect(value, def.path).toEqual(values.get(def.path));
      // Writing the current value back changes nothing: the same object.
      expect(setInput(s, def.path, value), def.path).toBe(s);
      const other = another(def, value);
      if (other === undefined) continue;
      const next = setInput(s, def.path, other);
      expect(next, def.path).not.toBe(s);
      expect(getInput(next, def.path), def.path).toEqual(other);
    }
  });

  it('setting a numeric input changes exactly that value', () => {
    const numeric = defs.filter((d) => NUMERIC.includes(d.kind));
    expect(numeric.length).toBeGreaterThan(100);
    for (const def of numeric) {
      const value = values.get(def.path);
      const other = another(def, value);
      expect(other, def.path).not.toBeUndefined();
      const next = setInput(s, def.path, other);
      const after = readInputs(next);
      expect([...after.keys()], def.path).toEqual([...values.keys()]);
      for (const [path, v] of after) expect(v, `${def.path} -> ${path}`).toEqual(path === def.path ? other : values.get(path));
      // Setting it back gives the scenario it started from.
      expect(bare(setInput(next, def.path, value)), def.path).toEqual(bare(s));
    }
  });

  it('is immutable and ignores what it cannot use', () => {
    const before = structuredClone(s);
    const next = setInput(s, 'org.effects.switchingCost', 0.3);
    expect(s).toEqual(before);
    expect(next.effects.switchingCost).toBe(0.3);
    expect(next.processes).toBe(s.processes);
    expect(setInput(s, 'no.such.path', 1)).toBe(s);
    expect(getInput(s, 'no.such.path')).toBeUndefined();
    expect(setInput(s, 'project.budget', 'a lot')).toBe(s);
    expect(setInput(s, 'project.budget', Number.NaN)).toBe(s);
    expect(setInput(s, 'rules.assignment', 'random')).toBe(s);
    expect(setInput(s, 'processes.hw-board.stages.hw-schematic.effort', { kind: 'fixed' })).toBe(s);
    // A rework target must be an earlier stage of the same process.
    expect(setInput(s, 'processes.hw-board.stages.hw-review.reworkTo', 'hw-bringup')).toBe(s);
    expect(setInput(s, 'deliverables.main-board.processId', 'nowhere')).toBe(s);
    expect(setInput(s, 'org.people.p-systems-1.groupId', 'nowhere')).toBe(s);
    // A group cannot report to itself.
    expect(setInput(s, 'org.groups.g-project.parentId', 'g-project')).toBe(s);
  });

  it('stores optional values the way the editors do', () => {
    const cost = 'processes.hw-board.stages.hw-fab.materialCost';
    expect(setInput(s, cost, 0).processes[0]?.stages[2]).not.toHaveProperty('materialCost');
    const wip = 'processes.hw-board.stages.hw-fab.wipLimit';
    expect(getInput(s, wip)).toBeNull();
    const limited = setInput(s, wip, 2.4);
    expect(getInput(limited, wip)).toBe(2);
    expect(setInput(limited, wip, null).processes[0]?.stages[2]).not.toHaveProperty('wipLimit');
    const quantity = 'deliverables.main-board.buildQuantity';
    expect(getInput(s, quantity)).toBe(1);
    const built = setInput(s, quantity, 5);
    expect(built.project.deliverables.find((d) => d.id === 'main-board')?.buildQuantity).toBe(5);
    expect(setInput(built, quantity, 1).project.deliverables.find((d) => d.id === 'main-board')).not.toHaveProperty(
      'buildQuantity',
    );
    const gate = setInput(s, 'constants.gateVariability', 0.5);
    expect(gate.constants).toEqual({ gateVariability: 0.5 });
    expect(setInput(gate, 'constants.gateVariability', 0.3)).not.toHaveProperty('constants');
  });

  it('has the consequences the editors have', () => {
    // A change to the structure makes the organization custom; a person's own numbers do not.
    expect(setInput(s, 'org.people.p-systems-1.shared', false).org.preset).toBe('custom');
    expect(setInput(s, 'org.people.p-systems-1.level', 2).org.preset).toBe('matrix');
    // Moving someone into the group of their second lead leaves one lead.
    const moved = setInput(s, 'org.people.p-systems-1.groupId', 'g-project');
    expect(getInput(moved, 'org.people.p-systems-1.secondLeadGroupId')).toBeNull();
    // A stage that changes kind drops and gains fields exactly as the Kind field of the stage form does.
    const path = 'processes.hw-board.stages.hw-schematic.kind';
    expect(setInput(s, path, 'wait')).toEqual(setStageKind(s, 'hw-board', 'hw-schematic', 'wait', 'electrical'));
    // A deliverable takes the kind of its new process.
    const digital = setInput(s, 'deliverables.main-board.processId', 'fw');
    expect(digital.project.deliverables.find((d) => d.id === 'main-board')?.kind).toBe('digital');
  });

  it('records the input as entered by a user, unless told not to', () => {
    const path = 'org.people.p-systems-1.allocation';
    expect(setInput(s, path, 0.5).sources?.[path]).toEqual({ source: 'manual' });
    expect(setInput(s, path, 0.5, { recordSource: false }).sources).toBe(s.sources);
    expect(setInput(s, 'project.name', 'Other').sources).toBe(s.sources);
  });
});

describe('defaults', () => {
  const s = sampleScenario();

  /** The defaults of every input of one entity, by field. */
  function defaultsOf(scenario: Scenario, entityPath: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const def of listInputs(scenario)) {
      if (def.entityPath !== entityPath) continue;
      const value = defaultValue(scenario, def);
      if (value !== undefined) out[def.field] = value;
    }
    return out;
  }

  /** Nothing of this entity counts as changed, and its defaults are its values. */
  function expectFresh(scenario: Scenario, entityPath: string, fields: string[]): void {
    const defaults = defaultsOf(scenario, entityPath);
    expect(Object.keys(defaults).sort()).toEqual([...fields].sort());
    for (const def of listInputs(scenario)) {
      if (def.entityPath !== entityPath) continue;
      expect(isChanged(scenario, def), def.path).toBe(false);
      if (def.field in defaults) expect(getInput(scenario, def.path), def.path).toEqual(defaults[def.field]);
    }
  }

  it('equal what a newly added stage gets, of every kind', () => {
    const added = addStage(s, 'hw-board', 'electrical');
    const base = `processes.hw-board.stages.${added.id}`;
    expectFresh(added.scenario, base, ['effort', 'defectProb', 'reworkEffortFactor', 'materialCost', 'wipLimit']);
    const review = setInput(added.scenario, `${base}.kind`, 'review');
    expect(defaultsOf(review, base)).toMatchObject({ catchProb: 0.5 });
    expect(getInput(review, `${base}.catchProb`)).toBe(0.5);
    const wait = setInput(added.scenario, `${base}.kind`, 'wait');
    expect(getInput(wait, `${base}.leadTime`)).toEqual(defaultValue(wait, find(wait, `${base}.leadTime`)));
  });

  it('equal what a newly added person, group, deliverable and objective get', () => {
    const person = addPerson(s, 'g-project', null);
    expectFresh(person.scenario, `org.people.${person.id}`, [
      'level',
      'variability',
      'errorFactor',
      'allocation',
      'costPerDay',
      'shared',
    ]);
    const group = addGroup(s, 'g-root', 'function');
    expectFresh(group.scenario, `org.groups.${group.id}`, ['canApproveGates']);
    const deliverable = addDeliverable(s);
    expectFresh(deliverable.scenario, `deliverables.${deliverable.id}`, ['size', 'buildQuantity']);
    const scored = addObjective(s);
    const objective = scored.scorecard.objectives.at(-1);
    expectFresh(scored, `scorecard.objectives.${objective?.id}`, ['target', 'worst', 'weight']);
    // A target has a default only where the editor's one applies: an objective on the finish day.
    expect(defaultValue(s, find(s, 'scorecard.objectives.obj-cost.target'))).toBeUndefined();
  });

  it('of the organization effects and rules are the sample values', () => {
    for (const def of listInputs(s)) {
      if (def.group === 'orgEffects' || def.group === 'rules') {
        expect(defaultValue(s, def), def.path).toEqual(getInput(s, def.path));
        expect(isChanged(s, def), def.path).toBe(false);
      }
    }
    expect(isChanged(s, find(s, 'scorecard.percentile'))).toBe(false);
  });

  it('there is none for choices that say what a thing is: no stage shows as changed for its kind', () => {
    for (const def of listInputs(s)) {
      const structural =
        (def.group === 'stage' && (def.field === 'kind' || def.field === 'skill')) ||
        (def.group === 'person' && def.field === 'skill') ||
        (def.group === 'group' && def.field === 'kind') ||
        (def.group === 'process' && def.field === 'kind') ||
        (def.group === 'deliverable' && def.field === 'type') ||
        (def.group === 'scorecard' && def.field === 'metric');
      if (!structural) continue;
      expect(defaultValue(s, def), def.path).toBeUndefined();
      expect(isChanged(s, def), def.path).toBe(false);
    }
    // The sample has review, test, gate and wait stages: none of them is "changed" for that.
    const kinds = listInputs(s).filter((d) => d.group === 'stage' && d.field === 'kind');
    expect(new Set(kinds.map((d) => getInput(s, d.path))).size).toBeGreaterThan(1);
    const gate = setInput(s, 'processes.hw-board.stages.hw-review.kind', 'gate');
    expect(isChanged(gate, find(gate, 'processes.hw-board.stages.hw-review.kind'))).toBe(false);
  });

  it('there is none for names, references and project values', () => {
    for (const path of [
      'project.name',
      'project.targetDay',
      'seed',
      'deliverables.main-board.processId',
      'processes.hw-board.stages.hw-review.reworkTo',
      'org.people.p-systems-1.groupId',
      'org.groups.g-project.parentId',
    ]) {
      const def = find(s, path);
      expect(defaultValue(s, def), path).toBeUndefined();
      expect(isChanged(s, def), path).toBe(false);
    }
  });

  it('isChanged compares numbers with tolerance and distributions deeply', () => {
    const effect = 'org.effects.handoffDefectProb';
    expect(isChanged(setInput(s, effect, 0.1 + 0.2 - 0.25), find(s, effect))).toBe(false);
    expect(isChanged(setInput(s, effect, 0.06), find(s, effect))).toBe(true);
    const effort = 'processes.hw-mech.stages.me-check.effort';
    expect(isChanged(s, find(s, effort))).toBe(false);
    expect(isChanged(s, find(s, 'processes.hw-board.stages.hw-schematic.effort'))).toBe(true);
    const fixed: Distribution = { kind: 'fixed', value: 2 };
    expect(isChanged(setInput(s, effort, fixed), find(s, effort))).toBe(true);
  });
});

describe('formatInputValue', () => {
  const s = sampleScenario();
  const text = (path: string, value: unknown = getInput(s, path)) => formatInputValue(find(s, path), value);

  it('writes values in plain units', () => {
    expect(text('processes.hw-board.stages.hw-schematic.defectProb')).toBe('20%');
    expect(text('org.effects.switchingCost')).toBe('12%');
    expect(text('org.effects.switchingCost', 0.125)).toBe('12.5%');
    expect(text('project.targetDay', 15)).toBe('15 d');
    expect(text('processes.hw-board.stages.hw-bringup.effort')).toBe('3–5–8 person-days');
    expect(text('processes.hw-board.stages.hw-bringup.effort', { kind: 'fixed', value: 4 })).toBe('4 person-days');
    expect(text('processes.hw-board.stages.hw-fab.leadTime')).toBe('about 15 d (spread 0.25)');
    expect(text('project.budget', 1200)).toBe('1,200');
    expect(text('processes.hw-board.stages.hw-schematic.reworkEffortFactor')).toBe('×0.4');
    expect(text('rules.assignment')).toBe('Oldest first');
    expect(text('processes.hw-board.stages.hw-review.reworkTo')).toBe('Schematic & layout');
    expect(text('processes.hw-board.stages.hw-review.reworkTo', null)).toBe('Nowhere (no rework)');
    expect(text('processes.hw-board.stages.hw-fab.wipLimit')).toBe('none');
    expect(text('org.people.p-systems-1.shared')).toBe('Yes');
    expect(text('org.people.p-systems-1.groupId')).toBe('Systems');
    expect(text('scorecard.percentile')).toBe('P80: 4 runs in 5 are at least this good');
    expect(text('deliverables.main-board.dependsOn', [])).toBe('none');
    expect(text('deliverables.main-board.dependsOn', [{ deliverableId: 'x' }])).toBe('1 dependency');
  });
});

describe('numericVariants', () => {
  const s = sampleScenario();
  const defs = listInputs(s);
  const values = readInputs(s);

  it('gives a low and a high value within the limits of every numeric input', () => {
    let nudged = 0;
    for (const def of defs) {
      const value = values.get(def.path);
      const v = numericVariants(def, value);
      if (!NUMERIC.includes(def.kind) && def.kind !== 'distribution') {
        expect(v, def.path).toBeNull();
        continue;
      }
      if (!def.rankable || value === null) {
        expect(v, def.path).toBeNull();
        continue;
      }
      expect(v, def.path).not.toBeNull();
      if (!v) continue;
      nudged++;
      if (def.kind === 'distribution') continue;
      const low = v.low as number;
      const high = v.high as number;
      const now = value as number;
      expect(low, def.path).toBeLessThanOrEqual(now);
      expect(high, def.path).toBeGreaterThanOrEqual(now);
      expect(high, def.path).toBeGreaterThan(low);
      expect(low, def.path).toBeGreaterThanOrEqual(def.min ?? Number.NEGATIVE_INFINITY);
      expect(high, def.path).toBeLessThanOrEqual(def.max ?? Number.POSITIVE_INFINITY);
      if (def.kind === 'chance' || def.kind === 'share') {
        expect(low, def.path).toBeGreaterThanOrEqual(0);
        expect(high, def.path).toBeLessThanOrEqual(1);
        expect(high - low, def.path).toBeLessThanOrEqual(0.2 + 1e-9);
      }
      if (def.kind === 'count') {
        expect(Number.isInteger(low) && Number.isInteger(high), def.path).toBe(true);
      }
    }
    expect(nudged).toBeGreaterThan(100);
  });

  it('keeps every nudged scenario free of new problems', () => {
    const problems = validateScenario(s).length;
    for (const def of defs) {
      const v = numericVariants(def, values.get(def.path));
      if (!v) continue;
      for (const value of [v.low, v.high]) {
        const next = setInput(s, def.path, value, { recordSource: false });
        const errors = validateScenario(next).filter((i) => i.level === 'error');
        expect(errors, `${def.path} = ${JSON.stringify(value)}`).toEqual([]);
        expect(problems).toBe(0);
      }
    }
  });

  it('moves numbers by about a fifth, at least one step, and clamps', () => {
    const at = (path: string, value: unknown) => numericVariants(find(s, path), value);
    expect(at('org.people.p-systems-1.costPerDay', 1000)).toEqual({ low: 800, high: 1200 });
    expect(at('org.people.p-systems-1.costPerDay', 0)).toEqual({ low: 0, high: 50 });
    expect(at('rules.wipPerPerson', 1)).toEqual({ low: 1, high: 2 });
    expect(at('rules.wipPerPerson', 10)).toEqual({ low: 8, high: 10 });
    expect(at('org.people.p-systems-1.level', 3)).toEqual({ low: 2.4, high: 3 });
    expect(at('scorecard.objectives.obj-quality.target', 0)).toEqual({ low: 0, high: 1 });
  });

  it('moves chances by 0.05 to 0.1 and keeps them in range', () => {
    const at = (value: number) => numericVariants(find(s, 'processes.hw-board.stages.hw-review.catchProb'), value);
    expect(at(0.1)).toEqual({ low: 0.05, high: 0.15 });
    expect(at(0.4)).toEqual({ low: 0.32, high: 0.48 });
    expect(at(0.75)).toEqual({ low: 0.65, high: 0.85 });
    expect(at(0.98)).toEqual({ low: 0.88, high: 1 });
    expect(at(0)).toEqual({ low: 0, high: 0.05 });
    // An allocation never drops below the smallest the editor allows.
    expect(numericVariants(find(s, 'org.people.p-systems-1.allocation'), 0.08)).toEqual({ low: 0.05, high: 0.13 });
  });

  it('scales every point of a distribution', () => {
    const def = find(s, 'processes.hw-board.stages.hw-schematic.effort');
    expect(numericVariants(def, { kind: 'triangular', min: 10, mode: 20, max: 40 })).toEqual({
      low: { kind: 'triangular', min: 8, mode: 16, max: 32 },
      high: { kind: 'triangular', min: 12, mode: 24, max: 48 },
    });
    expect(numericVariants(def, { kind: 'fixed', value: 5 })).toEqual({
      low: { kind: 'fixed', value: 4 },
      high: { kind: 'fixed', value: 6 },
    });
    expect(numericVariants(def, { kind: 'lognormal', median: 15, sigma: 0.25 })).toEqual({
      low: { kind: 'lognormal', median: 12, sigma: 0.25 },
      high: { kind: 'lognormal', median: 18, sigma: 0.25 },
    });
  });

  it('has nothing for choices, text, flags, an empty value and the seed', () => {
    expect(numericVariants(find(s, 'rules.assignment'), 'fifo')).toBeNull();
    expect(numericVariants(find(s, 'project.name'), 'x')).toBeNull();
    expect(numericVariants(find(s, 'org.people.p-systems-1.shared'), true)).toBeNull();
    expect(numericVariants(find(s, 'processes.hw-board.stages.hw-fab.wipLimit'), null)).toBeNull();
    expect(numericVariants(find(s, 'seed'), 1)).toBeNull();
  });
});

describe('diffInputs', () => {
  const s = sampleScenario();

  it('finds nothing between a scenario and its copy', () => {
    expect(diffInputs(s, structuredClone(s))).toEqual([]);
  });

  it('lists the organization differences of another preset and nothing else', () => {
    const product = applyOrgPreset(s, 'product');
    const diff = diffInputs(s, product);
    expect(diff.length).toBeGreaterThan(0);
    for (const d of diff) expect(['person', 'group']).toContain(d.group);
    // One entry per person, in words.
    const moved = diff.filter((d) => d.type === 'moved');
    expect(moved.map((d) => d.entityId)).toEqual(s.org.people.map((p) => p.id));
    expect(moved.find((d) => d.entityId === 'p-systems-1')).toMatchObject({
      entityLabel: 'Systems 1',
      a: 'Systems, second lead Sensor module rev B, shared specialist',
      b: 'Sensor module rev B team',
    });
    expect(moved.find((d) => d.entityId === 'p-systems-1')?.defs.map((d) => d.field)).toEqual([
      'groupId',
      'secondLeadGroupId',
      'shared',
    ]);
    // One entry per group that only one side has; the top group is in both and the same.
    const only = diff.filter((d) => d.type === 'onlyIn');
    expect(only.filter((d) => d.onlyIn === 'a').map((d) => d.entityId)).toEqual(
      s.org.groups.filter((g) => g.id !== 'g-root').map((g) => g.id),
    );
    expect(only.filter((d) => d.onlyIn === 'b').map((d) => d.entityLabel)).toEqual(['Sensor module rev B team']);
    expect(diff.length).toBe(moved.length + only.length);
  });

  it('reports a changed value once, with both sides in plain units', () => {
    let b = setInput(s, 'org.effects.handoffDelayDays', 3);
    b = setInput(b, 'processes.hw-board.stages.hw-schematic.effort', { kind: 'fixed', value: 30 });
    b = setInput(b, 'rules.assignment', 'smallest-first');
    const diff = diffInputs(s, b);
    expect(diff.map((d) => (d.type === 'value' ? [d.def.path, d.aText, d.bText] : d.type))).toEqual([
      ['processes.hw-board.stages.hw-schematic.effort', '28–42–64 person-days', '30 person-days'],
      ['org.effects.handoffDelayDays', '1.5 d', '3 d'],
      ['rules.assignment', 'Oldest first', 'Smallest first'],
    ]);
  });

  it('reports an entity that only one side has once, not per field', () => {
    const added = addStage(s, 'fw', 'firmware');
    const withPerson = addPerson(added.scenario, 'g-project', null);
    const diff = diffInputs(s, withPerson.scenario);
    expect(diff).toEqual([
      { type: 'onlyIn', onlyIn: 'b', group: 'stage', entityId: added.id, entityLabel: 'Firmware process › New stage' },
      { type: 'onlyIn', onlyIn: 'b', group: 'person', entityId: withPerson.id, entityLabel: expect.any(String) },
    ]);
    expect(diffInputs(withPerson.scenario, s).map((d) => (d.type === 'onlyIn' ? d.onlyIn : d.type))).toEqual(['a', 'a']);
  });

  it('shows a field that one side does not have as a dash', () => {
    const b = setInput(s, 'processes.hw-board.stages.hw-fab.kind', 'gate');
    const diff = diffInputs(s, b);
    const lead = diff.find((d) => d.type === 'value' && d.def.field === 'leadTime');
    expect(lead).toMatchObject({ aText: 'about 15 d (spread 0.25)', bText: '–' });
    const caught = diff.find((d) => d.type === 'value' && d.def.field === 'catchProb');
    expect(caught).toMatchObject({ aText: '–', bText: '50%' });
  });
});
