/**
 * The values a newly added stage, person, deliverable, group or objective
 * gets, and the strengths the starter scenario ships with. One place, so the
 * editors' "add" actions, the sample and the input catalog (`inputs.ts`:
 * "changed from default", "reset") agree.
 */
import type { Distribution, OrgEffects, Rules, Scorecard, Stage, StageKind } from '../engine/types';

/** Effort of a new work, review or test stage. A fresh object each call. */
export function defaultEffort(): Distribution {
  return { kind: 'triangular', min: 1, mode: 2, max: 4 };
}

/** Lead time of a stage that has just become a wait stage. A fresh object each call. */
export function defaultLeadTime(): Distribution {
  return { kind: 'lognormal', median: 10, sigma: 0.3 };
}

/** Skill a new stage or person gets when the organization has nobody to take it from. */
export const FALLBACK_SKILL = 'electrical';
export const DEFAULT_STAGE_KIND: StageKind = 'work';
export const DEFAULT_DEFECT_PROB = 0.1;
export const DEFAULT_CATCH_PROB = 0.5;

/** The numbers of a newly added person. */
export const DEFAULT_PERSON = {
  level: 1,
  variability: 0.25,
  errorFactor: 1,
  allocation: 1,
  costPerDay: 800,
  shared: false,
} as const;

export const DEFAULT_DELIVERABLE_SIZE = 1;
/** A deliverable without a build quantity builds one unit per pass. */
export const DEFAULT_BUILD_QUANTITY = 1;
export const DEFAULT_GROUP_CAN_APPROVE_GATES = false;

export const DEFAULT_OBJECTIVE_WEIGHT = 1;
/** Worst value of a new finish-date objective: half as long again as the target day. */
export function defaultObjectiveWorst(targetDay: number): number {
  return Math.round(targetDay * 1.5);
}

/** Strength of the organization effects in the starter scenario. */
export const DEFAULT_EFFECTS: Readonly<OrgEffects> = {
  handoffDelayDays: 1.5,
  handoffDefectProb: 0.05,
  approvalDaysPerLevel: 3,
  switchingCost: 0.12,
  pooledWaitDays: 1,
  multitaskPenalty: 0.15,
};

/** Rules of the starter scenario. */
export const DEFAULT_RULES: Readonly<Rules> = { assignment: 'fifo', wipPerPerson: 1 };

/** Percentile the starter scenario scores batches on. */
export const DEFAULT_SCORE_PERCENTILE: Scorecard['percentile'] = 80;

/**
 * The fields a stage has after its kind changes to `kind`: the fields the new
 * kind does not use are undefined (to be removed), the ones it needs keep
 * their value or get the default.
 */
export function stageKindPatch(stage: Stage, kind: StageKind, defaultSkill: string): Partial<Omit<Stage, 'id'>> {
  const person = kind === 'work' || kind === 'review' || kind === 'test';
  const checks = kind === 'review' || kind === 'test' || kind === 'gate';
  return {
    kind,
    skill: person ? (stage.skill ?? defaultSkill) : undefined,
    effort: person ? (stage.effort ?? defaultEffort()) : undefined,
    leadTime: kind === 'wait' ? (stage.leadTime ?? defaultLeadTime()) : undefined,
    defectProb: kind === 'work' ? (stage.defectProb ?? DEFAULT_DEFECT_PROB) : undefined,
    catchProb: checks ? (stage.catchProb ?? DEFAULT_CATCH_PROB) : undefined,
    reworkTo: checks ? stage.reworkTo : undefined,
    reworkEffortFactor: person ? stage.reworkEffortFactor : undefined,
  };
}
