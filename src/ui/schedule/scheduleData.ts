/**
 * Data shaping and layout for the Schedule view: a resource timeline of one
 * simulated run. Pure functions only (no React, no DOM), so they can be
 * tested on their own.
 *
 * HOW BARS ARE DERIVED from `run.segments`:
 * - People rows: a person's bars are the `active` segments that carry their
 *   id (solid), plus the `handoff` segments of items that are on their way to
 *   them (outlined). The engine records the person only on the active segment
 *   that follows a hand-off, so a hand-off belongs to the person of the next
 *   segment when that one is active in the same stage. Time between bars is
 *   idle. Gate approvals and lead times have nobody assigned; they are listed
 *   in two extra rows under "Not with a person".
 * - Deliverable rows: every segment of the item, in order. Queued and blocked
 *   spans are tinted so that waiting is visible.
 * - A segment with `pass > 1` is rework and is drawn hatched.
 */
import type { DeliverableKind, RunResult, Scenario, Segment, SegmentState, StageKind } from '../../engine';
import { skillLabel } from '../../model';
import { DAYS_PER_WEEK, formatDays, segmentsByItem, stateLabel, usedProcesses, weekOf } from '../run/runData';

export type RowMode = 'people' | 'deliverables';
export type Zoom = 'week' | 'month' | 'quarter' | 'run';
export type Tone = 'hw' | 'sw' | 'neutral';

export const ZOOMS: { value: Zoom; label: string; hint: string }[] = [
  { value: 'week', label: 'Week', hint: 'About five weeks across' },
  { value: 'month', label: 'Month', hint: 'About three months across' },
  { value: 'quarter', label: 'Quarter', hint: 'About three quarters across' },
  { value: 'run', label: 'Whole run', hint: 'The whole run fitted to the width' },
];

/** Pixels per working day for the fixed zoom levels. 'run' is fitted to the width. */
export const ZOOM_PX_PER_DAY: Record<Exclude<Zoom, 'run'>, number> = { week: 48, month: 16, quarter: 6 };
export const MIN_PX_PER_DAY = 1.5;

/** Width of the sticky resource column. */
export const RESOURCE_WIDTH = 216;
export const BAR_HEIGHT = 22;
export const LANE_GAP = 4;
export const ROW_PADDING = 8;
export const MIN_ROW_HEIGHT = 40;
export const GROUP_ROW_HEIGHT = 30;

// ---------------------------------------------------------------------------
// Bars and rows
// ---------------------------------------------------------------------------

export interface Bar {
  /** Unique within the schedule. */
  key: string;
  itemId: string;
  itemName: string;
  tone: Tone;
  stageId: string;
  stageName: string;
  stageKind: StageKind | undefined;
  state: SegmentState;
  pass: number;
  /** A repeat of a stage after the item was sent back. */
  rework: boolean;
  from: number;
  to: number;
  personName?: string;
  /** 0-based lane inside the row; bars in one lane never overlap. */
  lane: number;
  /** Short text printed inside the bar. */
  label: string;
  /** State in plain words: "being worked on", "in approval"… */
  stateText: string;
}

export interface ScheduleRow {
  id: string;
  kind: 'person' | 'deliverable' | 'unassigned';
  name: string;
  /** Muted second line: what the row is, and its busy share. */
  sub: string;
  tone: Tone;
  /** What the dot's colour means, for a tooltip. */
  toneHint: string;
  /** Share of the run with work in hand, 0..1. Undefined for rows that have none. */
  busy?: number;
  /** Deliverable this row stands for (deliverable rows only). */
  itemId?: string;
  bars: Bar[];
  lanes: number;
}

export interface ScheduleGroup {
  id: string;
  name: string;
  sub: string;
  rows: ScheduleRow[];
}

const EPS = 1e-9;

export function percent(share: number): string {
  return `${Math.round(Math.max(0, share) * 100)}%`;
}

function toneOf(kind: DeliverableKind | undefined): Tone {
  return kind === 'hardware' ? 'hw' : kind === 'digital' ? 'sw' : 'neutral';
}

