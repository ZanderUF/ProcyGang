/** Static measures of an organization against the project's processes. Shown live while editing. */
import { approvalLevels, handoffFactor, hasTwoLeads } from '../engine/org';
import type { Scenario, Stage } from '../engine/types';

export interface StructureStats {
  /** Expected hand-offs between groups for one pass of every deliverable, weighted by how unconnected the groups are. */
  handoffs: number;
  peopleWithTwoLeads: number;
  sharedPeople: number;
  /** Most approval levels any one person's gate needs. */
  maxApprovalLevels: number;
  /** Groups other than the root. */
  groups: number;
}

function needsPerson(stage: Stage): boolean {
  return stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
}

export function structureStats(scenario: Scenario): StructureStats {
  const { org } = scenario;
  const people = org.people;
  const bySkill = new Map<string, typeof people>();
  for (const p of people) {
    const list = bySkill.get(p.skill);
    if (list) list.push(p);
    else bySkill.set(p.skill, [p]);
  }

  // Cost of each consecutive pair of person-requiring stages, per process.
  const perProcess = new Map<string, number>();
  for (const proc of scenario.processes) {
    const stages = proc.stages.filter(needsPerson);
    let total = 0;
    for (let i = 0; i + 1 < stages.length; i++) {
      const from = bySkill.get(stages[i]?.skill ?? '') ?? [];
      const to = bySkill.get(stages[i + 1]?.skill ?? '') ?? [];
      if (from.length === 0 || to.length === 0) continue;
      let best = 1;
      for (const a of from) {
        for (const b of to) {
          const f = handoffFactor(a, b);
          if (f < best) best = f;
        }
      }
      total += best;
    }
    perProcess.set(proc.id, total);
  }

  let handoffs = 0;
  for (const d of scenario.project.deliverables) handoffs += perProcess.get(d.processId) ?? 0;

  return {
    handoffs: Math.round(handoffs * 10) / 10,
    peopleWithTwoLeads: people.filter(hasTwoLeads).length,
    sharedPeople: people.filter((p) => p.shared).length,
    maxApprovalLevels: people.reduce((m, p) => Math.max(m, approvalLevels(org, p)), 0),
    groups: org.groups.filter((g) => g.parentId !== null).length,
  };
}
