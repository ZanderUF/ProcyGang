import { memo, useMemo, useRef } from 'react';
import type { MouseEvent } from 'react';
import type { Deliverable, RunResult, Scenario, Segment } from '../../engine';
import { staggerLabels, useWidth } from './hooks';
import { DAYS_PER_WEEK, formatDays, planFor, reworkEvents, runMarkers, segmentsByItem, stateLabel, usedProcesses, weekOf } from './runData';

interface TimelineProps {
  scenario: Scenario;
  run: RunResult;
  t: number;
  tEnd: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSeek: (t: number) => void;
}

interface RowsProps {
  scenario: Scenario;
  run: RunResult;
  tEnd: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSeekClick: (e: MouseEvent<HTMLElement>) => void;
}

function orderedItems(scenario: Scenario): Deliverable[] {
  const items: Deliverable[] = [];
  for (const process of usedProcesses(scenario)) {
    for (const d of scenario.project.deliverables) if (d.processId === process.id) items.push(d);
  }
  return items;
}

/** The bars. Memoized: they depend on the run, not on the playhead. */
const Rows = memo(function Rows({ scenario, run, tEnd, selectedId, onSelect, onSeekClick }: RowsProps) {
  const items = useMemo(() => orderedItems(scenario), [scenario]);
  const byItem = segmentsByItem(run);
  const rework = reworkEvents(scenario, run);
  const plans = planFor(scenario);
  const people = new Map(scenario.org.people.map((p) => [p.id, p.name]));
  const pct = (day: number) => `${(day / tEnd) * 100}%`;

  return (
    <>
      {items.map((item) => {
        const process = scenario.processes.find((p) => p.id === item.processId);
        const stages = new Map((process?.stages ?? []).map((s) => [s.id, s]));
        const segs = byItem.get(item.id) ?? [];
        const finish = run.itemFinishDays[item.id];
        const selected = item.id === selectedId;
        const kind = item.kind === 'hardware' ? 'hw' : 'sw';
        const plan = plans.get(item.id);
        const planText = plan
          ? `planned day ${formatDays(plan.start)} to ${formatDays(plan.finish)} (week ${weekOf(plan.start)} to ${weekOf(Math.max(plan.start, plan.finish - 1e-6))})`
          : '';
        const actualText = finish !== undefined ? `finished day ${formatDays(finish)} (week ${weekOf(finish)})` : 'not finished';
        const slip = plan && finish !== undefined ? finish - plan.finish : undefined;
        return (
          <div key={item.id} className={`rv-tl-row${selected ? ' rv-tl-row-selected' : ''}`} role="row" data-item={item.id}>
            <button
              type="button"
              className="rv-tl-name"
              aria-pressed={selected}
              title={`${item.name}: ${actualText}${planText ? `; ${planText}` : ''}. Select it to list its stages below`}
              onClick={() => onSelect(selected ? null : item.id)}
            >
              <span aria-hidden="true" className={`rv-tok rv-token-${kind} rv-token-active`} />
              <span className="rv-tl-name-text">{item.name}</span>
              <span className="sr-only">
                : {actualText}
                {planText ? `; ${planText}` : ''}
                {slip !== undefined ? `; ${slip > 0.05 ? `${formatDays(slip)} days later than planned` : 'on plan or earlier'}` : ''}
              </span>
            </button>
            <div className="rv-tl-track" onClick={onSeekClick}>
              {plan && plan.finish > plan.start ? (
                <span
                  className="rv-plan"
                  style={{ left: pct(Math.min(plan.start, tEnd)), width: pct(Math.max(0, Math.min(plan.finish, tEnd) - Math.min(plan.start, tEnd))) }}
                  title={`Plan for ${item.name}: ${planText}. Mean durations, no rework, no waiting for people.`}
                />
              ) : null}
              {segs.map((seg: Segment, i) => {
                const stage = stages.get(seg.stageId);
                const prev = segs[i - 1];
                const firstOfStage = !prev || prev.stageId !== seg.stageId || prev.pass !== seg.pass;
                const who = seg.personId ? `, ${people.get(seg.personId) ?? seg.personId}` : '';
                return (
                  <span
                    key={i}
                    className={`rv-seg rv-token-${kind} rv-token-${seg.state}${seg.pass > 1 ? ' rv-seg-rework' : ''}${firstOfStage ? ' rv-seg-first' : ''}`}
                    style={{ left: pct(seg.from), width: pct(seg.to - seg.from) }}
                    title={`${stage?.name ?? seg.stageId}: ${stateLabel(seg.state, stage?.kind)}${who}${seg.pass > 1 ? `, rework pass ${seg.pass}` : ''} · day ${formatDays(seg.from)} to ${formatDays(seg.to)}`}
                  />
                );
              })}
              {rework
                .filter((ev) => ev.itemId === item.id)
                .map((ev, i) => (
                  <span
                    key={`r${i}`}
                    className="rv-tl-rework"
                    style={{ left: pct(ev.day) }}
                    title={`Sent back from ${stages.get(ev.fromStageId)?.name ?? ev.fromStageId} to ${stages.get(ev.toStageId)?.name ?? ev.toStageId} on day ${formatDays(ev.day)}`}
                  />
                ))}
            </div>
          </div>
        );
      })}
    </>
  );
});