/** Puts bars in the fewest lanes in which none overlap. Sets `lane` and returns the number of lanes (at least 1). */
export function packLanes(bars: Bar[]): number {
  bars.sort((a, b) => a.from - b.from || a.to - b.to);
  const ends: number[] = [];
  for (const bar of bars) {
    let lane = ends.findIndex((end) => end <= bar.from + EPS);
    if (lane < 0) lane = ends.length;
    ends[lane] = bar.to;
    bar.lane = lane;
  }
  return Math.max(1, ends.length);
}

/** Id of the person each hand-off segment is on its way to (see the file comment). */
export function handoffTargets(run: RunResult): Map<Segment, string> {
  const targets = new Map<Segment, string>();
  for (const segs of segmentsByItem(run).values()) {
    segs.forEach((seg, i) => {
      if (seg.state !== 'handoff') return;
      const next = segs[i + 1];
      if (next && next.state === 'active' && next.stageId === seg.stageId && next.personId !== undefined) {
        targets.set(seg, next.personId);
      }
    });
  }
  return targets;
}

interface Lookup {
  itemName: Map<string, string>;
  itemTone: Map<string, Tone>;
  stage: Map<string, { name: string; kind: StageKind }>;
  personName: Map<string, string>;
}

function lookup(scenario: Scenario): Lookup {
  const stage = new Map<string, { name: string; kind: StageKind }>();
  const processes = new Map(scenario.processes.map((p) => [p.id, p]));
  for (const d of scenario.project.deliverables) {
    for (const s of processes.get(d.processId)?.stages ?? []) stage.set(`${d.id}/${s.id}`, { name: s.name, kind: s.kind });
  }
  return {
    itemName: new Map(scenario.project.deliverables.map((d) => [d.id, d.name])),
    itemTone: new Map(scenario.project.deliverables.map((d) => [d.id, toneOf(d.kind)])),
    stage,
    personName: new Map(scenario.org.people.map((p) => [p.id, p.name])),
  };
}

function makeBar(look: Lookup, seg: Segment, index: number, rowKind: ScheduleRow['kind'], personId: string | undefined): Bar {
  const stage = look.stage.get(`${seg.itemId}/${seg.stageId}`);
  const itemName = look.itemName.get(seg.itemId) ?? seg.itemId;
  const stageName = stage?.name ?? seg.stageId;
  const rework = seg.pass > 1;
  const personName = personId !== undefined ? (look.personName.get(personId) ?? personId) : undefined;
  const stateText = stateLabel(seg.state, stage?.kind);
  let label: string;
  if (rowKind === 'deliverable') {
    // The row names the item; the bar says what is happening to it.
    if (seg.state === 'active') label = personName ? `${stageName} · ${personName}` : stageName;
    else if (seg.state === 'queued') label = `In queue for ${stageName}`;
    else if (seg.state === 'blocked') label = `Blocked before ${stageName}`;
    else if (seg.state === 'handoff') label = `Hand-off to ${stageName}`;
    else label = stageName;
  } else if (seg.state === 'handoff') {
    label = `Hand-off: ${itemName} · ${stageName}`;
  } else {
    label = `${itemName} · ${stageName}`;
  }
  if (rework) label += ' (rework)';
  return {
    key: `${seg.itemId}#${index}`,
    itemId: seg.itemId,
    itemName,
    tone: look.itemTone.get(seg.itemId) ?? 'neutral',
    stageId: seg.stageId,
    stageName,
    stageKind: stage?.kind,
    state: seg.state,
    pass: seg.pass,
    rework,
    from: seg.from,
    to: seg.to,
    personName,
    lane: 0,
    label,
    stateText,
  };
}

/** Full wording of a bar, for the hover detail, the accessible name and the text alternative. */
export function barDetail(bar: Bar): string {
  const who = bar.personName ? (bar.state === 'handoff' ? `, on its way to ${bar.personName}` : `, ${bar.personName}`) : '';
  const pass = bar.rework ? `, rework pass ${bar.pass}` : '';
  return `${bar.itemName}, ${bar.stageName}: ${bar.stateText}${who}${pass}, ${dayRange(bar.from, bar.to)}`;
}

