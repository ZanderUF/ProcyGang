/** Pure, immutable edits to the project, processes, milestones and scorecard of a scenario. */
import type {
  Deliverable,
  DeliverableKind,
  Milestone,
  Objective,
  ProcessFlow,
  Project,
  Rules,
  Scenario,
  Scorecard,
  Stage,
  StageKind,
} from '../../engine/types';
import { markManual, newId, sameProcess } from '../../model';

/**
 * Every edit here returns its argument unchanged (the same object) when it
 * changes nothing, so the store records no undo step for it.
 */

/** Whether every field of `patch` already has that value in `current`. */
function unchanged<T extends object>(current: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).every((k) => patch[k] === current[k]);
}

/** Replace the one element with this id by `change(element)`; the same array if there is none or it did not change. */
function mapOne<T extends { id: string }>(list: T[], id: string, change: (item: T) => T): T[] {
  let changed = false;
  const next = list.map((item) => {
    if (item.id !== id) return item;
    const out = change(item);
    if (out !== item) changed = true;
    return out;
  });
  return changed ? next : list;
}

/** Keys of `patch` whose value differs from `current`. */
function changedKeys<T extends object>(current: T, patch: Partial<T>): string[] {
  return (Object.keys(patch) as (keyof T)[]).filter((k) => patch[k] !== current[k]).map(String);
}

/**
 * Names and labels are not model inputs, and lists are recorded item by item,
 * so changing them does not touch the recorded sources.
 */
const NOT_INPUTS: readonly string[] = ['name', 'label', 'type', 'kind', 'deliverables', 'milestones', 'stages', 'conditions'];

/** Mark the changed model inputs under `base` as entered by a user (see `Scenario.sources`). */
function manual(s: Scenario, base: string, keys: readonly string[]): Scenario {
  const paths = keys.filter((k) => !NOT_INPUTS.includes(k)).map((k) => (base === '' ? k : `${base}.${k}`));
  return paths.length === 0 ? s : markManual(s, paths);
}

export function patchProject(s: Scenario, patch: Partial<Project>): Scenario {
  if (unchanged(s.project, patch)) return s;
  return manual({ ...s, project: { ...s.project, ...patch } }, 'project', changedKeys(s.project, patch));
}

/** Set the random seed: a whole number of 0 or more. */
export function setSeed(s: Scenario, seed: number): Scenario {
  const next = Math.max(0, Math.round(seed));
  if (!Number.isFinite(next) || next === s.seed) return s;
  return manual({ ...s, seed: next }, '', ['seed']);
}

export function patchRules(s: Scenario, patch: Partial<Rules>): Scenario {
  if (unchanged(s.rules, patch)) return s;
  return manual({ ...s, rules: { ...s.rules, ...patch } }, 'rules', changedKeys(s.rules, patch));
}

export function setScorePercentile(s: Scenario, percentile: Scorecard['percentile']): Scenario {
  if (s.scorecard.percentile === percentile) return s;
  return manual({ ...s, scorecard: { ...s.scorecard, percentile } }, 'scorecard', ['percentile']);
}

// --- Deliverables ----------------------------------------------------------

export function patchDeliverable(s: Scenario, id: string, patch: Partial<Omit<Deliverable, 'id'>>): Scenario {
  const current = s.project.deliverables.find((d) => d.id === id);
  if (!current || unchanged(current, patch)) return s;
  const next = patchProject(s, {
    deliverables: mapOne(s.project.deliverables, id, (d) => {
      const out: Deliverable = { ...d, ...patch };
      // An optional field is removed, not stored as undefined, so the JSON stays clean.
      if (out.buildQuantity === undefined) delete out.buildQuantity;
      return out;
    }),
  });
  return manual(next, `deliverables.${id}`, changedKeys(current, patch));
}

/** Stage references that point into a deliverable's process, cleared when that process changes. */
function clearStageRefs(s: Scenario, deliverableId: string, keep: (stageId: string) => boolean): Scenario {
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
  if (deliverables.every((d, i) => d === s.project.deliverables[i])) {
    if (milestones.every((m, i) => m === s.project.milestones[i])) return s;
    return patchProject(s, { milestones });
  }
  if (milestones.every((m, i) => m === s.project.milestones[i])) return patchProject(s, { deliverables });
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
  if (!s.project.deliverables.some((d) => d.id === id)) return s;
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
  const processes = mapOne(s.processes, id, (p) => (unchanged(p, patch) ? p : { ...p, ...patch }));
  return processes === s.processes ? s : { ...s, processes };
}

