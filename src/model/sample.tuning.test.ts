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

  it('every preset validates cleanly', () => {
    for (const preset of PRESET_NAMES) expect(validateScenario(scenarios[preset])).toEqual([]);
  });

  it('the product team scores best and the matrix worst, both mid-range', () => {
    expect(score('product')).toBeGreaterThan(68);
    expect(score('product')).toBeLessThan(86);
    expect(score('matrix')).toBeGreaterThan(30);
    expect(score('matrix')).toBeLessThan(55);
  });

  it('the hybrid sits visibly between the product team and the functional organization', () => {
    expect(score('hybrid')).toBeLessThan(score('product') - 3);
    expect(score('hybrid')).toBeGreaterThan(score('functional') + 3);
    expect(score('functional')).toBeGreaterThan(score('matrix') + 10);
  });

  it('no objective is pinned at 0 or 100 in every preset except quality', () => {
    for (const id of ['obj-prototype', 'obj-finish', 'obj-cost', 'obj-load']) {
      const scores = PRESET_NAMES.map((p) => results[p].score.objectives.find((o) => o.id === id)!.score);
      expect(Math.max(...scores) - Math.min(...scores), id).toBeGreaterThan(10);
    }
  });

  it('the load objective is met by the product team and not by the others', () => {
    const load = (p: PresetName) => results[p].score.objectives.find((o) => o.id === 'obj-load')!.score;
    const onTarget = (p: PresetName) => results[p].probOnTarget['obj-load']!;
    expect(load('product')).toBeGreaterThan(92);
    expect(onTarget('product')).toBeGreaterThan(0.72);
    expect(onTarget('product')).toBeLessThan(0.95);
    for (const preset of ['functional', 'matrix', 'hybrid'] as const) {
      expect(load(preset), preset).toBeLessThan(92);
      expect(load(preset), preset).toBeGreaterThan(50);
      expect(onTarget(preset), preset).toBeGreaterThan(0.3);
      expect(onTarget(preset), preset).toBeLessThan(onTarget('product') - 0.08);
    }
  });

  it('targets are reachable but not easy in the default matrix organization', () => {
    const odds = results.matrix.probOnTarget;
    expect(odds['obj-prototype']).toBeGreaterThan(0.15);
    expect(odds['obj-prototype']).toBeLessThan(0.6);
    expect(results.matrix.probOnSchedule).toBeGreaterThan(0.05);
    expect(results.matrix.probOnSchedule).toBeLessThan(0.4);
    expect(results.product.probOnSchedule).toBeGreaterThan(results.matrix.probOnSchedule + 0.2);
    expect(results.matrix.probOnBudget).toBeGreaterThan(0.1);
    expect(results.matrix.probOnBudget).toBeLessThan(0.6);
  });

  it('in a product team most people are busy 50-85% of the run; the test engineer works in bursts', () => {
    const busy = results.product.meanUtilization;
    const people = scenarios.product.org.people;
    const inRange = people.filter((p) => busy[p.id]! >= 0.5 && busy[p.id]! <= 0.85);
    expect(inRange.length).toBeGreaterThanOrEqual(7);
    for (const preset of PRESET_NAMES) {
      for (const person of scenarios[preset].org.people) {
        const share = results[preset].meanUtilization[person.id]!;
        expect(share, `${preset} ${person.name}`).toBeGreaterThan(person.skill === 'test' ? 0.15 : 0.42);
        expect(share, `${preset} ${person.name}`).toBeLessThan(0.85);
      }
    }
  });

  it('work visibly queues for the firmware and the electrical engineers', () => {
    for (const preset of PRESET_NAMES) {
      const days = results[preset].meanStageDays!;
      const queued = Object.entries(days)
        .filter(([, d]) => d.queued >= 15)
        .map(([key]) => key);
      expect(queued.length, preset).toBeGreaterThanOrEqual(2);
      expect(results[preset].bottleneck, preset).toMatch(/^(fw\/fw-(spec|code|review)|hw-mech\/me-check|hw-board\/hw-schematic)$/);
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
    // the hybrid team hands off only to and from its two pooled specialists
    expect(cause('hybrid').handoff).toBeLessThan(cause('functional').handoff * 0.9);
    // approvals: 1, 2 and 3 levels; the hybrid team approves its own hardware and firmware gates
    expect(cause('functional').approval).toBeGreaterThan(cause('product').approval * 1.5);
    expect(cause('matrix').approval).toBeGreaterThan(cause('functional').approval * 1.2);
    expect(cause('hybrid').approval).toBeLessThan(cause('functional').approval * 0.85);
    // shared specialists: the systems and test engineers are held longer than they work
    const held = (p: PresetName, id: string) => results[p].meanCommitted![id]! / results[p].meanUtilization[id]!;
    expect(held('product', 'p-systems-1')).toBeCloseTo(1, 6);
    expect(held('functional', 'p-systems-1')).toBeGreaterThan(1.05);
    expect(held('functional', 'p-test-1')).toBeGreaterThan(1.2);
    // switching cost: the same work takes more working days in a matrix
    expect(cause('matrix').active).toBeGreaterThan(cause('functional').active * 1.08);
    // outcome: first prototype and finish in the order product < hybrid < functional < matrix
    for (const key of ['milestone:first-prototype', 'finishDay']) {
      expect(mean('product', key)).toBeLessThan(mean('hybrid', key));
      expect(mean('hybrid', key)).toBeLessThan(mean('functional', key) - 2);
      expect(mean('functional', key)).toBeLessThan(mean('matrix', key) - 3);
    }
    expect(mean('product', 'finishDay')).toBeLessThan(mean('hybrid', 'finishDay') - 3);
  });
});
