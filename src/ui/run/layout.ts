/**
 * Geometry of the flow map, computed from scenario data and the width of the
 * pane it is shown in. Everything is in pixels inside the map's own
 * coordinate space. Station columns stretch and shrink with the pane (see
 * columnMetrics); the map only scrolls sideways when a process has more
 * stages than fit at the narrowest column width.
 *
 * All lanes share one column grid, so the gaps between station columns are
 * clear vertical channels through every lane, and the gaps between lanes are
 * clear horizontal corridors. Dependency lines run only in channels and
 * corridors, so they never pass through a station card or a token tray.
 *
 * VERTICAL FIT: given the height of the pane, the lanes are squeezed so that
 * all of them fit in it: stations, the room for rework lines, the padding of
 * a lane and the corridors between lanes each shrink by the same share of
 * the way from their natural size to a minimum (see NATURAL and TIGHT). The
 * header, the chips and the token trays keep their size. When the minimum is
 * still taller than the pane, the map keeps the minimum and its pane scrolls.
 */
import type { ProcessFlow, Scenario, Stage } from '../../engine';
import { stageKey, usedProcesses } from './runData';

/** Station height. Narrow stations are taller, so a long stage name can wrap to two lines. */
export const ST_H = 54;
export const ST_H_NARROW = 62;
/** Station heights when the lanes are squeezed as far as they go: a name and a one-line caption still fit. */
export const ST_H_MIN = 44;
export const ST_H_NARROW_MIN = 56;
const NARROW_W = 124;
export const SIDE_TRAY_W = 56;
export const LANE_PAD_X = 20;
/** Gap between lanes at its natural size; dependency lines run in it. */
export const CORRIDOR = 20;
/** The gap when the lanes are squeezed: still room for a line label. */
export const CORRIDOR_MIN = 14;
export const TOKEN = 14;
/** Distance between token centres: 24 px, so every token has a 24 px target of its own. */
export const TOKEN_PITCH = 24;
/** Width the map is laid out for before its pane has been measured. */
export const DEFAULT_PANE_W = 1008;
const MIN_PITCH = 126;
const MAX_PITCH = 232;
const HEADER_H = 16;

/** The vertical sizes that give way when the map is squeezed into a short pane. */
interface VerticalSizes {
  /** Padding above the lane header and below the token tray. */
  lanePad: number;
  /** Room above the stations for the first level of rework lines. */
  arcBase: number;
  /** Extra room for each further level. */
  arcStep: number;
  /** Room above the stations of a lane without rework lines. */
  arcNone: number;
  /** Distance from a station's top edge up to the first rework line. */
  arcOffset: number;
  corridor: number;
}

const NATURAL: VerticalSizes = { lanePad: 6, arcBase: 26, arcStep: 18, arcNone: 6, arcOffset: 11, corridor: CORRIDOR };
const TIGHT: VerticalSizes = { lanePad: 3, arcBase: 22, arcStep: 14, arcNone: 4, arcOffset: 9, corridor: CORRIDOR_MIN };
/** Height of the chip that straddles a station's bottom edge (bottleneck, blocked on). */
export const CHIP_H = 14;
const CHIP_OVERLAP = 3;
/** Station bottom to token tray: room for the part of a chip that hangs below the station. */
const TRAY_GAP = CHIP_H - CHIP_OVERLAP + 2;
const SIDE_CAPTION_H = 18;

export interface ColumnMetrics {
  /** Width of a station card. */
  stationW: number;
  /** Gap between station columns: the channel dependency lines run in. */
  colGap: number;
  /** stationW + colGap. */
  pitch: number;
  /** Width of the whole map. */
  width: number;
  /** Height of a station card at its natural size (see MapLayout.stationH for the height in use). */
  stationH: number;
  /** True when the stations are narrow enough that names wrap to two lines. */
  narrow: boolean;
}

/**
 * Column sizes for a map with `maxCols` station columns in a pane
 * `paneWidth` pixels wide. The map fills the pane between a pitch of 126 px
 * (below that it scrolls) and 232 px (above that it is centred).
 */