/** Change what kind of deliverable a process is for. The deliverables that follow it change kind with it. */
export function setProcessKind(s: Scenario, id: string, kind: DeliverableKind): Scenario {
  const next = patchProcess(s, id, { kind });
  if (!next.project.deliverables.some((d) => d.processId === id && d.kind !== kind)) return next;
  return patchProject(next, {
    deliverables: next.project.deliverables.map((d) => (d.processId === id && d.kind !== kind ? { ...d, kind } : d)),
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
  if (!s.processes.some((p) => p.id === id)) return s;
  return { ...s, processes: s.processes.filter((p) => p.id !== id) };
}

export function patchStage(s: Scenario, processId: string, stageId: string, patch: Partial<Omit<Stage, 'id'>>): Scenario {
  const before = s.processes.find((p) => p.id === processId)?.stages.find((st) => st.id === stageId);
  if (!before || unchanged(before, patch)) return s;
  return manual(patchStageOnly(s, processId, stageId, patch), `processes.${processId}.stages.${stageId}`, changedKeys(before, patch));
}

function patchStageOnly(s: Scenario, processId: string, stageId: string, patch: Partial<Omit<Stage, 'id'>>): Scenario {
  const processes = mapOne(s.processes, processId, (p) => {
    const stages = mapOne(p.stages, stageId, (st) => {
      if (unchanged(st, patch)) return st;
      const next: Stage = { ...st, ...patch };
      // Optional fields are removed, not stored as undefined, so the JSON stays clean.
      for (const k of Object.keys(next) as (keyof Stage)[]) if (next[k] === undefined) delete next[k];
      return next;
    });
    return stages === p.stages ? p : { ...p, stages };
  });
  return processes === s.processes ? s : { ...s, processes };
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

function newStage(skill: string): Stage {
  return {
    id: newId('st'),
    name: 'New stage',
    kind: 'work',
    skill,
    effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
    defectProb: 0.1,
  };
}

/**
 * Add a work stage at `index` (0 = before the first stage; omitted or past
 * the end = after the last). Rework targets are ids, so loops around the new
 * stage now include it.
 */
export function insertStage(
  s: Scenario,
  processId: string,
  skill: string,
  index?: number,
): { scenario: Scenario; id: string } {
  const stage = newStage(skill);
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc) return { scenario: s, id: stage.id };
  const at = index === undefined ? proc.stages.length : Math.max(0, Math.min(proc.stages.length, Math.round(index)));
  const stages = [...proc.stages.slice(0, at), stage, ...proc.stages.slice(at)];
  return { scenario: patchProcess(s, processId, { stages }), id: stage.id };
}

/** Add a work stage after the last one. */
export function addStage(s: Scenario, processId: string, skill: string): { scenario: Scenario; id: string } {
  return insertStage(s, processId, skill);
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

/**
 * Move a stage so that it ends up at position `toIndex` (0-based, clamped).
 * Rework targets are not changed: a rework that now points forward is left
 * for validation to flag, because dropping it silently would lose a rule.
 */
export function moveStageTo(s: Scenario, processId: string, stageId: string, toIndex: number): Scenario {
  const proc = s.processes.find((p) => p.id === processId);
  if (!proc) return s;
  const from = proc.stages.findIndex((st) => st.id === stageId);
  const moving = proc.stages[from];
  if (!moving) return s;
  const to = Math.max(0, Math.min(proc.stages.length - 1, Math.round(toIndex)));
  if (to === from) return s;
  const stages = proc.stages.filter((st) => st.id !== stageId);
  stages.splice(to, 0, moving);
  return patchProcess(s, processId, { stages });
}

/** Move a stage one place earlier (-1) or later (1). */
export function moveStage(s: Scenario, processId: string, stageId: string, delta: -1 | 1): Scenario {
  const from = s.processes.find((p) => p.id === processId)?.stages.findIndex((st) => st.id === stageId) ?? -1;
  if (from < 0) return s;
  return moveStageTo(s, processId, stageId, from + delta);
}

/**
 * Set where a checking stage sends an item when it catches a defect
 * (undefined = no rework). Refused unless the target is an earlier stage of
 * the same process and the stage is a review, test or gate.
 */
export function setReworkTarget(s: Scenario, processId: string, stageId: string, targetId: string | undefined): Scenario {
  const proc = s.processes.find((p) => p.id === processId);
  const index = proc?.stages.findIndex((st) => st.id === stageId) ?? -1;
  const stage = proc?.stages[index];
  if (!proc || !stage) return s;
  if (targetId !== undefined) {
    if (stage.kind !== 'review' && stage.kind !== 'test' && stage.kind !== 'gate') return s;
    const target = proc.stages.findIndex((st) => st.id === targetId);
    if (target < 0 || target >= index) return s;
  }
  return patchStage(s, processId, stageId, { reworkTo: targetId });
}

/**
 * Replace a process by an edited version of it (same id), as the text editor
 * does. Deliverables that follow it change kind with it, and dependencies and
 * milestones that named a stage which is gone fall back to "first stage" /
 * "finished", exactly as when a stage is removed in the form.
 */
export function replaceProcess(s: Scenario, next: ProcessFlow): Scenario {
  const before = s.processes.find((p) => p.id === next.id);
  if (!before || sameProcess(before, next)) return s;
  let out = patchProcess(s, next.id, { name: next.name, stages: next.stages });
  out = setProcessKind(out, next.id, next.kind);
  const kept = new Set(next.stages.map((st) => st.id));
  if (before.stages.some((st) => !kept.has(st.id))) {
    for (const d of s.project.deliverables) {
      if (d.processId === next.id) out = clearStageRefs(out, d.id, (id) => kept.has(id));
    }
  }
  for (const stage of next.stages) {
    const old = before.stages.find((st) => st.id === stage.id);
    if (!old) continue;
    const keys = [...new Set([...Object.keys(old), ...Object.keys(stage)])] as (keyof Stage)[];
    const changed = keys.filter((k) => !sameValue(old[k], stage[k]));
    out = manual(out, `processes.${next.id}.stages.${stage.id}`, changed);
  }
  return out;
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

// --- Milestones ------------------------------------------------------------

export function patchMilestone(s: Scenario, id: string, patch: Partial<Omit<Milestone, 'id'>>): Scenario {
  return patchProject(s, {
    milestones: mapOne(s.project.milestones, id, (m) => (unchanged(m, patch) ? m : { ...m, ...patch })),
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
  if (!s.project.milestones.some((m) => m.id === id)) return s;
  return patchProject(s, { milestones: s.project.milestones.filter((m) => m.id !== id) });
}

/**
 * The milestone that stands for the first prototype, if there is one. The
 * model has no flag for it, so it is recognised by its id or name, as the
 * sample's `first-prototype` / "First prototype".
 */
export function firstPrototypeMilestone(s: Scenario): Milestone | undefined {
  const looksLike = (text: string) => /first[\s_-]*proto/i.test(text);
  return s.project.milestones.find((m) => looksLike(m.id)) ?? s.project.milestones.find((m) => looksLike(m.name));
}

/** Whether the project builds hardware but has no first-prototype milestone (FR-A14 expects one). */
export function needsFirstPrototype(s: Scenario): boolean {
  return s.project.deliverables.some((d) => d.kind === 'hardware') && firstPrototypeMilestone(s) === undefined;
}

/**
 * Add a "First prototype" milestone: every hardware deliverable has passed
 * the last test stage of its process (or is finished, if its process has no
 * test). Does nothing when there is one already or there is no hardware.
 */
export function addFirstPrototype(s: Scenario): Scenario {
  if (!needsFirstPrototype(s)) return s;
  const conditions = s.project.deliverables
    .filter((d) => d.kind === 'hardware')
    .map((d) => {
      const stages = s.processes.find((p) => p.id === d.processId)?.stages ?? [];
      const lastTest = [...stages].reverse().find((st) => st.kind === 'test');
      return lastTest ? { deliverableId: d.id, stageId: lastTest.id } : { deliverableId: d.id };
    });
  const taken = new Set(s.project.milestones.map((m) => m.id));
  const m: Milestone = {
    id: taken.has('first-prototype') ? newId('ms-first-prototype') : 'first-prototype',
    name: 'First prototype',
    conditions,
  };
  return patchProject(s, { milestones: [...s.project.milestones, m] });
}

// --- Scorecard -------------------------------------------------------------

export function patchObjective(s: Scenario, id: string, patch: Partial<Omit<Objective, 'id'>>): Scenario {
  const current = s.scorecard.objectives.find((o) => o.id === id);
  if (!current || unchanged(current, patch)) return s;
  const objectives = mapOne(s.scorecard.objectives, id, (o) => ({ ...o, ...patch }));
  return manual({ ...s, scorecard: { ...s.scorecard, objectives } }, `scorecard.objectives.${id}`, changedKeys(current, patch));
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
  if (!s.scorecard.objectives.some((o) => o.id === id)) return s;
  return {
    ...s,
    scorecard: { ...s.scorecard, objectives: s.scorecard.objectives.filter((o) => o.id !== id) },
  };
}
