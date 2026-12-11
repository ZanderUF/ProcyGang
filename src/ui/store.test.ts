import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleScenario, validateScenario } from '../model';
import { HISTORY_LIMIT, STORAGE_KEY, activeFamily, familyKey, familyOf, scenarioFamilies, useAppStore } from './store';

const st = () => useAppStore.getState();
const active = () => st().scenarios.find((s) => s.id === st().activeId)!;

beforeEach(() => st().resetToSample());

describe('store', () => {
  it('starts with the sample and a product-team variant', () => {
    expect(st().scenarios.map((s) => s.name)).toEqual(['Matrix', 'Product team']);
    expect(st().scenarios.map((s) => s.project.name)).toEqual([sampleScenario().project.name, sampleScenario().project.name]);
    expect(st().scenarios.map((s) => s.org.preset)).toEqual(['matrix', 'product']);
    expect(st().scenarios[1]!.basedOn).toBe(st().scenarios[0]!.id);
    expect(st().activeId).toBe(st().scenarios[0]!.id);
  });

  it('updates immutably and undoes / redoes per scenario', () => {
    const before = active();
    st().updateScenario(before.id, (s) => ({ ...s, seed: 99 }));
    expect(active().seed).toBe(99);
    expect(before.seed).toBe(1);
    st().updateScenario(before.id, (s) => ({ ...s, seed: 100 }));
    st().undo();
    expect(active().seed).toBe(99);
    st().undo();
    expect(active()).toBe(before);
    st().undo(); // nothing left
    expect(active()).toBe(before);
    st().redo();
    st().redo();
    expect(active().seed).toBe(100);
    // A new edit clears redo.
    st().undo();
    st().updateScenario(before.id, (s) => ({ ...s, seed: 5 }));
    st().redo();
    expect(active().seed).toBe(5);
    // The other scenario has its own, empty, history.
    const other = st().scenarios[1]!;
    st().undo(other.id);
    expect(st().scenarios[1]).toBe(other);
  });

  it('a recipe returning its argument is a no-op, and cannot change the id', () => {
    const id = st().activeId;
    st().updateScenario(id, (s) => s);
    expect(st().history[id]).toBeUndefined();
    st().updateScenario(id, (s) => ({ ...s, id: 'other' }));
    expect(active().id).toBe(id);
  });

  it('coalesces edits with the same key into one undo step', () => {
    const id = st().activeId;
    for (const v of [1, 2, 3]) {
      st().updateScenario(id, (s) => ({ ...s, effects: { ...s.effects, handoffDelayDays: v } }), 'slider');
    }
    expect(st().history[id]!.past).toHaveLength(1);
    st().undo();
    expect(active().effects.handoffDelayDays).toBe(1.5);
  });

  it('caps history', () => {
    const id = st().activeId;
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) st().updateScenario(id, (s) => ({ ...s, seed: i + 10 }));
    expect(st().history[id]!.past).toHaveLength(HISTORY_LIMIT);
  });

  it('adds, renames and deletes variants but never the last one', () => {
    const first = st().activeId;
    const id = st().addVariant(first, 'Functional');
    expect(st().activeId).toBe(id);
    st().applyPreset(id, 'functional');
    expect(active().org.preset).toBe('functional');
    st().undo();
    expect(active().org.preset).toBe('matrix');
    st().renameScenario(id, '  Renamed ');
    expect(active().name).toBe('Renamed');
    st().renameScenario(id, '   ');
    expect(active().name).toBe('Renamed');
    expect(st().addVariant(first, 'Renamed')).not.toBe('');
    expect(active().name).toBe('Renamed (2)');
    while (st().scenarios.length > 1) st().deleteScenario(st().activeId);
    const last = st().activeId;
    st().deleteScenario(last);
    expect(st().scenarios.map((s) => s.id)).toEqual([last]);
  });

  it('exports and imports, refusing bad input', () => {
    const json = st().exportScenario(st().activeId);
    expect(JSON.parse(json)).toEqual({ ...sampleScenario(), name: 'Matrix' });
    const res = st().importScenario(json);
    expect(res.ok).toBe(true);
    expect(st().scenarios).toHaveLength(3);
    expect(active().id).not.toBe(sampleScenario().id);
    expect(active().name).toBe('Matrix (2)');
    // The import is remembered until the user moves on, so the view can confirm it.
    expect(st().lastImport).toEqual({ id: active().id, name: 'Matrix (2)' });
    st().setView('setup');
    expect(st().lastImport).toBeNull();

    expect(st().importScenario('{not json')).toMatchObject({ ok: false });
    expect(st().importScenario('{"a":1}')).toMatchObject({ ok: false });
    expect(st().importScenario(JSON.stringify({ ...sampleScenario(), schemaVersion: 2 }))).toEqual({
      ok: false,
      error: 'This file is schema version 2; this build reads version 1.',
    });
    expect(st().importScenario('{"schemaVersion":"1"}')).toEqual({
      ok: false,
      error: 'schemaVersion must be the number 1.',
    });
    const broken = sampleScenario();
    broken.project.deliverables[0]!.processId = 'nope';
    const r = st().importScenario(JSON.stringify(broken));
    expect(r.ok).toBe(false);
    expect(st().scenarios).toHaveLength(3);
  });

  it('renaming to a name another scenario has appends a number', () => {
    const [a, b] = st().scenarios;
    st().renameScenario(b!.id, a!.name);
    expect(st().scenarios[1]!.name).toBe(`${a!.name} (2)`);
    // Renaming to its own name is a no-op, not "(2)".
    const before = st().scenarios[0];
    st().renameScenario(a!.id, a!.name);
    expect(st().scenarios[0]).toBe(before);
  });

  it('duplicates without piling up suffixes', () => {
    const first = st().activeId;
    st().duplicateScenario(first);
    expect(active().name).toBe('Matrix copy');
    expect(active().basedOn).toBe(first);
    st().duplicateScenario(st().activeId);
    expect(active().name).toBe('Matrix copy (2)');
    st().duplicateScenario(st().activeId);
    expect(active().name).toBe('Matrix copy (3)');
    expect(st().duplicateScenario('nope')).toBe('');
  });

  it('creates a new scenario that is ready to run and is not a copy', () => {
    const id = st().newScenario();
    expect(st().activeId).toBe(id);
    const s = active();
    expect(s.name).toBe('New scenario');
    expect(s.basedOn).toBeNull();
    expect(s.project.deliverables).toHaveLength(1);
    expect(s.processes).toHaveLength(1);
    expect(s.scorecard.objectives.length).toBeGreaterThan(0);
    // One person for every skill a stage needs.
    const needed = new Set(s.processes.flatMap((p) => p.stages.map((x) => x.skill)).filter(Boolean));
    expect(new Set(s.org.people.map((p) => p.skill))).toEqual(needed);
    expect(validateScenario(s).filter((i) => i.level === 'error')).toEqual([]);
    st().newScenario();
    expect(active().name).toBe('New scenario (2)');
    // Ids are not shared between two new scenarios.
    expect(active().processes[0]!.id).not.toBe(s.processes[0]!.id);
  });
});

