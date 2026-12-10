import { approvalLevels, effectiveCapacity, hasTwoLeads } from '../../engine/org';
import type { GroupKind, OrgEffects, Scenario } from '../../engine/types';
import { MAX_COST_PER_DAY, MAX_VARIABILITY } from '../../model';
import type { ValidationIssue } from '../../model';
import { CheckField, NumberField, SelectField, Slider, Tag, TextField, formatNumber } from '../components';
import { approvalChain, deleteBlocker, deleteGroup, movePerson, patchGroup, patchPerson, removePerson, setEffect, subtreeIds } from './orgEdits';
import { approvalSummary, countNoun } from './orgStats';

type Update = (recipe: (s: Scenario) => Scenario, coalesceKey?: string) => void;

function issueAt(issues: readonly ValidationIssue[], path: string): string | undefined {
  return issues.find((i) => i.path === path)?.message;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function PersonPanel({
  scenario,
  personId,
  issues,
  update,
  onRemoved,
}: {
  scenario: Scenario;
  personId: string;
  issues: readonly ValidationIssue[];
  update: Update;
  onRemoved: () => void;
}) {
  const { org, effects } = scenario;
  const person = org.people.find((p) => p.id === personId);
  if (!person) return null;
  const base = `org.people.${person.id}`;
  const groupOptions = org.groups.map((g) => ({ value: g.id, label: g.parentId === null ? `${g.name} (top)` : g.name }));
  const secondOptions = [
    { value: '', label: 'None (one lead)' },
    ...org.groups.filter((g) => g.id !== person.groupId && g.parentId !== null).map((g) => ({ value: g.id, label: g.name })),
  ];
  const skills = [...new Set([...org.people.map((p) => p.skill), ...scenario.processes.flatMap((p) => p.stages.map((s) => s.skill ?? ''))])].filter(Boolean);
  const two = hasTwoLeads(person);
  const capacity = effectiveCapacity(person, effects.switchingCost);
  const levels = approvalLevels(org, person);
  const chain = approvalChain(org, person);
  const approval = approvalSummary(scenario);
  const stages = [
    ...new Set(scenario.processes.flatMap((p) => p.stages.filter((s) => s.skill === person.skill).map((s) => s.name))),
  ];
  const patch = (p: Parameters<typeof patchPerson>[2], key?: string) =>
    update((s) => patchPerson(s, person.id, p), key);

  const primary = org.groups.find((g) => g.id === person.groupId);
  const second = org.groups.find((g) => g.id === person.secondLeadGroupId);

  return (
    <>
      <div className="side-block">
        <h2 className="section-title">Selected person</h2>
        <div className="side-name">{person.name}</div>
        <div className="side-grid">
          <SelectField
            label="Move to… (primary group)"
            value={person.groupId}
            options={groupOptions}
            error={issueAt(issues, `${base}.groupId`)}
            onChange={(groupId) => update((s) => movePerson(s, person.id, groupId))}
          />
          <SelectField
            label="Second lead"
            value={person.secondLeadGroupId ?? ''}
            options={secondOptions}
            error={issueAt(issues, `${base}.secondLeadGroupId`)}
            onChange={(v) => patch({ secondLeadGroupId: v === '' ? null : v })}
          />
        </div>
        <Slider
          label="Time on this project (allocation)"
          min={0.05}
          max={1}
          step={0.05}
          value={person.allocation}
          format={pct}
          onChange={(allocation) => patch({ allocation }, `alloc:${person.id}`)}
        />
        {issueAt(issues, `${base}.allocation`) ? (
          <div className="field-error" role="alert">
            {issueAt(issues, `${base}.allocation`)}
          </div>
        ) : null}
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
        {/* Less-used fields are folded away so the structure effects below stay in view. */}
        <details className="side-details">
          <summary>Edit details: name, skill, speed, cost</summary>
          <div className="side-details-body">
            <div className="side-grid">
              <TextField label="Name" required value={person.name} onCommit={(name) => patch({ name })} />
              <TextField
                label="Skill"
                required
                value={person.skill}
                options={skills}
                hint="Matches the skill a stage needs"
                onCommit={(skill) => patch({ skill: skill.trim().toLowerCase() })}
              />
              <NumberField
                label="Level (speed)"
                min={0.1}
                max={3}
                step={0.05}
                unit="×"
                value={person.level}
                error={issueAt(issues, `${base}.level`)}
                hint="1 = nominal, 1.25 = 25% faster"
                onCommit={(level) => patch({ level })}
              />
              <NumberField
                label="Cost per day"
                min={0}
                max={MAX_COST_PER_DAY}
                step={50}
                value={person.costPerDay}
                error={issueAt(issues, `${base}.costPerDay`)}
                hint="Cost units for a full day"
                onCommit={(costPerDay) => patch({ costPerDay })}
              />
              <NumberField
                label="Variability"
                min={0}
                max={MAX_VARIABILITY}
                step={0.05}
                value={person.variability}
                error={issueAt(issues, `${base}.variability`)}
                hint={`Spread of task durations, about 0.1 to 0.4; at most ${MAX_VARIABILITY}`}
                onCommit={(variability) => patch({ variability })}
              />
              <NumberField
                label="Error factor"
                min={0}
                max={5}
                step={0.05}
                unit="×"
                value={person.errorFactor}
                hint="Multiplies each stage's defect chance"
                onCommit={(errorFactor) => patch({ errorFactor })}
              />
            </div>
            <CheckField
              label="Shared specialist (pooled across projects)"
              checked={person.shared}
              hint={`Each new assignment waits about ${formatNumber(effects.pooledWaitDays, 2)} d extra before it starts.`}
              onChange={(shared) => patch({ shared })}
            />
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
          </div>
        </details>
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

const KIND_OPTIONS: { value: GroupKind; label: string }[] = [
  { value: 'function', label: 'Function (discipline)' },
  { value: 'project', label: 'Project (second lead)' },
  { value: 'team', label: 'Team (dedicated)' },
  { value: 'pool', label: 'Pool (shared specialists)' },
];

export function GroupPanel({
  scenario,
  groupId,
  issues,
  update,
  onRemoved,
}: {
  scenario: Scenario;
  groupId: string;
  issues: readonly ValidationIssue[];
  update: Update;
  onRemoved: () => void;
}) {
  const { org } = scenario;
  const group = org.groups.find((g) => g.id === groupId);
  if (!group) return null;
  const isRoot = group.parentId === null;
  const below = subtreeIds(org, group.id);
  const parentOptions = org.groups.filter((g) => !below.has(g.id)).map((g) => ({ value: g.id, label: g.name }));
  const members = org.people.filter((p) => p.groupId === group.id);
  const seconds = org.people.filter((p) => p.secondLeadGroupId === group.id);
  const blocker = deleteBlocker(org, group.id);
  const patch = (p: Parameters<typeof patchGroup>[2]) => update((s) => patchGroup(s, group.id, p));

  return (
    <div className="side-block">
      <h2 className="section-title">Selected group</h2>
      <div className="side-name">{group.name}</div>
      <div className="side-grid">
        <TextField label="Name" required value={group.name} onCommit={(name) => patch({ name })} />
        <TextField label="Lead title" value={group.leadTitle} onCommit={(leadTitle) => patch({ leadTitle })} />
        {isRoot ? (
          <div className="field-hint" style={{ gridColumn: '1 / -1' }}>
            This is the top of the organization. It has no parent and can always approve gates.
          </div>
        ) : (
          <>
            <SelectField
              label="Reports to (parent)"
              value={group.parentId ?? ''}
              options={parentOptions}
              error={issueAt(issues, `org.groups.${group.id}.parentId`)}
              onChange={(parentId) => patch({ parentId })}
            />
            <SelectField
              label="Kind"
              value={group.kind === 'root' ? 'function' : group.kind}
              options={KIND_OPTIONS}
              hint={group.kind === 'project' ? 'Drawn as a row of the matrix' : undefined}
              onChange={(kind) => patch({ kind })}
            />
          </>
        )}
      </div>
      {isRoot ? null : (
        <CheckField
          label="Lead can approve gates"
          checked={group.canApproveGates}
          hint="If not, a gate climbs to the next group up, adding an approval level."
          onChange={(canApproveGates) => patch({ canApproveGates })}
        />
      )}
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

interface EffectSpec {
  key: keyof OrgEffects;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (n: number) => string;
  hint: string;
}

const days = (n: number) => `${formatNumber(n, 2)} d`;

const EFFECTS: EffectSpec[] = [
  {
    key: 'handoffDelayDays',
    label: 'Hand-off delay between groups',
    min: 0,
    max: 5,
    step: 0.25,
    format: days,
    hint: 'Average wait when work passes between people in unconnected groups; half of it through a shared second lead.',
  },
  {
    key: 'handoffDefectProb',
    label: 'Information lost in a hand-off',
    min: 0,
    max: 0.3,
    step: 0.01,
    format: pct,
    hint: 'Added chance of a defect in the work that receives a hand-off.',
  },
  {
    key: 'approvalDaysPerLevel',
    label: 'Approval time per level',
    min: 0,
    max: 5,
    step: 0.25,
    format: days,
    hint: 'Average days a gate takes for each level that has to sign it off.',
  },
  {
    key: 'switchingCost',
    label: 'Switching cost with two leads',
    min: 0,
    max: 0.5,
    step: 0.01,
    format: pct,
    hint: 'Share of capacity a person loses by answering to two leads.',
  },
  {
    key: 'pooledWaitDays',
    label: 'Wait for shared specialists',
    min: 0,
    max: 10,
    step: 0.25,
    format: days,
    hint: 'Average extra wait before a shared specialist starts each assignment.',
  },
  {
    key: 'multitaskPenalty',
    label: 'Multitasking penalty',
    min: 0,
    max: 0.5,
    step: 0.01,
    format: pct,
    hint: 'Speed lost for each extra item a person works on at once (items per person is in Setup, Rules).',
  },
];

export function EffectsPanel({ effects, update }: { effects: OrgEffects; update: Update }) {
  return (
    <div className="side-block side-effects">
      <h2 className="section-title">How strongly structure matters</h2>
      {EFFECTS.map((e) => (
        <Slider
          key={e.key}
          label={e.label}
          min={e.min}
          max={e.max}
          step={e.step}
          value={effects[e.key]}
          format={e.format}
          hint={e.hint}
          onChange={(v) => update((s) => setEffect(s, e.key, Math.round(v * 1000) / 1000), `effect:${e.key}`)}
        />
      ))}
    </div>
  );
}