/** "day 12 to 30.5 (18.5 days)" */
export function dayRange(from: number, to: number): string {
  const length = to - from;
  return `day ${formatDays(from)} to ${formatDays(to)} (${formatDays(length)} ${Math.abs(length - 1) < 0.05 ? 'day' : 'days'})`;
}

function people(scenario: Scenario, run: RunResult): ScheduleGroup[] {
  const look = lookup(scenario);
  const targets = handoffTargets(run);
  const barsOf = new Map<string, Bar[]>();
  const approvals: Bar[] = [];
  const leadTimes: Bar[] = [];
  const push = (id: string, bar: Bar) => {
    const list = barsOf.get(id);
    if (list) list.push(bar);
    else barsOf.set(id, [bar]);
  };
  for (const [itemId, segs] of segmentsByItem(run)) {
    if (!look.itemName.has(itemId)) continue;
    segs.forEach((seg, i) => {
      if (seg.to - seg.from <= EPS) return;
      if (seg.state === 'active' && seg.personId !== undefined) {
        push(seg.personId, makeBar(look, seg, i, 'person', seg.personId));
      } else if (seg.state === 'handoff') {
        const to = targets.get(seg);
        if (to !== undefined) push(to, makeBar(look, seg, i, 'person', to));
      } else if (seg.state === 'waiting') {
        const bar = makeBar(look, seg, i, 'unassigned', undefined);
        (bar.stageKind === 'gate' ? approvals : leadTimes).push(bar);
      }
    });
  }

  const span = Math.max(run.finishDay, EPS);
  const groups: ScheduleGroup[] = [];
  const byGroup = new Map<string, ScheduleGroup>();
  const groupNames = new Map(scenario.org.groups.map((g) => [g.id, g.name]));
  const busyOf = new Map<string, number>();
  for (const person of scenario.org.people) {
    const bars = barsOf.get(person.id) ?? [];
    const lanes = packLanes(bars);
    let hw = 0;
    let sw = 0;
    for (const bar of bars) {
      if (bar.state !== 'active') continue;
      if (bar.tone === 'hw') hw += bar.to - bar.from;
      else if (bar.tone === 'sw') sw += bar.to - bar.from;
    }
    const tone: Tone = hw + sw <= EPS ? 'neutral' : hw >= sw ? 'hw' : 'sw';
    const busy = run.utilization[person.id] ?? 0;
    busyOf.set(person.id, busy);
    const row: ScheduleRow = {
      id: `person:${person.id}`,
      kind: 'person',
      name: person.name,
      sub: `${skillLabel(person.skill)} · ${percent(busy)} busy`,
      tone,
      toneHint: tone === 'neutral' ? 'No work in this run' : tone === 'hw' ? 'Mostly hardware work' : 'Mostly digital work',
      busy,
      bars,
      lanes,
    };
    const known = groupNames.has(person.groupId);
    const groupId = known ? `group:${person.groupId}` : 'group:@none';
    let group = byGroup.get(groupId);
    if (!group) {
      group = { id: groupId, name: known ? (groupNames.get(person.groupId) ?? '') : 'No team', sub: '', rows: [] };
      byGroup.set(groupId, group);
    }
    group.rows.push(row);
  }
  // Teams in the order of the organization, a missing team last.
  for (const g of scenario.org.groups) {
    const group = byGroup.get(`group:${g.id}`);
    if (group) groups.push(group);
  }
  const none = byGroup.get('group:@none');
  if (none) groups.push(none);
  for (const group of groups) {
    const mean = group.rows.reduce((sum, row) => sum + (row.busy ?? 0), 0) / Math.max(1, group.rows.length);
    group.sub = `${group.rows.length} ${group.rows.length === 1 ? 'person' : 'people'} · ${percent(mean)} busy`;
  }

  const extra: ScheduleRow[] = [];
  const unassigned = (id: string, name: string, bars: Bar[], one: string, many: string) => {
    if (bars.length === 0) return;
    const lanes = packLanes(bars);
    const days = bars.reduce((sum, bar) => sum + (bar.to - bar.from), 0);
    extra.push({
      id,
      kind: 'unassigned',
      name,
      sub: `${bars.length} ${bars.length === 1 ? one : many} · ${formatDays(days)} days`,
      tone: 'neutral',
      toneHint: 'Nobody is assigned',
      bars,
      lanes,
    });
  };
  unassigned('unassigned:approval', 'Approvals', approvals, 'gate', 'gates');
  unassigned('unassigned:lead-time', 'Lead time', leadTimes, 'order', 'orders');
  if (extra.length > 0) {
    const days = extra.reduce((sum, row) => sum + row.bars.reduce((s, bar) => s + (bar.to - bar.from), 0), 0);
    groups.push({
      id: 'group:@unassigned',
      name: 'Not with a person',
      sub: `${formatDays(days)} item-days over ${formatDays(span)}`,
      rows: extra,
    });
  }
  return groups;
}

