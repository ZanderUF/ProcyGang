import { describe, expect, it } from 'vitest';
import { simulate } from '../../engine';
import type { RunResult, Segment } from '../../engine';
import { sampleScenario } from '../../model';
import {
  BAR_HEIGHT,
  GROUP_ROW_HEIGHT,
  MIN_ROW_HEIGHT,
  barDetail,
  barTop,
  buildSchedule,
  followScroll,
  handoffTargets,
  headerTiers,
  moveBar,
  nowKeyTarget,
  nowLabel,
  packLanes,
  rowHeight,
  scrollFor,
  timeScale,
  visibleRows,
} from './scheduleData';
import type { Bar, ScheduleRow } from './scheduleData';

const scenario = sampleScenario();
const run = simulate(scenario, scenario.seed);

function bar(key: string, from: number, to: number): Bar {
  return {
    key,
    itemId: key,
    itemName: key,
    tone: 'hw',
    stageId: 's',
    stageName: 'Stage',
    stageKind: 'work',
    state: 'active',
    pass: 1,
    rework: false,
    from,
    to,
    lane: 0,
    label: key,
    stateText: 'being worked on',
  };
}

function row(id: string, bars: Bar[]): ScheduleRow {
  return { id, kind: 'person', name: id, sub: '', tone: 'hw', toneHint: '', bars, lanes: 1 };
}

describe('people rows', () => {
  const groups = buildSchedule(scenario, run, 'people');
  const rows = groups.flatMap((g) => g.rows);
  const personRows = rows.filter((r) => r.kind === 'person');

  it('has one row per person, grouped by team in organization order', () => {
    expect(personRows.map((r) => r.name)).toEqual(scenario.org.people.map((p) => p.name));
    const teams = groups.filter((g) => g.id !== 'group:@unassigned');
    const used = scenario.org.groups.filter((g) => scenario.org.people.some((p) => p.groupId === g.id));
    expect(teams.map((g) => g.name)).toEqual(used.map((g) => g.name));
    expect(teams.every((g) => /^\d+ (person|people) · \d+% busy$/.test(g.sub))).toBe(true);
  });

  it("shows every active segment once, on its person's row", () => {
    const active = run.segments.filter((s) => s.state === 'active');
    const drawn = personRows.flatMap((r) => r.bars.filter((b) => b.state === 'active'));
    expect(drawn.length).toBe(active.length);
    for (const person of scenario.org.people) {
      const own = active.filter((s) => s.personId === person.id);
      const bars = personRows.find((r) => r.id === `person:${person.id}`)?.bars.filter((b) => b.state === 'active') ?? [];
      expect(bars.map((b) => [b.itemId, b.from, b.to]).sort()).toEqual(own.map((s) => [s.itemId, s.from, s.to]).sort());
      expect(bars.every((b) => b.personName === person.name)).toBe(true);
    }
  });

  it('puts a hand-off on the row of the person the item is on its way to', () => {
    const targets = handoffTargets(run);
    expect(targets.size).toBeGreaterThan(0);
    const handoffs = personRows.flatMap((r) => r.bars.filter((b) => b.state === 'handoff').map((b) => ({ rowId: r.id, b })));
    expect(handoffs.length).toBe(targets.size);
    for (const [seg, personId] of targets) {
      const hit = handoffs.find((h) => h.b.itemId === seg.itemId && h.b.from === seg.from);
      expect(hit?.rowId).toBe(`person:${personId}`);
      expect(hit?.b.label.startsWith('Hand-off: ')).toBe(true);
    }
  });

  it('lists approvals and lead times, which nobody holds, in their own rows', () => {
    const waiting = run.segments.filter((s) => s.state === 'waiting');
    const extra = groups.find((g) => g.id === 'group:@unassigned');
    expect(extra?.rows.map((r) => r.name)).toEqual(['Approvals', 'Lead time']);
    expect(extra?.rows.reduce((n, r) => n + r.bars.length, 0)).toBe(waiting.length);
    expect(extra?.rows[0]?.bars.every((b) => b.stageKind === 'gate' && b.stateText === 'in approval')).toBe(true);
    expect(extra?.rows[1]?.bars.every((b) => b.stageKind === 'wait' && b.stateText === 'on lead time')).toBe(true);
  });

  it('never overlaps two bars in one lane', () => {
    for (const r of rows) {
      for (let lane = 0; lane < r.lanes; lane++) {
        const inLane = r.bars.filter((b) => b.lane === lane).sort((a, b) => a.from - b.from);
        expect(inLane.length).toBeGreaterThan(0);
        inLane.forEach((b, i) => {
          const next = inLane[i + 1];
          if (next) expect(b.to).toBeLessThanOrEqual(next.from + 1e-9);
        });
      }
    }
  });

  it("gives the run's utilization as the busy share and names the item and stage on a bar", () => {
    const first = personRows[0];
    const person = scenario.org.people[0];
    expect(first?.busy).toBe(run.utilization[person?.id ?? '']);
    expect(first?.sub).toBe(`Electrical · ${Math.round((first?.busy ?? 0) * 100)}% busy`);
    expect(first?.bars[0]?.label).toBe('Main board · Schematic & layout');
    expect(first?.tone).toBe('hw');
  });

  it('marks repeated passes as rework', () => {
    const rework = personRows.flatMap((r) => r.bars).filter((b) => b.rework);
    expect(rework.length).toBe(run.segments.filter((s) => s.pass > 1 && (s.state === 'active' || (s.state === 'handoff' && handoffTargets(run).has(s)))).length);
    expect(rework.every((b) => b.label.endsWith('(rework)') && barDetail(b).includes(`rework pass ${b.pass}`))).toBe(true);
  });
});

