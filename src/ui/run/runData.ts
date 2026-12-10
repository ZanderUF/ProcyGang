/**
 * Pure derivations from a scenario and one finished run, used by the flow
 * map, the timeline and the detail strip. No React, no DOM.
 */
import { approvalLevels, distributionMean, effectiveCapacity } from '../../engine';
import type {
  Deliverable,
  ProcessFlow,
  RunResult,
  Scenario,
  Segment,
  SegmentState,
  Snapshot,
  Stage,
  StageDays,
  StageKind,
} from '../../engine';
import { validateScenario } from '../../model';
import { formatDeadline, formatDeadlineShort } from '../results/format';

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
 * Validation errors that stop a scenario from being run, in the order the
 * checks report them. The batch runner refuses the same scenarios, so the
 * flow map and the batch always agree. Empty = the scenario can run.
 */
export function runProblems(scenario: Scenario): string[] {
  try {
    return validateScenario(scenario)
      .filter((issue) => issue.level === 'error')
      .map((issue) => issue.message);
  } catch (err) {
    return [err instanceof Error ? err.message : 'The scenario could not be checked.'];
  }
}

/** How far past the finish the track may extend to show the target, as a multiple of the finish day. */
export const TRACK_MAX_FACTOR = 1.3;

/**
 * Right-hand end of the scrubber track and the timeline, rounded up to a
 * whole week (at least one week). It is the run's finish, or the target day
 * when that is later, but never more than 1.3 x the finish: a target further
 * out is drawn at the end of the track as an annotation (see runMarkers).
 * The playhead itself stops at the finish day.
 */