function deliverables(scenario: Scenario, run: RunResult): ScheduleGroup[] {
  const look = lookup(scenario);
  const byItem = segmentsByItem(run);
  const groups: ScheduleGroup[] = [];
  for (const process of usedProcesses(scenario)) {
    const rows: ScheduleRow[] = [];
    for (const item of scenario.project.deliverables) {
      if (item.processId !== process.id) continue;
      const segs = byItem.get(item.id) ?? [];
      const bars: Bar[] = [];
      let active = 0;
      segs.forEach((seg, i) => {
        if (seg.to - seg.from <= EPS) return;
        if (seg.state === 'active') active += seg.to - seg.from;
        bars.push(makeBar(look, seg, i, 'deliverable', seg.personId));
      });
      const lanes = packLanes(bars);
      const first = segs[0]?.from ?? 0;
      const last = run.itemFinishDays[item.id] ?? segs[segs.length - 1]?.to ?? first;
      const busy = last - first > EPS ? active / (last - first) : 0;
      const tone = toneOf(item.kind);
      rows.push({
        id: `item:${item.id}`,
        kind: 'deliverable',
        name: item.name,
        sub: `${item.type.trim() === '' ? (tone === 'hw' ? 'Hardware' : 'Digital') : skillLabel(item.type)} · ${percent(busy)} in work`,
        tone,
        toneHint: tone === 'hw' ? 'Hardware item' : 'Digital item',
        busy,
        itemId: item.id,
        bars,
        lanes,
      });
    }
    const mean = rows.reduce((sum, row) => sum + (row.busy ?? 0), 0) / Math.max(1, rows.length);
    groups.push({
      id: `process:${process.id}`,
      name: process.name,
      sub: `${rows.length} ${rows.length === 1 ? 'deliverable' : 'deliverables'} · ${percent(mean)} in work`,
      rows,
    });
  }
  return groups;
}

/** Rows of the schedule, always grouped (by team, or by process for deliverables). `visibleRows` flattens them. */
export function buildSchedule(scenario: Scenario, run: RunResult, mode: RowMode): ScheduleGroup[] {
  return mode === 'people' ? people(scenario, run) : deliverables(scenario, run);
}

export function rowHeight(lanes: number): number {
  const n = Math.max(1, lanes);
  return Math.max(MIN_ROW_HEIGHT, 2 * ROW_PADDING + n * BAR_HEIGHT + (n - 1) * LANE_GAP);
}

/** Top of a bar inside its row. A single lane is centred in the row. */
export function barTop(lane: number, lanes: number): number {
  const n = Math.max(1, lanes);
  const used = n * BAR_HEIGHT + (n - 1) * LANE_GAP;
  return (rowHeight(n) - used) / 2 + lane * (BAR_HEIGHT + LANE_GAP);
}

export type VisibleRow =
  | { type: 'group'; group: ScheduleGroup; collapsed: boolean; height: number }
  | { type: 'row'; row: ScheduleRow; height: number };