describe('deliverable rows', () => {
  const groups = buildSchedule(scenario, run, 'deliverables');
  const rows = groups.flatMap((g) => g.rows);

  it('has one single-lane row per deliverable with all of its segments in order', () => {
    expect(rows.length).toBe(scenario.project.deliverables.length);
    expect(rows.reduce((n, r) => n + r.bars.length, 0)).toBe(run.segments.filter((s) => s.to > s.from).length);
    for (const r of rows) {
      expect(r.lanes).toBe(1);
      const own = run.segments.filter((s) => s.itemId === r.itemId && s.to > s.from);
      expect(r.bars.map((b) => [b.state, b.from])).toEqual(own.map((s) => [s.state, s.from]));
    }
  });

  it('groups them by process, hardware first, and keeps queued and blocked spans', () => {
    expect(groups.length).toBe(4);
    expect(groups[0]?.rows.every((r) => r.tone === 'hw')).toBe(true);
    const states = new Set(rows.flatMap((r) => r.bars.map((b) => b.state)));
    expect(states.has('queued')).toBe(true);
    expect(states.has('blocked')).toBe(true);
    const blocked = rows.flatMap((r) => r.bars).find((b) => b.state === 'blocked');
    expect(blocked?.label.startsWith('Blocked before ')).toBe(true);
  });

  it('gives the share of its time an item was worked on', () => {
    const main = rows.find((r) => r.itemId === 'main-board');
    const active = run.segments.filter((s) => s.itemId === 'main-board' && s.state === 'active').reduce((n, s) => n + s.to - s.from, 0);
    expect(main?.busy).toBeCloseTo(active / (run.itemFinishDays['main-board'] ?? 1), 9);
    expect(main?.sub).toMatch(/ · \d+% in work$/);
  });
});

describe('hand-off targets', () => {
  it('reads the person off the active segment that follows in the same stage', () => {
    const seg = (state: Segment['state'], stageId: string, from: number, personId?: string): Segment => ({ itemId: 'a', stageId, state, from, to: from + 1, pass: 1, personId });
    const handoff = seg('handoff', 's1', 0);
    const orphan = seg('handoff', 's2', 2);
    const fake = { segments: [handoff, seg('active', 's1', 1, 'p1'), orphan, seg('queued', 's2', 3)] } as unknown as RunResult;
    const targets = handoffTargets(fake);
    expect(targets.get(handoff)).toBe('p1');
    expect(targets.has(orphan)).toBe(false);
  });
});

describe('lanes and row heights', () => {
  it('packs overlapping bars into the fewest lanes', () => {
    const bars = [bar('a', 0, 10), bar('b', 5, 8), bar('c', 8, 12), bar('d', 10, 11)];
    expect(packLanes(bars)).toBe(2);
    expect(Object.fromEntries(bars.map((b) => [b.key, b.lane]))).toEqual({ a: 0, b: 1, c: 1, d: 0 });
    expect(packLanes([])).toBe(1);
  });

  it('grows a row with its lanes and centres a single lane', () => {
    expect(rowHeight(1)).toBe(MIN_ROW_HEIGHT);
    expect(rowHeight(3)).toBeGreaterThan(rowHeight(2));
    expect(barTop(0, 1)).toBe((MIN_ROW_HEIGHT - BAR_HEIGHT) / 2);
    expect(barTop(2, 3) + BAR_HEIGHT).toBeLessThanOrEqual(rowHeight(3));
  });

  it('adds group headers only when grouped and hides the rows of a collapsed group', () => {
    const groups = buildSchedule(scenario, run, 'people');
    const flat = visibleRows(groups, false, new Set(['group:g-fn-electrical']));
    expect(flat.every((r) => r.type === 'row')).toBe(true);
    expect(flat.length).toBe(10);
    const grouped = visibleRows(groups, true, new Set());
    expect(grouped.filter((r) => r.type === 'group').length).toBe(groups.length);
    expect(grouped[0]).toMatchObject({ type: 'group', collapsed: false, height: GROUP_ROW_HEIGHT });
    const collapsed = visibleRows(groups, true, new Set(['group:g-fn-electrical']));
    expect(collapsed.length).toBe(grouped.length - 2);
    expect(collapsed[0]).toMatchObject({ type: 'group', collapsed: true });
  });
});

