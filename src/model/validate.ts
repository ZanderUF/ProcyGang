/**
 * Checks a scenario for problems that would stop it running (errors) or make
 * its results misleading (warnings).
 *
 * `path` locates the problem for the editors, as dot-separated segments that
 * use ids rather than array positions, for example:
 *   processes.<processId>.stages.<stageId>.skill
 *   deliverables.<deliverableId>.dependsOn.<index>
 *   org.people.<personId>.allocation
 *   scorecard.objectives.<objectiveId>.worst
 */
import type { Scenario, Stage } from '../engine/types';

export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
  path?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Structural check for data from outside (storage, import): the fields the
 * rest of the code reads without guarding are present and of the right type.
 */
export function isScenarioLike(value: unknown): value is Scenario {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== 1) return false;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return false;
  if (typeof value.seed !== 'number') return false;
  const { project, processes, org, effects, rules, scorecard } = value;
  if (!isRecord(project) || typeof project.name !== 'string') return false;
  if (typeof project.targetDay !== 'number' || typeof project.budget !== 'number') return false;
  if (!Array.isArray(project.deliverables) || !Array.isArray(project.milestones)) return false;
  for (const d of project.deliverables as unknown[]) {
    if (!isRecord(d) || typeof d.id !== 'string' || typeof d.name !== 'string') return false;
    if (typeof d.processId !== 'string' || typeof d.size !== 'number') return false;
    if (typeof d.kind !== 'string' || typeof d.type !== 'string') return false;
    if (!Array.isArray(d.dependsOn)) return false;
    for (const dep of d.dependsOn as unknown[]) {
      if (!isRecord(dep) || typeof dep.deliverableId !== 'string') return false;
    }
  }
  for (const m of project.milestones as unknown[]) {
    if (!isRecord(m) || typeof m.id !== 'string' || typeof m.name !== 'string') return false;
    if (!Array.isArray(m.conditions)) return false;
    for (const c of m.conditions as unknown[]) {
      if (!isRecord(c) || typeof c.deliverableId !== 'string') return false;
    }
  }
  if (!Array.isArray(processes)) return false;
  for (const p of processes as unknown[]) {
    if (!isRecord(p) || typeof p.id !== 'string' || typeof p.name !== 'string') return false;
    if (typeof p.kind !== 'string' || !Array.isArray(p.stages)) return false;
    for (const s of p.stages as unknown[]) {
      if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return false;
      if (typeof s.kind !== 'string') return false;
    }
  }
  if (!isRecord(org) || !Array.isArray(org.groups) || !Array.isArray(org.people)) return false;
  if (typeof org.preset !== 'string') return false;
  for (const g of org.groups as unknown[]) {
    if (!isRecord(g) || typeof g.id !== 'string' || typeof g.name !== 'string') return false;
    if (typeof g.kind !== 'string' || typeof g.leadTitle !== 'string') return false;
    if (g.parentId !== null && typeof g.parentId !== 'string') return false;
  }
  for (const p of org.people as unknown[]) {
    if (!isRecord(p) || typeof p.id !== 'string' || typeof p.name !== 'string') return false;
    if (typeof p.skill !== 'string' || typeof p.groupId !== 'string') return false;
    for (const k of ['level', 'variability', 'errorFactor', 'allocation', 'costPerDay']) {
      if (typeof p[k] !== 'number') return false;
    }
  }
  if (!isRecord(effects)) return false;
  for (const k of [
    'handoffDelayDays',
    'handoffDefectProb',
    'approvalDaysPerLevel',
    'switchingCost',
    'pooledWaitDays',
    'multitaskPenalty',
  ]) {
    if (typeof effects[k] !== 'number') return false;
  }
  if (!isRecord(rules) || typeof rules.assignment !== 'string') return false;
  if (typeof rules.wipPerPerson !== 'number') return false;
  if (!isRecord(scorecard) || !Array.isArray(scorecard.objectives)) return false;
  if (typeof scorecard.percentile !== 'number') return false;
  for (const o of scorecard.objectives as unknown[]) {
    if (!isRecord(o) || typeof o.id !== 'string' || typeof o.label !== 'string') return false;
    if (typeof o.metric !== 'string') return false;
    for (const k of ['target', 'worst', 'weight']) if (typeof o[k] !== 'number') return false;
  }
  return true;
}