describe('scenario families', () => {
  const names = (list: { name: string }[]) => list.map((s) => s.name);

  it('keeps a new scenario apart from the variants of another project', () => {
    // The sample: Matrix and its copy, Product team.
    expect(names(activeFamily(st()))).toEqual(['Matrix', 'Product team']);
    st().newScenario();
    expect(names(activeFamily(st()))).toEqual(['New scenario']);
    st().duplicateScenario(st().activeId);
    expect(names(activeFamily(st()))).toEqual(['New scenario', 'New scenario copy']);
    expect(scenarioFamilies(st().scenarios).map((f) => names(f.variants))).toEqual([
      ['Matrix', 'Product team'],
      ['New scenario', 'New scenario copy'],
    ]);
    // Same project name does not make two unrelated scenarios one family.
    const other = st().newScenario();
    st().updateScenario(other, (s) => ({ ...s, project: { ...s.project, name: sampleScenario().project.name } }));
    expect(names(activeFamily(st()))).toEqual(['New scenario (2)']);
  });

  it('follows copies of copies back to the first scenario', () => {
    const root = st().scenarios[0]!;
    const copy = st().duplicateScenario(st().scenarios[1]!.id);
    const copyOfCopy = st().duplicateScenario(copy);
    const all = st().scenarios;
    for (const s of all) expect(familyKey(s, all)).toBe(root.id);
    expect(familyOf(all.find((s) => s.id === copyOfCopy)!, all)).toHaveLength(4);
  });

  it('keeps the copies of a deleted scenario together', () => {
    const [root, product] = st().scenarios;
    const grandchild = st().duplicateScenario(product!.id);
    // Deleting the middle one: its copy moves up to the first scenario.
    st().deleteScenario(product!.id);
    expect(st().scenarios.find((s) => s.id === grandchild)?.basedOn).toBe(root!.id);
    expect(activeFamily(st())).toHaveLength(2);
    // Deleting the first one: the remaining copies are still one family.
    const sibling = st().duplicateScenario(root!.id);
    st().deleteScenario(root!.id);
    const all = st().scenarios;
    expect(all.map((s) => s.id).sort()).toEqual([grandchild, sibling].sort());
    expect(scenarioFamilies(all)).toHaveLength(1);
  });

  it('imports a file of a scenario that is still here as a variant of it', () => {
    const json = st().exportScenario(st().activeId);
    st().importScenario(json);
    expect(names(activeFamily(st()))).toEqual(['Matrix', 'Product team', 'Matrix (2)']);
    // A scenario that is not here comes in as a family of its own.
    st().importScenario(JSON.stringify({ ...sampleScenario(), id: 'elsewhere', name: 'Elsewhere' }));
    expect(names(activeFamily(st()))).toEqual(['Elsewhere']);
  });

  it('survives a loop in basedOn', () => {
    const [a, b] = st().scenarios;
    const looped = [{ ...a!, basedOn: b!.id }, b!];
    expect(familyOf(looped[0]!, looped)).toHaveLength(2);
  });
});

