/**
 * Pure derivations from a scenario and one finished run, used by the flow
 * map, the timeline and the detail strip. No React, no DOM.
 */
import type {
  Deliverable,
  ProcessFlow,
  RunResult,
  Scenario,
  Segment,
  SegmentState,
  Stage,
  StageKind,
} from '../../engine';

export const DAYS_PER_WEEK = 5;

/** "week N" as shown in the UI: day 0-4 is week 1. */
export function weekOf(day: number): number {
  return Math.floor(Math.max(0, day) / DAYS_PER_WEEK) + 1;
}

export function formatDays(days: number): string {
  if (!Number.isFinite(days)) return '–';
  if (days >= 100) return String(Math.round(days));
  return (Math.round(days * 10) / 10).toFixed(1).replace(/\.0$/, '');
}

export function stageKey(processId: string, stageId: string): string {
  return `${processId}/${stageId}`;
}

/**
 * Right-hand end of the scrubber and the timeline: the later of the run's
 * finish and the target day, rounded up to a whole week (at least one week).
 */
export function runEnd(scenario: Scenario, run: RunResult): number {
  const last = Math.max(run.finishDay, scenario.project.targetDay, 1);
  return Math.ceil(last / DAYS_PER_WEEK - 1e-9) * DAYS_PER_WEEK;
}

/**
 * Playback rate at 1x, in simulated days per second: one week per second,
 * except that runs longer than 30 weeks are scaled so they take 30 seconds.
 * So a typical run (20 to 30 weeks) takes 20 to 30 s at 1x and under 2 s at 16x.
 */
export function baseDaysPerSecond(run: RunResult): number {
  return Math.max(DAYS_PER_WEEK, run.finishDay / 30);
}

/** Processes that at least one deliverable uses, hardware first, each group in scenario order. */
export function usedProcesses(scenario: Scenario): ProcessFlow[] {
  const used = new Set(scenario.project.deliverables.map((d) => d.processId));
  const list = scenario.processes.filter((p) => used.has(p.id));
  return [...list.filter((p) => p.kind === 'hardware'), ...list.filter((p) => p.kind !== 'hardware')];
}

const byItemCache = new WeakMap<RunResult, Map<string, Segment[]>>();

/** Segments of each item, in time order. Built once per run. */
export function segmentsByItem(run: RunResult): Map<string, Segment[]> {
  let map = byItemCache.get(run);
  if (!map) {
    map = new Map();
    for (const seg of run.segments) {
      const list = map.get(seg.itemId);
      if (list) list.push(seg);
      else map.set(seg.itemId, [seg]);
    }
    byItemCache.set(run, map);
  }
  return map;
}