/** The rows to draw, top to bottom. Without grouping there are no group headers and nothing is collapsed. */
export function visibleRows(groups: readonly ScheduleGroup[], grouped: boolean, collapsed: ReadonlySet<string>): VisibleRow[] {
  const out: VisibleRow[] = [];
  for (const group of groups) {
    const isCollapsed = grouped && collapsed.has(group.id);
    if (grouped) out.push({ type: 'group', group, collapsed: isCollapsed, height: GROUP_ROW_HEIGHT });
    if (isCollapsed) continue;
    for (const row of group.rows) out.push({ type: 'row', row, height: rowHeight(row.lanes) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Time scale and header
// ---------------------------------------------------------------------------

export interface TimeScale {
  pxPerDay: number;
  /** Days the track covers: the run's track end, or more when the view is wider than that. Whole weeks. */
  days: number;
  /** Width of the track in pixels. */
  width: number;
}

/**
 * `tEnd` is the end of the run's track in days (see runEnd); `viewWidth` the
 * width available for the track (0 when not measured yet).
 */
export function timeScale(zoom: Zoom, tEnd: number, viewWidth: number): TimeScale {
  const end = Math.max(DAYS_PER_WEEK, Math.ceil(tEnd / DAYS_PER_WEEK - EPS) * DAYS_PER_WEEK);
  if (zoom === 'run') {
    const fitted = viewWidth > 0 ? viewWidth / end : ZOOM_PX_PER_DAY.quarter;
    const pxPerDay = Math.max(MIN_PX_PER_DAY, fitted);
    return { pxPerDay, days: end, width: end * pxPerDay };
  }
  const pxPerDay = ZOOM_PX_PER_DAY[zoom];
  const weeksToFill = Math.ceil(viewWidth / (pxPerDay * DAYS_PER_WEEK) - EPS);
  const days = Math.max(end, weeksToFill * DAYS_PER_WEEK);
  return { pxPerDay, days, width: days * pxPerDay };
}

export interface HeaderBlock {
  key: string;
  /** Days. */
  from: number;
  to: number;
  label: string;
}

export interface HeaderWeek {
  /** 1-based. */
  week: number;
  from: number;
  /** Empty when this week is not labelled at this zoom. */
  label: string;
}

export interface HeaderTiers {
  /** Weeks per upper block: 4 ("month") or 13 (quarter). */
  blockWeeks: 4 | 13;
  blocks: HeaderBlock[];
  weeks: HeaderWeek[];
}

/** The two header rows: weeks below, blocks of 4 weeks or quarters above, depending on how wide a week is. */
export function headerTiers(scale: TimeScale): HeaderTiers {
  const weekPx = scale.pxPerDay * DAYS_PER_WEEK;
  const totalWeeks = Math.max(1, Math.round(scale.days / DAYS_PER_WEEK));
  const blockWeeks: 4 | 13 = weekPx >= 40 ? 4 : 13;
  const blocks: HeaderBlock[] = [];
  for (let start = 0; start < totalWeeks; start += blockWeeks) {
    const last = Math.min(totalWeeks, start + blockWeeks);
    const index = start / blockWeeks + 1;
    const weeks = last - start === 1 ? `week ${start + 1}` : `weeks ${start + 1}–${last}`;
    // A narrow last block keeps only what fits.
    const wide = (last - start) * weekPx >= 150;
    const label = blockWeeks === 13 ? (wide ? `Quarter ${index} · ${weeks}` : `Q${index}`) : wide ? `Month ${index} · ${weeks}` : `M${index}`;
    blocks.push({ key: `b${start}`, from: start * DAYS_PER_WEEK, to: last * DAYS_PER_WEEK, label });
  }
  // Label every week when there is room for a number, otherwise every 2nd, 5th, 10th…
  const steps = [1, 2, 5, 10, 20, 50];
  const every = steps.find((n) => n * weekPx >= 18) ?? 100;
  const weeks: HeaderWeek[] = [];
  for (let w = 0; w < totalWeeks; w++) {
    const n = w + 1;
    const shown = every === 1 || n === 1 || n % every === 0;
    const label = !shown ? '' : weekPx >= 72 ? `Week ${n}` : weekPx >= 36 ? `wk ${n}` : String(n);
    weeks.push({ week: n, from: w * DAYS_PER_WEEK, label });
  }
  return { blockWeeks, blocks, weeks };
}

/** Text of the pill on the now line. */
export function nowLabel(t: number): string {
  return `Week ${weekOf(t)} · day ${Math.floor(Math.max(0, t) + EPS)}`;
}

/**
 * Where a key moves the now line: arrows one day, Page up/down one week,
 * Home and End the ends of the run. null = the key does nothing here.
 */
export function nowKeyTarget(key: string, t: number, finish: number): number | null {
  let next: number;
  if (key === 'ArrowRight' || key === 'ArrowUp') next = Math.floor(t + EPS) + 1;
  else if (key === 'ArrowLeft' || key === 'ArrowDown') next = Math.ceil(t - EPS) - 1;
  else if (key === 'PageUp') next = t + DAYS_PER_WEEK;
  else if (key === 'PageDown') next = t - DAYS_PER_WEEK;
  else if (key === 'Home') next = 0;
  else if (key === 'End') next = finish;
  else return null;
  return Math.min(Math.max(0, finish), Math.max(0, next));
}

/**
 * Left scroll offset that puts `day` at `fraction` of the visible track
 * (0 = left edge, 0.5 = centre), kept inside what can be scrolled.
 */
export function scrollFor(day: number, scale: TimeScale, viewWidth: number, fraction = 0.5): number {
  const max = Math.max(0, scale.width - viewWidth);
  return Math.min(max, Math.max(0, day * scale.pxPerDay - viewWidth * fraction));
}

/**
 * While playing, the scroll offset that keeps the now line in view: unchanged
 * while the line is comfortably visible, otherwise the line is put a quarter
 * of the way in.
 */
export function followScroll(t: number, scale: TimeScale, viewWidth: number, scrollLeft: number): number {
  const x = t * scale.pxPerDay - scrollLeft;
  if (viewWidth <= 0 || (x >= 0 && x <= viewWidth * 0.85)) return scrollLeft;
  return scrollFor(t, scale, viewWidth, 0.25);
}

// ---------------------------------------------------------------------------
// Keyboard movement between bars
// ---------------------------------------------------------------------------

export type BarMove = 'left' | 'right' | 'up' | 'down' | 'first' | 'last';

/**
 * Key of the bar the focus moves to from `current`. Left and right walk the
 * bars of a row in time order and continue into the neighbouring row; up and
 * down go to the bar of the nearest row above or below that is closest in
 * time. Returns `current` when there is nowhere to go.
 */
export function moveBar(rows: readonly ScheduleRow[], current: string, move: BarMove): string {
  const filled = rows.filter((row) => row.bars.length > 0).map((row) => [...row.bars].sort((a, b) => a.from - b.from || a.lane - b.lane));
  let r = -1;
  let b = -1;
  filled.forEach((bars, i) => {
    const j = bars.findIndex((bar) => bar.key === current);
    if (j >= 0 && r < 0) {
      r = i;
      b = j;
    }
  });
  const row = filled[r];
  const bar = row?.[b];
  if (!row || !bar) return filled[0]?.[0]?.key ?? current;
  const lastOf = (list: Bar[] | undefined) => list?.[list.length - 1];
  let target: Bar | undefined;
  if (move === 'left') target = row[b - 1] ?? lastOf(filled[r - 1]);
  else if (move === 'right') target = row[b + 1] ?? filled[r + 1]?.[0];
  else if (move === 'first') target = row[0];
  else if (move === 'last') target = lastOf(row);
  else {
    const other = filled[move === 'up' ? r - 1 : r + 1];
    const mid = (bar.from + bar.to) / 2;
    const distance = (x: Bar) => (mid < x.from ? x.from - mid : mid > x.to ? mid - x.to : 0);
    target = other?.reduce<Bar | undefined>((best, x) => (best === undefined || distance(x) < distance(best) ? x : best), undefined);
  }
  return target?.key ?? current;
}
