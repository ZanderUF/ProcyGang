import { describe, expect, it } from 'vitest';
import { simulate, snapshotAt } from '../../engine';
import type { Scenario } from '../../engine';
import { sampleScenario } from '../../model';
import { staggerLabels } from './hooks';
import { formatDeadline } from '../results/format';
import { useAppStore } from '../store';
import { countsMarks, countsText } from './FlowMap';
import { parseSeed } from './Transport';
import {
  CHIP_H,
  CORRIDOR_MIN,
  ST_H as ST_H_WIDE,
  ST_H_MIN,
  ST_H_NARROW,
  ST_H_NARROW_MIN,
  TOKEN_PITCH,
  columnMetrics,
  computeLayout,
  fitFlags,
  needsLabel,
  traySlot,
} from './layout';
import {
  baseDaysPerSecond,
  blockedOn,
  bottleneckKey,
  dependencyStatus,
  firstCompletionDay,
  handoffPerson,
  liveBottleneck,
  liveMetrics,
  milestoneForecast,
  personStatuses,
  planFor,
  reworkAt,
  reworkCountsByStage,
  reworkEvents,
  runEnd,
  runMarkers,
  runProblems,
  segmentAt,
  stageDaysAt,
  stageVisits,
  usedProcesses,
  weekOf,
} from './runData';
import { useRunStore } from './runStore';

const scenario = sampleScenario();
const run = simulate(scenario, 1);