/** Gantt-style chart of the run: one row per deliverable, click anywhere on the chart to move the playhead. */
export function Timeline({ scenario, run, t, tEnd, selectedId, onSelect, onSeek }: TimelineProps) {
  const axisRef = useRef<HTMLDivElement | null>(null);
  const width = useWidth(axisRef);
  const markers = useMemo(() => runMarkers(scenario, run, tEnd), [scenario, run, tEnd]);
  const placed = useMemo(
    () => staggerLabels(markers, width, (m) => (m.at / tEnd) * width, (m) => m.text, 4, 'below'),
    [markers, width, tEnd],
  );
  const labelRows = placed.reduce((n, p) => Math.max(n, p.row + 1), 1);

  const totalWeeks = Math.round(tEnd / DAYS_PER_WEEK);
  const every = Math.max(1, Math.ceil(totalWeeks / Math.max(1, Math.floor(width / 44))));
  const ticks: number[] = [];
  for (let w = 0; w < totalWeeks; w += every) ticks.push(w);

  const seekClick = useMemo(
    () => (e: MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      onSeek(Math.min(tEnd, Math.max(0, ((e.clientX - rect.left) / rect.width) * tEnd)));
    },
    [onSeek, tEnd],
  );

  const headH = 18 + labelRows * 14 + 4;
  const pct = (day: number) => `${(Math.min(day, tEnd) / tEnd) * 100}%`;

  return (
    <section className="rv-tl" aria-label="Timeline of this run">
      <p className="rv-tl-hint">One row per deliverable: the thin outline is the plan (mean durations, no rework, no queueing), the bars are this run. Click
        the chart to move the playhead; select a deliverable to list its stages below.</p>
      <div className="rv-tl-grid" role="table" aria-label="Deliverables over time">
        <div className="rv-tl-row rv-tl-headrow" style={{ height: headH }}>
          <span className="rv-tl-name rv-tl-name-head">Deliverable</span>
          <div className="rv-tl-track rv-tl-axis" ref={axisRef} onClick={seekClick} style={{ height: headH }}>
            {ticks.map((w) => (
              <span key={w} className="rv-tl-tick mono" style={{ left: pct(w * DAYS_PER_WEEK) }}>
                wk {w + 1}
              </span>
            ))}
            {placed.map(({ item, left, x, row }) => (
              <span
                key={item.key}
                className={`rv-mark-label mono rv-mark-label-${item.tone}`}
                style={{ left: left + (left < x ? -4 : 4), top: 18 + row * 14 }}
              >
                {item.text}
              </span>
            ))}
          </div>
        </div>
        <Rows scenario={scenario} run={run} tEnd={tEnd} selectedId={selectedId} onSelect={onSelect} onSeekClick={seekClick} />
        {/* Vertical lines over the track column: week grid, markers, playhead. */}
        <div className="rv-tl-over" aria-hidden="true">
          {ticks.map((w) => (
            <span key={w} className="rv-tl-gridline" style={{ left: pct(w * DAYS_PER_WEEK), top: headH }} />
          ))}
          {placed.map(({ item, row }) => (
            <span key={item.key} className={`rv-tl-line rv-mark-${item.tone}`} style={{ left: pct(item.at), top: 18 + row * 14 }} />
          ))}
          <span className="rv-tl-playhead" style={{ left: pct(t) }} />
        </div>
      </div>
    </section>
  );
}
