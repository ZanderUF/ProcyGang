/**
 * The catalog of a scenario's editable inputs: one description per input
 * (what it is, where it is edited, its limits, how basic it is), with
 * generic read, write, default, format, nudge and compare. Pure data and
 * functions, no UI.
 *
 * PATH FORMAT. Dot-separated segments that use ids, never array positions.
 * It is the format `Scenario.sources`, `markManual` and the validation issues
 * (`ValidationIssue.path`) already use, so a path from the catalog can be
 * looked up in any of them:
 *
 *   seed
 *   project.<field>                                   project.targetDay
 *   deliverables.<deliverableId>.<field>              deliverables.main-board.size
 *   processes.<processId>.<field>                     processes.hw-board.name
 *   processes.<processId>.stages.<stageId>.<field>    processes.hw-board.stages.hw-review.catchProb
 *   milestones.<milestoneId>.<field>                  milestones.first-prototype.conditions
 *   org.people.<personId>.<field>                     org.people.p-electrical-1.allocation
 *   org.groups.<groupId>.<field>                      org.groups.g-project.canApproveGates
 *   org.effects.<field>                               org.effects.handoffDelayDays
 *   constants.<field>                                 constants.gateVariability
 *   rules.<field>                                     rules.wipPerPerson
 *   scorecard.percentile
 *   scorecard.objectives.<objectiveId>.<field>        scorecard.objectives.obj-cost.target
 *
 * `<field>` is the property name in `engine/types.ts`. Every path is
 * `entityPath + '.' + field` (`seed` alone has an empty entity path).
 *
 * VALUES. `getInput` returns what the editor shows, so an omitted optional
 * field reads as its effective value (build quantity 1, material cost 0,
 * rework effort factor 0.5, gate variability 0.3). An input that can be
 * empty (WIP limit, rework target, second lead) reads as `null` when it is,
 * and is written as `null` to empty it.
 *
 * Not in the catalog: the variant name and ids (identity, not model inputs),
 * a deliverable's kind (set by its process), the organization preset (an
 * action that rebuilds the structure) and the order of stages.
 */
import { DEFAULT_GATE_VARIABILITY, DEFAULT_REWORK_EFFORT_FACTOR } from '../engine/simulate';
import type {
  AssignmentPolicy,
  Deliverable,
  DeliverableKind,
  Distribution,
  Group,
  GroupKind,
  MetricKey,
  Milestone,
  Objective,
  OrgEffects,
  Person,
  ProcessFlow,
  Scenario,
  Stage,
  StageKind,
} from '../engine/types';
import {
  DEFAULT_BUILD_QUANTITY,
  DEFAULT_CATCH_PROB,
  DEFAULT_DEFECT_PROB,
  DEFAULT_DELIVERABLE_SIZE,
  DEFAULT_EFFECTS,
  DEFAULT_GROUP_CAN_APPROVE_GATES,
  DEFAULT_OBJECTIVE_WEIGHT,
  DEFAULT_PERSON,
  DEFAULT_RULES,
  DEFAULT_SCORE_PERCENTILE,
  FALLBACK_SKILL,
  defaultEffort,
  defaultLeadTime,
  defaultObjectiveWorst,
  stageKindPatch,
} from './defaults';
import {
  MAX_BUDGET,
  MAX_BUILD_QUANTITY,
  MAX_COST_PER_DAY,
  MAX_MATERIAL_COST,
  MAX_SEED,
  MAX_SIZE,
  MAX_TARGET_DAY,
  MAX_VARIABILITY,
} from './limits';
import { markManual } from './sources';
import { clearStageRefs } from './stageRefs';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The tabs of the Setup view. */
export type SetupTab = 'project' | 'deliverables' | 'processes' | 'milestones' | 'rules' | 'scorecard' | 'io';

/**
 * What kind of value an input holds, which decides how it looks and is nudged.
 * - chance:       probability 0..1, shown as %
 * - share:        0..1 fraction of a person or of capacity, shown as %
 * - duration:     working days
 * - effort:       person-days
 * - money:        cost units
 * - count:        whole number
 * - factor:       multiplier, shown as ×1.2
 * - spread:       log-space standard deviation of noise (variability), a plain number
 * - number:       any other plain number (weights, targets without a unit)
 * - distribution: a `Distribution` value
 * - choice:       one of `options` (a reference to another entity is a choice)
 * - flag:         true or false
 * - list:         a list of references (dependencies, milestone conditions)
 * - text:         free text; `options`, when present, are suggestions
 */
export type InputKind =
  | 'chance'
  | 'share'
  | 'duration'
  | 'effort'
  | 'money'
  | 'count'
  | 'factor'
  | 'spread'
  | 'number'
  | 'distribution'
  | 'choice'
  | 'flag'
  | 'list'
  | 'text';

export type InputGroup =
  | 'project'
  | 'deliverable'
  | 'process'
  | 'stage'
  | 'milestone'
  | 'person'
  | 'group'
  | 'orgEffects'
  | 'rules'
  | 'scorecard';

export type InputTier = 'basic' | 'advanced';

export interface InputOption {
  /** null = the empty choice ("no rework", "one lead"). */
  value: string | number | null;
  label: string;
}

export interface InputDef {
  /** Stable path of the input: see the path format at the top of this file. */
  path: string;
  /** Path of the thing the input belongs to; `path` is this plus `.field`. Empty for `seed`. */
  entityPath: string;
  /** Property name of the input on its entity: "catchProb", "allocation". */
  field: string;
  /** Plain words, as the editors label the field. */
  label: string;
  /** What the input belongs to: "Board process › Design review", "Electrical 1", "How strongly structure matters". */
  entityLabel: string;
  group: InputGroup;
  kind: InputKind;
  tier: InputTier;
  /** "working days", "person-days", "cost units", "×". */
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  /** The choices of a 'choice' input; suggestions for a 'text' input. */
  options?: InputOption[];
  /** Set when the input can be empty (its value is then null): what to show for that. */
  emptyLabel?: string;
  /** Where the input is edited, so the UI can jump to it. `parentId` is the process of a stage. */
  where: { view: 'setup' | 'org'; tab?: SetupTab; entityId?: string; parentId?: string };
  /**
   * Whether changing the input changes the simulated runs. False for names,
   * for everything on the scorecard (only the scoring changes) and for the
   * target day and budget (only the on-schedule and on-budget shares change).
   */
  affectsSimulation: boolean;
  /**
   * Whether it makes sense to rank the input by how much it moves the score.
   * False for the seed, for text, and for inputs that change neither the runs
   * nor the score.
   */
  rankable: boolean;
}

export type InputDiff =
  /** One input with a different value. `aText`/`bText` are the values in plain units, each read against its own scenario. */
  | { type: 'value'; def: InputDef; group: InputGroup; entityLabel: string; a: unknown; b: unknown; aText: string; bText: string }
  /** A person whose place in the organization differs: primary group, second lead or shared. One entry per person. */
  | { type: 'moved'; group: 'person'; entityId: string; entityLabel: string; a: string; b: string; defs: InputDef[] }
  /** A deliverable, process, stage, milestone, person, group or objective that only one side has. One entry per entity. */
  | { type: 'onlyIn'; onlyIn: 'a' | 'b'; group: InputGroup; entityId: string; entityLabel: string };

// ---------------------------------------------------------------------------
// Tiers: retune here
// ---------------------------------------------------------------------------

