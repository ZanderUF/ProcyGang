import { approvalLevels, effectiveCapacity, hasTwoLeads } from '../../engine/org';
import type { Scenario } from '../../engine/types';
import { MAX_VARIABILITY } from '../../model';
import { ChangedCount, Input, MoreSettings, Tag, formatNumber, isFilteredOut, tierPaths, useInputs } from '../components';
import { approvalChain, deleteBlocker, deleteGroup, removePerson } from './orgEdits';
import { approvalSummary, countNoun } from './orgStats';

type Update = (recipe: (s: Scenario) => Scenario, coalesceKey?: string) => void;

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function PersonPanel({
  scenario,
  personId,
  update,
  onRemoved,
}: {
  scenario: Scenario;
  personId: string;
  update: Update;
  onRemoved: () => void;
}) {
  const { org, effects } = scenario;
  const { catalog, onlyChanged } = useInputs();
  const person = org.people.find((p) => p.id === personId);
  if (!person) return null;
  const base = `org.people.${person.id}`;
  // The catalog decides which inputs are basic; the rest go under "More settings".
  const { basic, advanced } = tierPaths(catalog, base);
  const all = [...basic, ...advanced];
  const nothingShown = onlyChanged && all.every((p) => isFilteredOut(catalog.get(p), true));
  const two = hasTwoLeads(person);
  const capacity = effectiveCapacity(person, effects.switchingCost);
  const levels = approvalLevels(org, person);
  const chain = approvalChain(org, person);
  const approval = approvalSummary(scenario);
  const stages = [
    ...new Set(scenario.processes.flatMap((p) => p.stages.filter((s) => s.skill === person.skill).map((s) => s.name))),
  ];
  const primary = org.groups.find((g) => g.id === person.groupId);
  const second = org.groups.find((g) => g.id === person.secondLeadGroupId);

  return (
    <>
      <div className="side-block">
        <h2 className="section-title">Selected person</h2>
        <div className="side-name">{person.name}</div>
        <ChangedCount paths={all} />
        {nothingShown ? <div className="field-hint">Every setting of {person.name} is at its default.</div> : null}
        <div className="side-grid">
          <Input path={`${base}.skill`} required />
          <Input path={`${base}.groupId`} />
        </div>
        <Input path={`${base}.allocation`} width="100%" />
        <div className="side-row">
          <span>Effective capacity</span>
          <span>
            <b className="mono">{pct(capacity)}</b> of a full-time person
          </span>
        </div>
        {two ? (
          <div className="side-warn">
            Two leads ({primary?.name ?? 'unknown group'} and {second?.name ?? 'unknown group'}) costs{' '}
            {pct(effects.switchingCost)} of this person's capacity in switching: {pct(person.allocation)} allocation
            leaves {pct(capacity)}.
          </div>
        ) : (
          <div className="field-hint">One lead, so no switching cost: capacity equals allocation.</div>
        )}
        <MoreSettings paths={advanced} of={person.name}>
          <div className="side-grid">
            <Input path={`${base}.name`} required />
            <Input path={`${base}.secondLeadGroupId`} />
            <Input path={`${base}.level`} />
            <Input path={`${base}.costPerDay`} />
            <Input
              path={`${base}.variability`}
              hint={`Spread of task durations, about 0.1 to 0.4; at most ${MAX_VARIABILITY}`}
            />
            <Input path={`${base}.errorFactor`} />
          </div>
          <Input
            path={`${base}.shared`}
            width="100%"
            hint={`Each new assignment waits about ${formatNumber(effects.pooledWaitDays, 2)} d extra before it starts.`}
          />
          {onlyChanged ? null : (
            <div className="side-actions">
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={org.people.length <= 1}
                title={org.people.length <= 1 ? 'The last person cannot be removed' : `Remove ${person.name}`}
                onClick={() => {
                  update((s) => removePerson(s, person.id));
                  onRemoved();
                }}
              >
                <span>Remove {person.name}</span>
              </button>
            </div>
          )}
        </MoreSettings>
      </div>

      <div className="side-block">
        <h2 className="section-title">{person.skill || 'This person'} work</h2>
        {stages.length > 0 ? (
          <div className="side-tags">
            {stages.map((n) => (
              <Tag key={n}>{n}</Tag>
            ))}
          </div>
        ) : (
          <div className="field-hint">No stage in any process needs the skill “{person.skill}”.</div>
        )}
        {person.shared ? (
          <div className="field-hint">
            Shared specialist: each new assignment waits about {formatNumber(effects.pooledWaitDays, 2)} d before it
            starts.
          </div>
        ) : null}
        <div className="side-row">
          <span>Gates approved by</span>
          <span>{chain.join(' → ')}</span>
        </div>
        <div className="side-row">
          <span>Approval levels for {person.name}</span>
          <span>
            <b className="mono">{levels}</b>, about{' '}
            <b className="mono">{formatNumber(levels * effects.approvalDaysPerLevel, 1)}</b> d per gate
          </span>
        </div>
        <div className="side-row">
          <span>Approval levels, typical gate</span>
          <span>
            <b className="mono">{formatNumber(approval.typical, 1)}</b> {countNoun(approval.typical, 'level')}
          </span>
        </div>
        <div className="side-row">
          <span>Approval levels, highest for anyone</span>
          <span>
            <b className="mono">{approval.max}</b> {countNoun(approval.max, 'level')}
          </span>
        </div>
      </div>
    </>
  );
}

