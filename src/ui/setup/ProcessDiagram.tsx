import { useContext, useEffect, useRef, useState } from 'react';
import type { ProcessFlow, Stage, StageKind } from '../../engine/types';
import type { ValidationIssue } from '../../model';
import { ImpactContext, ImpactGlyph, STALE_IMPACT_TEXT, ScrollArea, highImpactText, summariseImpact } from '../components';
import { hasErrorUnder } from './shared';

/** Width of one station and of the gap between two stations (which holds the arrow and the insert button). */
const SLOT = 116;
const GAP = 40;
/** Narrowest a station and a gap may get before the drawing scrolls instead. */
const MIN_SLOT = 80;
const MIN_GAP = 28;

/**
 * Station and gap widths for `n` stages in `available` pixels: the comfortable
 * sizes when they fit, tighter ones (gaps first, then stations) when they do
 * not, and the tightest ones with a scrolling drawing when even those do not.
 */
export function diagramSizes(n: number, available: number): { slot: number; gap: number; width: number } {
  const width = (slot: number, gap: number) => n * slot + (n + 1) * gap;
  if (n <= 0 || !(available > 0) || width(SLOT, GAP) <= available) return { slot: SLOT, gap: GAP, width: width(SLOT, GAP) };
  const gap = Math.max(MIN_GAP, Math.min(GAP, Math.floor((available - n * SLOT) / (n + 1))));
  const slot = Math.max(MIN_SLOT, Math.min(SLOT, Math.floor((available - (n + 1) * gap) / n)));
  return { slot, gap, width: width(slot, gap) };
}
/** Height each nested rework loop adds above the stations. */
const ARC_STEP = 14;
const ARC_BASE = 18;

const KIND_LABEL: Record<StageKind, string> = {
  work: 'work',
  review: 'review',
  test: 'test',
  gate: 'gate',
  wait: 'wait',
};

export interface ReworkArc {
  from: number;
  to: number;
  /** 1 = innermost; wider loops are drawn higher. */
  level: number;
}

/**
 * The rework loops that can be drawn: those that point at an earlier stage.
 * Shorter loops get lower levels so that loops nest instead of crossing.
 */
export function reworkArcs(stages: readonly Stage[]): ReworkArc[] {
  const arcs: ReworkArc[] = [];
  stages.forEach((stage, from) => {
    if (stage.reworkTo === undefined) return;
    const to = stages.findIndex((s) => s.id === stage.reworkTo);
    if (to >= 0 && to < from) arcs.push({ from, to, level: 1 });
  });
  const bySpan = [...arcs].sort((a, b) => a.from - a.to - (b.from - b.to) || a.from - b.from);
  const placed: ReworkArc[] = [];
  for (const arc of bySpan) {
    const overlapping = placed.filter((o) => o.to < arc.from && arc.to < o.from);
    arc.level = 1 + Math.max(0, ...overlapping.map((o) => o.level));
    placed.push(arc);
  }
  return arcs;
}

/**
 * Where a stage dragged from `from` lands when dropped on the gap before
 * position `gap` (gap n = after the last stage): its new 0-based index.
 */
export function dropIndex(from: number, gap: number): number {
  return gap > from ? gap - 1 : gap;
}

export interface ProcessDiagramProps {
  proc: ProcessFlow;
  issues: readonly ValidationIssue[];
  selectedId: string | null;
  onSelect: (stageId: string) => void;
  /** Add a stage at this index (stages.length = at the end). */
  onInsert: (index: number) => void;
  /** Move a stage to this index. */
  onMove: (stageId: string, toIndex: number) => void;
  /** Stage whose rework target is being chosen in the drawing, if any. */
  pickingFor: string | null;
  onPick: (targetId: string) => void;
}

/**
 * The process drawn as on the flow map: stations left to right, rework loops
 * arching back. Click a station to edit it, use + to insert a stage, drag a
 * station (or use Earlier / Later in its form) to reorder.
 */
