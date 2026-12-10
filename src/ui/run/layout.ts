/**
 * Geometry of the flow map, computed from scenario data. Everything is in
 * pixels inside the map's own coordinate space; the map scrolls if it is
 * larger than its viewport.
 *
 * All lanes share one column grid, so the gaps between station columns are
 * clear vertical channels through every lane, and the gaps between lanes are
 * clear horizontal corridors. Dependency lines run only in channels and
 * corridors, so they never pass through a station card or a token tray.
 */
import type { ProcessFlow, Scenario, Stage } from '../../engine';
import { stageKey, usedProcesses } from './runData';

export const ST_W = 116;
export const ST_H = 56;
export const COL_GAP = 36;
export const PITCH = ST_W + COL_GAP;
export const SIDE_TRAY_W = 56;
export const LANE_PAD_X = 20;
export const CORRIDOR = 28;
export const TOKEN = 14;
export const TOKEN_PITCH = 20;
const HEADER_H = 18;
const LANE_PAD_TOP = 8;
const LANE_PAD_BOTTOM = 10;
const ARC_LEVEL_H = 18;
const TRAY_GAP = 8;
const CHIP_H = 22;
const CHIP_GAP = 6;
const SIDE_CAPTION_H = 18;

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
  /** y of the bottleneck chip, when this lane holds the bottleneck stage. */
  chipY: number | null;
  notStarted: TrayBox;
  done: TrayBox;
  stations: StationBox[];
  /** Milestones shown in this lane's header. */
  milestoneIds: string[];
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
  /** Short text drawn on the map, or null when there is no room for it. */
  label: string;
  labelX: number;
  labelY: number;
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
  lanes: LaneLayout[];
  arrows: FlowArrow[];
  arcs: ReworkArc[];
  deps: DepLine[];
}

