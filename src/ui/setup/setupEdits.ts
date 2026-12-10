/** Pure, immutable edits to the project, processes, milestones and scorecard of a scenario. */
import type {
  Deliverable,
  DeliverableKind,
  Milestone,
  Objective,
  ProcessFlow,
  Project,
  Scenario,
  Stage,
  StageKind,
} from '../../engine/types';
import { newId } from '../../model';

export function patchProject(s: Scenario, patch: Partial<Project>): Scenario {
  return { ...s, project: { ...s.project, ...patch } };
}

// --- Deliverables ----------------------------------------------------------

export function patchDeliverable(s: Scenario, id: string, patch: Partial<Omit<Deliverable, 'id'>>): Scenario {
  return patchProject(s, {
    deliverables: s.project.deliverables.map((d) => (d.id === id ? { ...d, ...patch } : d)),
  });
}

/** Stage references that point into a deliverable's process, cleared when that process changes. */
function clearStageRefs(s: Scenario, deliverableId: string, keep: (stageId: string) => boolean): Scenario {
  const ok = (id: string | undefined) => (id !== undefined && keep(id) ? id : undefined);
  const strip = <T extends object>(o: T): T => {
    const copy = { ...o };
    for (const k of Object.keys(copy) as (keyof T)[]) if (copy[k] === undefined) delete copy[k];
    return copy;
  };
  const deliverables = s.project.deliverables.map((d) => ({
    ...d,
    dependsOn: d.dependsOn.map((dep) =>
      strip({
        ...dep,
        upstreamStageId: dep.deliverableId === deliverableId ? ok(dep.upstreamStageId) : dep.upstreamStageId,
        blockedStageId: d.id === deliverableId ? ok(dep.blockedStageId) : dep.blockedStageId,
      }),
    ),
  }));
  const milestones = s.project.milestones.map((m) => ({
    ...m,
    conditions: m.conditions.map((c) =>
      c.deliverableId === deliverableId ? strip({ ...c, stageId: ok(c.stageId) }) : c,
    ),
  }));
  return patchProject(s, { deliverables, milestones });
}

/** Change a deliverable's process. Stage references that no longer exist fall back to "first stage" / "finished". */
export function setDeliverableProcess(s: Scenario, id: string, processId: string): Scenario {
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc) return s;
  const stageIds = new Set(proc.stages.map((st) => st.id));
  const next = patchDeliverable(s, id, { processId, kind: proc.kind });
  return clearStageRefs(next, id, (stageId) => stageIds.has(stageId));
}

export function addDeliverable(s: Scenario): { scenario: Scenario; id: string } {
  const proc = s.processes[0];
  const d: Deliverable = {
    id: newId('d'),
    name: 'New deliverable',
    kind: proc?.kind ?? 'digital',
    type: proc?.kind === 'hardware' ? 'part' : 'document',
    processId: proc?.id ?? '',
    size: 1,
    dependsOn: [],
  };
  return { scenario: patchProject(s, { deliverables: [...s.project.deliverables, d] }), id: d.id };
}

/** Remove a deliverable, the dependencies on it and the milestone conditions that name it. */
export function removeDeliverable(s: Scenario, id: string): Scenario {
  return patchProject(s, {
    deliverables: s.project.deliverables
      .filter((d) => d.id !== id)
      .map((d) =>
        d.dependsOn.some((dep) => dep.deliverableId === id)
          ? { ...d, dependsOn: d.dependsOn.filter((dep) => dep.deliverableId !== id) }
          : d,
      ),
    milestones: s.project.milestones.map((m) =>
      m.conditions.some((c) => c.deliverableId === id)
        ? { ...m, conditions: m.conditions.filter((c) => c.deliverableId !== id) }
        : m,
    ),
  });
}

// --- Processes and stages --------------------------------------------------