export function columnMetrics(maxCols: number, paneWidth: number): ColumnMetrics {
  const cols = Math.max(1, maxCols);
  const pane = Number.isFinite(paneWidth) && paneWidth > 0 ? paneWidth : DEFAULT_PANE_W;
  const fixed = 2 * (LANE_PAD_X + SIDE_TRAY_W);
  const pitch = Math.floor(Math.min(MAX_PITCH, Math.max(MIN_PITCH, (pane - fixed - 36) / cols)));
  const colGap = Math.min(36, Math.max(22, Math.round(pitch * 0.17)));
  const stationW = pitch - colGap;
  const narrow = stationW < NARROW_W;
  return { stationW, colGap, pitch, width: fixed + colGap + cols * pitch, stationH: narrow ? ST_H_NARROW : ST_H, narrow };
}

export interface StationBox {
  /** `${processId}/${stageId}` */
  key: string;
  stage: Stage;
  col: number;
  x: number;
  y: number;
  cx: number;
}

export interface TrayBox {
  x: number;
  y: number;
  w: number;
  perRow: number;
  rows: number;
}

export interface LaneLayout {
  process: ProcessFlow;
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  headerY: number;
  stationY: number;
  /** Token tray under each station: same y and size for the whole lane. */
  trayY: number;
  trayRows: number;
  trayPerRow: number;
  /** y of the chips (bottleneck, blocked on) that straddle the bottom edge of this lane's stations. */
  chipY: number;
  notStarted: TrayBox;
  done: TrayBox;
  stations: StationBox[];
  /** Milestones shown in this lane's header. */
  milestoneIds: string[];
  /** Estimated room for milestone flags in the header, right of the lane title. */
  flagRoom: number;
  itemCount: number;
}

export interface FlowArrow {
  key: string;
  d: string;
}

export interface ReworkArc {
  /** Key of the stage that sends work back. */
  key: string;
  /** Riser from the catching stage up to the return line. */
  riser: string;
  /** Return line to the target stage, with the arrow head. Null when another arc of the same bus draws it. */
  bus: string | null;
  labelX: number;
  labelY: number;
  labelAnchor: 'end' | 'middle';
  fromName: string;
  toName: string;
}

export interface DepLine {
  key: string;
  d: string;
  /**
   * The last few pixels of the line, into the blocked station. Drawn alone
   * while the line is not highlighted, so the map shows where a dependency
   * comes in without every route crossing it.
   */
  stub: string;
  /** Short text drawn on the map: "needs" and the upstream item names. Empty for a direct link. */
  label: string;
  labelX: number;
  /** Vertical centre of the label. */
  labelY: number;
  /** Estimated width of the label text. */
  labelW: number;
  labelAnchor: 'start' | 'middle';
  /** False when the label would collide with another: then it only shows while the line is highlighted. */
  labelAlways: boolean;
  /** Full sentence for the tooltip and screen readers. */
  title: string;
  upstreamIds: string[];
  downstreamIds: string[];
}

export interface MapLayout {
  width: number;
  height: number;
  stationW: number;
  stationH: number;
  /** Stations are narrow: names wrap to two lines. */
  narrow: boolean;
  /**
   * 0 when the lanes have their natural height, up to 1 when they are squeezed
   * as far as they go to fit the pane's height. Above 0, station captions keep
   * to one line.
   */
  squeeze: number;
  /** Height the map would have with nothing squeezed, and with everything squeezed as far as it goes. */
  naturalHeight: number;
  minHeight: number;
  colGap: number;
  lanes: LaneLayout[];
  arrows: FlowArrow[];
  arcs: ReworkArc[];
  deps: DepLine[];
}

function estimateTextWidth(text: string): number {
  return text.length * 5.9 + 4;
}

interface Bus {
  target: number;
  sources: number[];
  level: number;
}

