import { Fragment } from 'react';
import type { AssignmentPolicy, StageKind } from '../../engine/types';
import { NumberField, ScrollArea, SelectField, formatNumber, plural } from '../components';
import { patchRules, patchStage, setReworkTarget } from './setupEdits';
import { hasErrorUnder, issueAt } from './shared';
import type { EditorProps } from './shared';

const POLICIES: { value: AssignmentPolicy; label: string; note: string }[] = [
  { value: 'fifo', label: 'Oldest first', note: 'A free person takes the item that has waited longest.' },
  { value: 'smallest-first', label: 'Smallest first', note: 'A free person takes the item with the least effort left.' },
  {
    value: 'most-blocking-first',
    label: 'Most blocking first',
    note: 'A free person takes the item that most other deliverables are waiting on.',
  },
];

const KIND_LABEL: Record<StageKind, string> = {
  work: 'Work',
  review: 'Review',
  test: 'Test',
  gate: 'Gate (approval)',
  wait: 'Wait (lead time)',
};

export function RulesEditor({ scenario, issues, update }: EditorProps) {
  const { rules, effects } = scenario;
  const policy = POLICIES.find((p) => p.value === rules.assignment);
  return (
    <>
      <h2>Rules</h2>
      <p className="setup-lead">
        How waiting work is handed to people, and what each stage does when it finds a defect. The strength of the
        organization effects is in the Organization view.
      </p>
      <div className="card">
        <h3 className="section-title">For the whole scenario</h3>
        <div className="form-grid">
          <SelectField
            label="Who gets served first"
            value={rules.assignment}
            options={POLICIES}
            hint={policy?.note}
            onChange={(assignment) => update((s) => patchRules(s, { assignment }))}
          />
          <NumberField
            label="Items per person at once"
            min={1}
            max={10}
            integer
            step={1}
            value={rules.wipPerPerson}
            error={issueAt(issues, 'rules.wipPerPerson')}
            hint={
              rules.wipPerPerson <= 1
                ? '1 = no multitasking'
                : `Each extra item slows a person by ${formatNumber(effects.multitaskPenalty * 100, 0)}% (multitasking penalty)`
            }
            onCommit={(n) => update((s) => patchRules(s, { wipPerPerson: Math.max(1, Math.round(n)) }))}
          />
        </div>
      </div>
      <ScrollArea className="table-wrap" label="Rules of every stage">
        <table className="table table-rules">
          <caption className="sr-only">Rules of every stage, by process</caption>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Kind</th>
              <th scope="col">Done by</th>
              <th scope="col" title="Chance that this stage catches each defect on the item">
                Chance to catch each defect
              </th>
              <th scope="col" title="Where the item goes back to when a defect is caught here">
                On a caught defect, rework from
              </th>
              <th scope="col" title="Most items in this stage at once. Empty = no limit.">
                Items at once (WIP limit)
              </th>
            </tr>
          </thead>
          <tbody>
            {scenario.processes.map((proc) => (
              <Fragment key={proc.id}>
                <tr className="rules-proc">
                  <td colSpan={6}>
                    {proc.name}{' '}
                    <small>
                      {proc.kind === 'hardware' ? '■ hardware' : '● digital'} · {plural(proc.stages.length, 'stage')}
                    </small>
                  </td>
                </tr>
                {proc.stages.map((stage, index) => {
                  const sp = `processes.${proc.id}.stages.${stage.id}`;
                  const checks = stage.kind === 'review' || stage.kind === 'test' || stage.kind === 'gate';
                  const earlier = proc.stages.slice(0, index);
                  return (
                    <tr key={stage.id}>
                      <th scope="row" style={{ fontWeight: 500, color: 'var(--ink)', fontSize: 13 }}>
                        <span className="cell-text">
                          {index + 1}. {stage.name}
                          {hasErrorUnder(issues, sp) ? <span className="tab-flag"> (!)</span> : null}
                        </span>
                      </th>
                      <td>
                        <span className="cell-text">{KIND_LABEL[stage.kind]}</span>
                      </td>
                      <td>
                        <span className="cell-text">
                          {stage.kind === 'gate'
                            ? 'the leads who approve'
                            : stage.kind === 'wait'
                              ? 'nobody'
                              : `one person: ${stage.skill ?? 'no skill set'}`}
                        </span>
                      </td>
                      <td style={{ width: 104 }}>
                        {checks ? (
                          <NumberField
                            label={`Catch probability of ${stage.name} in ${proc.name}`}
                            hideLabel
                            min={0}
                            max={1}
                            step={0.05}
                            value={stage.catchProb ?? 0}
                            error={issueAt(issues, `${sp}.catchProb`)}
                            onCommit={(catchProb) => update((s) => patchStage(s, proc.id, stage.id, { catchProb }))}
                          />
                        ) : (
                          <span className="cell-text muted">does not check</span>
                        )}
                      </td>
                      <td style={{ minWidth: 150 }}>
                        {checks ? (
                          <SelectField
                            label={`Rework target of ${stage.name} in ${proc.name}`}
                            hideLabel
                            value={stage.reworkTo ?? ''}
                            options={[
                              { value: '', label: 'Nowhere: removed, no rework' },
                              ...earlier.map((s) => ({ value: s.id, label: s.name })),
                            ]}
                            error={issueAt(issues, `${sp}.reworkTo`)}
                            onChange={(v) => update((s) => setReworkTarget(s, proc.id, stage.id, v === '' ? undefined : v))}
                          />
                        ) : (
                          <span className="cell-text muted">–</span>
                        )}
                      </td>
                      <td style={{ width: 96 }}>
                        <NumberField
                          label={`WIP limit of ${stage.name} in ${proc.name}`}
                          hideLabel
                          min={1}
                          max={1000}
                          integer
                          step={1}
                          placeholder="none"
                          value={stage.wipLimit}
                          error={issueAt(issues, `${sp}.wipLimit`)}
                          onCommit={(n) =>
                            update((s) => patchStage(s, proc.id, stage.id, { wipLimit: Math.max(1, Math.round(n)) }))
                          }
                          onClear={() => update((s) => patchStage(s, proc.id, stage.id, { wipLimit: undefined }))}
                        />
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </ScrollArea>
      <div className="card">
        <h3 className="section-title">What the model does not have yet</h3>
        <div className="muted">
          One serving order and one items-per-person limit apply to every process and every group. A review or test is
          done by one person with the stage's skill, who may be the person who did the work. A caught defect either
          sends the item back to the chosen stage or, with no rework target, is removed at no cost; there are no
          required reviewers, pass criteria or per-team rules.
        </div>
      </div>
    </>
  );
}
