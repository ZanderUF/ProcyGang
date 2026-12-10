import { useState } from 'react';
import type { Stage, StageKind } from '../../engine/types';
import { DistributionField, NumberField, SelectField, TextField } from '../components';
import {
  addProcess,
  addStage,
  moveStage,
  patchProcess,
  patchStage,
  processUsers,
  removeProcess,
  removeStage,
  setProcessKind,
  setStageKind,
} from './setupEdits';
import { hasErrorUnder, issueAt } from './shared';
import type { EditorProps } from './shared';

const STAGE_KINDS: { value: StageKind; label: string }[] = [
  { value: 'work', label: 'Work' },
  { value: 'review', label: 'Review' },
  { value: 'test', label: 'Test' },
  { value: 'gate', label: 'Gate (approval)' },
  { value: 'wait', label: 'Wait (lead time)' },
];

const KIND_NOTE: Record<StageKind, string> = {
  work: 'A person with the skill spends the effort. May add a hidden defect.',
  review: 'A person with the skill checks the work. Each hidden defect may be caught and sent back.',
  test: 'A person with the skill tests the item. Each hidden defect may be caught and sent back.',
  gate: 'Nobody is assigned. Takes approval time set by the organization: levels to approve × approval time per level.',
  wait: 'Nobody is assigned and no effort is spent: vendor fabrication, shipping. Costs material on every pass, rework included.',
};

