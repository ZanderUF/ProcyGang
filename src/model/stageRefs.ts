import type { Scenario } from '../engine/types';

/**
 * Clear the stage references that point into one deliverable's process and
 * are no longer kept: dependencies fall back to "first stage" / "finished",
 * milestone conditions to "finished". Used when a deliverable changes process
 * and when a stage is removed. Returns the same object when nothing changes.
 */
export function clearStageRefs(s: Scenario, deliverableId: string, keep: (stageId: string) => boolean): Scenario {
  const ok = (id: string | undefined) => (id !== undefined && keep(id) ? id : undefined);
  const strip = <T extends object>(o: T): T => {
    const copy = { ...o };
    for (const k of Object.keys(copy) as (keyof T)[]) if (copy[k] === undefined) delete copy[k];
    return copy;
  };
  const deliverables = s.project.deliverables.map((d) => {
    let touched = false;
    const dependsOn = d.dependsOn.map((dep) => {
      const upstreamStageId = dep.deliverableId === deliverableId ? ok(dep.upstreamStageId) : dep.upstreamStageId;
      const blockedStageId = d.id === deliverableId ? ok(dep.blockedStageId) : dep.blockedStageId;
      if (upstreamStageId === dep.upstreamStageId && blockedStageId === dep.blockedStageId) return dep;
      touched = true;
      return strip({ ...dep, upstreamStageId, blockedStageId });
    });
    return touched ? { ...d, dependsOn } : d;
  });
  const milestones = s.project.milestones.map((m) => {
    let touched = false;
    const conditions = m.conditions.map((c) => {
      if (c.deliverableId !== deliverableId || ok(c.stageId) === c.stageId) return c;
      touched = true;
      return strip({ ...c, stageId: undefined });
    });
    return touched ? { ...m, conditions } : m;
  });
  const sameDeliverables = deliverables.every((d, i) => d === s.project.deliverables[i]);
  const sameMilestones = milestones.every((m, i) => m === s.project.milestones[i]);
  if (sameDeliverables && sameMilestones) return s;
  return {
    ...s,
    project: {
      ...s.project,
      ...(sameDeliverables ? {} : { deliverables }),
      ...(sameMilestones ? {} : { milestones }),
    },
  };
}
