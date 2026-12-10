import { beforeEach, describe, expect, it } from 'vitest';
import { sampleScenario } from '../model';
import { HISTORY_LIMIT, useAppStore } from './store';

const st = () => useAppStore.getState();
const active = () => st().scenarios.find((s) => s.id === st().activeId)!;

beforeEach(() => st().resetToSample());

describe('store', () => {
  it('starts with the sample and a product-team variant', () => {
    expect(st().scenarios.map((s) => s.name)).toEqual(['Sensor module rev B', 'Product team']);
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
    expect(JSON.parse(json)).toEqual(sampleScenario());
    const res = st().importScenario(json);
    expect(res.ok).toBe(true);
    expect(st().scenarios).toHaveLength(3);
    expect(active().id).not.toBe(sampleScenario().id);
    expect(active().name).toBe('Sensor module rev B (2)');

    expect(st().importScenario('{not json')).toMatchObject({ ok: false });
    expect(st().importScenario('{"a":1}')).toMatchObject({ ok: false });
    expect(st().importScenario(JSON.stringify({ ...sampleScenario(), schemaVersion: 2 }))).toMatchObject({ ok: false });
    const broken = sampleScenario();
    broken.project.deliverables[0]!.processId = 'nope';
    const r = st().importScenario(JSON.stringify(broken));
    expect(r.ok).toBe(false);
    expect(st().scenarios).toHaveLength(3);
  });
});