export function runEnd(scenario: Scenario, run: RunResult): number {
  const finish = Math.max(Number.isFinite(run.finishDay) ? run.finishDay : 0, 1);
  const target = scenario.project.targetDay;
  const last = Number.isFinite(target) && target > finish ? Math.min(target, finish * TRACK_MAX_FACTOR) : finish;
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

/**
 * Key of the stage where items spent the most days QUEUED for a person or a
 * WIP slot over the whole run, or null when nothing queued. Days blocked on
 * a dependency or in a hand-off do not count: more capacity at the stage
 * would not shorten them. Same rule as BatchResult.bottleneck.
 */
export function bottleneckKey(run: RunResult): string | null {
  let best: string | null = null;
  let bestDays = 0;
  for (const [key, days] of Object.entries(run.stageDays ?? {})) {
    if (days.queued > bestDays + 1e-9) {
      best = key;
      bestDays = days.queued;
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
      return 'in queue';
    case 'blocked':
      return 'blocked by a dependency';
    case 'handoff':
      return 'in hand-off';
    case 'waiting':
      return stageKind === 'gate' ? 'in approval' : 'on lead time';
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

// ---------------------------------------------------------------------------
// Scrubber and timeline markers
// ---------------------------------------------------------------------------

export interface Marker {
  key: string;
  /** Day the marker stands for. */
  day: number;
  /** Day at which it is drawn: `day`, or the end of the track when `day` lies beyond it. */
  at: number;
  text: string;
  /** Full wording for screen readers and tooltips (every milestone named). */
  detail: string;
  tone: 'target' | 'milestone' | 'finish';
}

/**
 * Markers for the scrubber and the timeline axis. Milestones reached on the
 * same day share one marker, so their labels are never printed on top of
 * each other; a milestone reached at the finish shares the finish marker. A
 * target beyond the end of the track is pinned to the end with an arrow.
 */
export function runMarkers(scenario: Scenario, run: RunResult, tEnd: number): Marker[] {
  const target = scenario.project.targetDay;
  const beyond = target > tEnd + 1e-9;
  const markers: Marker[] = [
    {
      key: '@target',
      day: target,
      at: beyond ? tEnd : Math.max(0, target),
      // A target is a deadline, the END of a day: worded as in the results panel ("end of week 20"), not as the week after.
      text: `target ${formatDeadlineShort(target)}${beyond ? ' →' : ''}`,
      detail: `Target finish: ${formatDeadline(target)}${beyond ? ', beyond the end of this track' : ''}`,
      tone: 'target',
    },
  ];
  const finishNames: string[] = [];
  const groups: { day: number; ids: string[]; names: string[] }[] = [];
  for (const m of scenario.project.milestones) {
    const day = run.milestoneDays[m.id];
    if (day === undefined) continue;
    if (Math.abs(day - run.finishDay) < 0.05) {
      finishNames.push(m.name);
      continue;
    }
    const group = groups.find((g) => Math.abs(g.day - day) < 0.05);
    if (group) {
      group.ids.push(m.id);
      group.names.push(m.name);
    } else {
      groups.push({ day, ids: [m.id], names: [m.name] });
    }
  }
  for (const g of groups) {
    const week = weekOf(g.day);
    markers.push({
      key: g.ids.join('+'),
      day: g.day,
      at: Math.min(g.day, tEnd),
      text: g.names.length === 1 ? `${g.names[0] ?? ''} wk ${week}` : `${g.names.length} milestones wk ${week}`,
      detail: `${g.names.join(', ')}: reached in week ${week}`,
      tone: 'milestone',
    });
  }
  const finishWeek = weekOf(run.finishDay);
  const finishText =
    finishNames.length === 0
      ? ''
      : finishNames.length === 1
        ? `${finishNames[0] ?? ''} · `
        : `${finishNames.length} milestones · `;
  markers.push({
    key: '@finish',
    day: run.finishDay,
    at: Math.min(run.finishDay, tEnd),
    text: `${finishText}finish wk ${finishWeek}`,
    detail: `${finishNames.length > 0 ? `${finishNames.join(', ')} and the ` : 'The '}run finish: week ${finishWeek}`,
    tone: 'finish',
  });
  return markers;
}

// ---------------------------------------------------------------------------
// People at the playhead
// ---------------------------------------------------------------------------

type Interval = [from: number, to: number];

interface PersonTime {
  /** Merged intervals with at least one actively worked item. */
  busy: Interval[];
  /** Merged intervals holding at least one item: working on it, or reserved while it is in hand-off. */
  held: Interval[];
}

interface PeopleIndex {
  byPerson: Map<string, PersonTime>;
  /** Hand-off segment -> id of the person the item is on its way to. */
  handoffTo: Map<Segment, string>;
}

function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [from, to] of sorted) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

function coveredUntil(intervals: Interval[], t: number): number {
  let total = 0;
  for (const [from, to] of intervals) {
    if (from >= t) break;
    total += Math.min(to, t) - from;
  }
  return total;
}

const peopleCache = new WeakMap<RunResult, PeopleIndex>();

/**
 * The engine reserves a person for an item while it is in hand-off (or in a
 * shared specialist's pooled wait) but records the person only on the active
 * segment that follows. This reads the reservation back off the segments.
 */
function peopleIndex(run: RunResult): PeopleIndex {
  const cached = peopleCache.get(run);
  if (cached) return cached;
  const busy = new Map<string, Interval[]>();
  const held = new Map<string, Interval[]>();
  const handoffTo = new Map<Segment, string>();
  const push = (map: Map<string, Interval[]>, id: string, seg: Segment) => {
    const list = map.get(id);
    if (list) list.push([seg.from, seg.to]);
    else map.set(id, [[seg.from, seg.to]]);
  };
  for (const segs of segmentsByItem(run).values()) {
    segs.forEach((seg, i) => {
      if (seg.state === 'active' && seg.personId !== undefined) {
        push(busy, seg.personId, seg);
        push(held, seg.personId, seg);
      } else if (seg.state === 'handoff') {
        const next = segs[i + 1];
        if (next && next.state === 'active' && next.stageId === seg.stageId && next.personId !== undefined) {
          handoffTo.set(seg, next.personId);
          push(held, next.personId, seg);
        }
      }
    });
  }
  const byPerson = new Map<string, PersonTime>();
  for (const id of new Set([...busy.keys(), ...held.keys()])) {
    byPerson.set(id, { busy: mergeIntervals(busy.get(id) ?? []), held: mergeIntervals(held.get(id) ?? []) });
  }
  const index = { byPerson, handoffTo };
  peopleCache.set(run, index);
  return index;
}

/** Id of the person an item in hand-off at t is reserved for, or undefined. */
export function handoffPerson(run: RunResult, itemId: string, t: number): string | undefined {
  const seg = segmentAt(run, itemId, t);
  return seg && seg.state === 'handoff' ? peopleIndex(run).handoffTo.get(seg) : undefined;
}

export interface PersonStatus {
  personId: string;
  /** Items the person is actively working on at the playhead. */
  working: string[];
  /** Items the person is reserved for while they are in hand-off or a pooled wait. */
  reserved: string[];
  /** Items in a queue for this person's skill at the playhead. */
  queuedForSkill: number;
  /** Share of the time from day 0 to the playhead spent working. 0..1. */
  busySoFar: number;
  /** Share of that time holding at least one item (working or reserved). 0..1, never below busySoFar. */
  heldSoFar: number;
}

/** What each person is doing at the playhead, and their load from day 0 up to it. */
export function personStatuses(scenario: Scenario, run: RunResult, snapshot: Snapshot): PersonStatus[] {
  const t = snapshot.t;
  const index = peopleIndex(run);
  const reserved = new Map<string, string[]>();
  const queuedBySkill = new Map<string, number>();
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  for (const d of scenario.project.deliverables) {
    const snap = snapshot.items[d.id];
    if (!snap) continue;
    if (snap.state === 'handoff') {
      const personId = handoffPerson(run, d.id, t);
      if (personId !== undefined) {
        const list = reserved.get(personId);
        if (list) list.push(d.id);
        else reserved.set(personId, [d.id]);
      }
    } else if (snap.state === 'queued') {
      const skill = findStage(processes.get(d.processId), snap.stageId)?.skill;
      if (skill !== undefined) queuedBySkill.set(skill, (queuedBySkill.get(skill) ?? 0) + 1);
    }
  }
  return scenario.org.people.map((person) => {
    const time = index.byPerson.get(person.id);
    const share = (intervals: Interval[] | undefined) =>
      t > 0 && intervals ? Math.min(1, coveredUntil(intervals, t) / t) : 0;
    return {
      personId: person.id,
      working: snapshot.people[person.id] ?? [],
      reserved: reserved.get(person.id) ?? [],
      queuedForSkill: queuedBySkill.get(person.skill) ?? 0,
      busySoFar: share(time?.busy),
      heldSoFar: share(time?.held),
    };
  });
}

// ---------------------------------------------------------------------------
// Stage figures up to the playhead
// ---------------------------------------------------------------------------

export function emptyStageDays(): StageDays {
  return { queued: 0, blocked: 0, handoff: 0, active: 0, approval: 0, leadTime: 0 };
}

/** Days an entry counts as waiting: queued + blocked + hand-off, like RunSummary.waitDaysByStage. */
export function waitOf(days: StageDays | undefined): number {
  return days ? days.queued + days.blocked + days.handoff : 0;
}

/**
 * `${processId}/${stageId}` -> item-days spent there from day 0 up to t, by
 * cause. At the end of the run this equals RunSummary.stageDays.
 */
export function stageDaysAt(scenario: Scenario, run: RunResult, t: number): Record<string, StageDays> {
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  const out: Record<string, StageDays> = {};
  const byItem = segmentsByItem(run);
  for (const d of scenario.project.deliverables) {
    const process = processes.get(d.processId);
    if (!process) continue;
    for (const seg of byItem.get(d.id) ?? []) {
      if (seg.from >= t) break;
      const key = stageKey(process.id, seg.stageId);
      const days = (out[key] ??= emptyStageDays());
      const length = Math.min(seg.to, t) - seg.from;
      if (seg.state === 'waiting') {
        if (findStage(process, seg.stageId)?.kind === 'gate') days.approval += length;
        else days.leadTime += length;
      } else {
        days[seg.state] += length;
      }
    }
  }
  return out;
}

export interface ReworkSoFar {
  /** Key of the catching stage -> times it sent an item back, up to t. */
  sentBack: Record<string, number>;
  /** Key of the stage items were sent back TO -> times, up to t. */
  received: Record<string, number>;
  /** Key of a stage -> times an item completed a pass of it (sent back or not), up to t. */
  completed: Record<string, number>;
}

const completionCache = new WeakMap<RunResult, { key: string; day: number }[]>();

function completions(scenario: Scenario, run: RunResult): { key: string; day: number }[] {
  const cached = completionCache.get(run);
  if (cached) return cached;
  const list: { key: string; day: number }[] = [];
  const byItem = segmentsByItem(run);
  for (const d of scenario.project.deliverables) {
    const segs = byItem.get(d.id) ?? [];
    segs.forEach((seg, i) => {
      const next = segs[i + 1];
      if (!next || next.stageId !== seg.stageId || next.pass !== seg.pass) {
        list.push({ key: stageKey(d.processId, seg.stageId), day: seg.to });
      }
    });
  }
  completionCache.set(run, list);
  return list;
}

/** Rework counts from day 0 up to the playhead. */
export function reworkAt(scenario: Scenario, run: RunResult, t: number): ReworkSoFar {
  const processOf = new Map(scenario.project.deliverables.map((d) => [d.id, d.processId]));
  const out: ReworkSoFar = { sentBack: {}, received: {}, completed: {} };
  for (const ev of reworkEvents(scenario, run)) {
    if (ev.day > t) break;
    const processId = processOf.get(ev.itemId) ?? '';
    const from = stageKey(processId, ev.fromStageId);
    const to = stageKey(processId, ev.toStageId);
    out.sentBack[from] = (out.sentBack[from] ?? 0) + 1;
    out.received[to] = (out.received[to] ?? 0) + 1;
  }
  for (const c of completions(scenario, run)) {
    if (c.day <= t) out.completed[c.key] = (out.completed[c.key] ?? 0) + 1;
  }
  return out;
}

/**
 * The stage with the longest queue AT THE PLAYHEAD: most items in state
 * 'queued' (ready, waiting for a person or a WIP slot). Items blocked by a
 * dependency or in hand-off do not count. Ties go to the stage with more
 * queued days so far. Null when nothing is queued.
 */
export function liveBottleneck(
  scenario: Scenario,
  snapshot: Snapshot,
  daysSoFar: Record<string, StageDays>,
): { key: string; queued: number } | null {
  const counts = new Map<string, number>();
  for (const d of scenario.project.deliverables) {
    const snap = snapshot.items[d.id];
    if (!snap || snap.state !== 'queued' || snap.stageId === null) continue;
    const key = stageKey(d.processId, snap.stageId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: { key: string; queued: number } | null = null;
  for (const [key, queued] of counts) {
    if (
      !best ||
      queued > best.queued ||
      (queued === best.queued && (daysSoFar[key]?.queued ?? 0) > (daysSoFar[best.key]?.queued ?? 0))
    ) {
      best = { key, queued };
    }
  }
  return best;
}

/** Key of each stage holding blocked items at the playhead -> names of the items they are waiting for. */
export function blockedOn(scenario: Scenario, run: RunResult, snapshot: Snapshot): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const d of scenario.project.deliverables) {
    const snap = snapshot.items[d.id];
    if (!snap || snap.state !== 'blocked' || snap.stageId === null) continue;
    const key = stageKey(d.processId, snap.stageId);
    const names = (out[key] ??= []);
    for (const dep of dependencyStatus(scenario, run, d, snapshot.t)) {
      if (dep.met || dep.blockedStageId !== snap.stageId) continue;
      const name = dep.upstream?.name ?? dep.upstreamId;
      if (!names.includes(name)) names.push(name);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Run-level figures at the playhead
// ---------------------------------------------------------------------------

export interface LiveMetrics {
  /** Labor + material up to the playhead. */
  cost: number;
  laborCost: number;
  materialCost: number;
  /** Items somebody has started on (first hand-off, work, approval or lead time) that are not finished. */
  inProgress: number;
  done: number;
  total: number;
  /** Finished items per week elapsed, or null at day 0. */
  throughputPerWeek: number | null;
  /** Mean days from an item's start to its finish, over finished items, or null when none has finished. */
  meanCycleDays: number | null;
  /** Share of all hands-on days so far that went into rework passes, or null before any work. */
  reworkShare: number | null;
  /** Mean over the team of the share of time so far each person spent working. 0..1. */
  teamBusy: number;
}

function startDay(segs: Segment[]): number | undefined {
  for (const seg of segs) if (seg.state !== 'blocked' && seg.state !== 'queued') return seg.from;
  return undefined;
}

/**
 * Cost, work in progress, throughput, cycle time, rework share and team
 * utilization from day 0 to t.
 *
 * Labor is charged the way the engine does it: every person's allocated days
 * from day 0 to the finish, whether busy or not. Material is charged when an
 * item enters a stage. From the finish day on, cost is the run's own total.
 */
export function liveMetrics(scenario: Scenario, run: RunResult, t: number): LiveMetrics {
  const now = Math.min(Math.max(0, t), run.finishDay);
  const atEnd = t >= run.finishDay - 1e-9;
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  const byItem = segmentsByItem(run);
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

  let laborRate = 0;
  for (const p of scenario.org.people) laborRate += num(p.costPerDay) * num(p.allocation);
  let material = 0;
  let inProgress = 0;
  let done = 0;
  let cycleSum = 0;
  let activeDays = 0;
  let reworkDays = 0;
  for (const d of scenario.project.deliverables) {
    const process = processes.get(d.processId);
    const segs = byItem.get(d.id) ?? [];
    const finish = run.itemFinishDays[d.id];
    const start = startDay(segs);
    if (finish !== undefined && finish <= t) {
      done++;
      cycleSum += finish - (start ?? finish);
    } else if (start !== undefined && start <= t) {
      inProgress++;
    }
    segs.forEach((seg, i) => {
      if (seg.from > t) return;
      const prev = segs[i - 1];
      if (!prev || prev.stageId !== seg.stageId || prev.pass !== seg.pass) {
        material += num(findStage(process, seg.stageId)?.materialCost) * (d.buildQuantity === undefined ? 1 : num(d.buildQuantity));
      }
      if (seg.state === 'active' && seg.from < t) {
        const length = Math.min(seg.to, t) - seg.from;
        activeDays += length;
        if (seg.pass > 1) reworkDays += length;
      }
    });
  }
  const laborCost = atEnd ? run.laborCost : laborRate * now;
  const materialCost = atEnd ? run.materialCost : Math.min(material, run.materialCost);

  const index = peopleIndex(run);
  let busy = 0;
  for (const p of scenario.org.people) {
    busy += now > 0 ? Math.min(1, coveredUntil(index.byPerson.get(p.id)?.busy ?? [], now) / now) : 0;
  }
  const people = scenario.org.people.length;

  return {
    cost: laborCost + materialCost,
    laborCost,
    materialCost,
    inProgress,
    done,
    total: scenario.project.deliverables.length,
    throughputPerWeek: now > 0 ? done / (now / DAYS_PER_WEEK) : null,
    meanCycleDays: done > 0 ? cycleSum / done : null,
    reworkShare: activeDays > 0 ? reworkDays / activeDays : null,
    teamBusy: people > 0 ? busy / people : 0,
  };
}

// ---------------------------------------------------------------------------
// The plan a run is compared against
// ---------------------------------------------------------------------------

export interface PlannedStage {
  stageId: string;
  from: number;
  to: number;
}

export interface ItemPlan {
  /** Day the first stage can start. */
  start: number;
  finish: number;
  stages: PlannedStage[];
}

const planCache = new WeakMap<Scenario, Map<string, ItemPlan>>();

/**
 * The deterministic plan for a scenario: every stage takes its mean duration,
 * nothing is found defective, nobody queues and no hand-off is delayed;
 * dependencies between deliverables are respected. It is what the project
 * would take if nothing went wrong and nobody was short of time, so the gap
 * between a run and the plan is waiting, rework and variation.
 *
 * Durations: work, review and test take mean effort x size / the mean speed
 * of the people with the skill (level x capacity available to the project);
 * a gate takes approvalDaysPerLevel x the mean approval levels of the people
 * who do the nearest earlier person stage (1 level if there is none); a wait
 * stage takes its mean lead time.
 */
export function planFor(scenario: Scenario): Map<string, ItemPlan> {
  const cached = planCache.get(scenario);
  if (cached) return cached;
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  const deliverables = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
  const peopleBySkill = new Map<string, Scenario['org']['people']>();
  for (const p of scenario.org.people) {
    const list = peopleBySkill.get(p.skill);
    if (list) list.push(p);
    else peopleBySkill.set(p.skill, [p]);
  }
  const mean = (values: number[], fallback: number) =>
    values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : fallback;

  const duration = (d: Deliverable, process: ProcessFlow, index: number): number => {
    const stage = process.stages[index];
    if (!stage) return 0;
    if (stage.kind === 'wait') return stage.leadTime ? num(distributionMean(stage.leadTime)) : 0;
    if (stage.kind === 'gate') {
      let levels = 1;
      for (let i = index - 1; i >= 0; i--) {
        const skill = process.stages[i]?.skill;
        const kind = process.stages[i]?.kind;
        if (skill === undefined || kind === 'gate' || kind === 'wait') continue;
        levels = mean((peopleBySkill.get(skill) ?? []).map((p) => approvalLevels(scenario.org, p)), 1);
        break;
      }
      return levels * num(scenario.effects.approvalDaysPerLevel);
    }
    const people = stage.skill !== undefined ? (peopleBySkill.get(stage.skill) ?? []) : [];
    const speed = mean(
      people.map((p) => Math.max(0.01, num(p.level)) * effectiveCapacity(p, scenario.effects.switchingCost)),
      1,
    );
    return ((stage.effort ? num(distributionMean(stage.effort)) : 0) * num(d.size)) / speed;
  };

  const plans = new Map<string, ItemPlan>();
  const visiting = new Set<string>();
  const planOf = (id: string): ItemPlan | undefined => {
    const done = plans.get(id);
    if (done) return done;
    const d = deliverables.get(id);
    const process = d ? processes.get(d.processId) : undefined;
    // A dependency cycle cannot be planned; validation reports it.
    if (!d || !process || visiting.has(id)) return undefined;
    visiting.add(id);
    const stages: PlannedStage[] = [];
    let clock = 0;
    process.stages.forEach((stage, index) => {
      let from = clock;
      for (const dep of d.dependsOn) {
        const blocked = dep.blockedStageId ?? process.stages[0]?.id;
        if (blocked !== stage.id) continue;
        const upstream = planOf(dep.deliverableId);
        if (!upstream) continue;
        const met = dep.upstreamStageId
          ? upstream.stages.find((s) => s.stageId === dep.upstreamStageId)?.to
          : upstream.finish;
        if (met !== undefined) from = Math.max(from, met);
      }
      const to = from + duration(d, process, index);
      stages.push({ stageId: stage.id, from, to });
      clock = to;
    });
    visiting.delete(id);
    const plan = { start: stages[0]?.from ?? 0, finish: clock, stages };
    plans.set(id, plan);
    return plan;
  };
  for (const d of scenario.project.deliverables) planOf(d.id);
  planCache.set(scenario, plans);
  return plans;
}

export interface StageVisit {
  stageId: string;
  name: string;
  kind: StageKind | undefined;
  pass: number;
  from: number;
  to: number;
  /** Days of this visit spent queued, blocked or in hand-off. */
  waited: number;
  /** Names of the people who worked on it during this visit. */
  people: string[];
}

/** One entry per visit of a stage by an item (a rework pass is a new visit), in time order. */
export function stageVisits(scenario: Scenario, run: RunResult, itemId: string): StageVisit[] {
  const item = scenario.project.deliverables.find((d) => d.id === itemId);
  const process = scenario.processes.find((p) => p.id === item?.processId);
  const names = new Map(scenario.org.people.map((p) => [p.id, p.name]));
  const visits: StageVisit[] = [];
  for (const seg of segmentsByItem(run).get(itemId) ?? []) {
    let visit = visits[visits.length - 1];
    if (!visit || visit.stageId !== seg.stageId || visit.pass !== seg.pass) {
      const stage = findStage(process, seg.stageId);
      visit = { stageId: seg.stageId, name: stage?.name ?? seg.stageId, kind: stage?.kind, pass: seg.pass, from: seg.from, to: seg.to, waited: 0, people: [] };
      visits.push(visit);
    }
    visit.to = seg.to;
    if (seg.state === 'queued' || seg.state === 'blocked' || seg.state === 'handoff') visit.waited += seg.to - seg.from;
    if (seg.personId !== undefined) {
      const name = names.get(seg.personId) ?? seg.personId;
      if (!visit.people.includes(name)) visit.people.push(name);
    }
  }
  return visits;
}

// ---------------------------------------------------------------------------
// Milestone outlook from the latest batch
// ---------------------------------------------------------------------------

export interface MilestoneForecast {
  /** "P50", "P80" or "P90": the percentile the scorecard scores on. */
  label: string;
  /** That percentile of the day the milestone is reached, over the batch. Infinity = not reached. Undefined = no batch. */
  day?: number;
  /** Target day, from a scorecard objective on this milestone. */
  target?: number;
}

/**
 * Milestone id -> what to print beside its flag: the batch figure at the
 * scorecard's percentile (when a batch for this scenario is at hand; pass
 * its per-metric stats) and the target of the objective on that milestone.
 * Milestones with neither are left out.
 */
export function milestoneForecast(
  scenario: Scenario,
  stats: Record<string, { p50: number; p80: number; p90: number } | undefined> | null,
): Record<string, MilestoneForecast> {
  const percentile = scenario.scorecard.percentile;
  const out: Record<string, MilestoneForecast> = {};
  for (const m of scenario.project.milestones) {
    const key = `milestone:${m.id}`;
    const stat = stats?.[key];
    const day = stat ? (percentile === 50 ? stat.p50 : percentile === 90 ? stat.p90 : stat.p80) : undefined;
    const target = scenario.scorecard.objectives.find((o) => o.metric === key)?.target;
    if (day === undefined && target === undefined) continue;
    const entry: MilestoneForecast = { label: `P${percentile}` };
    if (day !== undefined && !Number.isNaN(day)) entry.day = day;
    if (target !== undefined && Number.isFinite(target)) entry.target = target;
    out[m.id] = entry;
  }
  return out;
}
