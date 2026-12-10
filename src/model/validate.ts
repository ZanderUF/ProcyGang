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
 *   org.effects.<field>            (the organization-effect strengths)
 *   project.targetDay, project.budget, seed, rules.<field>, constants.<field>
 */
import type { Distribution, Scenario, Stage } from '../engine/types';
import { formatLimit, MAX_SEED, MAX_VARIABILITY } from './limits';

const STAGE_KINDS: readonly string[] = ['work', 'review', 'test', 'gate', 'wait'];
const ASSIGNMENT_POLICIES: readonly string[] = ['fifo', 'smallest-first', 'most-blocking-first'];
const FIXED_METRICS: readonly string[] = ['finishDay', 'cost', 'escapedDefects', 'peakUtilization'];

const EFFECT_FIELDS = [
  { key: 'handoffDelayDays', label: 'Hand-off delay', fraction: false },
  { key: 'handoffDefectProb', label: 'Hand-off defect probability', fraction: true },
  { key: 'approvalDaysPerLevel', label: 'Approval time per level', fraction: false },
  { key: 'switchingCost', label: 'Switching cost of two leads', fraction: true },
  { key: 'pooledWaitDays', label: 'Wait for a shared specialist', fraction: false },
  { key: 'multitaskPenalty', label: 'Multitasking penalty', fraction: true },
] as const;

export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
  path?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isDistributionLike(v: unknown): boolean {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'fixed':
      return typeof v.value === 'number';
    case 'triangular':
      return typeof v.min === 'number' && typeof v.mode === 'number' && typeof v.max === 'number';
    case 'lognormal':
      return typeof v.median === 'number' && typeof v.sigma === 'number';
    default:
      return false;
  }
}

function optional(v: unknown, type: 'number' | 'string'): boolean {
  return v === undefined || typeof v === type;
}

/**
 * What is wrong with a distribution, or undefined when it is usable. The
 * editors show the same text beside the field.
 */
