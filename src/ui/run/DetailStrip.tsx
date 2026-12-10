import { Tag } from '../components';
import type { RunResult, Scenario, Snapshot } from '../../engine';
import {
  STAGE_KIND_LABEL,
  dependencyStatus,
  findStage,
  formatDays,
  handoffPerson,
  planFor,
  reworkEvents,
  segmentAt,
  stageVisits,
  stateLabel,
  weekOf,
} from './runData';

interface DetailStripProps {
  scenario: Scenario;
  run: RunResult;
  snapshot: Snapshot;
  itemId: string;
  /** Also list every stage visit of the item as text (the timeline's bars, readable without hovering). */
  showStages: boolean;
  onSelect: (id: string | null) => void;
}

/** Facts about the selected deliverable at the playhead. */
export function DetailStrip({ scenario, run, snapshot, itemId, showStages, onSelect }: DetailStripProps) {
  const item = scenario.project.deliverables.find((d) => d.id === itemId);
  const snap = snapshot.items[itemId];
  if (!item || !snap) return null;
  const t = snapshot.t;
  const process = scenario.processes.find((p) => p.id === item.processId);
  const stage = findStage(process, snap.stageId);
  const segment = segmentAt(run, itemId, t);
  // During a hand-off the item is already reserved for the person it is on its way to.
  const personId = snap.state === 'handoff' ? handoffPerson(run, itemId, t) : snap.personId;
  const person = personId ? scenario.org.people.find((p) => p.id === personId) : undefined;
  const plan = planFor(scenario).get(itemId);
  const visits = showStages ? stageVisits(scenario, run, itemId) : [];
  const sentBack = reworkEvents(scenario, run).filter((ev) => ev.itemId === itemId && ev.day <= t).length;
  const deps = dependencyStatus(scenario, run, item, t);
  const finishDay = run.itemFinishDays[itemId];

  let where: string;
  if (snap.state === 'done') {
    where = finishDay !== undefined ? `Done on day ${formatDays(finishDay)} (week ${weekOf(finishDay)})` : 'Done';
  } else if (snap.state === 'not-started') {
    where = 'Not started';
  } else {
    where = `${stage?.name ?? snap.stageId ?? ''}${stage ? ` (${STAGE_KIND_LABEL[stage.kind].toLowerCase()})` : ''}: ${stateLabel(snap.state, stage?.kind)}`;
  }

  let who = 'nobody';
  if (snap.state === 'active') who = person?.name ?? snap.personId ?? 'nobody';
  else if (snap.state === 'handoff') who = person ? `on its way to ${person.name}, who is held for it` : 'in hand-off';
  else if (snap.state === 'waiting') who = stage?.kind === 'gate' ? 'approvers' : 'nobody (lead time)';

  return (
    <section className="rv-detail" aria-label={`Selected item: ${item.name}`} aria-live="off">
      <div className="rv-detail-title">
        <span aria-hidden="true" className={`rv-tok rv-token-${item.kind === 'hardware' ? 'hw' : 'sw'} rv-token-${snap.state}${snap.rework ? ' rv-token-rework' : ''}`} />
        <strong>{item.name}</strong>
        <Tag tone={item.kind === 'hardware' ? 'hw' : 'sw'}>
          {item.type ? `${item.type} · ` : ''}
          {item.kind}
        </Tag>
      </div>
      <dl className="rv-detail-facts">
        <div>
          <dt>Now</dt>
          <dd>{where}</dd>
        </div>
        <div>
          <dt>Worked on by</dt>
          <dd>{who}</dd>
        </div>
        <div>
          <dt>Passes</dt>
          <dd className="mono">
            {snap.state === 'not-started' ? '–' : `pass ${segment?.pass ?? (sentBack > 0 ? sentBack + 1 : 1)}`} · sent back {sentBack}×
          </dd>
        </div>
        <div>
          <dt>Plan and actual</dt>
          <dd className="mono">
            {plan ? `plan wk ${weekOf(Math.max(0, plan.finish - 1e-6))}` : 'no plan'}
            {' · '}
            {finishDay !== undefined ? `this run wk ${weekOf(finishDay)}` : 'not finished in this run'}
            {plan && finishDay !== undefined && finishDay - plan.finish > 0.05 ? ` (+${formatDays(finishDay - plan.finish)} d)` : ''}
          </dd>
        </div>
        <div className="rv-detail-deps">
          <dt>Depends on</dt>
          <dd>
            {deps.length === 0 ? (
              'nothing'
            ) : (
              <ul>
                {deps.map((dep, i) => {
                  const blocking = !dep.met && snap.state === 'blocked' && dep.blockedStageId === snap.stageId;
                  return (
                    <li key={i} className={blocking ? 'rv-dep-blocking' : dep.met ? 'rv-dep-met' : ''}>
                      <button type="button" className="rv-linkbtn" onClick={() => onSelect(dep.upstreamId)} title="Select this item">
                        {dep.upstream?.name ?? dep.upstreamId}
                      </button>
                      {dep.upstreamStageName ? ` past ${dep.upstreamStageName}` : ' finished'}
                      {`, before ${dep.blockedStageName}: `}
                      {blocking ? <b>blocking now</b> : dep.met ? 'met' : 'not yet met'}
                      {dep.metDay !== undefined ? <span className="mono"> (wk {weekOf(dep.metDay)})</span> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </dd>
        </div>
        {showStages ? (
          <div className="rv-detail-stages">
            <dt>Stages in this run</dt>
            <dd>
              {visits.length === 0 ? (
                'none'
              ) : (
                <ol>
                  {visits.map((v, i) => (
                    <li key={i} className={v.from <= t && t < v.to ? 'rv-visit-now' : ''}>
                      <b>{v.name}</b>
                      {v.pass > 1 ? ` (rework pass ${v.pass})` : ''}
                      <span className="mono">
                        {' '}
                        day {formatDays(v.from)}–{formatDays(v.to)}
                      </span>
                      {v.waited > 0.05 ? `, waited ${formatDays(v.waited)} d` : ''}
                      {v.people.length > 0 ? `, ${v.people.join(', ')}` : ''}
                    </li>
                  ))}
                </ol>
              )}
            </dd>
          </div>
        ) : null}
      </dl>
      <button type="button" className="btn btn-small" onClick={() => onSelect(null)} aria-label="Close item details">
        Close
      </button>
    </section>
  );
}