function reworkBuses(process: ProcessFlow): Bus[] {
  const byTarget = new Map<number, number[]>();
  process.stages.forEach((stage, i) => {
    if (!stage.reworkTo) return;
    const target = process.stages.findIndex((s) => s.id === stage.reworkTo);
    if (target < 0 || target > i) return;
    const list = byTarget.get(target);
    if (list) list.push(i);
    else byTarget.set(target, [i]);
  });
  const buses: Bus[] = [...byTarget.entries()].map(([target, sources]) => ({ target, sources, level: 0 }));
  const span = (b: Bus) => Math.max(...b.sources) - b.target;
  buses.sort((a, b) => span(a) - span(b));
  const placed: Bus[] = [];
  for (const bus of buses) {
    const lo = bus.target;
    const hi = Math.max(...bus.sources);
    let level = 0;
    while (
      placed.some((p) => p.level === level && p.target <= hi && Math.max(...p.sources) >= lo)
    ) {
      level++;
    }
    bus.level = level;
    placed.push(bus);
  }
  return buses;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Upstream item names for a dependency label, cut to about `maxChars` with "+n" for the rest. */
export function needsLabel(names: readonly string[], maxChars = 30): string {
  const first = names[0];
  if (first === undefined) return '';
  let text = `needs ${first}`;
  let shown = 1;
  for (let i = 1; i < names.length; i++) {
    const next = `${text}, ${names[i] ?? ''}`;
    if (next.length > maxChars) break;
    text = next;
    shown++;
  }
  return shown < names.length ? `${text} +${names.length - shown}` : text;
}

/** Estimated width of a milestone flag in a lane header: icon, padding and 11 px text. */
export function flagWidth(text: string): number {
  return 36 + text.length * 6.1;
}

/**
 * How many of the flags fit in `room` pixels, in order. When not all fit,
 * room is kept for a "+n" chip that stands for the rest.
 */
export function fitFlags(widths: readonly number[], room: number, gap = 6, moreW = 40): number {
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= room) return widths.length;
  let used = moreW;
  let shown = 0;
  for (const w of widths) {
    if (used + gap + w > room) break;
    used += gap + w;
    shown++;
  }
  return shown;
}