/**
 * THE TIER TABLE. The fields listed here are 'basic': the few inputs most
 * people change. Every other input is 'advanced'. A field that a stage of
 * some kind does not have (effort on a wait stage) is simply not listed for
 * that stage, so one list per group is enough.
 */
export const BASIC_FIELDS: Record<InputGroup, readonly string[]> = {
  project: ['targetDay', 'budget'],
  deliverable: ['processId', 'size'],
  process: [],
  // effort for work/review/test, leadTime for wait; defectProb for work, catchProb for review/test/gate.
  stage: ['kind', 'skill', 'effort', 'leadTime', 'defectProb', 'catchProb'],
  milestone: [],
  person: ['skill', 'allocation', 'groupId'],
  group: [],
  orgEffects: ['handoffDelayDays', 'approvalDaysPerLevel'],
  rules: [],
  scorecard: ['target', 'weight'],
};

// ---------------------------------------------------------------------------
// Option lists and limits (the editors' wording)
// ---------------------------------------------------------------------------

const STAGE_KIND_OPTIONS: { value: StageKind; label: string }[] = [
  { value: 'work', label: 'Work' },
  { value: 'review', label: 'Review' },
  { value: 'test', label: 'Test' },
  { value: 'gate', label: 'Gate (approval)' },
  { value: 'wait', label: 'Wait (lead time)' },
];

const DELIVERABLE_KIND_OPTIONS: { value: DeliverableKind; label: string }[] = [
  { value: 'hardware', label: 'Hardware' },
  { value: 'digital', label: 'Digital' },
];

const GROUP_KIND_OPTIONS: { value: GroupKind; label: string }[] = [
  { value: 'function', label: 'Function (discipline)' },
  { value: 'project', label: 'Project (second lead)' },
  { value: 'team', label: 'Team (dedicated)' },
  { value: 'pool', label: 'Pool (shared specialists)' },
];

const POLICY_OPTIONS: { value: AssignmentPolicy; label: string }[] = [
  { value: 'fifo', label: 'Oldest first' },
  { value: 'smallest-first', label: 'Smallest first' },
  { value: 'most-blocking-first', label: 'Most blocking first' },
];

const PERCENTILE_OPTIONS: InputOption[] = [
  { value: 50, label: 'P50: the typical run' },
  { value: 80, label: 'P80: 4 runs in 5 are at least this good' },
  { value: 90, label: 'P90: 9 runs in 10 are at least this good' },
];

/** Largest target or worst value of an objective the scorecard editor accepts. */
const MAX_OBJECTIVE_VALUE = 1_000_000_000_000;

interface EffectSpec {
  key: keyof OrgEffects;
  label: string;
  kind: InputKind;
  /** Range and step of the slider in the Organization view. */
  max: number;
  step: number;
}

const EFFECT_SPECS: readonly EffectSpec[] = [
  { key: 'handoffDelayDays', label: 'Hand-off delay between groups', kind: 'duration', max: 5, step: 0.25 },
  { key: 'handoffDefectProb', label: 'Information lost in a hand-off', kind: 'chance', max: 0.3, step: 0.01 },
  { key: 'approvalDaysPerLevel', label: 'Approval time per level', kind: 'duration', max: 5, step: 0.25 },
  { key: 'switchingCost', label: 'Switching cost with two leads', kind: 'share', max: 0.5, step: 0.01 },
  { key: 'pooledWaitDays', label: 'Wait for shared specialists', kind: 'duration', max: 10, step: 0.25 },
  { key: 'multitaskPenalty', label: 'Multitasking penalty', kind: 'share', max: 0.5, step: 0.01 },
];

const EFFECTS_LABEL = 'How strongly structure matters';

/** Fields of a person that do not change the structure, so an organization preset stays that preset. */
const PERSON_IDENTITY_FIELDS: readonly string[] = ['name', 'level', 'variability', 'errorFactor', 'costPerDay'];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isDistribution(v: unknown): v is Distribution {
  if (typeof v !== 'object' || v === null) return false;
  const d = v as Record<string, unknown>;
  switch (d.kind) {
    case 'fixed':
      return isNumber(d.value);
    case 'triangular':
      return isNumber(d.min) && isNumber(d.mode) && isNumber(d.max);
    case 'lognormal':
      return isNumber(d.median) && isNumber(d.sigma);
    default:
      return false;
  }
}

/** Deep comparison. With `tolerant`, numbers that differ only by rounding noise are equal. */
function sameValue(a: unknown, b: unknown, tolerant: boolean): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return tolerant && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i], tolerant));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const k of keys) if (!sameValue(ra[k], rb[k], tolerant)) return false;
  return true;
}

/** `obj` with `key` set (or removed, for undefined). The same object when nothing changes. */
function withKey<T extends object>(obj: T, key: keyof T, value: unknown): T {
  if (obj[key] === value) return obj;
  const next = { ...obj } as Record<string, unknown>;
  if (value === undefined) delete next[key as string];
  else next[key as string] = value;
  return next as T;
}

/** Replace the element with this id by `change(element)`. The same array when it did not change. */
function mapById<T extends { id: string }>(list: T[], id: string, change: (item: T) => T): T[] {
  let changed = false;
  const next = list.map((item) => {
    if (item.id !== id) return item;
    const out = change(item);
    if (out !== item) changed = true;
    return out;
  });
  return changed ? next : list;
}

function updateDeliverable(s: Scenario, id: string, change: (d: Deliverable) => Deliverable): Scenario {
  const deliverables = mapById(s.project.deliverables, id, change);
  return deliverables === s.project.deliverables ? s : { ...s, project: { ...s.project, deliverables } };
}

function updateMilestone(s: Scenario, id: string, change: (m: Milestone) => Milestone): Scenario {
  const milestones = mapById(s.project.milestones, id, change);
  return milestones === s.project.milestones ? s : { ...s, project: { ...s.project, milestones } };
}

function updateProcess(s: Scenario, id: string, change: (p: ProcessFlow) => ProcessFlow): Scenario {
  const processes = mapById(s.processes, id, change);
  return processes === s.processes ? s : { ...s, processes };
}

function updateStage(s: Scenario, processId: string, stageId: string, change: (st: Stage) => Stage): Scenario {
  return updateProcess(s, processId, (p) => {
    const stages = mapById(p.stages, stageId, change);
    return stages === p.stages ? p : { ...p, stages };
  });
}

/** A change to a person. One that changes the structure makes the organization 'custom', as in the editors. */
function updatePerson(s: Scenario, id: string, structural: boolean, change: (p: Person) => Person): Scenario {
  const people = mapById(s.org.people, id, change);
  if (people === s.org.people) return s;
  return { ...s, org: structural ? { ...s.org, people, preset: 'custom' } : { ...s.org, people } };
}

/** A change to a group: always a change of structure. */
function updateGroup(s: Scenario, id: string, change: (g: Group) => Group): Scenario {
  const groups = mapById(s.org.groups, id, change);
  return groups === s.org.groups ? s : { ...s, org: { ...s.org, groups, preset: 'custom' } };
}

function updateObjective(s: Scenario, id: string, change: (o: Objective) => Objective): Scenario {
  const objectives = mapById(s.scorecard.objectives, id, change);
  return objectives === s.scorecard.objectives ? s : { ...s, scorecard: { ...s.scorecard, objectives } };
}