export function distributionIssue(dist: Distribution): string | undefined {
  const finite = (...values: number[]) => values.every((v) => Number.isFinite(v));
  switch (dist.kind) {
    case 'fixed':
      if (!finite(dist.value)) return 'Needs a number.';
      return dist.value < 0 ? 'Must not be negative.' : undefined;
    case 'triangular':
      if (!finite(dist.min, dist.mode, dist.max)) return 'Needs three numbers.';
      if (dist.min < 0) return 'Minimum must not be negative.';
      if (dist.min > dist.mode || dist.mode > dist.max) return 'Needs minimum ≤ most likely ≤ maximum.';
      return undefined;
    case 'lognormal':
      if (!finite(dist.median, dist.sigma)) return 'Needs two numbers.';
      if (dist.median <= 0) return 'Median must be above 0.';
      if (dist.sigma < 0) return 'Spread must not be negative.';
      return undefined;
    default:
      return 'Unknown kind of estimate.';
  }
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
    if (!optional(d.buildQuantity, 'number')) return false;
    if (typeof d.kind !== 'string' || typeof d.type !== 'string') return false;
    if (!Array.isArray(d.dependsOn)) return false;
    for (const dep of d.dependsOn as unknown[]) {
      if (!isRecord(dep) || typeof dep.deliverableId !== 'string') return false;
      if (!optional(dep.upstreamStageId, 'string') || !optional(dep.blockedStageId, 'string')) return false;
    }
  }
  for (const m of project.milestones as unknown[]) {
    if (!isRecord(m) || typeof m.id !== 'string' || typeof m.name !== 'string') return false;
    if (!Array.isArray(m.conditions)) return false;
    for (const c of m.conditions as unknown[]) {
      if (!isRecord(c) || typeof c.deliverableId !== 'string') return false;
      if (!optional(c.stageId, 'string')) return false;
    }
  }
  if (!Array.isArray(processes)) return false;
  for (const p of processes as unknown[]) {
    if (!isRecord(p) || typeof p.id !== 'string' || typeof p.name !== 'string') return false;
    if (typeof p.kind !== 'string' || !Array.isArray(p.stages)) return false;
    for (const s of p.stages as unknown[]) {
      if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return false;
      if (typeof s.kind !== 'string') return false;
      if (!optional(s.skill, 'string') || !optional(s.reworkTo, 'string')) return false;
      for (const k of ['materialCost', 'defectProb', 'catchProb', 'reworkEffortFactor', 'wipLimit']) {
        if (!optional(s[k], 'number')) return false;
      }
      if (s.effort !== undefined && !isDistributionLike(s.effort)) return false;
      if (s.leadTime !== undefined && !isDistributionLike(s.leadTime)) return false;
    }
  }
  if (!isRecord(org) || !Array.isArray(org.groups) || !Array.isArray(org.people)) return false;
  if (typeof org.preset !== 'string') return false;
  for (const g of org.groups as unknown[]) {
    if (!isRecord(g) || typeof g.id !== 'string' || typeof g.name !== 'string') return false;
    if (typeof g.kind !== 'string' || typeof g.leadTitle !== 'string') return false;
    if (g.parentId !== null && typeof g.parentId !== 'string') return false;
    if (typeof g.canApproveGates !== 'boolean') return false;
  }
  for (const p of org.people as unknown[]) {
    if (!isRecord(p) || typeof p.id !== 'string' || typeof p.name !== 'string') return false;
    if (typeof p.skill !== 'string' || typeof p.groupId !== 'string') return false;
    for (const k of ['level', 'variability', 'errorFactor', 'allocation', 'costPerDay']) {
      if (typeof p[k] !== 'number') return false;
    }
    if (typeof p.shared !== 'boolean') return false;
    if (p.secondLeadGroupId !== undefined && p.secondLeadGroupId !== null && typeof p.secondLeadGroupId !== 'string') {
      return false;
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
  const { constants, sources } = value;
  if (constants !== undefined) {
    if (!isRecord(constants) || !optional(constants.gateVariability, 'number')) return false;
  }
  if (sources !== undefined) {
    if (!isRecord(sources)) return false;
    for (const v of Object.values(sources)) {
      if (!isRecord(v) || typeof v.source !== 'string' || !optional(v.note, 'string')) return false;
    }
  }
  return true;
}

function needsPerson(stage: Stage): boolean {
  return stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
}

/**
 * Names used more than once, compared without regard to case or surrounding
 * spaces. Empty names are skipped. Each entry carries the id of the second
 * thing that has the name, for the issue path.
 */
function duplicateNames(things: readonly { id: string; name: string }[]): { name: string; id: string; count: number }[] {
  const seen = new Map<string, { name: string; id: string; count: number }>();
  for (const t of things) {
    const key = t.name.trim().toLowerCase();
    if (key === '') continue;
    const entry = seen.get(key);
    if (!entry) seen.set(key, { name: t.name.trim(), id: '', count: 1 });
    else {
      entry.count += 1;
      if (entry.count === 2) entry.id = t.id;
    }
  }
  return [...seen.values()].filter((e) => e.count > 1);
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

  const { project, processes, org, scorecard, rules, effects } = scenario;
  const finite = (v: number) => typeof v === 'number' && Number.isFinite(v);
  /** Error unless v is a finite number >= 0 (and <= max when given). */
  const nonNegative = (v: number, what: string, path: string, max?: number): void => {
    if (!finite(v) || v < 0) error(`${what} must be a number of 0 or more.`, path);
    else if (max !== undefined && v > max) error(`${what} must be at most ${max}.`, path);
  };

  // --- Scenario and project ------------------------------------------------
  if (Number.isInteger(scenario.seed) && scenario.seed > MAX_SEED) {
    error(`The seed is too large: use a whole number from 0 to ${formatLimit(MAX_SEED)}.`, 'seed');
  } else if (!Number.isInteger(scenario.seed) || scenario.seed < 0) {
    error('The seed must be a whole number of 0 or more.', 'seed');
  }
  /** Warn about names used twice: the lists, charts and results tell things apart by name. */
  const warnDuplicateNames = (
    things: readonly { id: string; name: string }[],
    what: string,
    pathOf: (id: string) => string,
  ): void => {
    for (const d of duplicateNames(things)) {
      warning(`${d.count} ${what} are named "${d.name}". Give each its own name so they can be told apart.`, pathOf(d.id));
    }
  };
  if (!finite(project.targetDay) || project.targetDay <= 0) {
    error('The target finish must be a day above 0.', 'project.targetDay');
  }
  if (!finite(project.budget) || project.budget < 0) {
    error('The budget must be a number of 0 or more.', 'project.budget');
  }
  const skills = new Set(org.people.map((p) => p.skill));
  const processById = new Map(processes.map((p) => [p.id, p]));
  const deliverableById = new Map(project.deliverables.map((d) => [d.id, d]));

  // --- Processes -----------------------------------------------------------
  if (processes.length === 0) error('The scenario has no processes.', 'processes');
  for (const id of duplicates(processes.map((p) => p.id))) {
    error(`More than one process has the id "${id}".`, `processes.${id}`);
  }
  warnDuplicateNames(processes, 'processes', (id) => `processes.${id}.name`);
  for (const proc of processes) {
    const base = `processes.${proc.id}`;
    warnDuplicateNames(proc.stages, `stages of "${proc.name}"`, (id) => `${base}.stages.${id}.name`);
    if (proc.stages.length === 0) {
      error(`Process "${proc.name}" has no stages.`, `${base}.stages`);
    }
    for (const id of duplicates(proc.stages.map((s) => s.id))) {
      error(`Process "${proc.name}" has more than one stage with the id "${id}".`, `${base}.stages.${id}`);
    }
    proc.stages.forEach((stage, index) => {
      const sp = `${base}.stages.${stage.id}`;
      const where = `"${stage.name}" in "${proc.name}"`;
      if (!STAGE_KINDS.includes(stage.kind)) {
        error(`Stage ${where} has the unknown kind "${String(stage.kind)}".`, `${sp}.kind`);
      }
      for (const key of ['effort', 'leadTime'] as const) {
        const dist = stage[key];
        const problem = dist ? distributionIssue(dist) : undefined;
        if (problem) {
          error(`Stage ${where}, ${key === 'effort' ? 'effort' : 'lead time'}: ${problem}`, `${sp}.${key}`);
        }
      }
      if (stage.reworkEffortFactor !== undefined) {
        nonNegative(stage.reworkEffortFactor, `Stage ${where}: the rework effort factor`, `${sp}.reworkEffortFactor`);
      }
      if (stage.materialCost !== undefined) {
        nonNegative(stage.materialCost, `Stage ${where}: the material cost`, `${sp}.materialCost`);
      }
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
      if (stage.wipLimit !== undefined && !(finite(stage.wipLimit) && stage.wipLimit >= 1)) {
        error(`Stage ${where}: the WIP limit must be at least 1.`, `${sp}.wipLimit`);
      }
    });
  }

  // --- Deliverables --------------------------------------------------------
  for (const id of duplicates(project.deliverables.map((d) => d.id))) {
    error(`More than one deliverable has the id "${id}".`, `deliverables.${id}`);
  }
  warnDuplicateNames(project.deliverables, 'deliverables', (id) => `deliverables.${id}.name`);
  for (const d of project.deliverables) {
    const base = `deliverables.${d.id}`;
    const proc = processById.get(d.processId);
    if (!proc) {
      error(`Deliverable "${d.name}" uses a process that does not exist.`, `${base}.processId`);
    }
    if (!finite(d.size) || d.size <= 0) error(`Deliverable "${d.name}" needs a size above 0.`, `${base}.size`);
    if (d.buildQuantity !== undefined && (!finite(d.buildQuantity) || d.buildQuantity <= 0)) {
      error(`Deliverable "${d.name}" needs a build quantity above 0.`, `${base}.buildQuantity`);
    }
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
    // Each cycle is one strongly connected component of that graph with more
    // than one stage in it (Tarjan's algorithm, without recursion).
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const path: string[] = [];
    const cycles: string[][] = [];
    let counter = 0;
    for (const start of owner.keys()) {
      if (index.has(start)) continue;
      const work: { node: string; next: number }[] = [{ node: start, next: 0 }];
      index.set(start, counter);
      low.set(start, counter++);
      path.push(start);
      onStack.add(start);
      while (work.length > 0) {
        const top = work[work.length - 1] as { node: string; next: number };
        const out = edges.get(top.node) ?? [];
        const target = out[top.next];
        if (target !== undefined) {
          top.next += 1;
          if (!index.has(target)) {
            index.set(target, counter);
            low.set(target, counter++);
            path.push(target);
            onStack.add(target);
            work.push({ node: target, next: 0 });
          } else if (onStack.has(target)) {
            low.set(top.node, Math.min(low.get(top.node) as number, index.get(target) as number));
          }
          continue;
        }
        work.pop();
        const parent = work[work.length - 1];
        if (parent) low.set(parent.node, Math.min(low.get(parent.node) as number, low.get(top.node) as number));
        if (low.get(top.node) === index.get(top.node)) {
          const members: string[] = [];
          for (;;) {
            const node = path.pop() as string;
            onStack.delete(node);
            members.push(node);
            if (node === top.node) break;
          }
          if (members.length > 1) cycles.push(members);
        }
      }
    }
    const order = new Map(project.deliverables.map((d, i) => [d.id, i]));
    const reported = cycles
      .map((members) =>
        [...new Set(members.map((m) => owner.get(m) as string))].sort(
          (x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0),
        ),
      )
      .sort((x, y) => (order.get(x[0] as string) ?? 0) - (order.get(y[0] as string) ?? 0));
    for (const ids of reported) {
      const names = ids.map((id) => `"${deliverableById.get(id)?.name ?? id}"`);
      // A single deliverable can only loop through a dependency on itself,
      // which is already reported as "depends on itself".
      if (ids.length < 2) continue;
      error(
        `Dependency cycle: ${names.join(', ')} wait on each other and would never finish.`,
        `deliverables.${ids[0]}.dependsOn`,
      );
    }
  }

  // --- Milestones ----------------------------------------------------------
  for (const id of duplicates(project.milestones.map((m) => m.id))) {
    error(`More than one milestone has the id "${id}".`, `milestones.${id}`);
  }
  warnDuplicateNames(project.milestones, 'milestones', (id) => `milestones.${id}.name`);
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
  warnDuplicateNames(org.groups, 'groups', (id) => `org.groups.${id}.name`);
  warnDuplicateNames(org.people, 'people', (id) => `org.people.${id}.name`);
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
    if (p.secondLeadGroupId && p.secondLeadGroupId === p.groupId) {
      warning(
        `${p.name} has their own group as second lead; that counts as one lead.`,
        `${base}.secondLeadGroupId`,
      );
    }
    if (!(p.allocation > 0) || p.allocation > 1) {
      error(`${p.name}: allocation must be above 0% and at most 100%.`, `${base}.allocation`);
    }
    if (!finite(p.level) || p.level <= 0) error(`${p.name}: level must be above 0.`, `${base}.level`);
    // Not allowed above the engine's cap, so the stored value is the one simulated.
    if (finite(p.variability) && p.variability > MAX_VARIABILITY) {
      error(
        `${p.name}: variability must be at most ${MAX_VARIABILITY}. The simulation uses nothing higher, so a larger value would not be what is run.`,
        `${base}.variability`,
      );
    } else nonNegative(p.variability, `${p.name}: variability`, `${base}.variability`);
    nonNegative(p.errorFactor, `${p.name}: error factor`, `${base}.errorFactor`);
    nonNegative(p.costPerDay, `${p.name}: cost per day`, `${base}.costPerDay`);
  }

  // --- Organization effects ------------------------------------------------
  for (const f of EFFECT_FIELDS) {
    nonNegative(effects[f.key], f.label, `org.effects.${f.key}`, f.fraction ? 1 : undefined);
  }
  const gateVariability = scenario.constants?.gateVariability;
  if (gateVariability !== undefined) {
    nonNegative(gateVariability, 'Gate time variability', 'constants.gateVariability');
  }

  // --- Rules and scorecard -------------------------------------------------
  if (!finite(rules.wipPerPerson) || rules.wipPerPerson < 1) {
    error('Items per person at once must be at least 1.', 'rules.wipPerPerson');
  }
  if (!ASSIGNMENT_POLICIES.includes(rules.assignment)) {
    error(`"${String(rules.assignment)}" is not a way of choosing the next item.`, 'rules.assignment');
  }
  if (![50, 80, 90].includes(scorecard.percentile)) {
    error('The scorecard must score on the 50th, 80th or 90th percentile.', 'scorecard.percentile');
  }
  for (const id of duplicates(scorecard.objectives.map((o) => o.id))) {
    error(`More than one objective has the id "${id}".`, `scorecard.objectives.${id}`);
  }
  const milestoneIds = new Set(project.milestones.map((m) => m.id));
  for (const o of scorecard.objectives) {
    const base = `scorecard.objectives.${o.id}`;
    if (o.metric.startsWith('milestone:')) {
      if (!milestoneIds.has(o.metric.slice('milestone:'.length))) {
        error(`Objective "${o.label}" scores a milestone that does not exist.`, `${base}.metric`);
      }
    } else if (!FIXED_METRICS.includes(o.metric)) {
      error(`Objective "${o.label}" scores "${o.metric}", which is not a known measure.`, `${base}.metric`);
    }
    if (!finite(o.target)) error(`Objective "${o.label}" needs a number as target.`, `${base}.target`);
    if (!finite(o.worst)) error(`Objective "${o.label}" needs a number as worst value.`, `${base}.worst`);
    if (!finite(o.weight)) error(`Objective "${o.label}" needs a number as weight.`, `${base}.weight`);
    else if (o.weight < 0) {
      warning(`Objective "${o.label}" has a negative weight, which counts as 0.`, `${base}.weight`);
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