export function GroupPanel({
  scenario,
  groupId,
  update,
  onRemoved,
}: {
  scenario: Scenario;
  groupId: string;
  update: Update;
  onRemoved: () => void;
}) {
  const { org } = scenario;
  const { catalog } = useInputs();
  const group = org.groups.find((g) => g.id === groupId);
  if (!group) return null;
  const isRoot = group.parentId === null;
  const base = `org.groups.${group.id}`;
  // Every input of a group is advanced; its name stays in view because it says which group this is.
  const { advanced } = tierPaths(catalog, base, ['name']);
  const members = org.people.filter((p) => p.groupId === group.id);
  const seconds = org.people.filter((p) => p.secondLeadGroupId === group.id);
  const blocker = deleteBlocker(org, group.id);

  return (
    <div className="side-block">
      <h2 className="section-title">Selected group</h2>
      <div className="side-name">{group.name}</div>
      <ChangedCount paths={advanced} />
      <Input path={`${base}.name`} required always width="100%" />
      {isRoot ? (
        <div className="field-hint">
          This is the top of the organization. It has no parent and can always approve gates.
        </div>
      ) : null}
      <MoreSettings paths={advanced} of={group.name}>
        <div className="side-grid">
          <Input path={`${base}.leadTitle`} />
          <Input path={`${base}.parentId`} />
          <Input path={`${base}.kind`} hint={group.kind === 'project' ? 'Drawn as a row of the matrix' : undefined} />
        </div>
        <Input path={`${base}.canApproveGates`} width="100%" />
      </MoreSettings>
      <div className="side-row">
        <span>People</span>
        <span>{members.length === 0 ? 'Nobody' : members.map((p) => p.name).join(', ')}</span>
      </div>
      {seconds.length > 0 ? (
        <div className="side-row">
          <span>Second lead for</span>
          <span>{seconds.map((p) => p.name).join(', ')}</span>
        </div>
      ) : null}
      {isRoot ? null : (
        <div className="side-actions">
          <button
            type="button"
            className="btn btn-small btn-danger"
            disabled={blocker !== null}
            onClick={() => {
              update((s) => deleteGroup(s, group.id));
              onRemoved();
            }}
          >
            Delete group
          </button>
          {blocker ? <span className="field-hint">{blocker}</span> : null}
        </div>
      )}
    </div>
  );
}

/**
 * How strongly the structure matters: the organization effects of the input
 * catalog and the gate time variability, basic ones first.
 */
export function EffectsPanel() {
  const { catalog, onlyChanged } = useInputs();
  const effects = tierPaths(catalog, 'org.effects');
  const constants = tierPaths(catalog, 'constants');
  const basic = [...effects.basic, ...constants.basic];
  const advanced = [...effects.advanced, ...constants.advanced];
  const all = [...basic, ...advanced];
  const nothingShown = onlyChanged && all.every((p) => isFilteredOut(catalog.get(p), true));
  return (
    <div className="side-block side-effects">
      <h2 className="section-title">How strongly structure matters</h2>
      <ChangedCount paths={all} />
      {nothingShown ? <div className="field-hint">Every effect is at its default strength.</div> : null}
      {basic.map((p) => (
        <Input key={p} path={p} width="100%" />
      ))}
      <MoreSettings paths={advanced} of="the structure effects">
        {advanced.map((p) => (
          <Input key={p} path={p} width="100%" />
        ))}
      </MoreSettings>
    </div>
  );
}
