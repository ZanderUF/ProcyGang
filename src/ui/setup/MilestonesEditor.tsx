import type { MilestoneCondition, Scenario } from '../../engine/types';
import { SelectField, TextField } from '../components';
import {
  addFirstPrototype,
  addMilestone,
  firstPrototypeMilestone,
  needsFirstPrototype,
  patchMilestone,
  removeMilestone,
} from './setupEdits';
import { hasErrorUnder, issueAt } from './shared';
import type { EditorProps } from './shared';

function stagesOf(scenario: Scenario, deliverableId: string) {
  const d = scenario.project.deliverables.find((x) => x.id === deliverableId);
  return scenario.processes.find((p) => p.id === d?.processId)?.stages ?? [];
}

export function MilestonesEditor({ scenario, issues, update }: EditorProps) {
  const { milestones, deliverables } = scenario.project;
  const deliverableOptions = deliverables.map((d) => ({ value: d.id, label: d.name }));
  const firstPrototype = firstPrototypeMilestone(scenario);
  return (
    <>
      <h2>Milestones</h2>
      <p className="setup-lead">
        A milestone is reached at the first moment every one of its conditions holds. Any milestone can be scored in
        the scorecard.
      </p>
      {milestones.map((m) => {
        const base = `milestones.${m.id}`;
        const scored = scenario.scorecard.objectives.filter((o) => o.metric === `milestone:${m.id}`);
        const setConditions = (conditions: MilestoneCondition[]) => update((s) => patchMilestone(s, m.id, { conditions }));
        return (
          <div key={m.id} className={`card${hasErrorUnder(issues, base) ? ' card-invalid' : ''}`}>
            <div className="row">
              <TextField
                label="Milestone name"
                width={260}
                required
                value={m.name}
                onCommit={(name) => update((s) => patchMilestone(s, m.id, { name }))}
              />
              <span className="muted grow" style={{ paddingBottom: 8 }}>
                {scored.length > 0 ? `Scored by “${scored.map((o) => o.label).join('”, “')}”` : 'Not scored'}
                {firstPrototype?.id === m.id ? ' · the first prototype' : ''}
              </span>
              <button
                type="button"
                className="btn btn-small btn-danger"
                aria-label={`Remove milestone ${m.name}`}
                disabled={scored.length > 0}
                title={scored.length > 0 ? 'Remove or change the scorecard objective that scores it first' : undefined}
                onClick={() => update((s) => removeMilestone(s, m.id))}
              >
                Remove
              </button>
            </div>
            <div className="dep-list">
              {m.conditions.map((c, i) => {
                const patch = (p: Partial<MilestoneCondition>) => {
                  const next: MilestoneCondition = { ...c, ...p };
                  if (next.stageId === undefined) delete next.stageId;
                  setConditions(m.conditions.map((x, j) => (j === i ? next : x)));
                };
                return (
                  <div className="dep-row" key={i}>
                    <SelectField
                      label={i === 0 ? 'Reached when' : 'and'}
                      width={220}
                      value={c.deliverableId}
                      options={deliverableOptions}
                      error={issueAt(issues, `${base}.conditions.${i}`)}
                      onChange={(deliverableId) => patch({ deliverableId, stageId: undefined })}
                    />
                    <SelectField
                      label="has completed"
                      width={220}
                      value={c.stageId ?? ''}
                      options={[
                        { value: '', label: 'Everything (finished)' },
                        ...stagesOf(scenario, c.deliverableId).map((s) => ({ value: s.id, label: s.name })),
                      ]}
                      onChange={(v) => patch({ stageId: v === '' ? undefined : v })}
                    />
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      aria-label={`Remove condition ${i + 1} of ${m.name}`}
                      onClick={() => setConditions(m.conditions.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
              {issueAt(issues, `${base}.conditions`) ? (
                <div className="field-error" role="alert">
                  {issueAt(issues, `${base}.conditions`)}
                </div>
              ) : null}
              <div>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={deliverables.length === 0}
                  onClick={() => {
                    const first = deliverables[0];
                    if (first) setConditions([...m.conditions, { deliverableId: first.id }]);
                  }}
                >
                  Add condition
                </button>
              </div>
            </div>
          </div>
        );
      })}
      {milestones.length === 0 ? <div className="card muted">No milestones yet.</div> : null}
      <div className="row" style={{ alignItems: 'center' }}>
        <button type="button" className="btn" onClick={() => update((s) => addMilestone(s))}>
          Add milestone
        </button>
        {needsFirstPrototype(scenario) ? (
          <>
            <button type="button" className="btn" onClick={() => update((s) => addFirstPrototype(s))}>
              Add first prototype
            </button>
            <span className="muted">
              This project builds hardware but has no “First prototype” milestone. Adding it uses the last test stage
              of each hardware item.
            </span>
          </>
        ) : null}
      </div>
    </>
  );
}
