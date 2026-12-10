import { Tag } from '../components';
import type { RunResult, Scenario, Snapshot } from '../../engine';
import {
  STAGE_KIND_LABEL,
  dependencyStatus,
  findStage,
  formatDays,
  reworkEvents,
  segmentAt,
  stateLabel,
  weekOf,
} from './runData';

interface DetailStripProps {
  scenario: Scenario;
  run: RunResult;
  snapshot: Snapshot;
  itemId: string;
  onSelect: (id: string | null) => void;
}

/** Facts about the selected deliverable at the playhead. */
export function DetailStrip({ scenario, run, snapshot, itemId, onSelect }: DetailStripProps) {
  const item = scenario.project.deliverables.find((d) => d.id === itemId);
  const snap = snapshot.items[itemId];
  if (!item || !snap) return null;
  const t = snapshot.t;
  const process = scenario.processes.find((p) => p.id === item.processId);
  const stage = findStage(process, snap.stageId);
  const segment = segmentAt(run, itemId, t);
  const person = snap.personId ? scenario.org.people.find((p) => p.id === snap.personId) : undefined;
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
  else if (snap.state === 'handoff') who = person ? `on its way to ${person.name}` : 'in hand-off';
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
      </dl>
      <button type="button" className="btn btn-small" onClick={() => onSelect(null)} aria-label="Close item details">
        Close
      </button>
    </section>
  );
}
