/**
 * Discrete-event simulation of one scenario. Pure and deterministic: the same
 * scenario and seed always give a deep-equal result (no Math.random, no Date).
 *
 * Each deliverable is one item moving through its process's stages in order.
 * On arriving at a stage an item is first 'blocked' until that stage's
 * dependencies hold, then 'queued' until the dispatcher can start it, then it
 * is in 'handoff' (optional), then 'active' (person stages) or 'waiting'
 * (gates and wait stages).
 *
 * BEHAVIOUR CHOSEN WHERE THE SPECIFICATION IS SILENT
 *  - Material cost is charged when the item arrives at the stage (before any
 *    blocking or queueing there), once per arrival, so once per pass.
 *  - Stage.wipLimit applies to every stage kind. An item holds a slot from the
 *    moment it is started (hand-off, active or waiting) until it completes the
 *    stage. Items that are queued or blocked hold no slot. Limits below 1 are
 *    read as 1. The limit is per process stage, shared by all items of that
 *    process.
 *  - A person is RESERVED for an item during its hand-off segment: the item
 *    counts against rules.wipPerPerson. It does not count as work, though:
 *    hand-off time is not in the person's utilization and does not slow their
 *    other items (only actively worked items count for multitasking).
 *  - Shared specialists: the pooled wait is added on every assignment to a
 *    shared person, also when that person did the item's previous stage.
 *  - A hand-off is counted (and its defect addition applied) whenever the
 *    hand-off factor is above 0, even if the drawn delay rounds to zero.
 *  - Choosing a person with rules.wipPerPerson > 1: among people with a free
 *    slot, prefer hand-off factor 0 to the item's previous performer (everyone
 *    counts as 0 when there is none), then the one holding fewest items, then
 *    the one who released an item longest ago, then array order.
 *  - Priority among queued items is fixed when the item becomes ready.
 *    'fifo': time it became ready. 'smallest-first': remaining nominal effort
 *    from the current stage to the end (rework not anticipated). 'most-
 *    blocking-first': number of other deliverables that depend on it directly.
 *    Ties: ready time, then deliverable order. The dispatcher walks the queue
 *    in priority order and starts every item that can start, so a lower-
 *    priority item may start when a higher one is waiting for a different
 *    skill or a full stage.
 *  - All events at the same instant are processed before the dispatcher runs,
 *    so items that become ready together compete by priority.
 *  - Multitasking: with k actively worked items each progresses at
 *    max(0.1, (1/k) x (1 - multitaskPenalty x (k-1))) of the single-item rate.
 *  - Rework: every latent defect is rolled at each review/test/gate. After 50
 *    loops on one item, catches are ignored (the defects stay on the item and
 *    escape). A reworkTo that is not this stage or an earlier one is ignored.
 *    The first pass of a stage is 1; a loop adds 1 to every stage from the
 *    reworkTo stage to the end of the process.
 *  - Dependencies need only be satisfied once (first completion), so they
 *    never block a rework pass again. A dependency whose blockedStageId is
 *    not in the process is ignored. One that points at an unknown deliverable
 *    or stage can never hold, and the run throws.
 *  - Gates use the approval levels of the item's last performer (1 level if
 *    nobody has worked on it yet) with lognormal noise, sigma 0.3.
 *  - utilization = wall-clock time with at least one actively worked item,
 *    divided by finishDay (0 if finishDay is 0).
 *  - waitDaysByStage has an entry (possibly 0) for every stage of every
 *    process that a deliverable uses.
 *  - A deliverable whose process has no stages finishes on day 0.
 *
 * RANDOMNESS: every item has its own forked streams per purpose (effort,
 * person noise, defects, catches, hand-off, lead time, gate), so editing one
 * deliverable or one probability disturbs the draws of the others as little
 * as possible.
 */
import { distributionMean, lognormalNoise, sample, sampleExponential } from './distributions';
import { approvalLevels, effectiveCapacity, handoffFactor } from './org';
import { createRng } from './rng';
import type { Rng } from './rng';
import type { Person, RunResult, RunSummary, Scenario, Segment, SegmentState, Stage } from './types';