function estimateTextWidth(text: string): number {
  return text.length * 6.3 + 4;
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

export function computeLayout(scenario: Scenario, bottleneck: string | null): MapLayout {
  const processes = usedProcesses(scenario);
  const maxCols = Math.max(1, ...processes.map((p) => p.stages.length));
  const col0X = LANE_PAD_X + SIDE_TRAY_W + COL_GAP;
  const doneX = col0X + maxCols * PITCH;
  const width = doneX + SIDE_TRAY_W + LANE_PAD_X;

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

  let y = CORRIDOR / 2;
  processes.forEach((process, index) => {
    const buses = reworkBuses(process);
    const levels = buses.length === 0 ? 0 : Math.max(...buses.map((b) => b.level)) + 1;
    const arcH = levels === 0 ? 6 : 28 + ARC_LEVEL_H * (levels - 1);
    const itemCount = itemCounts.get(process.id) ?? 0;
    const trayRows = Math.min(2, Math.max(1, Math.ceil(itemCount / trayPerRow)));
    const trayH = trayRows * TOKEN + (trayRows - 1) * (TOKEN_PITCH - TOKEN);

    const headerY = y + LANE_PAD_TOP;
    const stationY = headerY + HEADER_H + arcH;
    const trayY = stationY + ST_H + TRAY_GAP;
    const hasBottleneck = process.stages.some((s) => stageKey(process.id, s.id) === bottleneck);
    const chipY = hasBottleneck ? trayY + trayH + CHIP_GAP : null;
    const contentBottom = chipY !== null ? chipY + CHIP_H : trayY + trayH;
    const h = contentBottom + LANE_PAD_BOTTOM - y;

    const sideTop = stationY + SIDE_CAPTION_H;
    const sideRows = Math.max(1, Math.floor((y + h - LANE_PAD_BOTTOM - sideTop + (TOKEN_PITCH - TOKEN)) / TOKEN_PITCH));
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
      const lineY = stationY - 12 - ARC_LEVEL_H * bus.level;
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
          labelY: lineY - 5,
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
    up: StationBox;
    upLane: LaneLayout;
    down: StationBox;
    downLane: LaneLayout;
    upstreamIds: Set<string>;
    downstreamIds: Set<string>;
    upstreamFinished: boolean;
  }
  const deliverables = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
  const laneOfProcess = new Map(lanes.map((l) => [l.process.id, l]));
  const groups = new Map<string, DepGroup>();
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
      let group = groups.get(key);
      if (!group) {
        group = {
          up,
          upLane,
          down,
          downLane,
          upstreamIds: new Set(),
          downstreamIds: new Set(),
          upstreamFinished: !dep.upstreamStageId,
        };
        groups.set(key, group);
      }
      group.upstreamIds.add(upItem.id);
      group.downstreamIds.add(d.id);
    }
  }

  const deps: DepLine[] = [];
  const placedLabels: Rect[] = [];
  let k = 0;
  for (const [key, g] of groups) {
    const track = k++;
    const dx = ((track % 5) - 2) * 5;
    const dy = ((track % 3) - 1) * 6;
    const x1 = g.up.x + ST_W;
    const y1 = g.up.y + ST_H - 11;
    const x2 = g.down.x;
    const y2 = g.down.y + 11;
    const c1 = x1 + COL_GAP / 2 + dx;
    const c2 = x2 - COL_GAP / 2 + dx;

    const upNames = [...g.upstreamIds].map((id) => deliverables.get(id)?.name ?? id);
    const downNames = [...g.downstreamIds].map((id) => deliverables.get(id)?.name ?? id);
    const firstUp = upNames[0] ?? '';
    const label = upNames.length === 1 ? `needs ${firstUp}` : `needs ${upNames.length} items`;
    const title =
      `${downNames.join(', ')}: ${g.down.stage.name} cannot start until ${upNames.join(', ')} ` +
      (g.upstreamFinished
        ? upNames.length === 1 ? 'is finished' : 'are finished'
        : `${upNames.length === 1 ? 'has' : 'have'} completed ${g.up.stage.name}`);

    let d: string;
    let corridorY: number;
    let adjacent = false;
    if (g.upLane.index === g.downLane.index && g.down.col === g.up.col + 1) {
      // Next station in the same lane: a short direct link under the flow arrow.
      adjacent = true;
      corridorY = y1;
      d = `M ${x1 + 2} ${y1} H ${x2 - 6}`;
    } else {
      corridorY =
        g.upLane.index < g.downLane.index
          ? g.downLane.y - CORRIDOR / 2 + dy
          : g.downLane.y + g.downLane.h + CORRIDOR / 2 + dy;
      d = `M ${x1 + 2} ${y1} H ${c1} V ${corridorY} H ${c2} V ${y2} H ${x2 - 6}`;
    }

    // Label: in the corridor, on the horizontal run when it is long enough,
    // otherwise beside the vertical line.
    const textW = estimateTextWidth(label);
    let labelX = 0;
    let labelY = corridorY - 5;
    let labelAnchor: 'start' | 'middle' = 'middle';
    let labelAlways = false;
    if (!adjacent) {
      const lo = Math.min(c1, c2);
      const hi = Math.max(c1, c2);
      const candidates: { x: number; anchor: 'start' | 'middle' }[] = [];
      if (hi - lo >= textW + 16) {
        for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
          const cx = lo + (hi - lo) * f;
          if (cx - textW / 2 >= lo + 6 && cx + textW / 2 <= hi - 6) candidates.push({ x: cx, anchor: 'middle' });
        }
      }
      candidates.push({ x: Math.max(c1, c2) + 7, anchor: 'start' });
      candidates.push({ x: Math.min(c1, c2) + 7, anchor: 'start' });
      const rectOf = (c: { x: number; anchor: 'start' | 'middle' }): Rect => ({
        x: c.anchor === 'middle' ? c.x - textW / 2 : c.x,
        y: labelY - 11,
        w: textW,
        h: 14,
      });
      const free = candidates.find((c) => {
        const r = rectOf(c);
        return r.x + r.w <= width - 4 && !placedLabels.some((p) => overlaps(p, r));
      });
      const chosen = free ?? candidates[0];
      if (chosen) {
        labelX = chosen.x;
        labelAnchor = chosen.anchor;
        if (free) {
          labelAlways = true;
          placedLabels.push(rectOf(free));
        }
      }
    } else {
      labelX = (x1 + x2) / 2;
      labelY = y1 + 14;
    }

    deps.push({
      key,
      d,
      label: adjacent ? '' : label,
      labelX,
      labelY,
      labelAnchor,
      labelAlways,
      title,
      upstreamIds: [...g.upstreamIds],
      downstreamIds: [...g.downstreamIds],
    });
  }

  return { width, height, lanes, arrows, arcs, deps };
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
  return { x: box.x + (box.w - rowW) / 2 + col * TOKEN_PITCH, y: box.y + row * TOKEN_PITCH };
}