function findStage(s: Scenario, processId: string, stageId: string): Stage | undefined {
  return s.processes.find((p) => p.id === processId)?.stages.find((st) => st.id === stageId);
}

/** Ids of a group and every group below it. */
function subtree(groups: readonly Group[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) {
      if (g.parentId !== null && out.has(g.parentId) && !out.has(g.id)) {
        out.add(g.id);
        grew = true;
      }
    }
  }
  return out;
}

function needsPerson(kind: StageKind): boolean {
  return kind === 'work' || kind === 'review' || kind === 'test';
}

function checks(kind: StageKind): boolean {
  return kind === 'review' || kind === 'test' || kind === 'gate';
}

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

interface Entry {
  def: InputDef;
  read: (s: Scenario) => unknown;
  /** Returns `s` itself when the value is not acceptable or changes nothing. */
  write: (s: Scenario, value: unknown) => Scenario;
  /** Paths to record as entered by a user after a write that changed something. */
  marks: (before: Scenario, after: Scenario) => string[];
}

interface EntityContext {
  entityPath: string;
  entityLabel: string;
  group: InputGroup;
  where: InputDef['where'];
}

interface FieldSpec {
  field: string;
  label: string;
  kind: InputKind;
  read: (s: Scenario) => unknown;
  write: (s: Scenario, value: unknown) => Scenario;
  /** Whether the editors record a change of this field in `Scenario.sources`. Default true. */
  recorded?: boolean;
  marks?: Entry['marks'];
  /** Default true. */
  affectsSimulation?: boolean;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: InputOption[];
  emptyLabel?: string;
}

/** Write a finite number, or do nothing. */
function numeric(apply: (s: Scenario, n: number) => Scenario): Entry['write'] {
  return (s, v) => (isNumber(v) ? apply(s, v) : s);
}

function text(apply: (s: Scenario, t: string) => Scenario): Entry['write'] {
  return (s, v) => (typeof v === 'string' ? apply(s, v) : s);
}

function flag(apply: (s: Scenario, on: boolean) => Scenario): Entry['write'] {
  return (s, v) => (typeof v === 'boolean' ? apply(s, v) : s);
}

