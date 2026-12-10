import type { ItemSnapshot, RunResult, Scenario, Segment, Snapshot } from './types';

/** Segments grouped by item, built once per run (snapshotAt is called every animation frame). */
const byItemCache = new WeakMap<RunResult, Map<string, Segment[]>>();

function segmentsByItem(run: RunResult): Map<string, Segment[]> {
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

/** Last segment with from <= t, or undefined. `segs` is sorted by from. */
function segmentAt(segs: Segment[], t: number): Segment | undefined {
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

/** State of every deliverable and person at time t of a finished run. */
export function snapshotAt(scenario: Scenario, run: RunResult, t: number): Snapshot {
  const byItem = segmentsByItem(run);
  const items: Record<string, ItemSnapshot> = {};
  const people: Record<string, string[]> = {};
  for (const p of scenario.org.people) people[p.id] = [];

  for (const d of scenario.project.deliverables) {
    const finish = run.itemFinishDays[d.id];
    if (finish !== undefined && t >= finish) {
      items[d.id] = { stageId: null, state: 'done', rework: false };
      continue;
    }
    const seg = t >= 0 ? segmentAt(byItem.get(d.id) ?? [], t) : undefined;
    if (!seg) {
      const process = scenario.processes.find((p) => p.id === d.processId);
      items[d.id] = { stageId: process?.stages[0]?.id ?? null, state: 'not-started', rework: false };
      continue;
    }
    const snap: ItemSnapshot = { stageId: seg.stageId, state: seg.state, rework: seg.pass > 1 };
    if (seg.personId !== undefined) {
      snap.personId = seg.personId;
      if (seg.state === 'active') (people[seg.personId] ??= []).push(d.id);
    }
    items[d.id] = snap;
  }

  const milestonesReached: string[] = [];
  for (const m of scenario.project.milestones) {
    const day = run.milestoneDays[m.id];
    if (day !== undefined && day <= t) milestonesReached.push(m.id);
  }
  return { t, items, people, milestonesReached };
}