function mix(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

/**
 * `paneHeight` is the room the map has before its pane scrolls; leave it out
 * (or pass 0) for the natural height.
 */
export function computeLayout(scenario: Scenario, paneWidth: number = DEFAULT_PANE_W, paneHeight?: number): MapLayout {
  const processes = usedProcesses(scenario);
  const maxCols = Math.max(1, ...processes.map((p) => p.stages.length));
  const { stationW: ST_W, colGap: COL_GAP, pitch: PITCH, width, stationH: naturalStationH, narrow } = columnMetrics(maxCols, paneWidth);
  const minStationH = narrow ? ST_H_NARROW_MIN : ST_H_MIN;
  const col0X = LANE_PAD_X + SIDE_TRAY_W + COL_GAP;
  const doneX = col0X + maxCols * PITCH;

  const itemCounts = new Map<string, number>();
  for (const d of scenario.project.deliverables) {
    itemCounts.set(d.processId, (itemCounts.get(d.processId) ?? 0) + 1);
  }

  // Milestone -> the lane that holds most of its conditions.
  const laneIndexOfItem = new Map<string, number>();
  for (const d of scenario.project.deliverables) {
    laneIndexOfItem.set(d.id, processes.findIndex((p) => p.id === d.processId));
  }
  const milestonesByLane = new Map<number, string[]>();
  for (const m of scenario.project.milestones) {
    const votes = new Map<number, number>();
    for (const c of m.conditions) {
      const lane = laneIndexOfItem.get(c.deliverableId);
      if (lane !== undefined && lane >= 0) votes.set(lane, (votes.get(lane) ?? 0) + 1);
    }
    let best = processes.length > 0 ? processes.length - 1 : -1;
    let bestVotes = 0;
    for (const [lane, n] of votes) {
      if (n > bestVotes || (n === bestVotes && lane < best)) {
        best = lane;
        bestVotes = n;
      }
    }
    if (best < 0) continue;
    const list = milestonesByLane.get(best);
    if (list) list.push(m.id);
    else milestonesByLane.set(best, [m.id]);
  }

  const lanes: LaneLayout[] = [];
  const arrows: FlowArrow[] = [];
  const arcs: ReworkArc[] = [];
  const trayPerRow = Math.floor((ST_W + (TOKEN_PITCH - TOKEN)) / TOKEN_PITCH);
  const sidePerRow = Math.floor((SIDE_TRAY_W + (TOKEN_PITCH - TOKEN)) / TOKEN_PITCH);

  // What every lane needs, whatever the squeeze.
  const lanePlans = processes.map((process) => {
    const buses = reworkBuses(process);
    const levels = buses.length === 0 ? 0 : Math.max(...buses.map((b) => b.level)) + 1;
    const itemCount = itemCounts.get(process.id) ?? 0;
    const trayRows = Math.min(2, Math.max(1, Math.ceil(itemCount / trayPerRow)));
    const trayH = trayRows * TOKEN + (trayRows - 1) * (TOKEN_PITCH - TOKEN);
    return { buses, levels, itemCount, trayRows, trayH };
  });
  const arcRoom = (v: VerticalSizes, levels: number) => (levels === 0 ? v.arcNone : v.arcBase + v.arcStep * (levels - 1));
  const laneHeight = (v: VerticalSizes, stationH: number, plan: { levels: number; trayH: number }) =>
    v.lanePad + HEADER_H + arcRoom(v, plan.levels) + stationH + TRAY_GAP + plan.trayH + v.lanePad;
  const mapHeight = (v: VerticalSizes, stationH: number) =>
    lanePlans.length === 0
      ? v.corridor
      : lanePlans.reduce((sum, plan) => sum + laneHeight(v, stationH, plan), 0) + lanePlans.length * v.corridor;

  // Squeeze just enough to fit the pane. Sizes are rounded down, so the map is never taller than asked.
  const naturalHeight = mapHeight(NATURAL, naturalStationH);
  const minHeight = mapHeight(TIGHT, minStationH);
  const room = paneHeight !== undefined && Number.isFinite(paneHeight) && paneHeight > 0 ? paneHeight : naturalHeight;
  const squeeze = naturalHeight > room && naturalHeight > minHeight ? Math.min(1, (naturalHeight - room) / (naturalHeight - minHeight)) : 0;
  const size = (key: keyof VerticalSizes) => Math.floor(mix(NATURAL[key], TIGHT[key], squeeze));
  const V: VerticalSizes = {
    lanePad: size('lanePad'),
    arcBase: size('arcBase'),
    arcStep: size('arcStep'),
    arcNone: size('arcNone'),
    arcOffset: size('arcOffset'),
    // Even, so that half a corridor (where the first lane starts) is a whole pixel.
    corridor: 2 * Math.floor(size('corridor') / 2),
  };
  const ST_H = Math.floor(mix(naturalStationH, minStationH, squeeze));
  const CORRIDOR = V.corridor;

  let y = CORRIDOR / 2;
  processes.forEach((process, index) => {
    const plan = lanePlans[index];
    if (!plan) return;
    const { buses, itemCount, trayRows, trayH } = plan;
    const arcH = arcRoom(V, plan.levels);

    const headerY = y + V.lanePad;
    const stationY = headerY + HEADER_H + arcH;
    const trayY = stationY + ST_H + TRAY_GAP;
    const chipY = stationY + ST_H - CHIP_OVERLAP;
    const h = trayY + trayH + V.lanePad - y;

    const sideTop = stationY + SIDE_CAPTION_H;
    const sideRows = Math.max(1, Math.floor((y + h - V.lanePad - sideTop + (TOKEN_PITCH - TOKEN)) / TOKEN_PITCH));
    const stations: StationBox[] = process.stages.map((stage, col) => {
      const x = col0X + col * PITCH;
      return { key: stageKey(process.id, stage.id), stage, col, x, y: stationY, cx: x + ST_W / 2 };
    });

    lanes.push({
      process,
      index,
      x: 0,
      y,
      w: width,
      h,
      headerY,
      stationY,
      trayY,
      trayRows,
      trayPerRow,
      chipY,
      notStarted: { x: LANE_PAD_X, y: sideTop, w: SIDE_TRAY_W, perRow: sidePerRow, rows: sideRows },
      done: { x: doneX, y: sideTop, w: SIDE_TRAY_W, perRow: sidePerRow, rows: sideRows },
      stations,
      milestoneIds: milestonesByLane.get(index) ?? [],
      // Lane title: "HARDWARE · name" at 11 px, the kind in spaced capitals.
      flagRoom: Math.max(0, width - 2 * LANE_PAD_X - (process.kind.length * 8.2 + (process.name.length + 3) * 6.1) - 16),
      itemCount,
    });

    // Flow arrows: tray -> first station -> ... -> last station -> done tray.
    const midY = stationY + ST_H / 2;
    if (stations.length > 0) {
      arrows.push({ key: `${process.id}/in`, d: `M ${LANE_PAD_X + SIDE_TRAY_W + 6} ${midY} H ${col0X - 7}` });
      stations.forEach((st, i) => {
        const next = stations[i + 1];
        const endX = next ? next.x - 7 : doneX - 9;
        arrows.push({ key: `${st.key}/out`, d: `M ${st.x + ST_W + 3} ${midY} H ${endX}` });
      });
    }

    // Rework return lines, one bus per target stage.
    for (const bus of buses) {
      const target = stations[bus.target];
      if (!target) continue;
      const lineY = stationY - V.arcOffset - V.arcStep * bus.level;
      const farthest = Math.max(...bus.sources);
      for (const sourceCol of bus.sources) {
        const source = stations[sourceCol];
        if (!source) continue;
        const selfLoop = sourceCol === bus.target;
        const srcX = source.cx + 14;
        const tgtX = target.cx - 14;
        arcs.push({
          key: source.key,
          riser: `M ${srcX} ${stationY - 1} V ${lineY}`,
          bus: sourceCol === farthest ? `M ${srcX} ${lineY} H ${tgtX} V ${stationY - 7}` : null,
          labelX: selfLoop ? source.cx : srcX - 8,
          labelY: lineY - 4,
          labelAnchor: selfLoop ? 'middle' : 'end',
          fromName: source.stage.name,
          toName: target.stage.name,
        });
      }
    }

    y += h + CORRIDOR;
  });
  const height = Math.max(y - CORRIDOR / 2, CORRIDOR);

  // Dependency lines, one per (upstream stage, blocked stage) pair.
  interface DepGroup {
    key: string;
    up: StationBox;
    upLane: LaneLayout;
    down: StationBox;
    downLane: LaneLayout;
    upstreamIds: Set<string>;
    downstreamIds: Set<string>;
    upstreamFinished: boolean;
    adjacent: boolean;
    /** Column gap used on the way out of the upstream station / into the blocked one. Gap i is left of column i. */
    outGap: number;
    inGap: number;
    /** Corridor i is above lane i; corridor (lane count) is below the last lane. */
    corridor: number;
  }
  const deliverables = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
  const laneOfProcess = new Map(lanes.map((l) => [l.process.id, l]));
  const groupMap = new Map<string, DepGroup>();
  for (const d of scenario.project.deliverables) {
    const downLane = laneOfProcess.get(d.processId);
    if (!downLane) continue;
    for (const dep of d.dependsOn) {
      const upItem = deliverables.get(dep.deliverableId);
      const upLane = upItem ? laneOfProcess.get(upItem.processId) : undefined;
      if (!upItem || !upLane) continue;
      const up = dep.upstreamStageId
        ? upLane.stations.find((s) => s.stage.id === dep.upstreamStageId)
        : upLane.stations[upLane.stations.length - 1];
      const down = dep.blockedStageId
        ? (downLane.stations.find((s) => s.stage.id === dep.blockedStageId) ?? downLane.stations[0])
        : downLane.stations[0];
      if (!up || !down) continue;
      const key = `${up.key}>${down.key}`;
      let group = groupMap.get(key);
      if (!group) {
        group = {
          key,
          up,
          upLane,
          down,
          downLane,
          upstreamIds: new Set(),
          downstreamIds: new Set(),
          upstreamFinished: !dep.upstreamStageId,
          adjacent: upLane.index === downLane.index && down.col === up.col + 1,
          outGap: up.col + 1,
          inGap: down.col,
          corridor: upLane.index < downLane.index ? downLane.index : downLane.index + 1,
        };
        groupMap.set(key, group);
      }
      group.upstreamIds.add(upItem.id);
      group.downstreamIds.add(d.id);
    }
  }
  const groups = [...groupMap.values()];
  const routed = groups.filter((g) => !g.adjacent);

  // Lines that share a source or a target may share a track (they read as one
  // branching line); unrelated lines in the same channel or corridor get
  // tracks of their own, spread around its centre.
  function assignTracks(
    usages: { slot: number; nets: string[] }[],
    room: number,
  ): Map<string, number> {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let r = x;
      for (;;) {
        const p = parent.get(r);
        if (p === undefined || p === r) break;
        r = p;
      }
      return r;
    };
    const idOf = (slot: number, net: string) => `${slot}|${net}`;
    for (const u of usages) {
      const first = u.nets[0];
      if (first === undefined) continue;
      for (const net of u.nets) {
        const a = find(idOf(u.slot, first));
        const b = find(idOf(u.slot, net));
        if (!parent.has(a)) parent.set(a, a);
        if (!parent.has(b)) parent.set(b, b);
        if (a !== b) parent.set(b, a);
      }
    }
    const rootsBySlot = new Map<number, string[]>();
    for (const id of parent.keys()) {
      const root = find(id);
      const slot = Number(id.slice(0, id.indexOf('|')));
      const list = rootsBySlot.get(slot) ?? [];
      if (!list.includes(root)) list.push(root);
      rootsBySlot.set(slot, list);
    }
    const offsets = new Map<string, number>();
    for (const id of parent.keys()) {
      const slot = Number(id.slice(0, id.indexOf('|')));
      const roots = rootsBySlot.get(slot) ?? [];
      const n = roots.length;
      const step = n > 1 ? Math.min(6, room / (n - 1)) : 0;
      offsets.set(id, (roots.indexOf(find(id)) - (n - 1) / 2) * step);
    }
    return offsets;
  }

  const channelUsages: { slot: number; nets: string[] }[] = [];
  const corridorUsages: { slot: number; nets: string[] }[] = [];
  for (const g of routed) {
    const s = `s:${g.up.key}`;
    const t = `t:${g.down.key}`;
    if (g.outGap === g.inGap) channelUsages.push({ slot: g.outGap, nets: [s, t] });
    else {
      channelUsages.push({ slot: g.outGap, nets: [s] });
      channelUsages.push({ slot: g.inGap, nets: [t] });
    }
    corridorUsages.push({ slot: g.corridor, nets: [s, t] });
  }
  const channelOffsets = assignTracks(channelUsages, COL_GAP - 12);
  const corridorOffsets = assignTracks(corridorUsages, CORRIDOR - 8);
  const gapX = (gap: number) => col0X + gap * PITCH - COL_GAP / 2;
  const corridorBase = (index: number) => {
    const lane = lanes[index];
    if (lane) return lane.y - CORRIDOR / 2;
    const lastLane = lanes[lanes.length - 1];
    return lastLane ? lastLane.y + lastLane.h + CORRIDOR / 2 : 0;
  };

  const deps: DepLine[] = [];
  const placedLabels: Rect[] = [];
  for (const g of groups) {
    const x1 = g.up.x + ST_W;
    const y1 = g.up.y + ST_H - 11;
    const x2 = g.down.x;
    const y2 = g.down.y + 11;

    const upNames = [...g.upstreamIds].map((id) => deliverables.get(id)?.name ?? id);
    const downNames = [...g.downstreamIds].map((id) => deliverables.get(id)?.name ?? id);
    const label = needsLabel(upNames);
    const title =
      `${downNames.join(', ')}: ${g.down.stage.name} cannot start until ${upNames.join(', ')} ` +
      (g.upstreamFinished
        ? upNames.length === 1 ? 'is finished' : 'are finished'
        : `${upNames.length === 1 ? 'has' : 'have'} completed ${g.up.stage.name}`);

    if (g.adjacent) {
      // Next station in the same lane: a short direct link under the flow arrow.
      deps.push({
        key: g.key,
        d: `M ${x1 + 2} ${y1} H ${x2 - 7}`,
        stub: `M ${x1 + 2} ${y1} H ${x2 - 7}`,
        label: '',
        labelX: 0,
        labelY: 0,
        labelW: 0,
        labelAnchor: 'middle',
        labelAlways: false,
        title,
        upstreamIds: [...g.upstreamIds],
        downstreamIds: [...g.downstreamIds],
      });
      continue;
    }

    const c1 = gapX(g.outGap) + (channelOffsets.get(`${g.outGap}|s:${g.up.key}`) ?? 0);
    const c2 = gapX(g.inGap) + (channelOffsets.get(`${g.inGap}|t:${g.down.key}`) ?? 0);
    const corridorY = corridorBase(g.corridor) + (corridorOffsets.get(`${g.corridor}|s:${g.up.key}`) ?? 0);
    const d = `M ${x1 + 2} ${y1} H ${c1} V ${corridorY} H ${c2} V ${y2} H ${x2 - 7}`;

    // Label: on the line's run in the corridor when that is long enough,
    // otherwise beside the vertical line where it crosses the corridor.
    const textW = estimateTextWidth(label);
    const lo = Math.min(c1, c2);
    const hi = Math.max(c1, c2);
    const candidates: { x: number; anchor: 'start' | 'middle' }[] = [];
    if (hi - lo >= textW + 20) {
      for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
        const cx = lo + (hi - lo) * f;
        if (cx - textW / 2 >= lo + 8 && cx + textW / 2 <= hi - 8) candidates.push({ x: cx, anchor: 'middle' });
      }
    }
    candidates.push({ x: hi + 8, anchor: 'start' });
    candidates.push({ x: lo + 8, anchor: 'start' });
    const rectOf = (c: { x: number; anchor: 'start' | 'middle' }): Rect => ({
      x: (c.anchor === 'middle' ? c.x - textW / 2 : c.x) - 3,
      y: corridorY - 7,
      w: textW + 6,
      h: 14,
    });
    const free = candidates.find((c) => {
      const r = rectOf(c);
      return r.x + r.w <= width - 4 && !placedLabels.some((p) => overlaps(p, r));
    });
    const chosen = free ?? candidates[0] ?? { x: lo, anchor: 'start' as const };
    if (free) placedLabels.push(rectOf(free));

    deps.push({
      key: g.key,
      d,
      stub: `M ${x2 - 15} ${y2} H ${x2 - 7}`,
      label,
      labelX: chosen.x,
      labelY: corridorY,
      labelW: textW,
      labelAnchor: chosen.anchor,
      labelAlways: free !== undefined,
      title,
      upstreamIds: [...g.upstreamIds],
      downstreamIds: [...g.downstreamIds],
    });
  }

  return {
    width,
    height,
    stationW: ST_W,
    stationH: ST_H,
    narrow,
    squeeze,
    naturalHeight,
    minHeight,
    colGap: COL_GAP,
    lanes,
    arrows,
    arcs,
    deps,
  };
}

/** Top-left corner of slot `index` in a tray whose rows are centred. */
export function traySlot(
  box: { x: number; y: number; w: number; perRow: number },
  index: number,
  count: number,
): { x: number; y: number } {
  const row = Math.floor(index / box.perRow);
  const col = index % box.perRow;
  const inRow = Math.min(box.perRow, count - row * box.perRow);
  const rowW = inRow * TOKEN + (inRow - 1) * (TOKEN_PITCH - TOKEN);
  // Whole pixels: a token on a half pixel is blurred, and its 24 px target overlaps its neighbour's.
  return { x: Math.round(box.x + (box.w - rowW) / 2) + col * TOKEN_PITCH, y: box.y + row * TOKEN_PITCH };
}
