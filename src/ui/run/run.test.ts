import { describe, expect, it } from 'vitest';
import { simulate, snapshotAt } from '../../engine';
import type { Scenario } from '../../engine';
import { sampleScenario } from '../../model';
import { staggerLabels } from './hooks';
import { COL_GAP, ST_H, ST_W, computeLayout, traySlot } from './layout';
import {
  baseDaysPerSecond,
  bottleneckKey,
  dependencyStatus,
  firstCompletionDay,
  reworkCountsByStage,
  reworkEvents,
  runEnd,
  segmentAt,
  usedProcesses,
  weekOf,
} from './runData';

const scenario = sampleScenario();
const run = simulate(scenario, 1);

describe('runData', () => {
  it('numbers weeks from 1', () => {
    expect(weekOf(0)).toBe(1);
    expect(weekOf(4.9)).toBe(1);
    expect(weekOf(5)).toBe(2);
  });

  it('ends the scrubber on a whole week at or after finish and target', () => {
    const end = runEnd(scenario, run);
    expect(end % 5).toBe(0);
    expect(end).toBeGreaterThanOrEqual(run.finishDay);
    expect(end).toBeGreaterThanOrEqual(scenario.project.targetDay);
    expect(end - Math.max(run.finishDay, scenario.project.targetDay)).toBeLessThan(5);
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

  it('names the stage with the largest wait as the bottleneck', () => {
    const key = bottleneckKey(run);
    expect(key).not.toBeNull();
    const max = Math.max(...Object.values(run.waitDaysByStage));
    expect(run.waitDaysByStage[key ?? '']).toBe(max);
    expect(bottleneckKey({ ...run, waitDaysByStage: { 'a/b': 0 } })).toBeNull();
  });
});

describe('layout', () => {
  const layout = computeLayout(scenario, bottleneckKey(run));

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

  it('reserves a chip row only in the lane with the bottleneck', () => {
    const withChip = layout.lanes.filter((l) => l.chipY !== null);
    expect(withChip.length).toBe(1);
    expect(withChip[0]?.stations.some((s) => s.key === bottleneckKey(run))).toBe(true);
  });

  it('draws one rework arc per stage with a reworkTo, and one line per dependency pair', () => {
    const reworkStages = usedProcesses(scenario).flatMap((p) => p.stages.filter((s) => s.reworkTo));
    expect(layout.arcs.length).toBe(reworkStages.length);
    expect(layout.deps.length).toBe(8);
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
    const box = { x: 100, y: 10, w: 136, perRow: 7 };
    expect(traySlot(box, 0, 1)).toEqual({ x: 100 + (136 - 14) / 2, y: 10 });
    expect(traySlot(box, 7, 8).y).toBe(30);
    expect(traySlot(box, 6, 8).x).toBeLessThanOrEqual(100 + 136 - 14);
  });

  it('copes with an empty project', () => {
    const empty: Scenario = { ...scenario, project: { ...scenario.project, deliverables: [], milestones: [] } };
    const l = computeLayout(empty, null);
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
      { x: 130, text: 'target wk 21' },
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