/** The segment an item is in at t, or undefined (not started, finished, or between segments). */
export function segmentAt(run: RunResult, itemId: string, t: number): Segment | undefined {
  const segs = segmentsByItem(run).get(itemId);
  if (!segs) return undefined;
  let lo = 0;
  let hi = segs.length - 1;
  let found: Segment | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segs[mid];
    if (seg && seg.from <= t) {
      found = seg;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found && t < found.to ? found : undefined;
}

export interface ReworkEvent {
  itemId: string;
  /** Stage that caught the defect. */
  fromStageId: string;
  /** Stage the item was sent back to. */
  toStageId: string;
  day: number;
}

const reworkCache = new WeakMap<RunResult, ReworkEvent[]>();

/**
 * Every time an item was sent back in this run, read off the segments: an
 * item moving to an earlier stage, or starting a new pass of the same stage.
 */
export function reworkEvents(scenario: Scenario, run: RunResult): ReworkEvent[] {
  const cached = reworkCache.get(run);
  if (cached) return cached;
  const events: ReworkEvent[] = [];
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  const byItem = segmentsByItem(run);
  for (const d of scenario.project.deliverables) {
    const process = processes.get(d.processId);
    const segs = byItem.get(d.id);
    if (!process || !segs) continue;
    const index = new Map(process.stages.map((s, i) => [s.id, i]));
    for (let i = 1; i < segs.length; i++) {
      const prev = segs[i - 1];
      const next = segs[i];
      if (!prev || !next) continue;
      const a = index.get(prev.stageId) ?? -1;
      const b = index.get(next.stageId) ?? -1;
      if (b < a || (b === a && next.pass > prev.pass)) {
        events.push({ itemId: d.id, fromStageId: prev.stageId, toStageId: next.stageId, day: next.from });
      }
    }
  }
  events.sort((x, y) => x.day - y.day);
  reworkCache.set(run, events);
  return events;
}

/** `${processId}/${stageId}` of the catching stage -> times it sent an item back in this run. */
export function reworkCountsByStage(scenario: Scenario, run: RunResult): Record<string, number> {
  const processOf = new Map(scenario.project.deliverables.map((d) => [d.id, d.processId]));
  const counts: Record<string, number> = {};
  for (const ev of reworkEvents(scenario, run)) {
    const key = stageKey(processOf.get(ev.itemId) ?? '', ev.fromStageId);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Key of the stage with the largest total wait in this run, or null when nothing waited. */
export function bottleneckKey(run: RunResult): string | null {
  let best: string | null = null;
  let bestDays = 0;
  for (const [key, days] of Object.entries(run.waitDaysByStage)) {
    if (days > bestDays + 1e-9) {
      best = key;
      bestDays = days;
    }
  }
  return best;
}

/**
 * Day an item first completed a stage (stageId undefined = the day it
 * finished), or undefined if it never did in this run.
 */
export function firstCompletionDay(run: RunResult, itemId: string, stageId: string | undefined): number | undefined {
  if (stageId === undefined) return run.itemFinishDays[itemId];
  const segs = segmentsByItem(run).get(itemId);
  if (!segs) return undefined;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg || seg.stageId !== stageId) continue;
    const next = segs[i + 1];
    if (!next || next.stageId !== stageId || next.pass !== seg.pass) return seg.to;
  }
  return undefined;
}

export interface DependencyStatus {
  upstream: Deliverable | undefined;
  upstreamId: string;
  /** Name of the upstream stage that must be complete, or null for "finished". */
  upstreamStageName: string | null;
  /** Name of this item's stage that is held back. */
  blockedStageName: string;
  blockedStageId: string;
  /** Day the condition was (or will be) met in this run. */
  metDay: number | undefined;
  met: boolean;
}

/** Every dependency of an item with whether it holds at t. */
export function dependencyStatus(scenario: Scenario, run: RunResult, item: Deliverable, t: number): DependencyStatus[] {
  const process = scenario.processes.find((p) => p.id === item.processId);
  const firstStage = process?.stages[0];
  return item.dependsOn.map((dep) => {
    const upstream = scenario.project.deliverables.find((d) => d.id === dep.deliverableId);
    const upstreamProcess = upstream ? scenario.processes.find((p) => p.id === upstream.processId) : undefined;
    const upstreamStage = dep.upstreamStageId
      ? upstreamProcess?.stages.find((s) => s.id === dep.upstreamStageId)
      : undefined;
    const blockedStage = dep.blockedStageId
      ? (process?.stages.find((s) => s.id === dep.blockedStageId) ?? firstStage)
      : firstStage;
    const metDay = firstCompletionDay(run, dep.deliverableId, dep.upstreamStageId);
    return {
      upstream,
      upstreamId: dep.deliverableId,
      upstreamStageName: dep.upstreamStageId ? (upstreamStage?.name ?? dep.upstreamStageId) : null,
      blockedStageName: blockedStage?.name ?? '',
      blockedStageId: blockedStage?.id ?? '',
      metDay,
      met: metDay !== undefined && metDay <= t,
    };
  });
}

/** Wording for an item's state, shared by token labels, the detail strip and the legends. */
export function stateLabel(state: SegmentState | 'not-started' | 'done', stageKind: StageKind | undefined): string {
  switch (state) {
    case 'not-started':
      return 'not started';
    case 'done':
      return 'done';
    case 'active':
      return 'being worked on';
    case 'queued':
      return 'waiting in queue';
    case 'blocked':
      return 'blocked by a dependency';
    case 'handoff':
      return 'in hand-off';
    case 'waiting':
      return stageKind === 'gate' ? 'waiting for approval' : 'waiting on lead time';
  }
}

export const STAGE_KIND_LABEL: Record<StageKind, string> = {
  work: 'Work',
  review: 'Review',
  test: 'Test',
  gate: 'Gate',
  wait: 'Wait',
};

export function findStage(process: ProcessFlow | undefined, stageId: string | null): Stage | undefined {
  if (!process || stageId === null) return undefined;
  return process.stages.find((s) => s.id === stageId);
}