export const MAX_REWORK_LOOPS_PER_ITEM = 50;
export const MAX_EVENTS = 1_000_000;
const GATE_SIGMA = 0.3;
const DEFAULT_REWORK_EFFORT_FACTOR = 0.5;

// --- event queue -----------------------------------------------------------

const EV_TASK = 0;
const EV_HANDOFF = 1;
const EV_TIMER = 2;

interface SimEvent {
  time: number;
  seq: number;
  type: number;
  item: number;
  version: number;
}

/** Binary min-heap on (time, seq). */
class EventHeap {
  private readonly heap: SimEvent[] = [];

  get size(): number {
    return this.heap.length;
  }

  peekTime(): number {
    const top = this.heap[0];
    return top ? top.time : Infinity;
  }

  push(ev: SimEvent): void {
    const heap = this.heap;
    let i = heap.length;
    heap.push(ev);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const p = heap[parent] as SimEvent;
      if (p.time < ev.time || (p.time === ev.time && p.seq < ev.seq)) break;
      heap[i] = p;
      i = parent;
    }
    heap[i] = ev;
  }

  pop(): SimEvent | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined) return undefined;
    const n = heap.length;
    if (n === 0) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      let c = heap[child] as SimEvent;
      const right = child + 1;
      if (right < n) {
        const r = heap[right] as SimEvent;
        if (r.time < c.time || (r.time === c.time && r.seq < c.seq)) {
          child = right;
          c = r;
        }
      }
      if (last.time < c.time || (last.time === c.time && last.seq < c.seq)) break;
      heap[i] = c;
      i = child;
    }
    heap[i] = last;
    return top;
  }
}

// --- runtime state ---------------------------------------------------------

interface StageRt {
  stage: Stage;
  key: string;
  processName: string;
  isPersonStage: boolean;
  /** Indices of people with the stage's skill, in array order. */
  candidates: number[];
  limit: number;
  inUse: number;
  /** Mean effort of this stage and all later ones, per unit of size. */
  remainingMeanEffort: number;
}

interface DepRt {
  /** Upstream item index, or -1 if the deliverable id is unknown. */
  up: number;
  /** Upstream stage index; -1 = finished; -2 = unknown stage id. */
  upStage: number;
  label: string;
}

interface ItemRt {
  idx: number;
  id: string;
  size: number;
  stages: StageRt[];
  /** Dependencies per stage index. */
  deps: DepRt[][];
  /** Items with a dependency on this one. */
  waiters: number[];
  dependents: number;
  stageIdx: number;
  pass: number[];
  /** Day each stage was first completed, -1 if not yet. */
  firstDone: number[];
  finished: boolean;
  finishDay: number;
  latent: number;
  loops: number;
  lastPerformer: number;
  blocked: boolean;
  segState: SegmentState;
  segFrom: number;
  readySince: number;
  prio: number;
  person: number;
  remaining: number;
  version: number;
  handoffDefectAdd: number;
  rngEffort: Rng;
  rngNoise: Rng;
  rngDefect: Rng;
  rngCatch: Rng;
  rngHandoff: Rng;
  rngLead: Rng;
  rngGate: Rng;
}

interface PersonRt {
  person: Person;
  /** Divides task durations: level x effective capacity. */
  speed: number;
  /** Items reserved (hand-off or active). */
  load: number;
  /** Items being actively worked. */
  active: number[];
  lastUpdate: number;
  busy: number;
  busySince: number;
  freeSince: number;
}

