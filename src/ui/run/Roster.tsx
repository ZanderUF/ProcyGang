import type { RefObject } from 'react';
import type { Person, RunResult, Scenario, Snapshot } from '../../engine';
import { findStage, personStatuses } from './runData';
import type { PersonStatus } from './runData';

interface RosterProps {
  scenario: Scenario;
  run: RunResult;
  snapshot: Snapshot;
  open: boolean;
  onToggle: (open: boolean) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Set to the list of cards while the roster is open, so the run view can measure what they cover. */
  cardsRef?: RefObject<HTMLUListElement | null>;
}

type Mode = 'working' | 'reserved' | 'free';

function modeOf(status: PersonStatus): Mode {
  if (status.working.length > 0) return 'working';
  if (status.reserved.length > 0) return 'reserved';
  return 'free';
}

const MODE_WORD: Record<Mode, string> = {
  working: 'working',
  reserved: 'waiting for a hand-off',
  free: 'no work available',
};

/** Why a person holds an item nobody is working on yet. */
function reservedReason(person: Person): string {
  return person.shared ? 'hand-off or shared-specialist wait' : 'hand-off';
}

function freeText(status: PersonStatus, person: Person): string {
  // Ready work can sit in front of a free person only when a stage limit holds it back.
  return status.queuedForSkill > 0
    ? `free · ${status.queuedForSkill} queued for ${person.skill} behind a stage limit`
    : 'no work available';
}

function pct(share: number): number {
  return Math.round(share * 100);
}

/**
 * The team beside the flow, in every overlay: what each person is doing at
 * the playhead and how loaded they have been from day 0 up to it. Collapsed
 * it is one line of names; open, a card per person. The cards float over the
 * top of the map (see .rv-roster-grid) rather than taking height from it.
 */
export function Roster({ scenario, run, snapshot, open, onToggle, selectedId, onSelect, cardsRef }: RosterProps) {
  const deliverables = new Map(scenario.project.deliverables.map((d) => [d.id, d]));
  const groups = new Map(scenario.org.groups.map((g) => [g.id, g.name]));
  const statuses = personStatuses(scenario, run, snapshot);
  const people = scenario.org.people;
  const count = (mode: Mode) => statuses.filter((s) => modeOf(s) === mode).length;
  const peak = Math.max(0, ...people.map((p) => run.peakLoad?.[p.id] ?? 0));

  const itemLine = (id: string, mode: 'working' | 'reserved', person: Person) => {
    const item = deliverables.get(id);
    const snap = snapshot.items[id];
    const process = scenario.processes.find((p) => p.id === item?.processId);
    const stage = findStage(process, snap?.stageId ?? null);
    const what = `${item?.name ?? id}${stage ? ` · ${stage.name}` : ''}`;
    const text = mode === 'reserved' ? `held for ${what} · ${reservedReason(person)}` : what;
    return (
      <button
        key={`${mode}-${id}`}
        type="button"
        className="rv-person-item"
        aria-pressed={selectedId === id}
        title={`${text}. Select this item`}
        onClick={() => onSelect(selectedId === id ? null : id)}
      >
        <span
          aria-hidden="true"
          className={`rv-tok rv-token-${item?.kind === 'hardware' ? 'hw' : 'sw'} rv-token-${mode === 'reserved' ? 'handoff' : 'active'}`}
        />
        <span className="rv-person-item-text">{text}</span>
      </button>
    );
  };

  return (
    <section className={`rv-roster${open ? ' rv-roster-open' : ''}`} aria-label="Team">
      <div className="rv-roster-head">
        <button
          type="button"
          className="rv-roster-toggle"
          aria-expanded={open}
          aria-controls="rv-roster-body"
          onClick={() => onToggle(!open)}
        >
          <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" className={open ? 'rv-caret rv-caret-open' : 'rv-caret'}>
            <path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="section-title">Team now</span>
        </button>
        {open ? (
          <span className="rv-roster-sum">
            {count('working')} working · {count('reserved')} waiting for a hand-off · {count('free')} with no work
          </span>
        ) : (
          <ul className="rv-roster-line" id="rv-roster-body" aria-label={`${count('working')} working, ${count('reserved')} waiting for a hand-off, ${count('free')} with no work`}>
            {people.map((person, i) => {
              const status = statuses[i];
              if (!status) return null;
              const mode = modeOf(status);
              const names = (ids: string[]) => ids.map((id) => deliverables.get(id)?.name ?? id).join(', ');
              const detail =
                mode === 'working'
                  ? `working on ${names(status.working)}`
                  : mode === 'reserved'
                    ? `held for ${names(status.reserved)}, ${reservedReason(person)}`
                    : freeText(status, person);
              return (
                <li key={person.id} className={`rv-who rv-who-${mode}`} title={`${person.name} (${person.skill}): ${detail}`}>
                  <span aria-hidden="true" className={`rv-who-dot rv-who-dot-${mode}`} />
                  <span>{person.name}</span>
                  <span className="sr-only">: {MODE_WORD[mode]}, {detail}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {open ? (
        <ul className="rv-roster-grid" id="rv-roster-body" ref={cardsRef}>
          {people.map((person, i) => {
            const status = statuses[i];
            if (!status) return null;
            const mode = modeOf(status);
            const whole = run.utilization[person.id] ?? 0;
            const load = run.peakLoad?.[person.id];
            const most = load !== undefined && load > 1 && load >= peak - 1e-9;
            const title =
              `Working ${pct(status.busySoFar)}% of the time so far, holding work ${pct(status.heldSoFar)}% ` +
              `(working, or reserved for an item in hand-off). Whole run: working ${pct(whole)}%` +
              (load !== undefined ? `, peak four-week load ${pct(load)}% (100% = fully busy with nothing waiting)` : '') +
              '.';
            return (
              <li key={person.id} className={`rv-person rv-person-${mode}`}>
                <div className="rv-person-head">
                  <span className="rv-person-name" title={`${person.name}, ${groups.get(person.groupId) ?? ''}`}>{person.name}</span>
                  <span className="rv-person-skill">
                    {most ? <span className="rv-person-flag">most loaded · </span> : null}
                    {person.skill}
                  </span>
                </div>
                <div className="rv-person-now">
                  {status.working.map((id) => itemLine(id, 'working', person))}
                  {status.reserved.map((id) => itemLine(id, 'reserved', person))}
                  {mode === 'free' ? <span className="rv-person-idle">{freeText(status, person)}</span> : null}
                </div>
                <div className="rv-util" title={title}>
                  <span className="rv-util-track" aria-hidden="true">
                    <span className="rv-util-held" style={{ width: `${pct(status.heldSoFar)}%` }} />
                    <span className="rv-util-busy" style={{ width: `${pct(status.busySoFar)}%` }} />
                  </span>
                  <span className="mono rv-util-text">
                    {pct(status.busySoFar)}% so far
                    {load !== undefined ? ` · peak ${pct(load)}%` : ''}
                  </span>
                  <span className="sr-only">{title}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
