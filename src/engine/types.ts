/**
 * ProcyGang domain model. This file is the contract between the simulation
 * engine, the scenario model helpers, and the UI. Everything here is plain
 * JSON-serializable data so a scenario can be stored, diffed, sent to a
 * worker, and (later) synced between collaborators.
 *
 * Time is measured in working days (5 per week). Day 0 is project start.
 * Money is in abstract cost units.
 */

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

export type Distribution =
  | { kind: 'fixed'; value: number }
  /** Three-point estimate. */
  | { kind: 'triangular'; min: number; mode: number; max: number }
  /** `median` in the distribution's unit; `sigma` is the log-space std dev. */
  | { kind: 'lognormal'; median: number; sigma: number };

// ---------------------------------------------------------------------------
// Process
// ---------------------------------------------------------------------------

export type DeliverableKind = 'hardware' | 'digital';

/**
 * - work:   a person with `skill` spends `effort`. May introduce latent defects.
 * - review: a person with `skill` spends `effort` checking. May catch defects.
 * - test:   same mechanics as review; kept distinct for display.
 * - gate:   no person. Takes approval time derived from the organization
 *           (see `approvalLevels` in org.ts). May catch defects.
 * - wait:   no person and no effort. Takes `leadTime` (vendor fabrication,
 *           shipping). Costs `materialCost` on every pass, rework included.
 */
export type StageKind = 'work' | 'review' | 'test' | 'gate' | 'wait';

export interface Stage {
  id: string;
  name: string;
  kind: StageKind;
  /** Skill a person needs to perform this stage. Required for work/review/test. */
  skill?: string;
  /** Person-days of effort per unit of deliverable size. work/review/test. */
  effort?: Distribution;
  /** Calendar working days with nobody assigned. wait stages. */
  leadTime?: Distribution;
  /** Cost incurred each time an item enters this stage. */
  materialCost?: number;
  /** Probability that one pass through this stage adds a latent defect (0..1). */
  defectProb?: number;
  /** Probability that each latent defect on the item is caught here (0..1). */
  catchProb?: number;
  /**
   * Where the item goes when a defect is caught here: the id of an earlier
   * stage in the same process. The item then repeats every stage from there.
   */
  reworkTo?: string;
  /** Multiplier on effort for passes after the first. Default 0.5. */
  reworkEffortFactor?: number;
  /** Maximum items active in this stage at once. Omitted = unlimited. */
  wipLimit?: number;
}

