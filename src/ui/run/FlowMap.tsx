import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Deliverable, ItemSnapshot, RunResult, Scenario, Snapshot, StageDays, StageKind } from '../../engine';
import { CHIP_H, TOKEN, fitFlags, flagWidth, traySlot } from './layout';
import type { LaneLayout, MapLayout, StationBox } from './layout';
import {
  STAGE_KIND_LABEL,
  blockedOn,
  emptyStageDays,
  formatDays,
  liveBottleneck,
  reworkAt,
  stageDaysAt,
  stateLabel,
  waitOf,
  weekOf,
} from './runData';
import { formatDeadline, formatDeadlineShort } from '../results/format';
import type { MilestoneForecast } from './runData';
import type { Overlay } from './runStore';

interface FlowMapProps {
  scenario: Scenario;
  run: RunResult;
  layout: MapLayout;
  snapshot: Snapshot;
  overlay: Overlay;
  /** Stage with the most queued days over the whole run (see bottleneckKey). */
  runBottleneck: string | null;
  /** Milestone id -> the batch figure and target to print next to its flag. */
  forecast: Record<string, MilestoneForecast>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export interface StageCounts {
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

/** Station caption in the Queues overlay. The words are the legend's. */
export function countsText(c: StageCounts, kind: StageKind): string {
  const parts: string[] = [];
  if (c.active > 0) parts.push(`${c.active} active`);
  if (c.waiting > 0) parts.push(`${c.waiting} ${kind === 'gate' ? 'in approval' : 'on lead time'}`);
  if (c.handoff > 0) parts.push(`${c.handoff} in hand-off`);
  if (c.queued > 0) parts.push(`${c.queued} in queue`);
  if (c.blocked > 0) parts.push(`${c.blocked} blocked`);
  return parts.length > 0 ? parts.join(' · ') : 'empty';
}

/**
 * The same counts as marks and numbers, in the order of `countsText`: each is
 * the token state from the legend, so the caption fits a station of any width.
 */
export function countsMarks(c: StageCounts, kind: StageKind): { state: ItemSnapshot['state']; count: number; words: string }[] {
  const marks: { state: ItemSnapshot['state']; count: number; words: string }[] = [];
  if (c.active > 0) marks.push({ state: 'active', count: c.active, words: `${c.active} being worked on` });
  if (c.waiting > 0) {
    marks.push({ state: 'waiting', count: c.waiting, words: `${c.waiting} ${kind === 'gate' ? 'in approval' : 'on lead time'}` });
  }
  if (c.handoff > 0) marks.push({ state: 'handoff', count: c.handoff, words: `${c.handoff} in hand-off` });
  if (c.queued > 0) marks.push({ state: 'queued', count: c.queued, words: `${c.queued} in the queue` });
  if (c.blocked > 0) marks.push({ state: 'blocked', count: c.blocked, words: `${c.blocked} blocked by a dependency` });
  return marks;
}

function countsLong(c: StageCounts, kind: StageKind): string {
  const parts: string[] = [];
  if (c.active > 0) parts.push(`${c.active} being worked on`);
  if (c.waiting > 0) parts.push(`${c.waiting} ${kind === 'gate' ? 'in approval' : 'on lead time'}`);
  if (c.handoff > 0) parts.push(`${c.handoff} in hand-off`);
  if (c.queued > 0) parts.push(`${c.queued} in the queue`);
  if (c.blocked > 0) parts.push(`${c.blocked} blocked by a dependency`);
  return parts.length > 0 ? parts.join(', ') : 'empty';
}

/** The figure the Wait time overlay shows for a stage: approval at gates, lead time at wait stages, waiting elsewhere. */
function waitFigure(days: StageDays | undefined, kind: StageKind): number {
  if (!days) return 0;
  return kind === 'gate' ? days.approval : kind === 'wait' ? days.leadTime : waitOf(days);
}

function waitWord(kind: StageKind): string {
  return kind === 'gate' ? 'approval' : kind === 'wait' ? 'lead time' : 'waited';
}

function breakdown(days: StageDays): string {
  return (
    `queued ${formatDays(days.queued)} d, blocked ${formatDays(days.blocked)} d, hand-off ${formatDays(days.handoff)} d` +
    (days.approval > 0 ? `, approval ${formatDays(days.approval)} d` : '') +
    (days.leadTime > 0 ? `, lead time ${formatDays(days.leadTime)} d` : '')
  );
}

/** Where every token sits at the playhead, plus the per-stage counts. */
function placeTokens(scenario: Scenario, layout: MapLayout, snapshot: Snapshot) {
  const ST_W = layout.stationW;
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

interface FlagInfo {
  id: string;
  name: string;
  reached: boolean;
  when: string;
  /** Batch figure and target, when there are any: "P80 wk 25 / target end of week 20". */
  outlook: string;
  title: string;
}

function LaneHeader({
  lane,
  scenario,
  run,
  snapshot,
  forecast,
}: {
  lane: LaneLayout;
  scenario: Scenario;
  run: RunResult;
  snapshot: Snapshot;
  forecast: Record<string, MilestoneForecast>;
}) {
  const hardware = lane.process.kind === 'hardware';
  const flags: FlagInfo[] = [];
  for (const id of lane.milestoneIds) {
    const milestone = scenario.project.milestones.find((m) => m.id === id);
    if (!milestone) continue;
    const reached = snapshot.milestonesReached.includes(id);
    const day = run.milestoneDays[id];
    const f = forecast[id];
    const parts: string[] = [];
    if (f?.day !== undefined) parts.push(Number.isFinite(f.day) ? `${f.label} wk ${weekOf(f.day)}` : `${f.label} never`);
    // Targets are deadlines: the same words as the scrubber and the results panel.
    if (f?.target !== undefined) parts.push(`target ${formatDeadlineShort(f.target)}`);
    const here =
      reached && day !== undefined
        ? `reached in this run on day ${formatDays(day)} (week ${weekOf(day)})`
        : day !== undefined
          ? 'not reached yet in this run'
          : 'not reached in this run';
    const batch =
      (f?.day !== undefined
        ? Number.isFinite(f.day)
          ? ` Batch ${f.label}: week ${weekOf(f.day)}.`
          : ` Batch ${f.label}: not reached.`
        : '') + (f?.target !== undefined ? ` Target: ${formatDeadline(f.target)}.` : '');
    flags.push({
      id,
      name: milestone.name,
      reached,
      when: reached && day !== undefined ? `wk ${weekOf(day)}` : 'not yet',
      outlook: parts.join(' / '),
      title: `${milestone.name}: ${here}.${batch}`,
    });
  }
  const text = (f: FlagInfo) => `${f.name} ${f.when}${f.outlook ? ` · ${f.outlook}` : ''}`;
  const shown = fitFlags(flags.map((f) => flagWidth(text(f))), lane.flagRoom);
  const hidden = flags.slice(shown);
  return (
    <div className="rv-lane-head" style={{ left: lane.x + 20, top: lane.headerY, width: lane.w - 40 }}>
      <span className={`rv-lane-label ${hardware ? 'rv-hw-text' : 'rv-sw-text'}`}>
        <span className="rv-lane-kind">{hardware ? 'Hardware' : 'Digital'}</span>
        <span className="rv-lane-name"> · {lane.process.name}</span>
      </span>
      <span className="rv-lane-flags">
        {flags.slice(0, shown).map((f) => (
          <span key={f.id} className={`rv-flag${f.reached ? ' rv-flag-reached' : ''}`} title={f.title}>
            <Flag filled={f.reached} />
            <span>{f.name}</span>
            <span className="mono rv-flag-when">
              {f.when}
              {f.outlook ? ` · ${f.outlook}` : ''}
            </span>
            <span className="sr-only">{f.title}</span>
          </span>
        ))}
        {hidden.length > 0 ? (
          <span className="rv-flag rv-flag-more" tabIndex={0} title={hidden.map((f) => f.title).join('\n')}>
            <span aria-hidden="true">+{hidden.length}</span>
            <span className="sr-only">
              {hidden.length} more {hidden.length === 1 ? 'milestone' : 'milestones'}: {hidden.map((f) => f.title).join(' ')}
            </span>
          </span>
        ) : null}
      </span>
    </div>
  );
}

export function FlowMap({ scenario, run, layout, snapshot, overlay, runBottleneck, forecast, selectedId, onSelect }: FlowMapProps) {
  const ST_W = layout.stationW;
  const stationH = layout.stationH;
  const t = snapshot.t;
  const { counts, places, overflow } = useMemo(
    () => placeTokens(scenario, layout, snapshot),
    [scenario, layout, snapshot],
  );
  // Everything below follows the playhead: figures are "so far", from day 0 to t.
  const daysSoFar = useMemo(() => stageDaysAt(scenario, run, t), [scenario, run, t]);
  const rework = useMemo(() => reworkAt(scenario, run, t), [scenario, run, t]);
  const bottleneck = useMemo(() => liveBottleneck(scenario, snapshot, daysSoFar), [scenario, snapshot, daysSoFar]);
  const blocked = useMemo(() => blockedOn(scenario, run, snapshot), [scenario, run, snapshot]);
  // The wait bars keep one scale for the whole run, so they grow as the playhead moves.
  const maxWait = useMemo(() => {
    let max = 0;
    for (const lane of layout.lanes) {
      for (const st of lane.stations) max = Math.max(max, waitFigure(run.stageDays?.[st.key], st.stage.kind));
    }
    return max;
  }, [layout, run]);

  // A dependency route is drawn in full only for the item that is selected,
  // or under the pointer or the keyboard focus; the others show a short stub.
  const [hoverId, setHoverId] = useState<string | null>(null);
  const focusId = selectedId !== null && places.has(selectedId) ? selectedId : hoverId !== null && places.has(hoverId) ? hoverId : null;
  const isOn = (dep: MapLayout['deps'][number]) =>
    focusId !== null && (dep.upstreamIds.includes(focusId) || dep.downstreamIds.includes(focusId));

  return (
    <div
      className={`rv-map${layout.narrow ? ' rv-map-narrow' : ''}${layout.squeeze > 0 ? ' rv-map-compact' : ''}`}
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
          const n = rework.sentBack[arc.key] ?? 0;
          const of = rework.completed[arc.key] ?? 0;
          return (
            <g key={arc.key} className={n > 0 ? 'rv-arc rv-arc-used' : 'rv-arc'}>
              <path d={arc.riser} />
              {arc.bus ? <path d={arc.bus} markerEnd="url(#rv-head)" /> : null}
              <text x={arc.labelX} y={arc.labelY} textAnchor={arc.labelAnchor} className="rv-line-label">
                {of > 0 ? `rework ${n} of ${of}` : 'rework'}
              </text>
            </g>
          );
        })}
        {layout.deps.map((dep) => {
          const on = isOn(dep);
          return (
            <g key={dep.key} className={on ? 'rv-dep rv-dep-on' : 'rv-dep'}>
              <path d={on ? dep.d : dep.stub} markerEnd={on ? 'url(#rv-head-sel)' : 'url(#rv-head)'} />
            </g>
          );
        })}
        {/* Labels after all lines, so no line is drawn over a label. */}
        {layout.deps.map((dep) => {
          if (!dep.label || !isOn(dep)) return null;
          return (
            <g key={dep.key} className="rv-dep-label rv-dep-label-on">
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
            Rework from {arc.fromName} back to {arc.toName}: {rework.sentBack[arc.key] ?? 0} of {rework.completed[arc.key] ?? 0}{' '}
            passes sent back so far
          </li>
        ))}
        {layout.deps.map((dep) => (
          <li key={dep.key}>{dep.title}</li>
        ))}
      </ul>

      {layout.lanes.map((lane) => (
        <div key={lane.process.id} role="group" aria-label={`${lane.process.name}, ${lane.process.kind} lane`}>
          <LaneHeader lane={lane} scenario={scenario} run={run} snapshot={snapshot} forecast={forecast} />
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
            const kind = st.stage.kind;
            const kindWord = STAGE_KIND_LABEL[kind].toLowerCase();
            const isBottleneck = bottleneck !== null && st.key === bottleneck.key;
            const blockedNames = blocked[st.key];
            const soFar = daysSoFar[st.key] ?? emptyStageDays();
            const whole = run.stageDays?.[st.key] ?? emptyStageDays();
            const figure = waitFigure(soFar, kind);
            const sentBack = rework.sentBack[st.key] ?? 0;
            const received = rework.received[st.key] ?? 0;
            let sub: string;
            // Squeezed lanes have one line for the caption: "so far" is dropped there (the tooltip has it).
            if (overlay === 'wait') sub = `${waitWord(kind)} ${formatDays(figure)} d${layout.squeeze > 0 ? '' : ' so far'}`;
            else if (overlay === 'utilization') sub = c.people.length > 0 ? c.people.join(', ') : c.waiting > 0 ? 'nobody needed' : 'nobody';
            else if (overlay === 'defects') {
              // The engine does not record which stage introduced each defect. What a run shows is
              // where defects are caught and which stage the work goes back to; the chance is the model's input.
              const parts: string[] = [];
              const chance = st.stage.defectProb;
              if (kind === 'work' && typeof chance === 'number' && chance > 0) parts.push(`defect chance ${Math.round(chance * 100)}%`);
              if (received > 0) parts.push(`${received} sent back here`);
              if (st.stage.reworkTo !== undefined || sentBack > 0) parts.push(`${sentBack} caught here`);
              sub = parts.length > 0 ? parts.join(' · ') : 'no defects arise or are caught';
            } else sub = countsText(c, kind);
            const detail =
              `${st.stage.name} (${kindWord}): ${countsLong(c, kind)}. ` +
              `So far: ${breakdown(soFar)}. Whole run: ${breakdown(whole)}.` +
              (st.key === runBottleneck ? ' Most queued days of any stage in this run.' : '') +
              (sentBack > 0 || received > 0
                ? ` Rework so far: sent work back ${sentBack} times, had work returned to it ${received} times.`
                : '');
            const marks = countsMarks(c, kind);
            const tokenKind = lane.process.kind === 'hardware' ? 'rv-token-hw' : 'rv-token-sw';
            const style: CSSProperties = { left: st.x, top: st.y, width: ST_W, height: stationH };
            const chipStyle: CSSProperties = { left: st.x - 8, top: lane.chipY, width: ST_W + 16, height: CHIP_H };
            return (
              <div key={st.key}>
                <div
                  className={`rv-station rv-station-${kind}${isBottleneck ? ' rv-station-bottleneck' : ''}${st.key === runBottleneck ? ' rv-station-runmax' : ''}`}
                  style={style}
                  role="group"
                  tabIndex={0}
                  aria-label={detail}
                  title={detail}
                >
                  {kind !== 'work' ? <span className="rv-kind">{STAGE_KIND_LABEL[kind]}</span> : null}
                  <span className="rv-station-name">{st.stage.name}</span>
                  {overlay === 'queues' && marks.length > 0 ? (
                    <span className="rv-counts mono" aria-hidden="true">
                      {marks.map((m) => (
                        <span key={m.state} className="rv-count" title={m.words}>
                          <span className={`rv-tok ${tokenKind} rv-token-${m.state}`} />
                          {m.count}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="rv-station-sub mono" title={sub}>
                      {sub}
                    </span>
                  )}
                  {/* On keyboard focus, where no tooltip appears: the caption in full. */}
                  <span className="rv-station-tip" aria-hidden="true">
                    {overlay === 'queues' ? countsLong(c, kind) : sub}
                  </span>
                  {overlay === 'wait' ? (
                    <span className="rv-waitbar" aria-hidden="true">
                      <span style={{ width: `${maxWait > 0 ? Math.min(100, Math.max(figure > 0 ? 3 : 0, (figure / maxWait) * 100)) : 0}%` }} />
                    </span>
                  ) : null}
                </div>
                {isBottleneck ? (
                  <div className="rv-chip" style={chipStyle} title="The longest queue for a person or a work-in-progress slot right now">
                    Bottleneck · {bottleneck.queued} in queue
                  </div>
                ) : blockedNames && blockedNames.length > 0 ? (
                  <div className="rv-chip rv-chip-blocked" style={chipStyle} title={`Blocked on ${blockedNames.join(', ')}: waiting for another item, not for a person`}>
                    Blocked on {blockedNames.join(', ')}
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
                  onMouseEnter={() => setHoverId(item.id)}
                  onMouseLeave={() => setHoverId((id) => (id === item.id ? null : id))}
                  onFocus={() => setHoverId(item.id)}
                  onBlur={() => setHoverId((id) => (id === item.id ? null : id))}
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