describe('runData', () => {
  it('numbers weeks from 1', () => {
    expect(weekOf(0)).toBe(1);
    expect(weekOf(4.9)).toBe(1);
    expect(weekOf(5)).toBe(2);
  });

  it('ends the track on a whole week at or after the finish, and after a target that is near', () => {
    const end = runEnd(scenario, run);
    expect(end % 5).toBe(0);
    expect(end).toBeGreaterThanOrEqual(run.finishDay);
    const near: Scenario = { ...scenario, project: { ...scenario.project, targetDay: run.finishDay * 1.1 } };
    const nearEnd = runEnd(near, run);
    expect(nearEnd).toBeGreaterThanOrEqual(near.project.targetDay);
    expect(nearEnd - near.project.targetDay).toBeLessThan(5);
    const early: Scenario = { ...scenario, project: { ...scenario.project, targetDay: 10 } };
    expect(runEnd(early, run) - run.finishDay).toBeLessThan(5);
  });

  it('words the target as a deadline, the same way as the results panel', () => {
    // Day 100 is the end of week 20, not week 21 (where the instant after it falls).
    const at100: Scenario = { ...scenario, project: { ...scenario.project, targetDay: 100 } };
    const target = runMarkers(at100, run, Math.max(runEnd(at100, run), 100)).find((m) => m.key === '@target');
    expect(target?.text).toBe('target end of week 20');
    expect(target?.detail).toBe('Target finish: end of week 20 (day 100)');
    expect(target?.detail).toContain(formatDeadline(100));
    const midWeek: Scenario = { ...scenario, project: { ...scenario.project, targetDay: 52 } };
    expect(runMarkers(midWeek, run, 200).find((m) => m.key === '@target')?.text).toBe('target day 52');
  });

  it('never stretches the track past 1.3 x the finish, however far the target is (UI-11)', () => {
    const far: Scenario = { ...scenario, project: { ...scenario.project, targetDay: 1e9 } };
    const end = runEnd(far, run);
    expect(end).toBeLessThan(run.finishDay * 1.3 + 5);
    const target = runMarkers(far, run, end).find((m) => m.key === '@target');
    expect(target?.at).toBe(end);
    expect(target?.text).toContain('→');
    expect(runEnd({ ...scenario, project: { ...scenario.project, targetDay: Number.NaN } }, run)).toBeGreaterThanOrEqual(run.finishDay);
  });

  it('merges milestones reached on the same day into one marker (UI-12)', () => {
    const first = scenario.project.milestones[0];
    if (!first) throw new Error('sample has no milestone');
    const copies = [1, 2, 3].map((n) => ({ ...first, id: `copy-${n}`, name: 'New milestone' }));
    const many: Scenario = { ...scenario, project: { ...scenario.project, milestones: [...scenario.project.milestones, ...copies] } };
    const r = simulate(many, 1);
    const markers = runMarkers(many, r, runEnd(many, r));
    const sameDay = markers.filter((m) => Math.abs(m.day - (r.milestoneDays[first.id] ?? -1)) < 0.05);
    expect(sameDay.length).toBe(1);
    expect(sameDay[0]?.text).toMatch(/^4 milestones wk \d+$/);
    expect(sameDay[0]?.detail).toContain(first.name);
    // No two markers share a position and a text.
    const seen = new Set(markers.map((m) => `${m.at.toFixed(2)}|${m.text}`));
    expect(seen.size).toBe(markers.length);
  });

  it('refuses a scenario with validation errors, like the batch does (UI-3)', () => {
    expect(runProblems(scenario)).toEqual([]);
    const board = scenario.processes.find((p) => p.stages.some((st) => st.reworkTo !== undefined));
    if (!board) throw new Error('sample has no rework');
    const gate = board.stages.find((st) => st.reworkTo !== undefined);
    // Put the catching stage first, so it would send rework to a later stage.
    const broken: Scenario = {
      ...scenario,
      processes: scenario.processes.map((p) =>
        p.id === board.id ? { ...p, stages: [...p.stages.filter((st) => st === gate), ...p.stages.filter((st) => st !== gate)] } : p,
      ),
    };
    const problems = runProblems(broken);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join(' ')).toMatch(/earlier stage/);
  });

  it('plays a typical run in 20 to 40 seconds at 1x, and never slower than 30 s for long runs', () => {
    const seconds = run.finishDay / baseDaysPerSecond(run);
    expect(seconds).toBeGreaterThan(15);
    expect(seconds).toBeLessThanOrEqual(40);
    expect(1000 / baseDaysPerSecond({ ...run, finishDay: 1000 })).toBeCloseTo(30);
  });

  it('lists used processes with hardware first', () => {
    const kinds = usedProcesses(scenario).map((p) => p.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => (a === b ? 0 : a === 'hardware' ? -1 : 1)));
    const unused: Scenario = {
      ...scenario,
      processes: [...scenario.processes, { id: 'spare', name: 'Spare', kind: 'digital', stages: [] }],
    };
    expect(usedProcesses(unused).some((p) => p.id === 'spare')).toBe(false);
  });

  it('counts as many rework events as the engine reports loops', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = simulate(scenario, seed);
      expect(reworkEvents(scenario, r).length).toBe(r.reworkLoops);
      const total = Object.values(reworkCountsByStage(scenario, r)).reduce((a, b) => a + b, 0);
      expect(total).toBe(r.reworkLoops);
    }
  });

  it('agrees with the engine snapshot about the stage an item is in', () => {
    for (const t of [0, 10, 37.5, 80]) {
      const snap = snapshotAt(scenario, run, t);
      for (const d of scenario.project.deliverables) {
        const seg = segmentAt(run, d.id, t);
        const item = snap.items[d.id];
        if (item && item.state !== 'done' && item.state !== 'not-started') {
          expect(seg?.stageId).toBe(item.stageId);
          expect(seg?.state).toBe(item.state);
        }
      }
    }
  });

  it('derives milestone days from first stage completions, like the engine', () => {
    for (const m of scenario.project.milestones) {
      const days = m.conditions.map((c) => firstCompletionDay(run, c.deliverableId, c.stageId));
      expect(days.every((d) => d !== undefined)).toBe(true);
      expect(Math.max(...days.map((d) => d ?? 0))).toBeCloseTo(run.milestoneDays[m.id] ?? -1, 6);
    }
  });

  it('reports a dependency as unmet before, and met after, the upstream completes', () => {
    const item = scenario.project.deliverables.find((d) => d.id === 'fw-app');
    expect(item).toBeDefined();
    if (!item) return;
    const before = dependencyStatus(scenario, run, item, 0);
    expect(before.length).toBe(2);
    expect(before.every((d) => !d.met)).toBe(true);
    const after = dependencyStatus(scenario, run, item, run.finishDay);
    expect(after.every((d) => d.met)).toBe(true);
  });

  it('names the stage with the most QUEUED days as the whole-run bottleneck (REQ-5)', () => {
    const key = bottleneckKey(run);
    expect(key).not.toBeNull();
    const max = Math.max(...Object.values(run.stageDays ?? {}).map((d) => d.queued));
    expect(run.stageDays?.[key ?? '']?.queued).toBe(max);
    const blockedOnly = { queued: 0, blocked: 500, handoff: 9, active: 1, approval: 0, leadTime: 0 };
    expect(bottleneckKey({ ...run, stageDays: { 'a/b': blockedOnly } })).toBeNull();
  });
});

