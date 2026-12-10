import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import type { Deliverable, ItemSnapshot, RunResult, Scenario, Snapshot } from '../../engine';
import { ST_H, ST_W, TOKEN, traySlot } from './layout';
import type { LaneLayout, MapLayout, StationBox } from './layout';
import { STAGE_KIND_LABEL, formatDays, reworkCountsByStage, stateLabel, weekOf } from './runData';
import type { Overlay } from './runStore';

interface FlowMapProps {
  scenario: Scenario;
  run: RunResult;
  layout: MapLayout;
  snapshot: Snapshot;
  overlay: Overlay;
  bottleneck: string | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

interface StageCounts {
  active: number;
  queued: number;
  blocked: number;
  handoff: number;
  waiting: number;
  people: string[];
}

interface TokenPlace {
  item: Deliverable;
  snap: ItemSnapshot;
  x: number;
  y: number;
  hidden: boolean;
  label: string;
}

interface OverflowMark {
  key: string;
  x: number;
  y: number;
  count: number;
  where: string;
}

const STATE_ORDER: Record<ItemSnapshot['state'], number> = {
  active: 0,
  waiting: 1,
  handoff: 2,
  queued: 3,
  blocked: 4,
  'not-started': 5,
  done: 6,
};

function emptyCounts(): StageCounts {
  return { active: 0, queued: 0, blocked: 0, handoff: 0, waiting: 0, people: [] };
}

function notActive(c: StageCounts): number {
  return c.queued + c.blocked + c.handoff;
}

function countsText(c: StageCounts): string {
  const parts: string[] = [];
  if (c.active > 0) parts.push(`${c.active} active`);
  if (c.blocked > 0) parts.push(`${c.blocked} blocked`);
  const waiting = c.queued + c.handoff + c.waiting;
  if (waiting > 0) parts.push(`${waiting} waiting`);
  return parts.length > 0 ? parts.join(' · ') : 'empty';
}

function countsLong(c: StageCounts): string {
  const parts: string[] = [];
  if (c.active > 0) parts.push(`${c.active} being worked on`);
  if (c.waiting > 0) parts.push(`${c.waiting} waiting on lead time or approval`);
  if (c.handoff > 0) parts.push(`${c.handoff} in hand-off`);
  if (c.queued > 0) parts.push(`${c.queued} in the queue`);
  if (c.blocked > 0) parts.push(`${c.blocked} blocked by a dependency`);
  return parts.length > 0 ? parts.join(', ') : 'empty';
}

/** Where every token sits at the playhead, plus the per-stage counts. */
function placeTokens(scenario: Scenario, layout: MapLayout, snapshot: Snapshot) {
  const counts = new Map<string, StageCounts>();
  const places = new Map<string, TokenPlace>();
  const overflow: OverflowMark[] = [];
  const personName = new Map(scenario.org.people.map((p) => [p.id, p.name]));

  for (const lane of layout.lanes) {
    const items = scenario.project.deliverables.filter((d) => d.processId === lane.process.id);
    const buckets = new Map<string, Deliverable[]>();
    for (const item of items) {
      const snap = snapshot.items[item.id];
      if (!snap) continue;
      const bucket = snap.state === 'not-started' ? '@ns' : snap.state === 'done' ? '@done' : (snap.stageId ?? '@ns');
      const list = buckets.get(bucket);
      if (list) list.push(item);
      else buckets.set(bucket, [item]);
    }

    const fill = (
      bucket: string,
      box: { x: number; y: number; w: number; perRow: number; rows: number },
      where: string,
      stageKind: StationBox['stage']['kind'] | undefined,
    ) => {
      const list = buckets.get(bucket) ?? [];
      const sorted = [...list].sort(
        (a, b) =>
          (STATE_ORDER[snapshot.items[a.id]?.state ?? 'done'] ?? 9) -
          (STATE_ORDER[snapshot.items[b.id]?.state ?? 'done'] ?? 9),
      );
      const capacity = box.perRow * box.rows;
      const over = sorted.length > capacity;
      const shown = over ? capacity - 1 : sorted.length;
      const slots = over ? capacity : sorted.length;
      sorted.forEach((item, i) => {
        const snap = snapshot.items[item.id];
        if (!snap) return;
        const slot = traySlot(box, Math.min(i, slots - 1), slots);
        const kind = item.kind === 'hardware' ? 'hardware' : 'digital';
        const state = stateLabel(snap.state, stageKind);
        const stagePart = snap.state === 'not-started' || snap.state === 'done' ? '' : `, ${where}`;
        const who = snap.state === 'active' && snap.personId ? ` by ${personName.get(snap.personId) ?? snap.personId}` : '';
        places.set(item.id, {
          item,
          snap,
          x: slot.x,
          y: slot.y,
          hidden: i >= shown,
          label: `${item.name}, ${kind}${stagePart}: ${state}${who}${snap.rework ? ', rework pass' : ''}`,
        });
      });
      if (over) {
        const slot = traySlot(box, capacity - 1, slots);
        overflow.push({ key: `${lane.process.id}/${bucket}`, x: slot.x, y: slot.y, count: sorted.length - shown, where });
      }
    };

    fill('@ns', lane.notStarted, 'Not started', undefined);
    fill('@done', lane.done, 'Done', undefined);
    for (const st of lane.stations) {
      const c = emptyCounts();
      for (const item of buckets.get(st.stage.id) ?? []) {
        const snap = snapshot.items[item.id];
        if (!snap) continue;
        if (snap.state === 'active') {
          c.active++;
          if (snap.personId) {
            const name = personName.get(snap.personId) ?? snap.personId;
            if (!c.people.includes(name)) c.people.push(name);
          }
        } else if (snap.state === 'queued') c.queued++;
        else if (snap.state === 'blocked') c.blocked++;
        else if (snap.state === 'handoff') c.handoff++;
        else if (snap.state === 'waiting') c.waiting++;
      }
      counts.set(st.key, c);
      fill(
        st.stage.id,
        { x: st.x, y: lane.trayY, w: ST_W, perRow: lane.trayPerRow, rows: lane.trayRows },
        st.stage.name,
        st.stage.kind,
      );
    }
  }
  return { counts, places, overflow };
}

function Flag({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
      <path d="M2.5 11V1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <path
        d="M2.5 2h7l-1.8 2.5L9.5 7h-7z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LaneHeader({ lane, scenario, run, snapshot }: { lane: LaneLayout; scenario: Scenario; run: RunResult; snapshot: Snapshot }) {
  const hardware = lane.process.kind === 'hardware';
  return (
    <div className="rv-lane-head" style={{ left: lane.x + 20, top: lane.headerY, width: lane.w - 40 }}>
      <span className={`rv-lane-label ${hardware ? 'rv-hw-text' : 'rv-sw-text'}`}>
        <span className="rv-lane-kind">{hardware ? 'Hardware' : 'Digital'}</span>
        <span className="rv-lane-name"> · {lane.process.name}</span>
      </span>
      <span className="rv-lane-flags">
        {lane.milestoneIds.map((id) => {
          const milestone = scenario.project.milestones.find((m) => m.id === id);
          if (!milestone) return null;
          const reached = snapshot.milestonesReached.includes(id);
          const day = run.milestoneDays[id];
          return (
            <span
              key={id}
              className={`rv-flag${reached ? ' rv-flag-reached' : ''}`}
              title={
                reached && day !== undefined
                  ? `${milestone.name}: reached on day ${formatDays(day)} (week ${weekOf(day)})`
                  : `${milestone.name}: not reached yet`
              }
            >
              <Flag filled={reached} />
              <span>{milestone.name}</span>
              <span className="mono rv-flag-when">
                {reached && day !== undefined ? `wk ${weekOf(day)}` : 'not yet'}
              </span>
            </span>
          );
        })}
      </span>
    </div>
  );
}

export function FlowMap({ scenario, run, layout, snapshot, overlay, bottleneck, selectedId, onSelect }: FlowMapProps) {
  const reworkCounts = useMemo(() => reworkCountsByStage(scenario, run), [scenario, run]);
  const { counts, places, overflow } = useMemo(
    () => placeTokens(scenario, layout, snapshot),
    [scenario, layout, snapshot],
  );
  const maxWait = useMemo(() => Math.max(0, ...Object.values(run.waitDaysByStage)), [run]);

  const anySelected = selectedId !== null && places.has(selectedId);

  return (
    <div
      className="rv-map"
      style={{ width: layout.width, height: layout.height }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onSelect(null);
      }}
    >
      {layout.lanes.map((lane) => (
        <div
          key={lane.process.id}
          className={`rv-lane ${lane.process.kind === 'hardware' ? 'rv-lane-hw' : 'rv-lane-sw'}`}
          style={{ left: lane.x, top: lane.y, width: lane.w, height: lane.h }}
          onClick={() => onSelect(null)}
        />
      ))}

      <svg className="rv-lines" width={layout.width} height={layout.height} aria-hidden="true">
        <defs>
          <marker id="rv-head" orient="auto" markerWidth="6" markerHeight="6" refX="1" refY="3" markerUnits="userSpaceOnUse">
            <path d="M0 0 L6 3 L0 6 Z" className="rv-head" />
          </marker>
          <marker id="rv-head-sel" orient="auto" markerWidth="7" markerHeight="7" refX="1" refY="3.5" markerUnits="userSpaceOnUse">
            <path d="M0 0 L7 3.5 L0 7 Z" className="rv-head-sel" />
          </marker>
        </defs>
        {layout.arrows.map((a) => (
          <path key={a.key} d={a.d} className="rv-arrow" markerEnd="url(#rv-head)" />
        ))}
        {layout.arcs.map((arc) => {
          const n = reworkCounts[arc.key] ?? 0;
          return (
            <g key={arc.key} className={n > 0 ? 'rv-arc rv-arc-used' : 'rv-arc'}>
              <path d={arc.riser} />
              {arc.bus ? <path d={arc.bus} markerEnd="url(#rv-head)" /> : null}
              <text x={arc.labelX} y={arc.labelY} textAnchor={arc.labelAnchor} className="rv-line-label">
                rework ×{n}
              </text>
            </g>
          );
        })}
        {layout.deps.map((dep) => {
          const highlighted =
            selectedId !== null && (dep.upstreamIds.includes(selectedId) || dep.downstreamIds.includes(selectedId));
          const cls = highlighted ? 'rv-dep rv-dep-on' : anySelected ? 'rv-dep rv-dep-dim' : 'rv-dep';
          return (
            <g key={dep.key} className={cls}>
              <path d={dep.d} markerEnd={highlighted ? 'url(#rv-head-sel)' : 'url(#rv-head)'} />
            </g>
          );
        })}
        {/* Labels after all lines, so no line is drawn over a label. */}
        {layout.deps.map((dep) => {
          const highlighted =
            selectedId !== null && (dep.upstreamIds.includes(selectedId) || dep.downstreamIds.includes(selectedId));
          if (!dep.label || (!dep.labelAlways && !highlighted) || (anySelected && !highlighted)) return null;
          return (
            <g key={dep.key} className={highlighted ? 'rv-dep-label rv-dep-label-on' : 'rv-dep-label'}>
              <rect
                x={(dep.labelAnchor === 'middle' ? dep.labelX - dep.labelW / 2 : dep.labelX) - 3}
                y={dep.labelY - 7}
                width={dep.labelW + 6}
                height={14}
                rx={3}
              />
              <text x={dep.labelX} y={dep.labelY + 4} textAnchor={dep.labelAnchor} className="rv-line-label">
                {dep.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Text alternative for the lines, which are drawn in an aria-hidden SVG. */}
      <ul className="sr-only">
        {layout.arcs.map((arc) => (
          <li key={arc.key}>
            Rework from {arc.fromName} back to {arc.toName}: {reworkCounts[arc.key] ?? 0} times in this run
          </li>
        ))}
        {layout.deps.map((dep) => (
          <li key={dep.key}>{dep.title}</li>
        ))}
      </ul>

      {layout.lanes.map((lane) => (
        <div key={lane.process.id} role="group" aria-label={`${lane.process.name}, ${lane.process.kind} lane`}>
          <LaneHeader lane={lane} scenario={scenario} run={run} snapshot={snapshot} />
          <div className="rv-side-cap" style={{ left: lane.notStarted.x - 12, top: lane.stationY, width: lane.notStarted.w + 24 }}>
            Not started
          </div>
          <div className="rv-side-cap" style={{ left: lane.done.x - 12, top: lane.stationY, width: lane.done.w + 24 }}>
            Done{' '}
            <span className="mono">
              {scenario.project.deliverables.filter(
                (d) => d.processId === lane.process.id && snapshot.items[d.id]?.state === 'done',
              ).length}
              /{lane.itemCount}
            </span>
          </div>
          {lane.stations.map((st) => {
            const c = counts.get(st.key) ?? emptyCounts();
            const isBottleneck = st.key === bottleneck;
            const waited = run.waitDaysByStage[st.key] ?? 0;
            let sub: string;
            if (overlay === 'wait') sub = `waited ${formatDays(waited)} d`;
            else if (overlay === 'utilization') sub = c.people.length > 0 ? c.people.join(', ') : c.waiting > 0 ? 'nobody needed' : 'nobody';
            else sub = countsText(c);
            const kind = st.stage.kind;
            const style: CSSProperties = { left: st.x, top: st.y, width: ST_W, height: ST_H };
            return (
              <div key={st.key}>
                <div
                  className={`rv-station rv-station-${kind}${isBottleneck ? ' rv-station-bottleneck' : ''}`}
                  style={style}
                  role="group"
                  aria-label={`${st.stage.name}, ${STAGE_KIND_LABEL[kind].toLowerCase()} stage: ${countsLong(c)}. Waited ${formatDays(waited)} days in this run.`}
                  title={`${st.stage.name} (${STAGE_KIND_LABEL[kind].toLowerCase()}): ${countsLong(c)}. Total wait in this run: ${formatDays(waited)} d`}
                >
                  {kind !== 'work' ? <span className="rv-kind">{STAGE_KIND_LABEL[kind]}</span> : null}
                  <span className="rv-station-name">{st.stage.name}</span>
                  <span className="rv-station-sub mono">{sub}</span>
                  {overlay === 'wait' ? (
                    <span className="rv-waitbar" aria-hidden="true">
                      <span style={{ width: `${maxWait > 0 ? Math.max(waited > 0 ? 3 : 0, (waited / maxWait) * 100) : 0}%` }} />
                    </span>
                  ) : null}
                </div>
                {isBottleneck && lane.chipY !== null ? (
                  <div className="rv-chip" style={{ left: st.cx - 84, top: lane.chipY, width: 168 }}>
                    {notActive(c) > 0
                      ? `Bottleneck · ${notActive(c)} waiting`
                      : `Bottleneck · ${formatDays(waited)} d waited`}
                  </div>
                ) : null}
              </div>
            );
          })}
          {scenario.project.deliverables
            .filter((d) => d.processId === lane.process.id)
            .map((item) => {
              const place = places.get(item.id);
              if (!place) return null;
              const selected = item.id === selectedId;
              const cls = [
                'rv-token',
                item.kind === 'hardware' ? 'rv-token-hw' : 'rv-token-sw',
                `rv-token-${place.snap.state}`,
                place.snap.rework ? 'rv-token-rework' : '',
                selected ? 'rv-token-selected' : '',
                place.hidden ? 'rv-token-hidden' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cls}
                  style={{ transform: `translate(${place.x}px, ${place.y}px)`, width: TOKEN, height: TOKEN }}
                  aria-label={place.label}
                  aria-pressed={selected}
                  title={place.label}
                  tabIndex={place.hidden ? -1 : 0}
                  aria-hidden={place.hidden ? true : undefined}
                  data-item={item.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(selected ? null : item.id);
                  }}
                />
              );
            })}
        </div>
      ))}

      {overflow.map((o) => (
        <span
          key={o.key}
          className="rv-overflow mono"
          style={{ left: o.x - 3, top: o.y - 1 }}
          title={`${o.count} more in ${o.where}`}
        >
          +{o.count}
          <span className="sr-only"> more in {o.where}</span>
        </span>
      ))}
    </div>
  );
}