function positive(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

function probability(value: number | undefined): number {
  return Math.min(1, positive(value));
}

/**
 * Run one simulation. `recordSegments = false` skips building the segment
 * list (used by batches); every summary field is identical either way.
 */
export function runSimulation(scenario: Scenario, seed: number, recordSegments: boolean): RunResult {
  const { org, effects, rules } = scenario;
  const root = createRng(seed);
  const wipPerPerson = Math.max(1, Math.floor(positive(rules.wipPerPerson)) || 1);
  const multitaskPenalty = positive(effects.multitaskPenalty);

  // --- people ---
  const people: PersonRt[] = org.people.map((person) => ({
    person,
    speed: Math.max(0.01, positive(person.level)) * effectiveCapacity(person, effects.switchingCost),
    load: 0,
    active: [],
    lastUpdate: 0,
    busy: 0,
    busySince: 0,
    freeSince: 0,
  }));
  const peopleBySkill = new Map<string, number[]>();
  people.forEach((p, i) => {
    const list = peopleBySkill.get(p.person.skill);
    if (list) list.push(i);
    else peopleBySkill.set(p.person.skill, [i]);
  });

  // --- processes (only those a deliverable uses) ---
  const waitDaysByStage: Record<string, number> = {};
  const processRt = new Map<string, StageRt[]>();
  const stagesFor = (processId: string, deliverableName: string): StageRt[] => {
    const existing = processRt.get(processId);
    if (existing) return existing;
    const process = scenario.processes.find((p) => p.id === processId);
    if (!process) {
      throw new Error(
        `Cannot simulate: deliverable "${deliverableName}" uses process "${processId}", which does not exist.`,
      );
    }
    const list: StageRt[] = process.stages.map((stage) => {
      const isPersonStage = stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
      let candidates: number[] = [];
      if (isPersonStage) {
        if (!stage.skill) {
          throw new Error(
            `Cannot simulate: stage "${stage.name}" (${stage.id}) in process "${process.name}" needs a person but has no skill set.`,
          );
        }
        candidates = peopleBySkill.get(stage.skill) ?? [];
        if (candidates.length === 0) {
          throw new Error(
            `Cannot simulate: stage "${stage.name}" (${stage.id}) in process "${process.name}" needs skill "${stage.skill}", but nobody in the organization has that skill.`,
          );
        }
      }
      const key = `${process.id}/${stage.id}`;
      waitDaysByStage[key] = 0;
      return {
        stage,
        key,
        processName: process.name,
        isPersonStage,
        candidates,
        limit: stage.wipLimit === undefined ? Infinity : Math.max(1, Math.floor(stage.wipLimit) || 1),
        inUse: 0,
        remainingMeanEffort: 0,
      };
    });
    let tail = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const rt = list[i] as StageRt;
      if (rt.isPersonStage && rt.stage.effort) tail += distributionMean(rt.stage.effort);
      rt.remainingMeanEffort = tail;
    }
    processRt.set(processId, list);
    return list;
  };

  // --- items ---
  const deliverables = scenario.project.deliverables;
  const indexById = new Map<string, number>();
  deliverables.forEach((d, i) => {
    if (!indexById.has(d.id)) indexById.set(d.id, i);
  });
  const items: ItemRt[] = deliverables.map((d, idx) => {
    const stages = stagesFor(d.processId, d.name);
    const r = root.fork(`item:${d.id}`);
    return {
      idx,
      id: d.id,
      size: positive(d.size),
      stages,
      deps: stages.map(() => []),
      waiters: [],
      dependents: 0,
      stageIdx: 0,
      pass: stages.map(() => 1),
      firstDone: stages.map(() => -1),
      finished: false,
      finishDay: 0,
      latent: 0,
      loops: 0,
      lastPerformer: -1,
      blocked: false,
      segState: 'queued',
      segFrom: 0,
      readySince: 0,
      prio: 0,
      person: -1,
      remaining: 0,
      version: 0,
      handoffDefectAdd: 0,
      rngEffort: r.fork('effort'),
      rngNoise: r.fork('noise'),
      rngDefect: r.fork('defect'),
      rngCatch: r.fork('catch'),
      rngHandoff: r.fork('handoff'),
      rngLead: r.fork('lead'),
      rngGate: r.fork('gate'),
    };
  });
  deliverables.forEach((d, idx) => {
    const item = items[idx] as ItemRt;
    const dependsOnSeen = new Set<number>();
    for (const dep of d.dependsOn) {
      let stageIdx = 0;
      if (dep.blockedStageId !== undefined) {
        stageIdx = item.stages.findIndex((s) => s.stage.id === dep.blockedStageId);
        if (stageIdx < 0) continue;
      }
      const depList = item.deps[stageIdx];
      if (!depList) continue; // process without stages
      const up = indexById.get(dep.deliverableId) ?? -1;
      const upItem = up >= 0 ? items[up] : undefined;
      let upStage = -1;
      if (upItem && dep.upstreamStageId !== undefined) {
        upStage = upItem.stages.findIndex((s) => s.stage.id === dep.upstreamStageId);
        if (upStage < 0) upStage = -2;
      }
      depList.push({
        up,
        upStage,
        label: `"${dep.deliverableId}"${dep.upstreamStageId !== undefined ? ` completing stage "${dep.upstreamStageId}"` : ' finishing'}`,
      });
      if (upItem && up !== idx) {
        if (!upItem.waiters.includes(idx)) upItem.waiters.push(idx);
        if (!dependsOnSeen.has(up)) {
          dependsOnSeen.add(up);
          upItem.dependents++;
        }
      }
    }
  });

  // --- accumulators ---
  const segments: Segment[] = [];
  const segmentItem: number[] = [];
  const heap = new EventHeap();
  let seq = 0;
  let materialCost = 0;
  let escapedDefects = 0;
  let reworkLoops = 0;
  let handoffs = 0;
  let unfinished = items.length;
  /** Queued items in priority order. */
  let ready: ItemRt[] = [];
  let dispatchNeeded = false;

  const schedule = (time: number, type: number, item: ItemRt): void => {
    heap.push({ time, seq: seq++, type, item: item.idx, version: item.version });
  };

  const closeSegment = (item: ItemRt, t: number): void => {
    const from = item.segFrom;
    if (t > from) {
      const rt = item.stages[item.stageIdx];
      if (rt) {
        const state = item.segState;
        if (state === 'queued' || state === 'blocked' || state === 'handoff') {
          waitDaysByStage[rt.key] = (waitDaysByStage[rt.key] ?? 0) + (t - from);
        }
        if (recordSegments) {
          const seg: Segment = {
            itemId: item.id,
            stageId: rt.stage.id,
            state,
            from,
            to: t,
            pass: item.pass[item.stageIdx] ?? 1,
          };
          if (state === 'active' && item.person >= 0) {
            seg.personId = (people[item.person] as PersonRt).person.id;
          }
          segments.push(seg);
          segmentItem.push(item.idx);
        }
      }
    }
    item.segFrom = t;
  };

  const begin = (item: ItemRt, state: SegmentState, t: number): void => {
    item.segState = state;
    item.segFrom = t;
  };

  const depsSatisfied = (item: ItemRt): boolean => {
    const deps = item.deps[item.stageIdx];
    if (!deps) return true;
    for (const dep of deps) {
      const up = items[dep.up];
      if (!up) return false;
      if (dep.upStage === -1) {
        if (!up.finished) return false;
      } else if (dep.upStage < 0 || (up.firstDone[dep.upStage] ?? -1) < 0) {
        return false;
      }
    }
    return true;
  };

  const precedes = (a: ItemRt, b: ItemRt): boolean => {
    if (a.prio !== b.prio) return a.prio < b.prio;
    if (a.readySince !== b.readySince) return a.readySince < b.readySince;
    return a.idx < b.idx;
  };

  const makeReady = (item: ItemRt, t: number): void => {
    const rt = item.stages[item.stageIdx] as StageRt;
    begin(item, 'queued', t);
    item.readySince = t;
    switch (rules.assignment) {
      case 'smallest-first':
        item.prio = rt.remainingMeanEffort * item.size;
        break;
      case 'most-blocking-first':
        item.prio = -item.dependents;
        break;
      default:
        item.prio = 0;
    }
    let lo = 0;
    let hi = ready.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (precedes(ready[mid] as ItemRt, item)) lo = mid + 1;
      else hi = mid;
    }
    ready.splice(lo, 0, item);
    dispatchNeeded = true;
  };

  const releaseWaiters = (item: ItemRt, t: number): void => {
    for (const w of item.waiters) {
      const waiting = items[w] as ItemRt;
      if (waiting.blocked && depsSatisfied(waiting)) {
        waiting.blocked = false;
        closeSegment(waiting, t);
        makeReady(waiting, t);
      }
    }
  };

  const finish = (item: ItemRt, t: number): void => {
    item.finished = true;
    item.finishDay = t;
    escapedDefects += item.latent;
    unfinished--;
    releaseWaiters(item, t);
  };

  /** The item has just arrived at item.stageIdx (or run off the end). */
  const arrive = (item: ItemRt, t: number): void => {
    const rt = item.stages[item.stageIdx];
    if (!rt) {
      finish(item, t);
      return;
    }
    materialCost += positive(rt.stage.materialCost);
    if (!depsSatisfied(item)) {
      item.blocked = true;
      begin(item, 'blocked', t);
      return;
    }
    makeReady(item, t);
  };

  const rate = (k: number): number =>
    k <= 1 ? 1 : Math.max(0.1, (1 / k) * (1 - multitaskPenalty * (k - 1)));

  const updateProgress = (p: PersonRt, t: number): void => {
    const dt = t - p.lastUpdate;
    if (dt > 0 && p.active.length > 0) {
      const done = rate(p.active.length) * dt;
      for (const i of p.active) {
        const it = items[i] as ItemRt;
        it.remaining = Math.max(0, it.remaining - done);
      }
    }
    p.lastUpdate = t;
  };

  const reschedule = (p: PersonRt, t: number): void => {
    const r = rate(p.active.length);
    for (const i of p.active) {
      const it = items[i] as ItemRt;
      it.version++;
      schedule(t + it.remaining / r, EV_TASK, it);
    }
  };

  const beginWork = (item: ItemRt, t: number): void => {
    const rt = item.stages[item.stageIdx] as StageRt;
    const p = people[item.person] as PersonRt;
    const stage = rt.stage;
    const pass = item.pass[item.stageIdx] ?? 1;
    const effort = stage.effort ? sample(stage.effort, item.rngEffort) : 0;
    const reworkFactor = pass > 1 ? (stage.reworkEffortFactor ?? DEFAULT_REWORK_EFFORT_FACTOR) : 1;
    const noise = lognormalNoise(p.person.variability, item.rngNoise);
    item.remaining = Math.max(0, (effort * item.size * reworkFactor * noise) / p.speed);
    begin(item, 'active', t);
    updateProgress(p, t);
    if (p.active.length === 0) p.busySince = t;
    p.active.push(item.idx);
    reschedule(p, t);
  };

  const choosePerson = (item: ItemRt, rt: StageRt): number => {
    const prev = item.lastPerformer >= 0 ? (people[item.lastPerformer] as PersonRt).person : undefined;
    let best = -1;
    let bestConnected = false;
    let bestLoad = 0;
    let bestFree = 0;
    for (const pi of rt.candidates) {
      const p = people[pi] as PersonRt;
      if (p.load >= wipPerPerson) continue;
      const connected = prev === undefined || handoffFactor(prev, p.person) === 0;
      const better =
        best < 0 ||
        (connected !== bestConnected
          ? connected
          : p.load !== bestLoad
            ? p.load < bestLoad
            : p.freeSince < bestFree);
      if (better) {
        best = pi;
        bestConnected = connected;
        bestLoad = p.load;
        bestFree = p.freeSince;
      }
    }
    return best;
  };

  const start = (item: ItemRt, rt: StageRt, personIdx: number, t: number): void => {
    closeSegment(item, t);
    rt.inUse++;
    const stage = rt.stage;
    if (!rt.isPersonStage) {
      let duration: number;
      if (stage.kind === 'gate') {
        const last = item.lastPerformer >= 0 ? (people[item.lastPerformer] as PersonRt).person : undefined;
        const levels = last ? approvalLevels(org, last) : 1;
        duration =
          levels * positive(effects.approvalDaysPerLevel) * lognormalNoise(GATE_SIGMA, item.rngGate);
      } else {
        duration = stage.leadTime ? sample(stage.leadTime, item.rngLead) : 0;
      }
      begin(item, 'waiting', t);
      schedule(t + duration, EV_TIMER, item);
      return;
    }
    const p = people[personIdx] as PersonRt;
    p.load++;
    item.person = personIdx;
    item.handoffDefectAdd = 0;
    let delay = 0;
    if (item.lastPerformer >= 0 && item.lastPerformer !== personIdx) {
      const f = handoffFactor((people[item.lastPerformer] as PersonRt).person, p.person);
      if (f > 0) {
        handoffs++;
        delay += f * sampleExponential(effects.handoffDelayDays, item.rngHandoff);
        if (stage.kind === 'work') item.handoffDefectAdd = f * positive(effects.handoffDefectProb);
      }
    }
    if (p.person.shared) delay += sampleExponential(effects.pooledWaitDays, item.rngHandoff);
    if (delay > 0) {
      begin(item, 'handoff', t);
      schedule(t + delay, EV_HANDOFF, item);
    } else {
      beginWork(item, t);
    }
  };

  const dispatch = (t: number): void => {
    dispatchNeeded = false;
    if (ready.length === 0) return;
    const rest: ItemRt[] = [];
    /** Stages found to have nobody free during this pass (capacity only shrinks within a pass). */
    let noOneFree: Set<number[]> | undefined;
    for (const item of ready) {
      const rt = item.stages[item.stageIdx] as StageRt;
      if (rt.inUse >= rt.limit) {
        rest.push(item);
        continue;
      }
      let personIdx = -1;
      if (rt.isPersonStage) {
        if (noOneFree?.has(rt.candidates)) {
          rest.push(item);
          continue;
        }
        personIdx = choosePerson(item, rt);
        if (personIdx < 0) {
          (noOneFree ??= new Set()).add(rt.candidates);
          rest.push(item);
          continue;
        }
      }
      start(item, rt, personIdx, t);
    }
    ready = rest;
  };

  const completeStage = (item: ItemRt, t: number): void => {
    const rt = item.stages[item.stageIdx] as StageRt;
    const stage = rt.stage;
    closeSegment(item, t);
    rt.inUse--;
    dispatchNeeded = true;
    const firstTime = (item.firstDone[item.stageIdx] ?? -1) < 0;
    if (firstTime) item.firstDone[item.stageIdx] = t;

    let next = item.stageIdx + 1;
    if (stage.kind === 'work') {
      const performer = item.lastPerformer >= 0 ? (people[item.lastPerformer] as PersonRt).person : undefined;
      const p = Math.min(
        1,
        probability(stage.defectProb) * positive(performer?.errorFactor ?? 1) + item.handoffDefectAdd,
      );
      if (item.rngDefect.next() < p) item.latent++;
    } else if (stage.kind !== 'wait') {
      const catchProb = probability(stage.catchProb);
      let caught = 0;
      for (let i = 0; i < item.latent; i++) {
        if (item.rngCatch.next() < catchProb) caught++;
      }
      if (caught > 0 && item.loops < MAX_REWORK_LOOPS_PER_ITEM) {
        item.latent -= caught;
        if (stage.reworkTo !== undefined) {
          const target = item.stages.findIndex((s) => s.stage.id === stage.reworkTo);
          if (target >= 0 && target <= item.stageIdx) {
            item.loops++;
            reworkLoops++;
            for (let j = target; j < item.pass.length; j++) item.pass[j] = (item.pass[j] ?? 1) + 1;
            next = target;
          }
        }
      }
    }
    item.handoffDefectAdd = 0;
    item.stageIdx = next;
    if (firstTime) releaseWaiters(item, t);
    arrive(item, t);
  };

  const handle = (ev: SimEvent, t: number): void => {
    const item = items[ev.item] as ItemRt;
    if (ev.version !== item.version) return; // superseded by a reschedule
    if (ev.type === EV_HANDOFF) {
      closeSegment(item, t);
      beginWork(item, t);
      return;
    }
    if (ev.type === EV_TASK) {
      const p = people[item.person] as PersonRt;
      updateProgress(p, t);
      const at = p.active.indexOf(item.idx);
      if (at >= 0) p.active.splice(at, 1);
      if (p.active.length === 0) p.busy += t - p.busySince;
      p.load--;
      p.freeSince = t;
      item.version++;
      reschedule(p, t);
      // Close the active segment while item.person is still set, then hand over.
      closeSegment(item, t);
      item.lastPerformer = item.person;
      item.person = -1;
    }
    completeStage(item, t);
  };

  const describeStuck = (): string => {
    const reasons: string[] = [];
    for (const item of items) {
      if (item.finished) continue;
      const rt = item.stages[item.stageIdx];
      if (!rt) continue;
      const where = `"${item.id}" at stage "${rt.stage.name}" (${rt.stage.id})`;
      if (item.blocked) {
        const waitingOn = (item.deps[item.stageIdx] ?? []).map((d) => d.label).join(', ');
        reasons.push(`${where} is blocked waiting for ${waitingOn}`);
      } else if (rt.isPersonStage) {
        reasons.push(`${where} is waiting for a person with skill "${rt.stage.skill ?? ''}"`);
      } else {
        reasons.push(`${where} is waiting for a free slot`);
      }
      if (reasons.length >= 5) break;
    }
    return reasons.join('; ');
  };

  // --- main loop ---
  for (const item of items) arrive(item, 0);
  dispatch(0);
  let processed = 0;
  let now = 0;
  while (heap.size > 0) {
    const t = heap.peekTime();
    now = t;
    while (heap.size > 0 && heap.peekTime() === t) {
      const ev = heap.pop() as SimEvent;
      if (++processed > MAX_EVENTS) {
        throw new Error(
          `Simulation stopped: more than ${MAX_EVENTS} events by day ${t.toFixed(1)}. The scenario may loop without end. ${describeStuck()}`,
        );
      }
      handle(ev, t);
    }
    if (dispatchNeeded) dispatch(t);
  }
  if (unfinished > 0) {
    throw new Error(
      `Simulation cannot make progress at day ${now.toFixed(1)}: ${unfinished} deliverable(s) can never finish. ${describeStuck()}`,
    );
  }

  // --- results ---
  let finishDay = 0;
  const itemFinishDays: Record<string, number> = {};
  for (const item of items) {
    itemFinishDays[item.id] = item.finishDay;
    if (item.finishDay > finishDay) finishDay = item.finishDay;
  }

  let laborCost = 0;
  let peakUtilization = 0;
  const utilization: Record<string, number> = {};
  for (const p of people) {
    laborCost += positive(p.person.costPerDay) * positive(p.person.allocation) * finishDay;
    const u = finishDay > 0 ? p.busy / finishDay : 0;
    utilization[p.person.id] = u;
    if (u > peakUtilization) peakUtilization = u;
  }

  const milestoneDays: Record<string, number> = {};
  for (const m of scenario.project.milestones) {
    let day = 0;
    for (const c of m.conditions) {
      const item = items[indexById.get(c.deliverableId) ?? -1];
      let reached = -1;
      if (item) {
        if (c.stageId === undefined) reached = item.finishDay;
        else reached = item.firstDone[item.stages.findIndex((s) => s.stage.id === c.stageId)] ?? -1;
      }
      if (reached < 0) {
        day = -1;
        break;
      }
      if (reached > day) day = reached;
    }
    if (day >= 0) milestoneDays[m.id] = day;
  }

  let sorted = segments;
  if (recordSegments) {
    const order = segments.map((_, i) => i);
    order.sort((a, b) => {
      const sa = segments[a] as Segment;
      const sb = segments[b] as Segment;
      if (sa.from !== sb.from) return sa.from - sb.from;
      const ia = segmentItem[a] as number;
      const ib = segmentItem[b] as number;
      return ia !== ib ? ia - ib : a - b;
    });
    sorted = order.map((i) => segments[i] as Segment);
  }

  return {
    seed,
    finishDay,
    cost: laborCost + materialCost,
    laborCost,
    materialCost,
    escapedDefects,
    reworkLoops,
    handoffs,
    milestoneDays,
    utilization,
    peakUtilization,
    waitDaysByStage,
    segments: sorted,
    itemFinishDays,
  };
}

/** Run a scenario once. `seed` defaults to scenario.seed. */
export function simulate(scenario: Scenario, seed: number = scenario.seed): RunResult {
  return runSimulation(scenario, seed, true);
}

/** Drop the per-item detail of a run, keeping the outcome metrics. */
export function toSummary(run: RunResult): RunSummary {
  return {
    seed: run.seed,
    finishDay: run.finishDay,
    cost: run.cost,
    laborCost: run.laborCost,
    materialCost: run.materialCost,
    escapedDefects: run.escapedDefects,
    reworkLoops: run.reworkLoops,
    handoffs: run.handoffs,
    milestoneDays: run.milestoneDays,
    utilization: run.utilization,
    peakUtilization: run.peakUtilization,
    waitDaysByStage: run.waitDaysByStage,
  };
}