function needsPerson(stage: Stage): boolean {
  return stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
}

function duplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dup.add(id);
    seen.add(id);
  }
  return [...dup];
}

export function validateScenario(scenario: Scenario): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (message: string, path?: string) => issues.push({ level: 'error', message, path });
  const warning = (message: string, path?: string) =>
    issues.push({ level: 'warning', message, path });

  const { project, processes, org, scorecard, rules } = scenario;
  const skills = new Set(org.people.map((p) => p.skill));
  const processById = new Map(processes.map((p) => [p.id, p]));
  const deliverableById = new Map(project.deliverables.map((d) => [d.id, d]));

  // --- Processes -----------------------------------------------------------
  if (processes.length === 0) error('The scenario has no processes.', 'processes');
  for (const id of duplicates(processes.map((p) => p.id))) {
    error(`More than one process has the id "${id}".`, `processes.${id}`);
  }
  for (const proc of processes) {
    const base = `processes.${proc.id}`;
    if (proc.stages.length === 0) {
      error(`Process "${proc.name}" has no stages.`, `${base}.stages`);
    }
    for (const id of duplicates(proc.stages.map((s) => s.id))) {
      error(`Process "${proc.name}" has more than one stage with the id "${id}".`, `${base}.stages.${id}`);
    }
    proc.stages.forEach((stage, index) => {
      const sp = `${base}.stages.${stage.id}`;
      const where = `"${stage.name}" in "${proc.name}"`;
      if (needsPerson(stage)) {
        if (!stage.skill) {
          error(`Stage ${where} needs a skill.`, `${sp}.skill`);
        } else if (!skills.has(stage.skill)) {
          error(`Stage ${where} needs the skill "${stage.skill}", which nobody has.`, `${sp}.skill`);
        }
        if (!stage.effort) error(`Stage ${where} needs an effort.`, `${sp}.effort`);
      }
      if (stage.kind === 'wait' && !stage.leadTime) {
        error(`Wait stage ${where} needs a lead time.`, `${sp}.leadTime`);
      }
      if (stage.reworkTo !== undefined) {
        const target = proc.stages.findIndex((s) => s.id === stage.reworkTo);
        if (target < 0) {
          error(`Stage ${where} sends rework to a stage that is not in this process.`, `${sp}.reworkTo`);
        } else if (target >= index) {
          error(`Stage ${where} must send rework to an earlier stage.`, `${sp}.reworkTo`);
        }
      }
      for (const key of ['defectProb', 'catchProb'] as const) {
        const v = stage[key];
        if (v !== undefined && (!(v >= 0) || v > 1)) {
          error(`Stage ${where}: ${key === 'defectProb' ? 'defect' : 'catch'} probability must be between 0 and 1.`, `${sp}.${key}`);
        }
      }
      if (stage.wipLimit !== undefined && !(stage.wipLimit >= 1)) {
        error(`Stage ${where}: the WIP limit must be at least 1.`, `${sp}.wipLimit`);
      }
    });
  }

  // --- Deliverables --------------------------------------------------------
  for (const id of duplicates(project.deliverables.map((d) => d.id))) {
    error(`More than one deliverable has the id "${id}".`, `deliverables.${id}`);
  }
  for (const d of project.deliverables) {
    const base = `deliverables.${d.id}`;
    const proc = processById.get(d.processId);
    if (!proc) {
      error(`Deliverable "${d.name}" uses a process that does not exist.`, `${base}.processId`);
    }
    if (!(d.size > 0)) error(`Deliverable "${d.name}" needs a size above 0.`, `${base}.size`);
    d.dependsOn.forEach((dep, i) => {
      const dp = `${base}.dependsOn.${i}`;
      const upstream = deliverableById.get(dep.deliverableId);
      if (!upstream) {
        error(`Deliverable "${d.name}" depends on a deliverable that does not exist.`, dp);
        return;
      }
      if (upstream.id === d.id) {
        error(`Deliverable "${d.name}" depends on itself.`, dp);
      }
      if (dep.upstreamStageId !== undefined) {
        const up = processById.get(upstream.processId);
        if (up && !up.stages.some((s) => s.id === dep.upstreamStageId)) {
          error(`Deliverable "${d.name}" waits for a stage that "${upstream.name}" does not have.`, dp);
        }
      }
      if (dep.blockedStageId !== undefined && proc) {
        if (!proc.stages.some((s) => s.id === dep.blockedStageId)) {
          error(`A dependency of "${d.name}" blocks a stage that is not in its process.`, dp);
        }
      }
    });
  }

  // Dependency cycles, checked at stage level: an edge runs from each stage to
  // the next one of the same deliverable, and from the upstream stage of each
  // dependency to the stage it blocks. A cycle means the run would deadlock.
  {
    const key = (d: string, i: number) => `${d}\u0000${i}`;
    const edges = new Map<string, string[]>();
    const owner = new Map<string, string>();
    const add = (from: string, to: string) => {
      const list = edges.get(from);
      if (list) list.push(to);
      else edges.set(from, [to]);
    };
    for (const d of project.deliverables) {
      const n = Math.max(1, processById.get(d.processId)?.stages.length ?? 1);
      for (let i = 0; i < n; i++) {
        owner.set(key(d.id, i), d.id);
        if (i + 1 < n) add(key(d.id, i), key(d.id, i + 1));
      }
    }
    for (const d of project.deliverables) {
      const stages = processById.get(d.processId)?.stages ?? [];
      for (const dep of d.dependsOn) {
        const upstream = deliverableById.get(dep.deliverableId);
        if (!upstream) continue;
        const upStages = processById.get(upstream.processId)?.stages ?? [];
        let from = Math.max(0, upStages.length - 1);
        if (dep.upstreamStageId !== undefined) {
          const i = upStages.findIndex((s) => s.id === dep.upstreamStageId);
          if (i >= 0) from = i;
        }
        let to = 0;
        if (dep.blockedStageId !== undefined) {
          const i = stages.findIndex((s) => s.id === dep.blockedStageId);
          if (i >= 0) to = i;
        }
        add(key(upstream.id, from), key(d.id, to));
      }
    }
    const state = new Map<string, 1 | 2>();
    const inCycle = new Set<string>();
    for (const start of owner.keys()) {
      if (state.has(start)) continue;
      // Iterative depth-first search with an explicit path.
      const stack: { node: string; next: number }[] = [{ node: start, next: 0 }];
      state.set(start, 1);
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (!top) break;
        const out = edges.get(top.node) ?? [];
        const target = out[top.next];
        if (target === undefined) {
          state.set(top.node, 2);
          stack.pop();
          continue;
        }
        top.next += 1;
        const seen = state.get(target);
        if (seen === 1) {
          const from = stack.findIndex((f) => f.node === target);
          for (const f of stack.slice(Math.max(0, from))) {
            const o = owner.get(f.node);
            if (o !== undefined) inCycle.add(o);
          }
        } else if (seen === undefined) {
          state.set(target, 1);
          stack.push({ node: target, next: 0 });
        }
      }
    }
    if (inCycle.size > 0) {
      const names = [...inCycle].map((id) => `"${deliverableById.get(id)?.name ?? id}"`);
      for (const id of inCycle) {
        error(
          `Dependency cycle: ${names.join(', ')} wait on each other and would never finish.`,
          `deliverables.${id}.dependsOn`,
        );
      }
    }
  }

  // --- Milestones ----------------------------------------------------------
  for (const id of duplicates(project.milestones.map((m) => m.id))) {
    error(`More than one milestone has the id "${id}".`, `milestones.${id}`);
  }
  for (const m of project.milestones) {
    const base = `milestones.${m.id}`;
    if (m.conditions.length === 0) {
      warning(`Milestone "${m.name}" has no conditions, so it is reached on day 0.`, `${base}.conditions`);
    }
    m.conditions.forEach((c, i) => {
      const d = deliverableById.get(c.deliverableId);
      if (!d) {
        error(`Milestone "${m.name}" refers to a deliverable that does not exist.`, `${base}.conditions.${i}`);
        return;
      }
      if (c.stageId !== undefined) {
        const proc = processById.get(d.processId);
        if (proc && !proc.stages.some((s) => s.id === c.stageId)) {
          error(`Milestone "${m.name}" refers to a stage that "${d.name}" does not have.`, `${base}.conditions.${i}`);
        }
      }
    });
  }

  // --- Organization --------------------------------------------------------
  const groupIds = new Set(org.groups.map((g) => g.id));
  for (const id of duplicates(org.groups.map((g) => g.id))) {
    error(`More than one group has the id "${id}".`, `org.groups.${id}`);
  }
  const roots = org.groups.filter((g) => g.parentId === null);
  if (roots.length === 0) {
    error('The organization has no top group (a group with no parent).', 'org.groups');
  } else if (roots.length > 1) {
    error(
      `The organization has ${roots.length} top groups (${roots.map((g) => `"${g.name}"`).join(', ')}); it needs exactly one.`,
      'org.groups',
    );
  }
  for (const g of org.groups) {
    if (g.parentId !== null && !groupIds.has(g.parentId)) {
      error(`Group "${g.name}" reports to a group that does not exist.`, `org.groups.${g.id}.parentId`);
    }
  }
  // Reporting loops that never reach the top.
  for (const g of org.groups) {
    const seen = new Set<string>();
    let cur = g;
    let looped = false;
    while (cur.parentId !== null) {
      if (seen.has(cur.id)) {
        looped = true;
        break;
      }
      seen.add(cur.id);
      const parent = org.groups.find((x) => x.id === cur.parentId);
      if (!parent) break;
      cur = parent;
    }
    if (looped) {
      error(`Group "${g.name}" is in a reporting loop that never reaches the top.`, `org.groups.${g.id}.parentId`);
    }
  }
  for (const id of duplicates(org.people.map((p) => p.id))) {
    error(`More than one person has the id "${id}".`, `org.people.${id}`);
  }
  if (org.people.length === 0) error('The organization has no people.', 'org.people');
  for (const p of org.people) {
    const base = `org.people.${p.id}`;
    if (!groupIds.has(p.groupId)) {
      error(`${p.name} is in a group that does not exist.`, `${base}.groupId`);
    }
    if (p.secondLeadGroupId && !groupIds.has(p.secondLeadGroupId)) {
      error(`${p.name} has a second lead in a group that does not exist.`, `${base}.secondLeadGroupId`);
    }
    if (!(p.allocation > 0) || p.allocation > 1) {
      error(`${p.name}: allocation must be above 0% and at most 100%.`, `${base}.allocation`);
    }
    if (!(p.level > 0)) error(`${p.name}: level must be above 0.`, `${base}.level`);
  }

  // --- Rules and scorecard -------------------------------------------------
  if (!(rules.wipPerPerson >= 1)) {
    error('Items per person at once must be at least 1.', 'rules.wipPerPerson');
  }
  const milestoneIds = new Set(project.milestones.map((m) => m.id));
  for (const o of scorecard.objectives) {
    const base = `scorecard.objectives.${o.id}`;
    if (o.metric.startsWith('milestone:') && !milestoneIds.has(o.metric.slice('milestone:'.length))) {
      error(`Objective "${o.label}" scores a milestone that does not exist.`, `${base}.metric`);
    }
    if (o.worst <= o.target) {
      warning(
        `Objective "${o.label}": the worst value must be above the target, or every result scores the same.`,
        `${base}.worst`,
      );
    }
  }
  if (scorecard.objectives.length === 0) {
    warning('The scorecard has no objectives, so nothing is scored.', 'scorecard.objectives');
  } else if (scorecard.objectives.every((o) => !(o.weight > 0))) {
    warning('Every objective has weight 0, so the score is always 0.', 'scorecard.weights');
  }

  return issues;
}
