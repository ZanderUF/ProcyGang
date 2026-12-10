import type { RunResult, Scenario, Snapshot } from '../../engine';
import { findStage } from './runData';

interface RosterProps {
  scenario: Scenario;
  run: RunResult;
  snapshot: Snapshot;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Team roster for the Utilization overlay: what each person is doing at the playhead, and their load over the run. */
export function Roster({ scenario, run, snapshot, selectedId, onSelect }: RosterProps) {
  const deliverables = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
  const groups = new Map(scenario.org.groups.map((g) => [g.id, g.name]));
  return (
    <section className="rv-roster" aria-label="Team utilization">
      <h2 className="section-title">Team · who is on what, and load over this run</h2>
      <ul className="rv-roster-grid">
        {scenario.org.people.map((person) => {
          const util = run.utilization[person.id] ?? 0;
          const pct = Math.round(util * 100);
          const over = util > 1;
          const high = util > 0.9;
          const itemIds = snapshot.people[person.id] ?? [];
          return (
            <li key={person.id} className={`rv-person${high ? ' rv-person-high' : ''}`}>
              <div className="rv-person-head">
                <span className="rv-person-name" title={`${person.name}, ${groups.get(person.groupId) ?? ''}`}>{person.name}</span>
                <span className="rv-person-skill">{person.skill}</span>
              </div>
              <div className="rv-person-now">
                {itemIds.length === 0 ? (
                  <span className="rv-person-idle">idle</span>
                ) : (
                  itemIds.map((id) => {
                    const item = deliverables.get(id);
                    const snap = snapshot.items[id];
                    const process = scenario.processes.find((p) => p.id === item?.processId);
                    const stage = findStage(process, snap?.stageId ?? null);
                    return (
                      <button
                        key={id}
                        type="button"
                        className="rv-person-item"
                        aria-pressed={selectedId === id}
                        title={`${item?.name ?? id}: ${stage?.name ?? ''}. Select this item`}
                        onClick={() => onSelect(selectedId === id ? null : id)}
                      >
                        <span aria-hidden="true" className={`rv-tok rv-token-${item?.kind === 'hardware' ? 'hw' : 'sw'} rv-token-active`} />
                        <span className="rv-person-item-text">
                          {item?.name ?? id}
                          {stage ? ` · ${stage.name}` : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <div className="rv-util" title={`Busy ${pct}% of this run`}>
                <span className="rv-util-track" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, pct)}%` }} />
                </span>
                <span className="mono rv-util-text">
                  {pct}%{over ? ' · overloaded' : high ? ' · high' : ''}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