/** Stages are performed in array order. Rework jumps back via `Stage.reworkTo`. */
export interface ProcessFlow {
  id: string;
  name: string;
  kind: DeliverableKind;
  stages: Stage[];
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export interface Dependency {
  /** The upstream deliverable. */
  deliverableId: string;
  /**
   * The upstream deliverable must have completed this stage (first time is
   * enough). Omitted = it must be completely finished.
   */
  upstreamStageId?: string;
  /**
   * The stage of THIS deliverable that cannot start until the condition
   * holds. Omitted = its first stage.
   */
  blockedStageId?: string;
}

export interface Deliverable {
  id: string;
  name: string;
  kind: DeliverableKind;
  /** Free-text type shown in the UI: "board", "firmware", "specification"… */
  type: string;
  processId: string;
  /** Scales every stage's effort. 1 = nominal. */
  size: number;
  dependsOn: Dependency[];
}

export interface MilestoneCondition {
  deliverableId: string;
  /** Stage the deliverable must have completed. Omitted = finished. */
  stageId?: string;
}

/** Reached at the first moment every condition holds. */
export interface Milestone {
  id: string;
  name: string;
  conditions: MilestoneCondition[];
}

export interface Project {
  name: string;
  /** Target finish, in working days. */
  targetDay: number;
  budget: number;
  deliverables: Deliverable[];
  milestones: Milestone[];
}

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------

export type OrgPreset = 'product' | 'functional' | 'matrix' | 'hybrid' | 'custom';

export type GroupKind = 'root' | 'function' | 'project' | 'team' | 'pool';

export interface Group {
  id: string;
  name: string;
  kind: GroupKind;
  /** null only for the single root group. */
  parentId: string | null;
  /** Title of whoever leads the group, for display. */
  leadTitle: string;
  /**
   * Whether this group's lead can sign off gates without going higher.
   * The root always can, whatever this says.
   */
  canApproveGates: boolean;
}

export interface Person {
  id: string;
  name: string;
  /** Matches `Stage.skill`. */
  skill: string;
  /** Speed multiplier. 1 = nominal, 1.25 = 25% faster. */
  level: number;
  /** Log-space std dev of the noise on this person's task durations. ~0.1–0.4. */
  variability: number;
  /** Multiplier on `Stage.defectProb` for work this person does. 1 = nominal. */
  errorFactor: number;
  /** Fraction of this person's time available to this project (0..1]. */
  allocation: number;
  costPerDay: number;
  /** Primary group: who directs this person's work. */
  groupId: string;
  /** Second lead (matrix). null/undefined = one lead only. */
  secondLeadGroupId?: string | null;
  /**
   * Shared specialist pooled across projects. Each new assignment waits an
   * extra random delay (mean `OrgEffects.pooledWaitDays`) before starting.
   */
  shared: boolean;
}

export interface Organization {
  preset: OrgPreset;
  groups: Group[];
  people: Person[];
}

/** Strength of each structural effect. All tunable in the UI. */
export interface OrgEffects {
  /** Mean delay when work passes between people in unconnected groups. */
  handoffDelayDays: number;
  /** Added defect probability on the receiving work stage after a hand-off. */
  handoffDefectProb: number;
  /** Mean days a gate takes per approval level (see `approvalLevels`). */
  approvalDaysPerLevel: number;
  /** Fraction of capacity a person loses by having two leads (0..1). */
  switchingCost: number;
  /** Mean extra wait before a shared specialist starts an assignment. */
  pooledWaitDays: number;
  /** Fraction of speed lost per additional item a person works concurrently. */
  multitaskPenalty: number;
}

// ---------------------------------------------------------------------------
// Rules and scoring
// ---------------------------------------------------------------------------

export type AssignmentPolicy =
  /** Oldest waiting item first. */
  | 'fifo'
  /** Smallest remaining effort first. */
  | 'smallest-first'
  /** Items that other deliverables depend on first. */
  | 'most-blocking-first';

export interface Rules {
  assignment: AssignmentPolicy;
  /** How many items one person may work at once. 1 = no multitasking. */
  wipPerPerson: number;
}

/**
 * - finishDay:        day the last deliverable finished
 * - cost:             labor + material
 * - escapedDefects:   latent defects still on deliverables at the end
 * - peakUtilization:  highest utilization of any one person (0..1+)
 * - milestone:<id>:   day that milestone was reached
 */
export type MetricKey =
  | 'finishDay'
  | 'cost'
  | 'escapedDefects'
  | 'peakUtilization'
  | `milestone:${string}`;

/** Lower is better for every metric. Score is 100 at `target`, 0 at `worst`, linear between, clamped. */
export interface Objective {
  id: string;
  label: string;
  metric: MetricKey;
  target: number;
  worst: number;
  weight: number;
}

export interface Scorecard {
  /** Batches are scored on this percentile of each metric: 50, 80 or 90. */
  percentile: 50 | 80 | 90;
  objectives: Objective[];
}

// ---------------------------------------------------------------------------
// Scenario
// ---------------------------------------------------------------------------

export interface Scenario {
  schemaVersion: 1;
  id: string;
  name: string;
  /** Scenario this was copied from, so variants can be traced. */
  basedOn?: string | null;
  /** Default seed for single runs and base seed for batches. */
  seed: number;
  project: Project;
  processes: ProcessFlow[];
  org: Organization;
  effects: OrgEffects;
  rules: Rules;
  scorecard: Scorecard;
}

// ---------------------------------------------------------------------------
// Run output
// ---------------------------------------------------------------------------

/**
 * What an item is doing during a segment.
 * - queued:  ready, waiting for a person or a WIP slot
 * - blocked: waiting for a dependency on another deliverable
 * - handoff: in transit between groups, or waiting on a shared specialist
 * - active:  a person is working on it
 * - waiting: in a wait stage (lead time) or a gate (approval)
 */
export type SegmentState = 'queued' | 'blocked' | 'handoff' | 'active' | 'waiting';

/** One contiguous stretch of one item's life. Segments of an item never overlap. */
export interface Segment {
  itemId: string;
  stageId: string;
  state: SegmentState;
  from: number;
  to: number;
  /** Set when state is 'active'. */
  personId?: string;
  /** 1 for the first pass through this stage, 2+ for rework passes. */
  pass: number;
}

export interface RunSummary {
  seed: number;
  finishDay: number;
  cost: number;
  laborCost: number;
  materialCost: number;
  escapedDefects: number;
  /** Times any item was sent back. */
  reworkLoops: number;
  /** Hand-offs that incurred a delay. */
  handoffs: number;
  /** Milestone id → day reached. */
  milestoneDays: Record<string, number>;
  /** Person id → busy days / available days, up to finishDay. */
  utilization: Record<string, number>;
  peakUtilization: number;
  /** `${processId}/${stageId}` → total days items spent queued, blocked or in hand-off there. */
  waitDaysByStage: Record<string, number>;
}

export interface RunResult extends RunSummary {
  /** Sorted by `from`. Drives the flow map replay and the timeline. */
  segments: Segment[];
  /** Deliverable id → day finished. */
  itemFinishDays: Record<string, number>;
}

export interface ItemSnapshot {
  /** null once finished. */
  stageId: string | null;
  state: SegmentState | 'not-started' | 'done';
  rework: boolean;
  personId?: string;
}

/** State of the world at one instant of a run. */
export interface Snapshot {
  t: number;
  items: Record<string, ItemSnapshot>;
  /** Person id → ids of items they are working on at t. */
  people: Record<string, string[]>;
  /** Milestone ids reached at or before t. */
  milestonesReached: string[];
}

export interface HistogramBin {
  from: number;
  to: number;
  count: number;
}

export interface MetricStats {
  mean: number;
  min: number;
  max: number;
  p10: number;
  p50: number;
  p80: number;
  p90: number;
  histogram: HistogramBin[];
}

export interface ObjectiveScore {
  id: string;
  label: string;
  metric: MetricKey;
  /** Metric value that was scored. */
  value: number;
  /** 0..100 */
  score: number;
  weight: number;
}

export interface ScoreResult {
  /** Weighted mean of objective scores, 0..100. */
  total: number;
  objectives: ObjectiveScore[];
}

export interface BatchResult {
  n: number;
  baseSeed: number;
  summaries: RunSummary[];
  /** Stats for every metric in the scorecard, plus finishDay and cost always. */
  stats: Record<string, MetricStats>;
  /** Share of runs finishing on or before `project.targetDay` (0..1). */
  probOnSchedule: number;
  /** Share of runs with cost on or under `project.budget` (0..1). */
  probOnBudget: number;
  /** Objective id → share of runs at or under its target (0..1). */
  probOnTarget: Record<string, number>;
  /** Scored on `scorecard.percentile` of each metric. */
  score: ScoreResult;
  /** Person id → mean utilization across runs. */
  meanUtilization: Record<string, number>;
  /** `${processId}/${stageId}` → mean of waitDaysByStage across runs. */
  meanWaitDaysByStage: Record<string, number>;
  /** Key of the stage with the largest mean wait, or null if nothing waits. */
  bottleneck: string | null;
}