function buildEntries(s: Scenario): Entry[] {
  const out: Entry[] = [];
  const add = (ctx: EntityContext, f: FieldSpec): void => {
    const path = ctx.entityPath === '' ? f.field : `${ctx.entityPath}.${f.field}`;
    const affectsSimulation = f.affectsSimulation ?? true;
    const def: InputDef = {
      path,
      entityPath: ctx.entityPath,
      field: f.field,
      label: f.label,
      entityLabel: ctx.entityLabel,
      group: ctx.group,
      kind: f.kind,
      tier: BASIC_FIELDS[ctx.group].includes(f.field) ? 'basic' : 'advanced',
      where: ctx.where,
      affectsSimulation,
      rankable: f.kind !== 'text' && f.field !== 'seed' && (affectsSimulation || ctx.group === 'scorecard'),
    };
    if (f.unit !== undefined) def.unit = f.unit;
    if (f.min !== undefined) def.min = f.min;
    if (f.max !== undefined) def.max = f.max;
    if (f.step !== undefined) def.step = f.step;
    if (f.options !== undefined) def.options = f.options;
    if (f.emptyLabel !== undefined) def.emptyLabel = f.emptyLabel;
    const marks = f.marks ?? ((f.recorded ?? true) ? () => [path] : () => []);
    out.push({ def, read: f.read, write: f.write, marks });
  };

  const skills = [...new Set(s.org.people.map((p) => p.skill))];
  const skillOptions: InputOption[] = [
    ...new Set([...skills, ...s.processes.flatMap((p) => p.stages.map((st) => st.skill ?? ''))]),
  ]
    .filter((x) => x !== '')
    .map((x) => ({ value: x, label: x }));
  const processOptions: InputOption[] = s.processes.map((p) => ({ value: p.id, label: p.name }));

  // --- Project -------------------------------------------------------------
  const project: EntityContext = {
    entityPath: 'project',
    entityLabel: 'Project',
    group: 'project',
    where: { view: 'setup', tab: 'project' },
  };
  add(project, {
    field: 'name',
    label: 'Project name',
    kind: 'text',
    recorded: false,
    affectsSimulation: false,
    read: (x) => x.project.name,
    write: text((x, name) => (x.project.name === name ? x : { ...x, project: { ...x.project, name } })),
  });
  add(project, {
    field: 'targetDay',
    label: 'Target finish',
    kind: 'duration',
    unit: 'working days',
    min: 1,
    max: MAX_TARGET_DAY,
    step: 5,
    affectsSimulation: false,
    read: (x) => x.project.targetDay,
    write: numeric((x, targetDay) =>
      x.project.targetDay === targetDay ? x : { ...x, project: { ...x.project, targetDay } },
    ),
  });
  add(project, {
    field: 'budget',
    label: 'Budget',
    kind: 'money',
    unit: 'cost units',
    min: 0,
    max: MAX_BUDGET,
    step: 5000,
    affectsSimulation: false,
    read: (x) => x.project.budget,
    write: numeric((x, budget) => (x.project.budget === budget ? x : { ...x, project: { ...x.project, budget } })),
  });
  add(
    { ...project, entityPath: '' },
    {
      field: 'seed',
      label: 'Random seed',
      kind: 'count',
      min: 0,
      max: MAX_SEED,
      step: 1,
      read: (x) => x.seed,
      write: numeric((x, v) => {
        const seed = Math.max(0, Math.round(v));
        return seed === x.seed ? x : { ...x, seed };
      }),
    },
  );

  // --- Deliverables --------------------------------------------------------
  for (const d of s.project.deliverables) {
    const id = d.id;
    const ctx: EntityContext = {
      entityPath: `deliverables.${id}`,
      entityLabel: d.name,
      group: 'deliverable',
      where: { view: 'setup', tab: 'deliverables', entityId: id },
    };
    const get = (x: Scenario) => x.project.deliverables.find((y) => y.id === id);
    add(ctx, {
      field: 'name',
      label: 'Name',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.name,
      write: text((x, name) => updateDeliverable(x, id, (y) => withKey(y, 'name', name))),
    });
    add(ctx, {
      field: 'type',
      label: 'Type',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.type,
      write: text((x, type) => updateDeliverable(x, id, (y) => withKey(y, 'type', type))),
    });
    add(ctx, {
      field: 'processId',
      label: 'Process',
      kind: 'choice',
      options: processOptions,
      read: (x) => get(x)?.processId,
      // The deliverable takes the kind of its new process, and stage references that no longer exist are cleared.
      write: text((x, processId) => {
        const proc = x.processes.find((p) => p.id === processId);
        if (!proc) return x;
        const next = updateDeliverable(x, id, (y) => withKey(withKey(y, 'processId', processId), 'kind', proc.kind));
        const stageIds = new Set(proc.stages.map((st) => st.id));
        return clearStageRefs(next, id, (stageId) => stageIds.has(stageId));
      }),
    });
    add(ctx, {
      field: 'size',
      label: 'Size',
      kind: 'factor',
      unit: '×',
      min: 0.05,
      max: MAX_SIZE,
      step: 0.1,
      read: (x) => get(x)?.size,
      write: numeric((x, size) => updateDeliverable(x, id, (y) => withKey(y, 'size', size))),
    });
    add(ctx, {
      field: 'buildQuantity',
      label: 'Build quantity',
      kind: 'count',
      min: 1,
      max: MAX_BUILD_QUANTITY,
      step: 1,
      read: (x) => {
        const y = get(x);
        return y ? (y.buildQuantity ?? DEFAULT_BUILD_QUANTITY) : undefined;
      },
      // One unit per pass is stored as "not set", as the editor does.
      write: (x, v) => {
        if (v !== null && !isNumber(v)) return x;
        const n = v === null || v === DEFAULT_BUILD_QUANTITY ? undefined : v;
        return updateDeliverable(x, id, (y) => withKey(y, 'buildQuantity', n));
      },
    });
    add(ctx, {
      field: 'dependsOn',
      label: 'Dependencies',
      kind: 'list',
      read: (x) => get(x)?.dependsOn,
      write: (x, v) =>
        Array.isArray(v) ? updateDeliverable(x, id, (y) => withKey(y, 'dependsOn', v as Deliverable['dependsOn'])) : x,
    });
  }

  // --- Processes and stages ------------------------------------------------
  for (const proc of s.processes) {
    const pid = proc.id;
    const pctx: EntityContext = {
      entityPath: `processes.${pid}`,
      entityLabel: proc.name,
      group: 'process',
      where: { view: 'setup', tab: 'processes', entityId: pid },
    };
    const getProc = (x: Scenario) => x.processes.find((p) => p.id === pid);
    add(pctx, {
      field: 'name',
      label: 'Process name',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => getProc(x)?.name,
      write: text((x, name) => updateProcess(x, pid, (p) => withKey(p, 'name', name))),
    });
    add(pctx, {
      field: 'kind',
      label: 'For deliverables that are',
      kind: 'choice',
      options: DELIVERABLE_KIND_OPTIONS,
      recorded: false,
      affectsSimulation: false,
      read: (x) => getProc(x)?.kind,
      // The deliverables that follow the process change kind with it.
      write: (x, v) => {
        if (v !== 'hardware' && v !== 'digital') return x;
        const kind: DeliverableKind = v;
        const next = updateProcess(x, pid, (p) => withKey(p, 'kind', kind));
        if (!next.project.deliverables.some((d) => d.processId === pid && d.kind !== kind)) return next;
        const deliverables = next.project.deliverables.map((d) =>
          d.processId === pid && d.kind !== kind ? { ...d, kind } : d,
        );
        return { ...next, project: { ...next.project, deliverables } };
      },
    });

    proc.stages.forEach((stage, index) => {
      const sid = stage.id;
      const entityPath = `processes.${pid}.stages.${sid}`;
      const ctx: EntityContext = {
        entityPath,
        entityLabel: `${proc.name} › ${stage.name}`,
        group: 'stage',
        where: { view: 'setup', tab: 'processes', entityId: sid, parentId: pid },
      };
      const get = (x: Scenario) => findStage(x, pid, sid);
      const set = (x: Scenario, key: keyof Stage, value: unknown) =>
        updateStage(x, pid, sid, (st) => withKey(st, key, value));
      const person = needsPerson(stage.kind);
      const checking = checks(stage.kind);

      add(ctx, {
        field: 'name',
        label: 'Stage name',
        kind: 'text',
        recorded: false,
        affectsSimulation: false,
        read: (x) => get(x)?.name,
        write: text((x, name) => set(x, 'name', name)),
      });
      add(ctx, {
        field: 'kind',
        label: 'Kind',
        kind: 'choice',
        options: STAGE_KIND_OPTIONS,
        read: (x) => get(x)?.kind,
        // Drops the fields the new kind does not use and adds defaults for the ones it needs.
        write: (x, v) => {
          const kind = STAGE_KIND_OPTIONS.find((o) => o.value === v)?.value;
          if (!kind) return x;
          const fallback = x.org.people[0]?.skill ?? FALLBACK_SKILL;
          return updateStage(x, pid, sid, (st) => {
            if (st.kind === kind) return st;
            let next = st;
            const patch = stageKindPatch(st, kind, fallback);
            for (const k of Object.keys(patch) as (keyof typeof patch)[]) next = withKey(next, k, patch[k]);
            return next;
          });
        },
        // The fields that changed with the kind are recorded; the kind itself is not, as in the editors.
        marks: (before, after) => {
          const b = (get(before) ?? {}) as Record<string, unknown>;
          const a = (get(after) ?? {}) as Record<string, unknown>;
          return [...new Set([...Object.keys(b), ...Object.keys(a)])]
            .filter((k) => k !== 'kind' && k !== 'name' && b[k] !== a[k])
            .map((k) => `${entityPath}.${k}`);
        },
      });
      if (person) {
        add(ctx, {
          field: 'skill',
          label: 'Skill needed',
          kind: 'text',
          options: skillOptions,
          read: (x) => get(x)?.skill ?? '',
          write: text((x, v) => set(x, 'skill', v.trim().toLowerCase() || undefined)),
        });
        add(ctx, {
          field: 'effort',
          label: 'Effort per unit of size',
          kind: 'distribution',
          unit: 'person-days',
          emptyLabel: 'not set',
          read: (x) => get(x)?.effort ?? null,
          write: (x, v) => (isDistribution(v) ? set(x, 'effort', v) : x),
        });
      }
      if (stage.kind === 'wait') {
        add(ctx, {
          field: 'leadTime',
          label: 'Lead time',
          kind: 'distribution',
          unit: 'working days',
          emptyLabel: 'not set',
          read: (x) => get(x)?.leadTime ?? null,
          write: (x, v) => (isDistribution(v) ? set(x, 'leadTime', v) : x),
        });
      }
      if (stage.kind === 'work') {
        add(ctx, {
          field: 'defectProb',
          label: 'Defect probability',
          kind: 'chance',
          min: 0,
          max: 1,
          step: 0.05,
          read: (x) => get(x)?.defectProb ?? 0,
          write: numeric((x, v) => set(x, 'defectProb', v)),
        });
      }
      if (checking) {
        add(ctx, {
          field: 'catchProb',
          label: 'Catch probability',
          kind: 'chance',
          min: 0,
          max: 1,
          step: 0.05,
          read: (x) => get(x)?.catchProb ?? 0,
          write: numeric((x, v) => set(x, 'catchProb', v)),
        });
        add(ctx, {
          field: 'reworkTo',
          label: 'On a caught defect, rework from',
          kind: 'choice',
          options: [
            { value: null, label: 'Nowhere (no rework)' },
            ...proc.stages.slice(0, index).map((st) => ({ value: st.id, label: st.name })),
          ],
          emptyLabel: 'Nowhere (no rework)',
          read: (x) => get(x)?.reworkTo ?? null,
          // Only an earlier stage of the same process is accepted.
          write: (x, v) => {
            if (v === null) return set(x, 'reworkTo', undefined);
            if (typeof v !== 'string') return x;
            const stages = x.processes.find((p) => p.id === pid)?.stages ?? [];
            const target = stages.findIndex((st) => st.id === v);
            const own = stages.findIndex((st) => st.id === sid);
            return target < 0 || target >= own ? x : set(x, 'reworkTo', v);
          },
        });
      }
      if (person) {
        add(ctx, {
          field: 'reworkEffortFactor',
          label: 'Rework effort factor',
          kind: 'factor',
          unit: '×',
          min: 0,
          max: 2,
          step: 0.05,
          read: (x) => get(x)?.reworkEffortFactor ?? DEFAULT_REWORK_EFFORT_FACTOR,
          // The engine's own default is stored as "not set": the two mean the same.
          write: numeric((x, v) => set(x, 'reworkEffortFactor', v === DEFAULT_REWORK_EFFORT_FACTOR ? undefined : v)),
        });
      }
      add(ctx, {
        field: 'materialCost',
        label: 'Material cost per pass',
        kind: 'money',
        unit: 'cost units',
        min: 0,
        max: MAX_MATERIAL_COST,
        step: 100,
        read: (x) => get(x)?.materialCost ?? 0,
        write: numeric((x, v) => set(x, 'materialCost', v === 0 ? undefined : v)),
      });
      add(ctx, {
        field: 'wipLimit',
        label: 'WIP limit',
        kind: 'count',
        min: 1,
        max: 1000,
        step: 1,
        emptyLabel: 'none',
        read: (x) => get(x)?.wipLimit ?? null,
        write: (x, v) => {
          if (v === null) return set(x, 'wipLimit', undefined);
          return isNumber(v) ? set(x, 'wipLimit', Math.max(1, Math.round(v))) : x;
        },
      });
    });
  }

  // --- Milestones ----------------------------------------------------------
  for (const m of s.project.milestones) {
    const id = m.id;
    const ctx: EntityContext = {
      entityPath: `milestones.${id}`,
      entityLabel: m.name,
      group: 'milestone',
      where: { view: 'setup', tab: 'milestones', entityId: id },
    };
    const get = (x: Scenario) => x.project.milestones.find((y) => y.id === id);
    add(ctx, {
      field: 'name',
      label: 'Milestone name',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.name,
      write: text((x, name) => updateMilestone(x, id, (y) => withKey(y, 'name', name))),
    });
    add(ctx, {
      field: 'conditions',
      label: 'Reached when',
      kind: 'list',
      recorded: false,
      read: (x) => get(x)?.conditions,
      write: (x, v) =>
        Array.isArray(v) ? updateMilestone(x, id, (y) => withKey(y, 'conditions', v as Milestone['conditions'])) : x,
    });
  }

  // --- People --------------------------------------------------------------
  const groupOptions: InputOption[] = s.org.groups.map((g) => ({
    value: g.id,
    label: g.parentId === null ? `${g.name} (top)` : g.name,
  }));
  for (const p of s.org.people) {
    const id = p.id;
    const ctx: EntityContext = {
      entityPath: `org.people.${id}`,
      entityLabel: p.name,
      group: 'person',
      where: { view: 'org', entityId: id },
    };
    const get = (x: Scenario) => x.org.people.find((y) => y.id === id);
    const set = (x: Scenario, key: keyof Person, value: unknown) =>
      updatePerson(x, id, !PERSON_IDENTITY_FIELDS.includes(key), (y) => withKey(y, key, value));
    add(ctx, {
      field: 'name',
      label: 'Name',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.name,
      write: text((x, name) => set(x, 'name', name)),
    });
    add(ctx, {
      field: 'skill',
      label: 'Skill',
      kind: 'text',
      options: skillOptions,
      recorded: false,
      read: (x) => get(x)?.skill,
      write: text((x, v) => set(x, 'skill', v.trim().toLowerCase())),
    });
    add(ctx, {
      field: 'groupId',
      label: 'Primary group',
      kind: 'choice',
      options: groupOptions,
      recorded: false,
      read: (x) => get(x)?.groupId,
      // A second lead in the new primary group would count as one lead, so it is removed.
      write: text((x, groupId) => {
        if (!x.org.groups.some((g) => g.id === groupId)) return x;
        return updatePerson(x, id, true, (y) => {
          const moved = withKey(y, 'groupId', groupId);
          return moved.secondLeadGroupId === groupId ? withKey(moved, 'secondLeadGroupId', null) : moved;
        });
      }),
    });
    add(ctx, {
      field: 'secondLeadGroupId',
      label: 'Second lead',
      kind: 'choice',
      options: [
        { value: null, label: 'None (one lead)' },
        ...s.org.groups.filter((g) => g.id !== p.groupId && g.parentId !== null).map((g) => ({ value: g.id, label: g.name })),
      ],
      emptyLabel: 'None (one lead)',
      recorded: false,
      read: (x) => {
        const y = get(x);
        return y ? (y.secondLeadGroupId ?? null) : undefined;
      },
      write: (x, v) => {
        if (v !== null && typeof v !== 'string') return x;
        const y = get(x);
        if (!y) return x;
        const next = v === null || v === y.groupId ? null : v;
        if (next !== null && !x.org.groups.some((g) => g.id === next)) return x;
        return (y.secondLeadGroupId ?? null) === next ? x : set(x, 'secondLeadGroupId', next);
      },
    });
    add(ctx, {
      field: 'allocation',
      label: 'Time on this project (allocation)',
      kind: 'share',
      min: 0.05,
      max: 1,
      step: 0.05,
      read: (x) => get(x)?.allocation,
      write: numeric((x, v) => set(x, 'allocation', v)),
    });
    add(ctx, {
      field: 'level',
      label: 'Level (speed)',
      kind: 'factor',
      unit: '×',
      min: 0.1,
      max: 3,
      step: 0.05,
      read: (x) => get(x)?.level,
      write: numeric((x, v) => set(x, 'level', v)),
    });
    add(ctx, {
      field: 'costPerDay',
      label: 'Cost per day',
      kind: 'money',
      unit: 'cost units',
      min: 0,
      max: MAX_COST_PER_DAY,
      step: 50,
      read: (x) => get(x)?.costPerDay,
      write: numeric((x, v) => set(x, 'costPerDay', v)),
    });
    add(ctx, {
      field: 'variability',
      label: 'Variability',
      kind: 'spread',
      min: 0,
      max: MAX_VARIABILITY,
      step: 0.05,
      read: (x) => get(x)?.variability,
      write: numeric((x, v) => set(x, 'variability', v)),
    });
    add(ctx, {
      field: 'errorFactor',
      label: 'Error factor',
      kind: 'factor',
      unit: '×',
      min: 0,
      max: 5,
      step: 0.05,
      read: (x) => get(x)?.errorFactor,
      write: numeric((x, v) => set(x, 'errorFactor', v)),
    });
    add(ctx, {
      field: 'shared',
      label: 'Shared specialist (pooled across projects)',
      kind: 'flag',
      recorded: false,
      read: (x) => get(x)?.shared,
      write: flag((x, v) => set(x, 'shared', v)),
    });
  }

  // --- Groups --------------------------------------------------------------
  for (const g of s.org.groups) {
    const id = g.id;
    const ctx: EntityContext = {
      entityPath: `org.groups.${id}`,
      entityLabel: g.name,
      group: 'group',
      where: { view: 'org', entityId: id },
    };
    const get = (x: Scenario) => x.org.groups.find((y) => y.id === id);
    add(ctx, {
      field: 'name',
      label: 'Name',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.name,
      write: text((x, name) => updateGroup(x, id, (y) => withKey(y, 'name', name))),
    });
    add(ctx, {
      field: 'leadTitle',
      label: 'Lead title',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.leadTitle,
      write: text((x, leadTitle) => updateGroup(x, id, (y) => withKey(y, 'leadTitle', leadTitle))),
    });
    // The top group has no parent, no kind to choose and can always approve gates.
    if (g.parentId === null) continue;
    const below = subtree(s.org.groups, id);
    add(ctx, {
      field: 'parentId',
      label: 'Reports to (parent)',
      kind: 'choice',
      options: s.org.groups.filter((x) => !below.has(x.id)).map((x) => ({ value: x.id, label: x.name })),
      recorded: false,
      read: (x) => get(x)?.parentId,
      // Refused when the new parent does not exist or sits below this group (a reporting loop).
      write: text((x, parentId) => {
        if (!x.org.groups.some((y) => y.id === parentId) || subtree(x.org.groups, id).has(parentId)) return x;
        return updateGroup(x, id, (y) => (y.parentId === null ? y : withKey(y, 'parentId', parentId)));
      }),
    });
    add(ctx, {
      field: 'kind',
      label: 'Kind',
      kind: 'choice',
      options: GROUP_KIND_OPTIONS,
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.kind,
      write: (x, v) => {
        const kind = GROUP_KIND_OPTIONS.find((o) => o.value === v)?.value;
        return kind ? updateGroup(x, id, (y) => withKey(y, 'kind', kind)) : x;
      },
    });
    add(ctx, {
      field: 'canApproveGates',
      label: 'Lead can approve gates',
      kind: 'flag',
      recorded: false,
      read: (x) => get(x)?.canApproveGates,
      write: flag((x, v) => updateGroup(x, id, (y) => withKey(y, 'canApproveGates', v))),
    });
  }

  // --- Organization effects ------------------------------------------------
  const effects: EntityContext = {
    entityPath: 'org.effects',
    entityLabel: EFFECTS_LABEL,
    group: 'orgEffects',
    where: { view: 'org' },
  };
  for (const e of EFFECT_SPECS) {
    const spec: FieldSpec = {
      field: e.key,
      label: e.label,
      kind: e.kind,
      min: 0,
      max: e.max,
      step: e.step,
      read: (x) => x.effects[e.key],
      write: numeric((x, v) => (x.effects[e.key] === v ? x : { ...x, effects: { ...x.effects, [e.key]: v } })),
    };
    if (e.kind === 'duration') spec.unit = 'working days';
    add(effects, spec);
  }
  add(
    { ...effects, entityPath: 'constants' },
    {
      field: 'gateVariability',
      label: 'Gate time variability',
      kind: 'spread',
      min: 0,
      max: MAX_VARIABILITY,
      step: 0.05,
      read: (x) => x.constants?.gateVariability ?? DEFAULT_GATE_VARIABILITY,
      // The engine's own default is stored as "not set".
      write: numeric((x, v) => {
        if ((x.constants?.gateVariability ?? DEFAULT_GATE_VARIABILITY) === v) return x;
        const constants = withKey(x.constants ?? {}, 'gateVariability', v === DEFAULT_GATE_VARIABILITY ? undefined : v);
        return Object.keys(constants).length === 0 ? withKey(x, 'constants', undefined) : { ...x, constants };
      }),
    },
  );

  // --- Rules ---------------------------------------------------------------
  const rules: EntityContext = {
    entityPath: 'rules',
    entityLabel: 'Rules',
    group: 'rules',
    where: { view: 'setup', tab: 'rules' },
  };
  add(rules, {
    field: 'assignment',
    label: 'Who gets served first',
    kind: 'choice',
    options: POLICY_OPTIONS,
    read: (x) => x.rules.assignment,
    write: (x, v) => {
      const assignment = POLICY_OPTIONS.find((o) => o.value === v)?.value;
      return !assignment || assignment === x.rules.assignment ? x : { ...x, rules: { ...x.rules, assignment } };
    },
  });
  add(rules, {
    field: 'wipPerPerson',
    label: 'Items per person at once',
    kind: 'count',
    min: 1,
    max: 10,
    step: 1,
    read: (x) => x.rules.wipPerPerson,
    write: numeric((x, v) => {
      const wipPerPerson = Math.max(1, Math.round(v));
      return wipPerPerson === x.rules.wipPerPerson ? x : { ...x, rules: { ...x.rules, wipPerPerson } };
    }),
  });

  // --- Scorecard -----------------------------------------------------------
  const scorecard: EntityContext = {
    entityPath: 'scorecard',
    entityLabel: 'Scorecard',
    group: 'scorecard',
    where: { view: 'setup', tab: 'scorecard' },
  };
  add(scorecard, {
    field: 'percentile',
    label: 'Score batches on',
    kind: 'choice',
    options: PERCENTILE_OPTIONS,
    affectsSimulation: false,
    read: (x) => x.scorecard.percentile,
    write: (x, v) =>
      (v !== 50 && v !== 80 && v !== 90) || v === x.scorecard.percentile
        ? x
        : { ...x, scorecard: { ...x.scorecard, percentile: v } },
  });
  const metricOptions: InputOption[] = [
    { value: 'finishDay', label: 'Finish day' },
    { value: 'cost', label: 'Cost (labor + material)' },
    { value: 'escapedDefects', label: 'Escaped defects' },
    { value: 'peakUtilization', label: 'Peak four-week load' },
    ...s.project.milestones.map((m) => ({ value: `milestone:${m.id}`, label: `Day reached: ${m.name}` })),
  ];
  for (const o of s.scorecard.objectives) {
    const id = o.id;
    const ctx: EntityContext = {
      entityPath: `scorecard.objectives.${id}`,
      entityLabel: o.label,
      group: 'scorecard',
      where: { view: 'setup', tab: 'scorecard', entityId: id },
    };
    const get = (x: Scenario) => x.scorecard.objectives.find((y) => y.id === id);
    const set = (x: Scenario, key: keyof Objective, value: unknown) =>
      updateObjective(x, id, (y) => withKey(y, key, value));
    const measure = metricMeasure(o.metric);
    add(ctx, {
      field: 'label',
      label: 'Objective label',
      kind: 'text',
      recorded: false,
      affectsSimulation: false,
      read: (x) => get(x)?.label,
      write: text((x, v) => set(x, 'label', v)),
    });
    add(ctx, {
      field: 'metric',
      label: 'Metric',
      kind: 'choice',
      options: metricOptions,
      affectsSimulation: false,
      read: (x) => get(x)?.metric,
      write: text((x, v) => (metricOptions.some((m) => m.value === v) ? set(x, 'metric', v as MetricKey) : x)),
    });
    for (const [field, label] of [
      ['target', 'Target (scores 100)'],
      ['worst', 'Worst (scores 0)'],
    ] as const) {
      const spec: FieldSpec = {
        field,
        label,
        kind: measure.kind,
        min: 0,
        max: MAX_OBJECTIVE_VALUE,
        affectsSimulation: false,
        read: (x) => get(x)?.[field],
        write: numeric((x, v) => set(x, field, v)),
      };
      if (measure.unit !== undefined) spec.unit = measure.unit;
      add(ctx, spec);
    }
    add(ctx, {
      field: 'weight',
      label: 'Weight',
      kind: 'number',
      min: 0,
      max: 1000,
      step: 1,
      affectsSimulation: false,
      read: (x) => get(x)?.weight,
      write: numeric((x, v) => set(x, 'weight', v)),
    });
  }

  return out;
}