describe('figures at the playhead', () => {
  const handoff = run.segments.find((seg) => seg.state === 'handoff');

  it('shows nothing waited, reworked or spent on material-free work at day 0 (UI-10)', () => {
    expect(stageDaysAt(scenario, run, 0)).toEqual({});
    const rework = reworkAt(scenario, run, 0);
    expect(rework.sentBack).toEqual({});
    expect(rework.completed).toEqual({});
    const m = liveMetrics(scenario, run, 0);
    expect(m.done).toBe(0);
    expect(m.laborCost).toBe(0);
    expect(m.throughputPerWeek).toBeNull();
    expect(m.meanCycleDays).toBeNull();
  });

  it('reaches the engine totals at the end of the run', () => {
    const end = stageDaysAt(scenario, run, run.finishDay);
    for (const [key, days] of Object.entries(run.stageDays ?? {})) {
      for (const cause of ['queued', 'blocked', 'handoff', 'active', 'approval', 'leadTime'] as const) {
        expect(end[key]?.[cause] ?? 0).toBeCloseTo(days[cause], 6);
      }
    }
    expect(reworkAt(scenario, run, run.finishDay).sentBack).toEqual(reworkCountsByStage(scenario, run));
    const m = liveMetrics(scenario, run, run.finishDay);
    expect(m.cost).toBeCloseTo(run.cost, 6);
    expect(m.done).toBe(scenario.project.deliverables.length);
    expect(m.inProgress).toBe(0);
    expect(m.meanCycleDays).toBeGreaterThan(0);
  });

  it('grows with the playhead and never passes the totals (REQ-2)', () => {
    let before = liveMetrics(scenario, run, 0);
    for (const share of [0.25, 0.5, 0.75, 1]) {
      const m = liveMetrics(scenario, run, run.finishDay * share);
      expect(m.cost).toBeGreaterThanOrEqual(before.cost);
      expect(m.done).toBeGreaterThanOrEqual(before.done);
      expect(m.cost).toBeLessThanOrEqual(run.cost + 1e-6);
      expect(m.teamBusy).toBeGreaterThanOrEqual(0);
      expect(m.teamBusy).toBeLessThanOrEqual(1);
      expect(m.reworkShare ?? 0).toBeLessThanOrEqual(1);
      before = m;
    }
    const mid = liveMetrics(scenario, run, run.finishDay / 2);
    expect(mid.inProgress + mid.done).toBeLessThanOrEqual(mid.total);
    // Material follows the engine's rule: charged on entering a stage.
    const midMaterial = stageDaysAt(scenario, run, run.finishDay / 2);
    expect(Object.keys(midMaterial).length).toBeGreaterThan(0);
  });

  it('counts a rework rate as sent back out of completed passes', () => {
    const rework = reworkAt(scenario, run, run.finishDay);
    for (const [key, n] of Object.entries(rework.sentBack)) {
      expect(rework.completed[key] ?? 0).toBeGreaterThanOrEqual(n);
    }
    const received = Object.values(rework.received).reduce((a, b) => a + b, 0);
    expect(received).toBe(run.reworkLoops);
  });

  it('reports the person an item in hand-off is reserved for, instead of "idle" (UI-4)', () => {
    expect(handoff).toBeDefined();
    if (!handoff) return;
    const t = (handoff.from + handoff.to) / 2;
    const personId = handoffPerson(run, handoff.itemId, t);
    expect(personId).toBeDefined();
    const snap = snapshotAt(scenario, run, t);
    // The engine snapshot lists the person only once work has begun.
    expect(snap.people[personId ?? '']?.includes(handoff.itemId)).toBe(false);
    const status = personStatuses(scenario, run, snap).find((s) => s.personId === personId);
    expect(status?.reserved).toContain(handoff.itemId);
    // The next segment is that person working on the item.
    const next = segmentAt(run, handoff.itemId, handoff.to + 1e-6);
    expect(next?.state).toBe('active');
    expect(next?.personId).toBe(personId);
  });

  it('gives load up to the playhead, with held time never below worked time (REQ-16)', () => {
    const at = (t: number) => personStatuses(scenario, run, snapshotAt(scenario, run, t));
    expect(at(0).every((s) => s.busySoFar === 0 && s.heldSoFar === 0)).toBe(true);
    const end = at(run.finishDay - 1e-6);
    for (const s of end) {
      expect(s.heldSoFar).toBeGreaterThanOrEqual(s.busySoFar - 1e-9);
      expect(s.busySoFar).toBeCloseTo(run.utilization[s.personId] ?? 0, 4);
      expect(s.heldSoFar).toBeCloseTo(run.committed?.[s.personId] ?? 0, 4);
    }
    const early = at(run.finishDay / 4);
    expect(early.some((s, i) => Math.abs(s.busySoFar - (end[i]?.busySoFar ?? 0)) > 0.01)).toBe(true);
  });

  it('puts the live bottleneck on the longest queue, never on blocked items (REQ-5)', () => {
    expect(liveBottleneck(scenario, snapshotAt(scenario, run, run.finishDay), {})).toBeNull();
    let seenQueue = false;
    for (let t = 0; t < run.finishDay; t += 2.5) {
      const snap = snapshotAt(scenario, run, t);
      const live = liveBottleneck(scenario, snap, stageDaysAt(scenario, run, t));
      const queued = scenario.project.deliverables.filter((d) => snap.items[d.id]?.state === 'queued');
      if (queued.length === 0) {
        expect(live).toBeNull();
        continue;
      }
      seenQueue = true;
      expect(live).not.toBeNull();
      const there = queued.filter((d) => `${d.processId}/${snap.items[d.id]?.stageId}` === live?.key).length;
      expect(there).toBe(live?.queued);
      expect(there).toBeGreaterThan(0);
    }
    expect(seenQueue).toBe(true);
  });

  it('names what a blocked station is waiting for', () => {
    let seen = false;
    for (let t = 0; t < run.finishDay; t += 2.5) {
      const snap = snapshotAt(scenario, run, t);
      const map = blockedOn(scenario, run, snap);
      const blocked = scenario.project.deliverables.filter((d) => snap.items[d.id]?.state === 'blocked');
      expect(Object.keys(map).length > 0).toBe(blocked.length > 0);
      for (const names of Object.values(map)) {
        seen = true;
        expect(names.length).toBeGreaterThan(0);
        for (const name of names) expect(scenario.project.deliverables.some((d) => d.name === name)).toBe(true);
      }
    }
    expect(seen).toBe(true);
  });

  it('lists the stage visits of an item in time order, covering all its segments (REQ-15)', () => {
    for (const d of scenario.project.deliverables) {
      const visits = stageVisits(scenario, run, d.id);
      expect(visits.length).toBeGreaterThan(0);
      visits.forEach((v, i) => {
        expect(v.to).toBeGreaterThanOrEqual(v.from);
        const next = visits[i + 1];
        if (next) expect(next.from).toBeGreaterThanOrEqual(v.to - 1e-9);
      });
      expect(visits[visits.length - 1]?.to).toBeCloseTo(run.itemFinishDays[d.id] ?? -1, 6);
    }
  });
});

