/**
 * Pins the tuning of the sample scenario loosely, so an engine or model
 * change that breaks it (everyone idle, every score 0, presets all alike) is
 * noticed. The bands are wide on purpose; retune src/model/sample.ts and
 * these together if the model is changed deliberately.
 */
import { describe, expect, it } from 'vitest';
import { runBatch } from '../engine/batch';
import type { BatchResult, Scenario } from '../engine/types';
import { applyOrgPreset, PRESET_NAMES, sampleScenario, validateScenario } from './index';
import type { PresetName } from './index';

const RUNS = 400;

describe('sample scenario tuning', () => {
  const base = sampleScenario();
  const scenarios = {} as Record<PresetName, Scenario>;
  const results = {} as Record<PresetName, BatchResult>;
  for (const preset of PRESET_NAMES) {
    scenarios[preset] = applyOrgPreset(base, preset);
    results[preset] = runBatch(scenarios[preset], RUNS);
  }
  const score = (p: PresetName) => results[p].score.total;
  const mean = (p: PresetName, key: string) => results[p].stats[key]!.mean;
  const skillLoad = (p: PresetName): Record<string, number> => {
    const sums: Record<string, number[]> = {};
    for (const person of scenarios[p].org.people) (sums[person.skill] ??= []).push(results[p].meanUtilization[person.id]!);
    return Object.fromEntries(Object.entries(sums).map(([skill, v]) => [skill, v.reduce((a, b) => a + b, 0) / v.length]));
  };

  it('every preset validates cleanly', () => {
    for (const preset of PRESET_NAMES) expect(validateScenario(scenarios[preset])).toEqual([]);
  });

  it('the product team scores best and the matrix worst, both mid-range', () => {
    expect(score('product')).toBeGreaterThan(68);
    expect(score('product')).toBeLessThan(88);
    expect(score('matrix')).toBeGreaterThan(30);
    expect(score('matrix')).toBeLessThan(55);
    for (const preset of ['hybrid', 'functional'] as const) {
      expect(score(preset)).toBeLessThan(score('product') - 5);
      expect(score(preset)).toBeGreaterThan(score('matrix') + 5);
    }
  });

  it('no objective is pinned at 0 or 100 in every preset except quality', () => {
    for (const id of ['obj-prototype', 'obj-finish', 'obj-cost', 'obj-load']) {
      const scores = PRESET_NAMES.map((p) => results[p].score.objectives.find((o) => o.id === id)!.score);
      expect(Math.max(...scores) - Math.min(...scores), id).toBeGreaterThan(10);
    }
  });

  it('targets are reachable but not easy in the default matrix organization', () => {
    const odds = results.matrix.probOnTarget;
    expect(odds['obj-prototype']).toBeGreaterThan(0.15);
    expect(odds['obj-prototype']).toBeLessThan(0.6);
    expect(results.matrix.probOnSchedule).toBeGreaterThan(0.1);
    expect(results.matrix.probOnSchedule).toBeLessThan(0.6);
    expect(results.product.probOnSchedule).toBeGreaterThan(results.matrix.probOnSchedule + 0.2);
    expect(results.matrix.probOnBudget).toBeGreaterThan(0.1);
    expect(results.matrix.probOnBudget).toBeLessThan(0.6);
  });

  it('firmware is the busiest function, at about three quarters of the run; nobody is idle', () => {
    for (const preset of PRESET_NAMES) {
      const load = skillLoad(preset);
      const busiest = Object.keys(load).sort((a, b) => load[b]! - load[a]!)[0];
      expect(busiest, preset).toBe('firmware');
      expect(load['firmware'], preset).toBeGreaterThan(0.65);
      expect(load['firmware'], preset).toBeLessThan(0.95);
      for (const person of scenarios[preset].org.people) {
        expect(results[preset].meanUtilization[person.id], `${preset} ${person.name}`).toBeGreaterThan(0.08);
      }
    }
  });

  it('work visibly queues for the firmware engineers and for the systems engineer', () => {
    for (const preset of PRESET_NAMES) {
      const days = results[preset].meanStageDays!;
      const queued = Object.entries(days)
        .filter(([, d]) => d.queued >= 15)
        .map(([key]) => key);
      expect(queued.length, preset).toBeGreaterThanOrEqual(2);
      expect(results[preset].bottleneck, preset).toMatch(/^(fw\/fw-(code|review)|hw-mech\/me-req)$/);
      // the bottleneck is a queue for people, never the stage that only waits on a dependency
      expect(days[results[preset].bottleneck!]!.queued).toBeGreaterThan(days[results[preset].bottleneck!]!.blocked);
    }
  });

  it('the presets differ for the reasons the structures differ', () => {
    const cause = (p: PresetName) => results[p].meanCauseDays!;
    // hand-offs: none in a product team, halved by the project lead in a matrix
    expect(cause('product').handoff).toBe(0);
    expect(cause('matrix').handoff).toBeGreaterThan(5);
    expect(cause('functional').handoff).toBeGreaterThan(cause('matrix').handoff * 1.2);
    // approvals: 1, 2 and 3 levels; the hybrid team approves its own hardware gates
    expect(cause('functional').approval).toBeGreaterThan(cause('product').approval * 1.5);
    expect(cause('matrix').approval).toBeGreaterThan(cause('functional').approval * 1.2);
    expect(cause('hybrid').approval).toBeLessThan(cause('functional').approval * 0.85);
    // shared specialists: the systems and test engineers are held longer than they work
    const held = (p: PresetName, id: string) => results[p].meanCommitted![id]! / results[p].meanUtilization[id]!;
    expect(held('product', 'p-systems-1')).toBeCloseTo(1, 6);
    expect(held('functional', 'p-systems-1')).toBeGreaterThan(1.2);
    expect(held('functional', 'p-test-1')).toBeGreaterThan(1.2);
    // switching cost: the same work takes more working days in a matrix
    expect(cause('matrix').active).toBeGreaterThan(cause('functional').active * 1.08);
    // outcome: first prototype and finish in the order product < hybrid < functional < matrix
    for (const key of ['milestone:first-prototype', 'finishDay']) {
      expect(mean('product', key)).toBeLessThan(mean('hybrid', key) - 3);
      expect(mean('hybrid', key)).toBeLessThan(mean('functional', key));
      expect(mean('functional', key)).toBeLessThan(mean('matrix', key) - 3);
    }
    expect(mean('hybrid', 'milestone:first-prototype')).toBeLessThan(mean('functional', 'milestone:first-prototype') - 2);
  });
});
