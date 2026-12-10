/** Measures of an organization shown in the Organization view. Pure functions. */
import { approvalLevels } from '../../engine/org';
import type { Scenario, Stage } from '../../engine/types';

function needsPerson(stage: Stage): boolean {
  return stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
}

export interface ApprovalSummary {
  /**
   * Approval levels of a typical gate: the mean over every gate each
   * deliverable passes, taking the people who can do the stage before the
   * gate (the engine uses whoever worked on the item last). Falls back to the
   * mean over all people when no deliverable passes a gate. One decimal.
   */
  typical: number;
  /** Most levels any one person's gate needs. */
  max: number;
}

export function approvalSummary(scenario: Scenario): ApprovalSummary {
  const { org } = scenario;
  const levelOf = new Map(org.people.map((p) => [p.id, approvalLevels(org, p)]));
  const mean = (ns: number[]) => ns.reduce((a, b) => a + b, 0) / ns.length;
  const max = Math.max(0, ...levelOf.values());

  const perGate: number[] = [];
  for (const d of scenario.project.deliverables) {
    const stages = scenario.processes.find((p) => p.id === d.processId)?.stages ?? [];
    stages.forEach((stage, index) => {
      if (stage.kind !== 'gate') return;
      const before = stages.slice(0, index).reverse().find(needsPerson);
      const doers = org.people.filter((p) => before !== undefined && p.skill === before.skill);
      // A gate nobody worked towards takes one level in the engine.
      perGate.push(doers.length > 0 ? mean(doers.map((p) => levelOf.get(p.id) ?? 1)) : 1);
    });
  }
  const all = [...levelOf.values()];
  const typical = perGate.length > 0 ? mean(perGate) : all.length > 0 ? mean(all) : 0;
  return { typical: Math.round(typical * 10) / 10, max };
}

/**
 * The noun that goes with a number shown next to it: "1 level", "2 levels",
 * "1.5 levels", "0 levels". Only exactly 1 is singular.
 */
export function countNoun(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}