describe('time scale and header', () => {
  it('uses fixed pixels per day, and fits the whole run to the width', () => {
    expect(timeScale('week', 300, 1000)).toEqual({ pxPerDay: 48, days: 300, width: 14400 });
    expect(timeScale('month', 298, 1000).days).toBe(300);
    const fitted = timeScale('run', 300, 1200);
    expect(fitted.pxPerDay).toBe(4);
    expect(fitted.width).toBe(1200);
    expect(timeScale('run', 3000, 1200).pxPerDay).toBe(1.5);
  });

  it('extends a short run to fill the view', () => {
    const scale = timeScale('month', 20, 1000);
    expect(scale.width).toBeGreaterThanOrEqual(1000);
    expect(scale.days % 5).toBe(0);
  });

  it('groups weeks by four when a week is wide and by quarter when it is narrow', () => {
    const month = headerTiers(timeScale('month', 300, 1000));
    expect(month.blockWeeks).toBe(4);
    expect(month.blocks[0]).toMatchObject({ from: 0, to: 20, label: 'Month 1 · weeks 1–4' });
    expect(month.blocks.length).toBe(15);
    expect(month.weeks[2]).toMatchObject({ week: 3, from: 10, label: 'Week 3' });

    const quarter = headerTiers(timeScale('quarter', 300, 1000));
    expect(quarter.blockWeeks).toBe(13);
    expect(quarter.blocks.map((b) => b.label)).toEqual(['Quarter 1 · weeks 1–13', 'Quarter 2 · weeks 14–26', 'Quarter 3 · weeks 27–39', 'Quarter 4 · weeks 40–52', 'Quarter 5 · weeks 53–60']);
    expect(quarter.weeks[2]?.label).toBe('3');
  });

  it('labels fewer weeks when they get too narrow, and shortens a narrow last block', () => {
    const tiers = headerTiers(timeScale('run', 1000, 1200));
    expect(tiers.weeks[0]?.label).toBe('1');
    expect(tiers.weeks[1]?.label).toBe('');
    expect(tiers.weeks[4]?.label).toBe('5');
    const short = headerTiers(timeScale('quarter', 270, 1000));
    expect(short.blocks[short.blocks.length - 1]?.label).toBe('Q5');
  });
});

describe('now line', () => {
  it('words the pill as week and day', () => {
    expect(nowLabel(0)).toBe('Week 1 · day 0');
    expect(nowLabel(57.4)).toBe('Week 12 · day 57');
  });

  it('moves by whole days and weeks from the keyboard and stays inside the run', () => {
    expect(nowKeyTarget('ArrowRight', 3.4, 100)).toBe(4);
    expect(nowKeyTarget('ArrowRight', 4, 100)).toBe(5);
    expect(nowKeyTarget('ArrowLeft', 3.4, 100)).toBe(3);
    expect(nowKeyTarget('ArrowLeft', 0, 100)).toBe(0);
    expect(nowKeyTarget('PageUp', 98, 100.5)).toBe(100.5);
    expect(nowKeyTarget('PageDown', 12, 100)).toBe(7);
    expect(nowKeyTarget('Home', 50, 100)).toBe(0);
    expect(nowKeyTarget('End', 50, 100.5)).toBe(100.5);
    expect(nowKeyTarget('a', 50, 100)).toBeNull();
  });

  it('scrolls a day into place without leaving the track', () => {
    const scale = timeScale('month', 300, 1000);
    expect(scrollFor(100, scale, 1000)).toBe(1100);
    expect(scrollFor(5, scale, 1000)).toBe(0);
    expect(scrollFor(300, scale, 1000)).toBe(3800);
  });

  it('follows the now line only when it is about to leave the view', () => {
    const scale = timeScale('month', 300, 1000);
    expect(followScroll(40, scale, 1000, 0)).toBe(0);
    expect(followScroll(60, scale, 1000, 0)).toBe(60 * 16 - 250);
    expect(followScroll(10, scale, 1000, 800)).toBe(0);
  });
});

describe('moving between bars with the keyboard', () => {
  const rows = [row('r1', [bar('a', 0, 4), bar('b', 6, 9)]), row('empty', []), row('r2', [bar('c', 0, 2), bar('d', 7, 8), bar('e', 20, 30)])];

  it('walks a row in time order and on into the next row', () => {
    expect(moveBar(rows, 'a', 'right')).toBe('b');
    expect(moveBar(rows, 'b', 'right')).toBe('c');
    expect(moveBar(rows, 'c', 'left')).toBe('b');
    expect(moveBar(rows, 'a', 'left')).toBe('a');
    expect(moveBar(rows, 'e', 'right')).toBe('e');
    expect(moveBar(rows, 'd', 'first')).toBe('c');
    expect(moveBar(rows, 'd', 'last')).toBe('e');
  });

  it('goes up and down to the bar closest in time, skipping empty rows', () => {
    expect(moveBar(rows, 'b', 'down')).toBe('d');
    expect(moveBar(rows, 'a', 'down')).toBe('c');
    expect(moveBar(rows, 'e', 'up')).toBe('b');
    expect(moveBar(rows, 'a', 'up')).toBe('a');
    expect(moveBar(rows, 'gone', 'down')).toBe('a');
  });
});