describe('plan', () => {
  const plans = planFor(scenario);

  it('plans every deliverable, stage after stage', () => {
    for (const d of scenario.project.deliverables) {
      const plan = plans.get(d.id);
      const process = scenario.processes.find((p) => p.id === d.processId);
      expect(plan?.stages.map((s) => s.stageId)).toEqual(process?.stages.map((s) => s.id));
      expect(plan?.finish).toBeGreaterThan(0);
      plan?.stages.forEach((s, i) => {
        expect(s.to).toBeGreaterThanOrEqual(s.from);
        const next = plan.stages[i + 1];
        if (next) expect(next.from).toBeGreaterThanOrEqual(s.to);
      });
    }
  });

  it('respects dependencies between deliverables', () => {
    for (const d of scenario.project.deliverables) {
      const plan = plans.get(d.id);
      const process = scenario.processes.find((p) => p.id === d.processId);
      for (const dep of d.dependsOn) {
        const up = plans.get(dep.deliverableId);
        const met = dep.upstreamStageId ? up?.stages.find((s) => s.stageId === dep.upstreamStageId)?.to : up?.finish;
        const blocked = plan?.stages.find((s) => s.stageId === (dep.blockedStageId ?? process?.stages[0]?.id));
        expect(met).toBeDefined();
        expect(blocked?.from).toBeGreaterThanOrEqual(met ?? Infinity);
      }
    }
  });

  it('is deterministic, cached per scenario, and no later than the simulated runs on average', () => {
    expect(planFor(scenario)).toBe(plans);
    const planned = Math.max(...[...plans.values()].map((p) => p.finish));
    const finishes = [1, 2, 3, 4, 5].map((seed) => simulate(scenario, seed).finishDay);
    expect(planned).toBeLessThan(finishes.reduce((a, b) => a + b, 0) / finishes.length);
  });

  it('survives a dependency cycle', () => {
    const [a, b] = scenario.project.deliverables;
    if (!a || !b) throw new Error('sample too small');
    const cyclic: Scenario = {
      ...scenario,
      project: {
        ...scenario.project,
        deliverables: [
          { ...a, dependsOn: [{ deliverableId: b.id }] },
          { ...b, dependsOn: [{ deliverableId: a.id }] },
          ...scenario.project.deliverables.slice(2),
        ],
      },
    };
    expect(planFor(cyclic).size).toBe(scenario.project.deliverables.length);
  });
});