/** How the target and worst value of an objective on this metric are measured. */
function metricMeasure(metric: MetricKey): { kind: InputKind; unit?: string } {
  if (metric === 'finishDay' || metric.startsWith('milestone:')) return { kind: 'duration', unit: 'working days' };
  if (metric === 'cost') return { kind: 'money', unit: 'cost units' };
  if (metric === 'escapedDefects') return { kind: 'number', unit: 'defects' };
  // Peak load: 1 = 100%, 2.5 = 250%.
  return { kind: 'number' };
}

// ---------------------------------------------------------------------------
// Read and write
// ---------------------------------------------------------------------------

/**
 * Every editable input of the scenario, in reading order: project,
 * deliverables, processes with their stages, milestones, people, groups,
 * organization effects, rules, scorecard. A stage lists only the fields its
 * kind uses.
 */
export function listInputs(scenario: Scenario): InputDef[] {
  return buildEntries(scenario).map((e) => e.def);
}

/** The value of every input by path, in the order of `listInputs`. Cheaper than `getInput` in a loop. */
export function readInputs(scenario: Scenario): Map<string, unknown> {
  return new Map(buildEntries(scenario).map((e) => [e.def.path, e.read(scenario)]));
}

/** The value of the input at `path` as the editors show it; undefined for an unknown path. */
export function getInput(scenario: Scenario, path: string): unknown {
  return buildEntries(scenario)
    .find((e) => e.def.path === path)
    ?.read(scenario);
}