export function ProcessDiagram(props: ProcessDiagramProps) {
  const { proc, issues, selectedId, onSelect, onInsert, onMove, pickingFor, onPick } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const [overGap, setOverGap] = useState<number | null>(null);
  const stages = proc.stages;
  const n = stages.length;
  const arcs = reworkArcs(stages);
  const levels = Math.max(0, ...arcs.map((a) => a.level));
  const arcHeight = levels > 0 ? ARC_BASE + levels * ARC_STEP : 8;
  // Keep the stage being edited in view when the drawing is wider than the card.
  const scroller = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // 8 px = the scroll box's own side padding.
    const measure = () => setAvailable(el.clientWidth - 8);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);
  const { slot, gap, width } = diagramSizes(n, available);
  const centre = (index: number) => gap + index * (slot + gap) + slot / 2;
  const dragFrom = dragId === null ? -1 : stages.findIndex((s) => s.id === dragId);
  const pickingIndex = pickingFor === null ? -1 : stages.findIndex((s) => s.id === pickingFor);
  const hw = proc.kind === 'hardware';
  const ranking = useContext(ImpactContext);

  useEffect(() => {
    scroller.current?.querySelector('.pd-selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, n]);

  const drop = (gap: number) => {
    setOverGap(null);
    const id = dragId;
    setDragId(null);
    if (id === null || dragFrom < 0) return;
    onMove(id, dropIndex(dragFrom, gap));
  };

  return (
    <ScrollArea label={`Drawing of ${proc.name}`} viewClassName="pd-scroll" viewRef={scroller}>
      <div className={`pd${hw ? ' pd-hw' : ''}`} style={{ width }} role="group" aria-label={`Stages of ${proc.name}, in order`}>
        <svg className="pd-arcs" width={width} height={arcHeight} aria-hidden="true">
          <defs>
            <marker id={`pd-head-${proc.id}`} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M1 0.5 L7 4 L1 7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </marker>
          </defs>
          {arcs.map((a) => {
            const y = arcHeight - a.level * ARC_STEP - 4;
            // Leave from left of centre and arrive right of centre, so a loop out of and a loop into one station stay apart.
            const x1 = centre(a.from) - 10;
            const x2 = centre(a.to) + 10;
            const r = 6;
            const d = `M${x1} ${arcHeight} V${y + r} Q${x1} ${y} ${x1 - r} ${y} H${x2 + r} Q${x2} ${y} ${x2} ${y + r} V${arcHeight - 2}`;
            const active = stages[a.from]?.id === selectedId;
            return (
              <path
                key={`${a.from}-${a.to}`}
                d={d}
                className={`pd-arc${active ? ' pd-arc-active' : ''}`}
                markerEnd={`url(#pd-head-${proc.id})`}
              />
            );
          })}
        </svg>
        <div className="pd-row">
          {stages.map((stage, index) => {
            const invalid = hasErrorUnder(issues, `processes.${proc.id}.stages.${stage.id}`);
            const pickable = pickingIndex >= 0 && index < pickingIndex;
            const dimmed = pickingIndex >= 0 && !pickable && index !== pickingIndex;
            const target = stage.reworkTo !== undefined ? stages.find((s) => s.id === stage.reworkTo) : undefined;
            const detail = [
              KIND_LABEL[stage.kind],
              stage.skill,
              stage.wipLimit !== undefined ? `limit ${stage.wipLimit}` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const impact = summariseImpact(ranking, { under: `processes.${proc.id}.stages.${stage.id}` });
            const impactWords =
              impact.high > 0 ? `, ${highImpactText(impact.high)}${impact.stale ? ` (${STALE_IMPACT_TEXT})` : ''}` : '';
            return (
              <div className="pd-cell" key={stage.id}>
                <InsertGap
                  width={gap}
                  index={index}
                  label={`Insert a stage before ${stage.name}`}
                  active={dragId !== null && overGap === index}
                  dragging={dragId !== null}
                  hidden={pickingIndex >= 0}
                  first={index === 0}
                  onInsert={onInsert}
                  onOver={setOverGap}
                  onDrop={drop}
                />
                <button
                  type="button"
                  className={`pd-station${stage.id === selectedId ? ' pd-selected' : ''}${invalid ? ' pd-invalid' : ''}${pickable ? ' pd-pickable' : ''}${dimmed ? ' pd-dimmed' : ''}${dragId === stage.id ? ' pd-dragging' : ''}`}
                  style={{ width: slot }}
                  draggable={pickingIndex < 0}
                  aria-pressed={pickingIndex >= 0 ? undefined : stage.id === selectedId}
                  disabled={dimmed}
                  aria-label={
                    pickable
                      ? `Send rework back to stage ${index + 1}, ${stage.name}`
                      : `Stage ${index + 1}: ${stage.name}, ${detail}${target ? `, rework from ${target.name}` : ''}${invalid ? ', has errors' : ''}${impactWords}`
                  }
                  title={pickable ? `Send rework back to ${stage.name}` : 'Click to edit. Drag to reorder.'}
                  onClick={() => (pickable ? onPick(stage.id) : onSelect(stage.id))}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', stage.id);
                    e.dataTransfer.effectAllowed = 'move';
                    setDragId(stage.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverGap(null);
                  }}
                  onDragOver={(e) => {
                    if (dragId === null || dragId === stage.id) return;
                    e.preventDefault();
                    // Dropping on a station takes its place.
                    const gap = index > dragFrom ? index + 1 : index;
                    if (overGap !== gap) setOverGap(gap);
                  }}
                  onDrop={(e) => {
                    if (dragId === null || dragId === stage.id) return;
                    e.preventDefault();
                    drop(index > dragFrom ? index + 1 : index);
                  }}
                >
                  <span className={`pd-shape pd-shape-${stage.kind}`} aria-hidden="true">
                    {stage.kind === 'wait' ? '⧖' : stage.kind === 'gate' ? '◆' : index + 1}
                  </span>
                  <span className="pd-name">
                    {stage.name}
                    {invalid ? <span className="pd-flag"> (!)</span> : null}
                    {impact.high > 0 ? ' ' : null}
                    <ImpactGlyph summary={impact} className="pd-impact" />
                  </span>
                  <span className="pd-detail">{detail}</span>
                </button>
              </div>
            );
          })}
          <div className="pd-cell">
            <InsertGap
              width={gap}
              index={n}
              label="Add a stage at the end"
              active={dragId !== null && overGap === n}
              dragging={dragId !== null}
              hidden={pickingIndex >= 0}
              first={n === 0}
              last
              onInsert={onInsert}
              onOver={setOverGap}
              onDrop={drop}
            />
          </div>
        </div>
      </div>
    </ScrollArea>
  );
}

function InsertGap({
  index,
  label,
  active,
  dragging,
  hidden,
  first,
  last,
  onInsert,
  onOver,
  onDrop,
  width,
}: {
  /** Width of the gap in pixels. */
  width: number;
  index: number;
  label: string;
  active: boolean;
  dragging: boolean;
  hidden: boolean;
  first: boolean;
  last?: boolean;
  onInsert: (index: number) => void;
  onOver: (gap: number | null) => void;
  onDrop: (gap: number) => void;
}) {
  return (
    <div
      className={`pd-gap${active ? ' pd-gap-over' : ''}${first ? ' pd-gap-first' : ''}${last ? ' pd-gap-last' : ''}`}
      style={{ width }}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!active) onOver(index);
      }}
      onDrop={(e) => {
        if (!dragging) return;
        e.preventDefault();
        onDrop(index);
      }}
    >
      <button
        type="button"
        className="pd-insert"
        aria-label={label}
        title={label}
        style={hidden ? { visibility: 'hidden' } : undefined}
        onClick={() => onInsert(index)}
      >
        +
      </button>
    </div>
  );
}