describe('milestone outlook', () => {
  it('takes the batch figure at the scorecard percentile and the objective target', () => {
    const m = scenario.project.milestones[0];
    if (!m) throw new Error('sample has no milestone');
    const key = `milestone:${m.id}`;
    const withObjective: Scenario = {
      ...scenario,
      scorecard: {
        percentile: 80,
        objectives: [{ id: 'o', label: 'x', metric: key as `milestone:${string}`, target: 100, worst: 200, weight: 1 }],
      },
    };
    expect(milestoneForecast(withObjective, null)[m.id]).toEqual({ label: 'P80', target: 100 });
    expect(milestoneForecast(withObjective, { [key]: { p50: 90, p80: 120, p90: 130 } })[m.id]).toEqual({ label: 'P80', day: 120, target: 100 });
    const p50: Scenario = { ...withObjective, scorecard: { percentile: 50, objectives: [] } };
    expect(milestoneForecast(p50, { [key]: { p50: 90, p80: 120, p90: 130 } })[m.id]).toEqual({ label: 'P50', day: 90 });
    expect(milestoneForecast(p50, null)).toEqual({});
  });
});

describe('seed', () => {
  it('accepts whole numbers only (K4)', () => {
    expect(parseSeed('42')).toBe(42);
    expect(parseSeed(' 7 ')).toBe(7);
    expect(parseSeed('')).toBeNull();
    expect(parseSeed('4.5')).toBeNull();
    expect(parseSeed('1e400')).toBeNull();
    expect(parseSeed('abc')).toBeNull();
  });

  it('drops an opened seed when another scenario becomes active (K4)', () => {
    const app = useAppStore.getState();
    const firstId = app.activeId;
    useRunStore.getState().setSeed(777);
    const otherId = app.duplicateScenario(firstId);
    useAppStore.getState().setActive(otherId);
    expect(useAppStore.getState().activeId).toBe(otherId);
    expect(useRunStore.getState().seed).toBeNull();
    // Editing or re-selecting the same scenario keeps the seed.
    useRunStore.getState().setSeed(5);
    useAppStore.getState().setActive(otherId);
    expect(useRunStore.getState().seed).toBe(5);
    useAppStore.getState().setActive(firstId);
    expect(useRunStore.getState().seed).toBeNull();
  });

  it('opens the roster with the Utilization overlay and leaves it alone otherwise', () => {
    useRunStore.getState().setRosterOpen(false);
    useRunStore.getState().setOverlay('wait');
    expect(useRunStore.getState().rosterOpen).toBe(false);
    useRunStore.getState().setOverlay('utilization');
    expect(useRunStore.getState().rosterOpen).toBe(true);
    useRunStore.getState().setOverlay('queues');
    expect(useRunStore.getState().rosterOpen).toBe(true);
  });
});

describe('captions', () => {
  it('uses the words of the legend for every state (REQ-20)', () => {
    const c = { active: 1, queued: 2, blocked: 1, handoff: 1, waiting: 1, people: [] };
    expect(countsText(c, 'gate')).toBe('1 active · 1 in approval · 1 in hand-off · 2 in queue · 1 blocked');
    expect(countsText(c, 'wait')).toContain('1 on lead time');
    expect(countsText({ ...c, active: 0, queued: 0, blocked: 0, handoff: 0, waiting: 0 }, 'work')).toBe('empty');
    expect(countsText(c, 'work')).not.toMatch(/waiting/);
  });

  it('gives the same counts as marks that fit a narrow station, one per legend state', () => {
    const c = { active: 1, queued: 2, blocked: 1, handoff: 1, waiting: 3, people: [] };
    const marks = countsMarks(c, 'gate');
    // The order of the words in countsText.
    expect(marks.map((m) => [m.state, m.count])).toEqual([
      ['active', 1],
      ['waiting', 3],
      ['handoff', 1],
      ['queued', 2],
      ['blocked', 1],
    ]);
    // Each mark carries its words in full, for the tooltip.
    expect(marks.map((m) => m.words)).toEqual([
      '1 being worked on',
      '3 in approval',
      '1 in hand-off',
      '2 in the queue',
      '1 blocked by a dependency',
    ]);
    expect(countsMarks(c, 'wait')[1]?.words).toBe('3 on lead time');
    expect(countsMarks({ ...c, active: 0, queued: 0, blocked: 0, handoff: 0, waiting: 0 }, 'work')).toEqual([]);
    expect(countsMarks({ ...c, active: 0, handoff: 0, waiting: 0 }, 'work').map((m) => m.state)).toEqual(['queued', 'blocked']);
  });

  it('names the upstream items in a dependency label', () => {
    expect(needsLabel(['Sensor board'])).toBe('needs Sensor board');
    expect(needsLabel(['Sensor board', 'Enclosure'])).toBe('needs Sensor board, Enclosure');
    expect(needsLabel(['Sensor board', 'Enclosure', 'Application firmware'])).toBe('needs Sensor board, Enclosure +1');
    expect(needsLabel([])).toBe('');
  });
});

