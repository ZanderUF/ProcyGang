import { describe, expect, it } from 'vitest';
import { defaultValue, getInput, isChanged, listInputs, sampleScenario, setInput, validateScenario } from '../../model';
import { buildCatalog, changedText, countChanged, countChangedWhere, entityItems, sameInputValue, tierPaths } from './catalog';

describe('buildCatalog', () => {
  const scenario = sampleScenario();
  const catalog = buildCatalog(scenario, validateScenario(scenario));

  it('has every input of the scenario with the value, default and changed flag of the model', () => {
    const defs = listInputs(scenario);
    expect([...catalog.keys()]).toEqual(defs.map((d) => d.path));
    for (const def of defs) {
      const item = catalog.get(def.path);
      expect(item?.value, def.path).toEqual(getInput(scenario, def.path));
      expect(item?.fallback, def.path).toEqual(defaultValue(scenario, def));
      expect(item?.changed, def.path).toBe(isChanged(scenario, def));
    }
  });
  it('never marks an input without a default as changed', () => {
    for (const item of catalog.values()) if (item.fallback === undefined) expect(item.changed, item.def.path).toBe(false);
  });
  it('includes the gate time variability, as an advanced structure effect', () => {
    const item = catalog.get('constants.gateVariability');
    expect(item?.def.group).toBe('orgEffects');
    expect(item?.def.tier).toBe('advanced');
    expect(item?.changed).toBe(false);
    const edited = buildCatalog(setInput(scenario, 'constants.gateVariability', 0.6));
    expect(edited.get('constants.gateVariability')?.changed).toBe(true);
    expect(tierPaths(edited, 'constants')).toEqual({ basic: [], advanced: ['constants.gateVariability'] });
  });
  it('carries the validation message of an input and flags errors under it', () => {
    const person = scenario.org.people[0];
    if (!person) throw new Error('the sample has people');
    const path = `org.people.${person.id}.allocation`;
    const broken = setInput(scenario, path, 7);
    const item = buildCatalog(broken, validateScenario(broken)).get(path);
    expect(item?.error).toBeTruthy();
    expect(item?.invalid).toBe(true);
    expect(catalog.get(path)?.error).toBeUndefined();
    expect(catalog.get(path)?.invalid).toBe(false);
  });
  it('goes back to unchanged after a reset to the default', () => {
    const changed = [...catalog.values()].find((i) => i.changed && i.def.kind === 'chance');
    if (!changed) throw new Error('the sample has a changed chance');
    const reset = buildCatalog(setInput(scenario, changed.def.path, changed.fallback));
    expect(reset.get(changed.def.path)?.changed).toBe(false);
  });
});

describe('tiers and counts', () => {
  const scenario = sampleScenario();
  const catalog = buildCatalog(scenario);
  const person = scenario.org.people[0];
  if (!person) throw new Error('the sample has people');
  const base = `org.people.${person.id}`;

  it('splits the inputs of an entity by tier, in catalog order', () => {
    expect(tierPaths(catalog, base)).toEqual({
      basic: [`${base}.skill`, `${base}.groupId`, `${base}.allocation`],
      advanced: [
        `${base}.name`,
        `${base}.secondLeadGroupId`,
        `${base}.level`,
        `${base}.costPerDay`,
        `${base}.variability`,
        `${base}.errorFactor`,
        `${base}.shared`,
      ],
    });
    expect(tierPaths(catalog, base, ['name']).advanced).not.toContain(`${base}.name`);
    expect(tierPaths(catalog, 'org.effects').basic).toEqual([
      'org.effects.handoffDelayDays',
      'org.effects.approvalDaysPerLevel',
    ]);
  });
  it('counts the changed inputs of a set of paths and of a part of the catalog', () => {
    const paths = entityItems(catalog, base).map((i) => i.def.path);
    const expected = entityItems(catalog, base).filter((i) => i.changed).length;
    expect(countChanged(catalog, paths)).toBe(expected);
    expect(countChanged(catalog, ['no.such.path'])).toBe(0);
    expect(countChangedWhere(catalog, (def) => def.where.view === 'org')).toBe(
      [...catalog.values()].filter((i) => i.changed && i.def.where.view === 'org').length,
    );
    expect(changedText(3)).toBe('3 changed');
  });
});

describe('sameInputValue', () => {
  it('compares deeply and forgives rounding noise', () => {
    expect(sameInputValue(0.1 + 0.2, 0.3)).toBe(true);
    expect(sameInputValue(0.3, 0.31)).toBe(false);
    expect(sameInputValue({ kind: 'fixed', value: 2 }, { kind: 'fixed', value: 2 })).toBe(true);
    expect(sameInputValue({ kind: 'fixed', value: 2 }, { kind: 'fixed', value: 3 })).toBe(false);
    expect(sameInputValue([{ a: 1 }], [{ a: 1 }])).toBe(true);
    expect(sameInputValue(null, 0)).toBe(false);
    expect(sameInputValue(null, null)).toBe(true);
  });
});