export function ProcessesEditor({
  scenario,
  issues,
  update,
  selectedId,
  onSelect,
}: EditorProps & { selectedId: string | null; onSelect: (id: string) => void }) {
  const [confirmStage, setConfirmStage] = useState<string | null>(null);
  const proc = scenario.processes.find((p) => p.id === selectedId) ?? scenario.processes[0];
  const skills = [...new Set(scenario.org.people.map((p) => p.skill))];
  const defaultSkill = skills[0] ?? 'electrical';
  const users = proc ? processUsers(scenario, proc.id) : [];

  return (
    <>
      <h2>Processes</h2>
      <p className="setup-lead">
        The stages a deliverable passes through, in order. A review, test or gate that catches a defect sends the
        item back to an earlier stage, and it repeats every stage from there.
      </p>
      <div className="proc-tabs" role="group" aria-label="Processes">
        {scenario.processes.map((p) => (
          <button
            key={p.id}
            type="button"
            className="proc-tab"
            aria-pressed={p.id === proc?.id}
            onClick={() => onSelect(p.id)}
          >
            <span>
              {p.name}
              {hasErrorUnder(issues, `processes.${p.id}`) ? ' (!)' : ''}
            </span>
            <small>
              {p.kind === 'hardware' ? '■ hardware' : '● digital'} · {p.stages.length} stages
            </small>
          </button>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() => {
            const res = addProcess(scenario, defaultSkill);
            update(() => res.scenario);
            onSelect(res.id);
          }}
        >
          Add process
        </button>
      </div>

      {proc ? (
        <>
          <div className="card">
            <div className="row">
              <TextField
                label="Process name"
                width={240}
                required
                value={proc.name}
                onCommit={(name) => update((s) => patchProcess(s, proc.id, { name }))}
              />
              <SelectField
                label="For deliverables that are"
                width={180}
                value={proc.kind}
                options={[
                  { value: 'hardware', label: '■ Hardware' },
                  { value: 'digital', label: '● Digital' },
                ]}
                onChange={(kind) => update((s) => setProcessKind(s, proc.id, kind))}
              />
              <span className="grow" />
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={users.length > 0 || scenario.processes.length <= 1}
                onClick={() => update((s) => removeProcess(s, proc.id))}
              >
                Delete process
              </button>
            </div>
            <div className="muted">
              {users.length > 0
                ? `Used by ${users.map((d) => d.name).join(', ')}. A process in use cannot be deleted.`
                : 'No deliverable uses this process yet.'}
            </div>
            {issueAt(issues, `processes.${proc.id}.stages`) ? (
              <div className="field-error" role="alert">
                {issueAt(issues, `processes.${proc.id}.stages`)}
              </div>
            ) : null}
          </div>

          <ol className="stage-list">
            {proc.stages.map((stage, index) => {
              const sp = `processes.${proc.id}.stages.${stage.id}`;
              const person = stage.kind === 'work' || stage.kind === 'review' || stage.kind === 'test';
              const checks = stage.kind === 'review' || stage.kind === 'test' || stage.kind === 'gate';
              const earlier = proc.stages.slice(0, index);
              const set = (patch: Partial<Omit<Stage, 'id'>>) => update((s) => patchStage(s, proc.id, stage.id, patch));
              const referenced =
                proc.stages.some((s) => s.reworkTo === stage.id) ||
                scenario.project.deliverables.some(
                  (d) =>
                    (d.processId === proc.id && d.dependsOn.some((dep) => dep.blockedStageId === stage.id)) ||
                    d.dependsOn.some(
                      (dep) =>
                        dep.upstreamStageId === stage.id &&
                        scenario.project.deliverables.find((x) => x.id === dep.deliverableId)?.processId === proc.id,
                    ),
                ) ||
                scenario.project.milestones.some((m) => m.conditions.some((c) => c.stageId === stage.id));
              return (
                <li
                  key={stage.id}
                  className={`card${hasErrorUnder(issues, sp) ? ' card-invalid' : ''}`}
                  aria-label={`Stage ${index + 1}: ${stage.name}`}
                >
                  <div className="stage-head">
                    <span className={`stage-num${proc.kind === 'hardware' ? ' stage-num-hw' : ''}`} aria-hidden="true">
                      {index + 1}
                    </span>
                    <TextField
                      label="Stage name"
                      width={220}
                      required
                      value={stage.name}
                      onCommit={(name) => set({ name })}
                    />
                    <SelectField
                      label="Kind"
                      width={160}
                      value={stage.kind}
                      options={STAGE_KINDS}
                      onChange={(kind) => update((s) => setStageKind(s, proc.id, stage.id, kind, defaultSkill))}
                    />
                    <span className="grow" />
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Move ${stage.name} earlier`}
                      disabled={index === 0}
                      onClick={() => update((s) => moveStage(s, proc.id, stage.id, -1))}
                    >
                      <span aria-hidden="true">↑</span> Earlier
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Move ${stage.name} later`}
                      disabled={index === proc.stages.length - 1}
                      onClick={() => update((s) => moveStage(s, proc.id, stage.id, 1))}
                    >
                      <span aria-hidden="true">↓</span> Later
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      aria-label={`Remove stage ${stage.name}`}
                      disabled={proc.stages.length <= 1}
                      onClick={() => {
                        if (referenced && confirmStage !== stage.id) setConfirmStage(stage.id);
                        else {
                          setConfirmStage(null);
                          update((s) => removeStage(s, proc.id, stage.id));
                        }
                      }}
                    >
                      {confirmStage === stage.id ? 'Remove anyway' : 'Remove'}
                    </button>
                    {confirmStage === stage.id ? (
                      <button type="button" className="btn btn-small" onClick={() => setConfirmStage(null)}>
                        Keep
                      </button>
                    ) : null}
                  </div>
                  {confirmStage === stage.id ? (
                    <div className="field-error stage-note" role="alert">
                      Rework loops, dependencies or milestones refer to this stage. Removing it switches that rework
                      off and makes those dependencies and milestones use the start or the finish instead.
                    </div>
                  ) : null}
                  <div className="muted stage-note">{KIND_NOTE[stage.kind]}</div>
                  <div className="stage-fields">
                    {person ? (
                      <TextField
                        label="Skill needed"
                        width={150}
                        value={stage.skill ?? ''}
                        options={skills}
                        error={issueAt(issues, `${sp}.skill`)}
                        onCommit={(skill) => set({ skill: skill.trim().toLowerCase() || undefined })}
                      />
                    ) : null}
                    {person ? (
                      stage.effort ? (
                        <DistributionField
                          label="Effort per unit of size"
                          unit="person-days"
                          value={stage.effort}
                          onChange={(effort) => set({ effort })}
                        />
                      ) : (
                        <div className="field">
                          <span className="field-error">{issueAt(issues, `${sp}.effort`) ?? 'No effort set.'}</span>
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => set({ effort: { kind: 'triangular', min: 1, mode: 2, max: 4 } })}
                          >
                            Set an effort
                          </button>
                        </div>
                      )
                    ) : null}
                    {stage.kind === 'wait' ? (
                      stage.leadTime ? (
                        <DistributionField
                          label="Lead time"
                          unit="working days"
                          value={stage.leadTime}
                          onChange={(leadTime) => set({ leadTime })}
                        />
                      ) : (
                        <div className="field">
                          <span className="field-error">{issueAt(issues, `${sp}.leadTime`) ?? 'No lead time set.'}</span>
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => set({ leadTime: { kind: 'lognormal', median: 10, sigma: 0.3 } })}
                          >
                            Set a lead time
                          </button>
                        </div>
                      )
                    ) : null}
                    {stage.kind === 'work' ? (
                      <NumberField
                        label="Defect probability"
                        width={130}
                        min={0}
                        max={1}
                        step={0.05}
                        value={stage.defectProb ?? 0}
                        error={issueAt(issues, `${sp}.defectProb`)}
                        hint="Chance one pass adds a hidden defect"
                        onCommit={(defectProb) => set({ defectProb })}
                      />
                    ) : null}
                    {checks ? (
                      <NumberField
                        label="Catch probability"
                        width={130}
                        min={0}
                        max={1}
                        step={0.05}
                        value={stage.catchProb ?? 0}
                        error={issueAt(issues, `${sp}.catchProb`)}
                        hint="Chance each hidden defect is found here"
                        onCommit={(catchProb) => set({ catchProb })}
                      />
                    ) : null}
                    {checks ? (
                      <SelectField
                        label="On a caught defect, rework from"
                        width={210}
                        value={stage.reworkTo ?? ''}
                        options={[
                          { value: '', label: 'Nowhere (no rework)' },
                          ...earlier.map((s) => ({ value: s.id, label: s.name })),
                        ]}
                        error={issueAt(issues, `${sp}.reworkTo`)}
                        hint={earlier.length === 0 ? 'Needs an earlier stage' : undefined}
                        onChange={(v) => set({ reworkTo: v === '' ? undefined : v })}
                      />
                    ) : null}
                    {person ? (
                      <NumberField
                        label="Rework effort factor"
                        width={130}
                        min={0}
                        max={2}
                        step={0.05}
                        unit="×"
                        value={stage.reworkEffortFactor ?? 0.5}
                        hint="Effort of repeat passes"
                        onCommit={(reworkEffortFactor) => set({ reworkEffortFactor })}
                      />
                    ) : null}
                    <NumberField
                      label="Material cost per pass"
                      width={130}
                      min={0}
                      step={100}
                      value={stage.materialCost ?? 0}
                      hint="Charged on each entry"
                      onCommit={(materialCost) => set({ materialCost: materialCost === 0 ? undefined : materialCost })}
                    />
                    <NumberField
                      label="WIP limit"
                      width={110}
                      min={1}
                      step={1}
                      placeholder="none"
                      value={stage.wipLimit}
                      error={issueAt(issues, `${sp}.wipLimit`)}
                      hint="Items at once; empty = no limit"
                      onCommit={(wipLimit) => set({ wipLimit: Math.max(1, Math.round(wipLimit)) })}
                      onClear={() => set({ wipLimit: undefined })}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
          <div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const res = addStage(scenario, proc.id, defaultSkill);
                update(() => res.scenario);
              }}
            >
              Add stage
            </button>
          </div>
        </>
      ) : (
        <div className="card">There are no processes. Add one to give deliverables something to follow.</div>
      )}
    </>
  );
}