describe('layout', () => {
  const layout = computeLayout(scenario);
  const ST_W = layout.stationW;
  const COL_GAP = layout.colGap;
  const ST_H = layout.stationH;

  it('fits the pane width once the columns have their smallest size, and stops growing at a comfortable size (UI-5)', () => {
    const maxCols = Math.max(...usedProcesses(scenario).map((p) => p.stages.length));
    // The narrowest map for this many columns: any pane at least this wide is filled without scrolling.
    // (Derived from the sample, so it follows when the sample gains or loses a stage.)
    const narrowest = columnMetrics(maxCols, 1).width;
    for (const pane of [narrowest, narrowest + 160, narrowest + 352, narrowest + 640, 2400]) {
      const l = computeLayout(scenario, pane);
      expect(l.width, String(pane)).toBeLessThanOrEqual(pane);
      for (const lane of l.lanes) {
        expect(lane.done.x + lane.done.w).toBeLessThanOrEqual(l.width);
        expect(lane.stations.length).toBeLessThanOrEqual(maxCols);
      }
    }
    expect(computeLayout(scenario, narrowest + 640).width).toBeGreaterThan(computeLayout(scenario, narrowest + 160).width);
    expect(computeLayout(scenario, narrowest + 160).width).toBeGreaterThan(computeLayout(scenario, narrowest).width);
    expect(computeLayout(scenario, 4000).width).toBe(computeLayout(scenario, 5000).width);
    // Narrower than that, the columns keep a readable width and the map scrolls sideways.
    expect(computeLayout(scenario, narrowest - 100).width).toBe(narrowest);
    expect(columnMetrics(5, 300).stationW).toBeGreaterThanOrEqual(100);
    // Narrow stations are taller so that long names can wrap instead of being cut.
    expect(columnMetrics(5, 848)).toMatchObject({ narrow: true, stationH: ST_H_NARROW });
    expect(columnMetrics(5, 1008)).toMatchObject({ narrow: false, stationH: ST_H_WIDE });
    expect(computeLayout(scenario, narrowest).stationH).toBe(ST_H_NARROW);
    expect(computeLayout(scenario, 4000).stationH).toBe(ST_H_WIDE);
    expect(columnMetrics(12, 848).width).toBeGreaterThan(848);
    expect(columnMetrics(5, Number.NaN).width).toBe(columnMetrics(5, 1008).width);
  });

  it('squeezes the lanes to fit the height of the pane, down to a minimum (vertical fit)', () => {
    for (const pane of [848, 1008, 1488]) {
      const natural = computeLayout(scenario, pane);
      expect(natural.squeeze).toBe(0);
      expect(natural.height).toBe(natural.naturalHeight);
      expect(natural.minHeight).toBeLessThan(natural.naturalHeight);
      // A pane with room to spare changes nothing.
      expect(computeLayout(scenario, pane, natural.height + 200)).toEqual(natural);
      expect(computeLayout(scenario, pane, natural.height)).toEqual(natural);
      expect(computeLayout(scenario, pane, 0)).toEqual(natural);
      expect(computeLayout(scenario, pane, Number.NaN)).toEqual(natural);

      // Anywhere between the minimum and the natural height, the map fits the pane exactly or with a few pixels to spare.
      const span = natural.naturalHeight - natural.minHeight;
      for (const share of [0.1, 0.35, 0.5, 0.8, 1]) {
        const room = Math.round(natural.naturalHeight - span * share);
        const l = computeLayout(scenario, pane, room);
        expect(l.height, `${pane}/${room}`).toBeLessThanOrEqual(room);
        expect(room - l.height, `${pane}/${room}`).toBeLessThan(8 * l.lanes.length);
        expect(l.squeeze).toBeGreaterThan(0);
        expect(l.width).toBe(natural.width);
        expect(l.stationH).toBeLessThanOrEqual(natural.stationH);
        expect(l.stationH).toBeGreaterThanOrEqual(l.narrow ? ST_H_NARROW_MIN : ST_H_MIN);
      }

      // Shorter than the minimum: the lanes stop shrinking and the pane scrolls.
      const tight = computeLayout(scenario, pane, natural.minHeight);
      const tighter = computeLayout(scenario, pane, 120);
      expect(tight.squeeze).toBe(1);
      expect(tighter).toEqual(tight);
      expect(tight.height).toBe(tight.minHeight);
      expect(tight.stationH).toBe(tight.narrow ? ST_H_NARROW_MIN : ST_H_MIN);
    }
  });

  it('keeps a squeezed map in order: whole pixels, no overlap, chips and trays intact', () => {
    const natural = computeLayout(scenario, 848);
    for (const room of [natural.minHeight, Math.round((natural.minHeight + natural.naturalHeight) / 2)]) {
      const l = computeLayout(scenario, 848, room);
      l.lanes.forEach((lane, i) => {
        for (const v of [lane.y, lane.h, lane.headerY, lane.stationY, lane.trayY, lane.chipY]) expect(Number.isInteger(v)).toBe(true);
        expect(lane.y).toBeGreaterThanOrEqual(0);
        expect(lane.y + lane.h).toBeLessThanOrEqual(l.height);
        const next = l.lanes[i + 1];
        // A corridor for dependency lines stays between lanes.
        if (next) expect(next.y - (lane.y + lane.h)).toBeGreaterThanOrEqual(CORRIDOR_MIN);
        // Header above the stations, chip between station and tray, tray inside the lane.
        expect(lane.stationY).toBeGreaterThanOrEqual(lane.headerY + 16);
        expect(lane.chipY + CHIP_H).toBeLessThanOrEqual(lane.trayY);
        expect(lane.trayY + 14).toBeLessThanOrEqual(lane.y + lane.h);
        // The same trays as at the natural height: no token is dropped to save room.
        expect(lane.trayRows).toBe(natural.lanes[i]?.trayRows);
        expect(lane.trayPerRow).toBe(natural.lanes[i]?.trayPerRow);
      });
      expect(l.arcs.length).toBe(natural.arcs.length);
      expect(l.deps.length).toBe(natural.deps.length);
    }
  });

  it('gives every token a 24 px target of its own (REQ-21)', () => {
    expect(TOKEN_PITCH).toBeGreaterThanOrEqual(24);
    const box = { x: 0, y: 0, w: layout.stationW, perRow: layout.lanes[0]?.trayPerRow ?? 1 };
    expect(traySlot(box, 1, 2).x - traySlot(box, 0, 2).x).toBe(TOKEN_PITCH);
  });

  it('collapses milestone flags that do not fit into a "+n" (UI-12)', () => {
    expect(fitFlags([100, 100, 100], 400)).toBe(3);
    expect(fitFlags([100, 100, 100], 320)).toBe(3);
    expect(fitFlags([100, 100, 100], 300)).toBe(2);
    expect(fitFlags([100, 100, 100, 100, 100, 100], 300)).toBe(2);
    expect(fitFlags([500], 300)).toBe(0);
    expect(fitFlags([], 0)).toBe(0);
  });

  it('makes one lane per used process, without overlap, inside the map', () => {
    expect(layout.lanes.map((l) => l.process.id)).toEqual(usedProcesses(scenario).map((p) => p.id));
    layout.lanes.forEach((lane, i) => {
      expect(lane.y).toBeGreaterThanOrEqual(0);
      expect(lane.y + lane.h).toBeLessThanOrEqual(layout.height);
      const next = layout.lanes[i + 1];
      if (next) expect(next.y).toBeGreaterThan(lane.y + lane.h);
      for (const st of lane.stations) {
        expect(st.x + ST_W).toBeLessThan(lane.done.x);
        expect(st.y + ST_H).toBeLessThan(lane.y + lane.h);
      }
    });
  });

  it('keeps room for a chip between every station and its token tray', () => {
    for (const lane of layout.lanes) {
      expect(lane.chipY).toBeGreaterThan(lane.stationY);
      expect(lane.chipY).toBeLessThan(lane.stationY + ST_H);
      expect(lane.chipY + CHIP_H).toBeLessThanOrEqual(lane.trayY);
    }
  });

  it('gives every dependency a stub that ends where the full line ends, and a label naming the upstream item', () => {
    const names = scenario.project.deliverables.map((d) => d.name);
    for (const dep of layout.deps) {
      const end = dep.d.split(' ').slice(-2).join(' ');
      expect(dep.stub.endsWith(end)).toBe(true);
      expect(dep.stub.length).toBeLessThanOrEqual(dep.d.length);
      if (dep.label) {
        expect(dep.label).not.toMatch(/\d+ items/);
        expect(names.some((n) => dep.label.includes(n))).toBe(true);
      }
    }
  });

  it('draws one rework arc per stage with a reworkTo, and one line per dependency pair', () => {
    const reworkStages = usedProcesses(scenario).flatMap((p) => p.stages.filter((s) => s.reworkTo));
    expect(layout.arcs.length).toBe(reworkStages.length);
    // One line per distinct (upstream stage, blocked stage) pair, counted from the sample itself.
    const processes = new Map(scenario.processes.map((p) => [p.id, p]));
    const items = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
    const pairs = new Set<string>();
    for (const d of scenario.project.deliverables) {
      const stages = processes.get(d.processId)?.stages ?? [];
      for (const dep of d.dependsOn) {
        const up = items.get(dep.deliverableId);
        const upStages = up ? (processes.get(up.processId)?.stages ?? []) : [];
        const upStage = dep.upstreamStageId ?? upStages[upStages.length - 1]?.id;
        const downStage = stages.some((st) => st.id === dep.blockedStageId) ? dep.blockedStageId : stages[0]?.id;
        if (up && upStage !== undefined && downStage !== undefined) {
          pairs.add(`${up.processId}/${upStage}>${d.processId}/${downStage}`);
        }
      }
    }
    expect(pairs.size).toBeGreaterThan(0);
    expect(layout.deps.length).toBe(pairs.size);
    const all = new Set(layout.deps.flatMap((d) => d.downstreamIds));
    for (const d of scenario.project.deliverables) expect(all.has(d.id)).toBe(d.dependsOn.length > 0);
  });

  it('keeps the vertical runs of dependency lines inside the gaps between station columns', () => {
    const stations = layout.lanes.flatMap((l) => l.stations);
    for (const dep of layout.deps) {
      const parts = dep.d.split(' ');
      let x = 0;
      for (let i = 0; i < parts.length; i++) {
        const cmd = parts[i];
        if (cmd === 'M') x = Number(parts[i + 1]);
        else if (cmd === 'H') x = Number(parts[i + 1]);
        else if (cmd === 'V') {
          for (const st of stations) expect(x <= st.x - 1 || x >= st.x + ST_W + 1).toBe(true);
          const col0 = stations[0]?.x ?? 0;
          const inGap = (((x - col0) % (ST_W + COL_GAP)) + (ST_W + COL_GAP)) % (ST_W + COL_GAP);
          expect(inGap).toBeGreaterThan(ST_W);
        }
      }
    }
  });

  it('centres tray rows and wraps them', () => {
    // 136 px holds six 14 px tokens at a 24 px pitch.
    const box = { x: 100, y: 10, w: 136, perRow: 6 };
    expect(traySlot(box, 0, 1)).toEqual({ x: 100 + (136 - 14) / 2, y: 10 });
    expect(traySlot(box, 6, 7).y).toBe(10 + TOKEN_PITCH);
    expect(traySlot(box, 5, 7).x).toBeLessThanOrEqual(100 + 136 - 14);
    expect(traySlot(box, 0, 7).x).toBeGreaterThanOrEqual(100);
  });

  it('copes with an empty project', () => {
    const empty: Scenario = { ...scenario, project: { ...scenario.project, deliverables: [], milestones: [] } };
    const l = computeLayout(empty);
    expect(l.lanes).toEqual([]);
    expect(l.deps).toEqual([]);
  });
});