/**
 * The scenario with the input at `path` set to `value`. Never throws: an
 * unknown path, a value of the wrong type or an unusable reference returns
 * the scenario unchanged, and so does a value equal to the current one (the
 * same object, so no undo step is recorded).
 *
 * It has the consequences the editors' own edits have: a stage that changes
 * kind drops and gains fields, a deliverable that changes process takes its
 * kind and loses stage references that no longer exist, a change to the
 * structure makes the organization 'custom', and the input is recorded as
 * entered by a user in `Scenario.sources`. Pass `recordSource: false` for
 * what-if copies that are never saved (sensitivity runs).
 *
 * Values are not clamped to `min`/`max`: validation reports them, as it does
 * for a value typed into an editor.
 */
export function setInput(
  scenario: Scenario,
  path: string,
  value: unknown,
  options?: { recordSource?: boolean },
): Scenario {
  const entry = buildEntries(scenario).find((e) => e.def.path === path);
  if (!entry) return scenario;
  const wanted = value === undefined ? null : value;
  if (sameValue(entry.read(scenario), wanted, false)) return scenario;
  const next = entry.write(scenario, wanted);
  if (next === scenario || options?.recordSource === false) return next;
  return markManual(next, entry.marks(scenario, next));
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

/**
 * The value a newly added entity of that kind gets in the editors (see
 * `defaults.ts`); for organization effects, rules and the score percentile,
 * the starter scenario's value. Undefined when there is no meaningful
 * default: names, references to other entities, values that belong to one
 * project (target day, budget, seed, most objective targets), and choices
 * that say what a thing is rather than how strong it is (the kind of a
 * stage, a group or a process, a skill, a deliverable's type, the metric of
 * an objective). The "default" of such a choice would only be the option a
 * new one starts on, and every other choice would show as "changed".
 */
export function defaultValue(scenario: Scenario, def: InputDef): unknown | undefined {
  switch (def.group) {
    case 'deliverable':
      if (def.field === 'size') return DEFAULT_DELIVERABLE_SIZE;
      if (def.field === 'buildQuantity') return DEFAULT_BUILD_QUANTITY;
      return undefined;
    case 'stage':
      switch (def.field) {
        // No default for the kind: what a stage is is a choice of structure, not a value that was tuned.
        case 'effort':
          return defaultEffort();
        case 'leadTime':
          return defaultLeadTime();
        case 'defectProb':
          return DEFAULT_DEFECT_PROB;
        case 'catchProb':
          return DEFAULT_CATCH_PROB;
        case 'reworkEffortFactor':
          return DEFAULT_REWORK_EFFORT_FACTOR;
        case 'materialCost':
          return 0;
        case 'wipLimit':
          return null;
        default:
          return undefined;
      }
    case 'person':
      switch (def.field) {
        case 'level':
        case 'variability':
        case 'errorFactor':
        case 'allocation':
        case 'costPerDay':
        case 'shared':
          return DEFAULT_PERSON[def.field];
        default:
          return undefined;
      }
    case 'group':
      return def.field === 'canApproveGates' ? DEFAULT_GROUP_CAN_APPROVE_GATES : undefined;
    case 'orgEffects':
      if (def.field === 'gateVariability') return DEFAULT_GATE_VARIABILITY;
      return (DEFAULT_EFFECTS as unknown as Record<string, number | undefined>)[def.field];
    case 'rules':
      return (DEFAULT_RULES as unknown as Record<string, unknown>)[def.field];
    case 'scorecard': {
      if (def.field === 'percentile') return DEFAULT_SCORE_PERCENTILE;
      if (def.field === 'weight') return DEFAULT_OBJECTIVE_WEIGHT;
      // A new objective scores the finish day against the project's target day; other metrics have no default target.
      const objective = scenario.scorecard.objectives.find((o) => o.id === def.where.entityId);
      if (objective?.metric !== 'finishDay') return undefined;
      if (def.field === 'target') return scenario.project.targetDay;
      if (def.field === 'worst') return defaultObjectiveWorst(scenario.project.targetDay);
      return undefined;
    }
    default:
      return undefined;
  }
}

/** Whether the input's value differs from its default. False when it has no default. */
export function isChanged(scenario: Scenario, def: InputDef): boolean {
  const fallback = defaultValue(scenario, def);
  if (fallback === undefined) return false;
  return !sameValue(getInput(scenario, def.path), fallback, true);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function plain(n: number, digits = 2): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function shortUnit(unit: string | undefined): string {
  if (unit === undefined || unit === '×') return '';
  return unit === 'working days' ? ' d' : ` ${unit}`;
}

/**
 * The value in plain units: "20%", "15 d", "3–5–8 person-days", "1,200",
 * "×0.4", the label of a choice ("Oldest first" for fifo), "Yes"/"No",
 * "2 dependencies". An empty value shows the input's `emptyLabel`.
 */
export function formatInputValue(def: InputDef, value: unknown): string {
  if (value === null || value === undefined) return def.emptyLabel ?? '–';
  switch (def.kind) {
    case 'chance':
    case 'share':
      return isNumber(value) ? `${plain(value * 100, 1)}%` : String(value);
    case 'duration':
      return isNumber(value) ? `${plain(value)} d` : String(value);
    case 'effort':
      return isNumber(value) ? `${plain(value)} person-days` : String(value);
    case 'factor':
      return isNumber(value) ? `×${plain(value)}` : String(value);
    case 'money':
    case 'count':
    case 'spread':
    case 'number':
      return isNumber(value) ? plain(value) : String(value);
    case 'distribution': {
      if (!isDistribution(value)) return String(value);
      const unit = shortUnit(def.unit);
      switch (value.kind) {
        case 'fixed':
          return `${plain(value.value)}${unit}`;
        case 'triangular':
          return `${plain(value.min)}–${plain(value.mode)}–${plain(value.max)}${unit}`;
        case 'lognormal':
          return `about ${plain(value.median)}${unit} (spread ${plain(value.sigma)})`;
      }
      return String(value);
    }
    case 'choice':
      return def.options?.find((o) => o.value === value)?.label ?? String(value);
    case 'flag':
      return value === true ? 'Yes' : 'No';
    case 'list': {
      if (!Array.isArray(value)) return String(value);
      if (value.length === 0) return 'none';
      const [one, many] = def.field === 'dependsOn' ? ['dependency', 'dependencies'] : ['condition', 'conditions'];
      return `${value.length} ${value.length === 1 ? one : many}`;
    }
    case 'text':
      return String(value);
  }
}

// ---------------------------------------------------------------------------
// Nudges for sensitivity analysis
// ---------------------------------------------------------------------------

function tidy(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * A lower and a higher value to try in place of `value`, both within the
 * input's limits, or null when the input cannot be nudged (choices, text,
 * flags, lists, an empty value, the seed and other inputs that are not
 * ranked, or a value pinned so that neither direction can move).
 *
 * - chance, share: 20% of the value either way, but at least 0.05 and at
 *   most 0.1 in absolute terms, clamped to the limits (0..1 at the widest)
 * - other numbers: 20% either way, at least one step, clamped; whole
 *   numbers stay whole
 * - distributions: every point scaled by 0.8 and by 1.2 (the spread of a
 *   lognormal is kept)
 *
 * One side can equal `value` when it sits on a limit.
 */
export function numericVariants(def: InputDef, value: unknown): { low: unknown; high: unknown } | null {
  if (!def.rankable) return null;
  switch (def.kind) {
    case 'distribution': {
      if (!isDistribution(value)) return null;
      const scale = (d: Distribution, f: number): Distribution => {
        switch (d.kind) {
          case 'fixed':
            return { kind: 'fixed', value: tidy(d.value * f) };
          case 'triangular':
            return { kind: 'triangular', min: tidy(d.min * f), mode: tidy(d.mode * f), max: tidy(d.max * f) };
          case 'lognormal':
            return { kind: 'lognormal', median: tidy(d.median * f), sigma: d.sigma };
        }
      };
      const low = scale(value, 0.8);
      const high = scale(value, 1.2);
      return sameValue(low, high, false) ? null : { low, high };
    }
    case 'chance':
    case 'share': {
      if (!isNumber(value)) return null;
      const min = Math.max(0, def.min ?? 0);
      const max = Math.min(1, def.max ?? 1);
      const delta = Math.min(0.1, Math.max(0.05, Math.abs(value) * 0.2));
      const low = tidy(Math.min(max, Math.max(min, value - delta)));
      const high = tidy(Math.max(min, Math.min(max, value + delta)));
      return low === high ? null : { low, high };
    }
    case 'duration':
    case 'effort':
    case 'money':
    case 'count':
    case 'factor':
    case 'spread':
    case 'number': {
      if (!isNumber(value)) return null;
      const whole = def.kind === 'count';
      const step = def.step ?? (whole || value === 0 ? 1 : 0);
      let delta = Math.max(Math.abs(value) * 0.2, step);
      if (whole) delta = Math.max(1, Math.round(delta));
      const min = def.min ?? Number.NEGATIVE_INFINITY;
      const max = def.max ?? Number.POSITIVE_INFINITY;
      const fit = (n: number) => tidy(Math.min(max, Math.max(min, whole ? Math.round(n) : n)));
      const low = fit(value - delta);
      const high = fit(value + delta);
      return low === high ? null : { low, high };
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Comparing two scenarios
// ---------------------------------------------------------------------------

/** The fields that say where a person sits in the organization: reported together, once per person. */
const PLACEMENT_FIELDS: readonly string[] = ['groupId', 'secondLeadGroupId', 'shared'];

/** "Electrical, second lead Sensor module rev B, shared specialist". */
function placement(s: Scenario, personId: string): string {
  const p = s.org.people.find((x) => x.id === personId);
  if (!p) return '–';
  const name = (id: string) => s.org.groups.find((g) => g.id === id)?.name ?? '(unknown group)';
  const second = p.secondLeadGroupId && p.secondLeadGroupId !== p.groupId ? p.secondLeadGroupId : null;
  return [name(p.groupId), second ? `second lead ${name(second)}` : null, p.shared ? 'shared specialist' : null]
    .filter((x) => x !== null)
    .join(', ');
}

/**
 * The settings that differ between two scenarios of the same family, in
 * reading order. Inputs are matched by path, so entities are matched by id.
 *
 * - an input with different values: one 'value' entry
 * - a deliverable, process, stage, milestone, person, group or objective
 *   that only one side has: one 'onlyIn' entry for the entity, none for its
 *   fields (a process that only one side has is not followed by its stages)
 * - a person whose primary group, second lead or shared flag differs: one
 *   'moved' entry with both placements in words
 *
 * The organization preset and the order of stages are not compared.
 */
export function diffInputs(a: Scenario, b: Scenario): InputDiff[] {
  const entriesA = buildEntries(a);
  const entriesB = buildEntries(b);
  const byPathA = new Map(entriesA.map((e) => [e.def.path, e]));
  const byPathB = new Map(entriesB.map((e) => [e.def.path, e]));
  const entities = (entries: Entry[]) =>
    new Set(entries.filter((e) => e.def.where.entityId !== undefined).map((e) => e.def.entityPath));
  const entitiesA = entities(entriesA);
  const entitiesB = entities(entriesB);

  const out: InputDiff[] = [];
  const done = new Set<string>();

  const visit = (entry: Entry, side: 'a' | 'b'): void => {
    const def = entry.def;
    const id = def.where.entityId;
    const other = side === 'a' ? entitiesB : entitiesA;
    if (id !== undefined) {
      if (def.group === 'stage' && !other.has(`processes.${def.where.parentId}`)) return;
      if (!other.has(def.entityPath)) {
        if (done.has(def.entityPath)) return;
        done.add(def.entityPath);
        out.push({ type: 'onlyIn', onlyIn: side, group: def.group, entityId: id, entityLabel: def.entityLabel });
        return;
      }
    }
    if (done.has(def.path)) return;
    done.add(def.path);
    const ea = byPathA.get(def.path);
    const eb = byPathB.get(def.path);
    const va = ea?.read(a);
    const vb = eb?.read(b);
    if (ea && eb && sameValue(va, vb, true)) return;
    if (def.group === 'person' && PLACEMENT_FIELDS.includes(def.field) && id !== undefined) {
      const key = `${def.entityPath}#placement`;
      if (done.has(key)) return;
      done.add(key);
      const defs = PLACEMENT_FIELDS.map((f) => `${def.entityPath}.${f}`)
        .filter((p) => !sameValue(byPathA.get(p)?.read(a), byPathB.get(p)?.read(b), true))
        .flatMap((p) => byPathA.get(p)?.def ?? byPathB.get(p)?.def ?? []);
      out.push({
        type: 'moved',
        group: 'person',
        entityId: id,
        entityLabel: def.entityLabel,
        a: placement(a, id),
        b: placement(b, id),
        defs,
      });
      return;
    }
    out.push({
      type: 'value',
      def,
      group: def.group,
      entityLabel: def.entityLabel,
      a: va,
      b: vb,
      // A field that one side does not have (the stage is of another kind there) shows as a dash.
      aText: ea ? formatInputValue(ea.def, va) : '–',
      bText: eb ? formatInputValue(eb.def, vb) : '–',
    });
  };

  for (const e of entriesA) visit(e, 'a');
  for (const e of entriesB) visit(e, 'b');
  return out;
}