export function patchProcess(s: Scenario, id: string, patch: Partial<Omit<ProcessFlow, 'id'>>): Scenario {
  return { ...s, processes: s.processes.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export function setProcessKind(s: Scenario, id: string, kind: DeliverableKind): Scenario {
  const next = patchProcess(s, id, { kind });
  return patchProject(next, {
    deliverables: next.project.deliverables.map((d) => (d.processId === id ? { ...d, kind } : d)),
  });
}

export function addProcess(s: Scenario, skill: string): { scenario: Scenario; id: string } {
  const id = newId('proc');
  const proc: ProcessFlow = {
    id,
    name: 'New process',
    kind: 'digital',
    stages: [
      {
        id: newId('st'),
        name: 'Work',
        kind: 'work',
        skill,
        effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
        defectProb: 0.1,
      },
    ],
  };
  return { scenario: { ...s, processes: [...s.processes, proc] }, id };
}

export function processUsers(s: Scenario, id: string): Deliverable[] {
  return s.project.deliverables.filter((d) => d.processId === id);
}

export function removeProcess(s: Scenario, id: string): Scenario {
  if (s.processes.length <= 1 || processUsers(s, id).length > 0) return s;
  return { ...s, processes: s.processes.filter((p) => p.id !== id) };
}

export function patchStage(s: Scenario, processId: string, stageId: string, patch: Partial<Omit<Stage, 'id'>>): Scenario {
  return {
    ...s,
    processes: s.processes.map((p) =>
      p.id === processId
        ? {
            ...p,
            stages: p.stages.map((st) => {
              if (st.id !== stageId) return st;
              const next: Stage = { ...st, ...patch };
              // Optional fields are removed, not stored as undefined, so the JSON stays clean.
              for (const k of Object.keys(next) as (keyof Stage)[]) if (next[k] === undefined) delete next[k];
              return next;
            }),
          }
        : p,
    ),
  };
}

/** Change a stage's kind, dropping the fields the new kind does not use and adding defaults for the ones it needs. */
export function setStageKind(s: Scenario, processId: string, stageId: string, kind: StageKind, defaultSkill: string): Scenario {
  const stage = s.processes.find((p) => p.id === processId)?.stages.find((st) => st.id === stageId);
  if (!stage || stage.kind === kind) return s;
  const person = kind === 'work' || kind === 'review' || kind === 'test';
  const checks = kind === 'review' || kind === 'test' || kind === 'gate';
  return patchStage(s, processId, stageId, {
    kind,
    skill: person ? (stage.skill ?? defaultSkill) : undefined,
    effort: person ? (stage.effort ?? { kind: 'triangular', min: 1, mode: 2, max: 4 }) : undefined,
    leadTime: kind === 'wait' ? (stage.leadTime ?? { kind: 'lognormal', median: 10, sigma: 0.3 }) : undefined,
    defectProb: kind === 'work' ? (stage.defectProb ?? 0.1) : undefined,
    catchProb: checks ? (stage.catchProb ?? 0.5) : undefined,
    reworkTo: checks ? stage.reworkTo : undefined,
    reworkEffortFactor: person ? stage.reworkEffortFactor : undefined,
  });
}

export function addStage(s: Scenario, processId: string, skill: string): { scenario: Scenario; id: string } {
  const id = newId('st');
  const stage: Stage = {
    id,
    name: 'New stage',
    kind: 'work',
    skill,
    effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
    defectProb: 0.1,
  };
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc) return { scenario: s, id };
  return { scenario: patchProcess(s, processId, { stages: [...proc.stages, stage] }), id };
}

/**
 * Remove a stage. Rework that pointed at it is switched off, and dependencies
 * and milestone conditions that named it fall back to "first stage" / "finished".
 */
export function removeStage(s: Scenario, processId: string, stageId: string): Scenario {
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc || !proc.stages.some((st) => st.id === stageId)) return s;
  const stages = proc.stages
    .filter((st) => st.id !== stageId)
    .map((st) => {
      if (st.reworkTo !== stageId) return st;
      const { reworkTo: _removed, ...rest } = st;
      return rest;
    });
  let next = patchProcess(s, processId, { stages });
  for (const d of s.project.deliverables) {
    if (d.processId === processId) next = clearStageRefs(next, d.id, (id) => id !== stageId);
  }
  return next;
}

export function moveStage(s: Scenario, processId: string, stageId: string, delta: -1 | 1): Scenario {
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc) return s;
  const from = proc.stages.findIndex((st) => st.id === stageId);
  const to = from + delta;
  const moving = proc.stages[from];
  if (!moving || to < 0 || to >= proc.stages.length) return s;
  const stages = proc.stages.filter((st) => st.id !== stageId);
  stages.splice(to, 0, moving);
  return patchProcess(s, processId, { stages });
}

// --- Milestones ------------------------------------------------------------

export function patchMilestone(s: Scenario, id: string, patch: Partial<Omit<Milestone, 'id'>>): Scenario {
  return patchProject(s, {
    milestones: s.project.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)),
  });
}

export function addMilestone(s: Scenario): Scenario {
  const first = s.project.deliverables[0];
  const m: Milestone = {
    id: newId('ms'),
    name: 'New milestone',
    conditions: first ? [{ deliverableId: first.id }] : [],
  };
  return patchProject(s, { milestones: [...s.project.milestones, m] });
}

export function removeMilestone(s: Scenario, id: string): Scenario {
  return patchProject(s, { milestones: s.project.milestones.filter((m) => m.id !== id) });
}

// --- Scorecard -------------------------------------------------------------

export function patchObjective(s: Scenario, id: string, patch: Partial<Omit<Objective, 'id'>>): Scenario {
  return {
    ...s,
    scorecard: {
      ...s.scorecard,
      objectives: s.scorecard.objectives.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    },
  };
}

export function addObjective(s: Scenario): Scenario {
  const o: Objective = {
    id: newId('obj'),
    label: 'Finish date',
    metric: 'finishDay',
    target: s.project.targetDay,
    worst: Math.round(s.project.targetDay * 1.5),
    weight: 1,
  };
  return { ...s, scorecard: { ...s.scorecard, objectives: [...s.scorecard.objectives, o] } };
}

export function removeObjective(s: Scenario, id: string): Scenario {
  return {
    ...s,
    scorecard: { ...s.scorecard, objectives: s.scorecard.objectives.filter((o) => o.id !== id) },
  };
}