describe('persistence', () => {
  const data = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };

  beforeEach(() => {
    data.clear();
    vi.stubGlobal('localStorage', fakeStorage);
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  const fresh = async () => (await import('./store')).useAppStore;

  it('a reload keeps every edit, including ones made while the scenario has errors', async () => {
    const store = await fresh();
    const id = store.getState().activeId;
    // Break the scenario: a deliverable that uses a process that does not exist.
    store.getState().updateScenario(id, (s) => ({
      ...s,
      project: {
        ...s.project,
        deliverables: s.project.deliverables.map((d, i) => (i === 0 ? { ...d, processId: 'nope' } : d)),
      },
    }));
    const broken = store.getState().scenarios[0]!;
    expect(validateScenario(broken).some((i) => i.level === 'error')).toBe(true);
    // A later, unrelated edit made while the error is still there.
    store.getState().updateScenario(id, (s) => ({ ...s, project: { ...s.project, name: 'ZZZ renamed' } }));
    const edited = store.getState().scenarios;
    expect(JSON.parse(data.get(STORAGE_KEY)!).scenarios).toEqual(JSON.parse(JSON.stringify(edited)));

    vi.resetModules();
    const reloaded = await fresh();
    expect(reloaded).not.toBe(store);
    const again = reloaded.getState().scenarios;
    expect(again).toEqual(JSON.parse(JSON.stringify(edited)));
    expect(again[0]!.project.name).toBe('ZZZ renamed');
    expect(again[0]!.project.deliverables[0]!.processId).toBe('nope');
    expect(reloaded.getState().activeId).toBe(id);
  });

  it('discards saved data that is not a scenario and falls back to the sample', async () => {
    const good = { ...sampleScenario(), id: 'kept', name: 'Kept' };
    data.set(
      STORAGE_KEY,
      JSON.stringify({ version: 1, scenarios: [{ junk: true }, good, good], activeId: 'gone', view: 'org' }),
    );
    const store = await fresh();
    expect(store.getState().scenarios.map((s) => s.id)).toEqual(['kept']);
    expect(store.getState().activeId).toBe('kept');
    expect(store.getState().view).toBe('org');

    data.set(STORAGE_KEY, '{broken');
    vi.resetModules();
    const fallback = await fresh();
    expect(fallback.getState().scenarios.map((s) => s.name)).toEqual(['Matrix', 'Product team']);
  });
});

describe('replaceScenarios', () => {
  const extra = (id: string, name: string) => ({ ...sampleScenario(), id, name });

  it('swaps scenarios in place, makes the asked one active and drops their history', () => {
    const [matrix, product] = st().scenarios;
    st().updateScenario(matrix!.id, (s) => ({ ...s, seed: 3 }));
    st().newScenario('Other');
    const other = st().scenarios[2]!;
    st().replaceScenarios({ remove: [matrix!.id, product!.id], add: [extra('a', 'A'), extra('b', 'B')], activeId: 'b' });
    expect(st().scenarios.map((s) => s.id)).toEqual(['a', 'b', other.id]);
    expect(st().activeId).toBe('b');
    expect(st().history[matrix!.id]).toBeUndefined();
  });

  it('appends when nothing is removed and keeps the active scenario unless told otherwise', () => {
    const activeId = st().activeId;
    st().replaceScenarios({ remove: [], add: [extra('a', 'A')] });
    expect(st().scenarios.map((s) => s.name)).toEqual(['Matrix', 'Product team', 'A']);
    expect(st().activeId).toBe(activeId);
    st().replaceScenarios({ remove: [], add: [extra('b', 'B')], activeId: 'unknown' });
    expect(st().activeId).toBe(activeId);
  });

  it('moves on to an added scenario when the active one is removed', () => {
    const [matrix, product] = st().scenarios;
    st().setActive(product!.id);
    st().replaceScenarios({ remove: [product!.id], add: [extra('a', 'A')] });
    expect(st().scenarios.map((s) => s.id)).toEqual([matrix!.id, 'a']);
    expect(st().activeId).toBe('a');
    st().replaceScenarios({ remove: ['a'], add: [] });
    expect(st().activeId).toBe(matrix!.id);
  });

  it('never overwrites a scenario that stays, never empties the list, and can restore the same ids', () => {
    const [matrix, product] = st().scenarios;
    st().replaceScenarios({ remove: [], add: [{ ...matrix!, name: 'Impostor' }] });
    expect(st().scenarios).toEqual([matrix, product]);
    st().replaceScenarios({ remove: [matrix!.id, product!.id], add: [] });
    expect(st().scenarios).toEqual([matrix, product]);
    const earlier = { ...matrix!, seed: 42 };
    st().replaceScenarios({ remove: [matrix!.id], add: [earlier] });
    expect(st().scenarios).toEqual([earlier, product]);
  });
});