describe('staggerLabels', () => {
  const overlap = (a: { left: number; w: number }, b: { left: number; w: number }) =>
    a.left < b.left + b.w && b.left < a.left + a.w;

  it('puts close labels on different rows and keeps them inside the track', () => {
    const items = [
      { x: 100, text: 'Design freeze wk 16' },
      { x: 130, text: 'target end of week 20' },
      { x: 150, text: 'First prototype wk 22' },
      { x: 990, text: 'finish wk 27' },
    ];
    const placed = staggerLabels(items, 1000, (i) => i.x, (i) => i.text, 4, 'above', 7);
    expect(placed.length).toBe(4);
    for (const p of placed) {
      expect(p.left).toBeGreaterThanOrEqual(0);
      expect(p.left + p.item.text.length * 7 + 8).toBeLessThanOrEqual(1000);
    }
    for (const a of placed) {
      for (const b of placed) {
        if (a === b || a.row !== b.row) continue;
        expect(overlap({ left: a.left, w: a.item.text.length * 7 + 8 }, { left: b.left, w: b.item.text.length * 7 + 8 })).toBe(false);
      }
    }
    // No leader (from the track above) crosses a label in a row above its own.
    for (const a of placed) {
      for (const b of placed) {
        if (b.row >= a.row) continue;
        expect(a.x > b.left && a.x < b.left + b.item.text.length * 7 + 8).toBe(false);
      }
    }
  });

  it('uses one row when everything fits', () => {
    const items = [{ x: 0, text: 'a' }, { x: 500, text: 'b' }];
    expect(staggerLabels(items, 1000, (i) => i.x, (i) => i.text, 3).every((p) => p.row === 0)).toBe(true);
  });
});
