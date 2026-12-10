import { useEffect, useState } from 'react';
import type { Stage, StageKind } from '../../engine/types';
import { MAX_MATERIAL_COST } from '../../model';
import { DistributionField, NumberField, SelectField, TextField, plural } from '../components';
import { ProcessDiagram } from './ProcessDiagram';
import {
  addProcess,
  insertStage,
  moveStage,
  moveStageTo,
  patchProcess,
  patchStage,
  processUsers,
  removeProcess,
  removeStage,
  setProcessKind,
  setReworkTarget,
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
  stageId,
  onSelectStage,
}: EditorProps & {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Stage open in the form under the drawing; null = the first stage. */
  stageId: string | null;
  onSelectStage: (id: string | null) => void;
}) {
  const [confirmStage, setConfirmStage] = useState<string | null>(null);
  /** Stage whose rework target is being chosen by clicking in the drawing. */
  const [picking, setPicking] = useState<string | null>(null);
  const proc = scenario.processes.find((p) => p.id === selectedId) ?? scenario.processes[0];
  const stage = proc?.stages.find((s) => s.id === stageId) ?? proc?.stages[0];
  const index = proc && stage ? proc.stages.indexOf(stage) : -1;
  const pickingHere = picking !== null && picking === stage?.id;

  useEffect(() => {
    if (!pickingHere) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicking(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickingHere]);
  const skills = [...new Set(scenario.org.people.map((p) => p.skill))];
  const defaultSkill = skills[0] ?? 'electrical';
  const users = proc ? processUsers(scenario, proc.id) : [];

  return (
    <>
      <h2>Processes</h2>
      <p className="setup-lead">
        The stages a deliverable passes through, drawn left to right as on the flow map. A review, test or gate
        that catches a defect sends the item back along its rework loop, and it repeats every stage from there.
        Stages run one after another: a process cannot branch or run stages in parallel (use separate deliverables
        with dependencies for parallel work).
      </p>
      <div className="proc-tabs" role="group" aria-label="Processes">
        {scenario.processes.map((p) => (
          <button
            key={p.id}
            type="button"
            className="proc-tab"
            aria-pressed={p.id === proc?.id}
            onClick={() => {
              onSelect(p.id);
              onSelectStage(null);
              setPicking(null);
            }}
          >
            <span>
              {p.name}
              {hasErrorUnder(issues, `processes.${p.id}`) ? ' (!)' : ''}
            </span>
            <small>
              {p.kind === 'hardware' ? '■ hardware' : '● digital'} · {plural(p.stages.length, 'stage')}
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
            onSelectStage(null);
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

          <div className="card pd-card">
            <div className="row" style={{ alignItems: 'center' }}>
              <h3 className="section-title">Flow of {proc.name}</h3>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  const res = insertStage(scenario, proc.id, defaultSkill);
                  update(() => res.scenario);
                  onSelectStage(res.id);
                }}
              >
                Add stage
              </button>
              <span className="grow" />
              <span className="muted" role="status" aria-live="polite">
                {pickingHere
                  ? `Click the earlier stage that “${stage?.name ?? ''}” sends rework back to. Esc cancels.`
                  : 'Click a stage to edit it · + inserts a stage · drag a stage to reorder · the arcs are rework loops'}
              </span>
            </div>
            <ProcessDiagram
              proc={proc}
              issues={issues}
              selectedId={stage?.id ?? null}
              onSelect={(id) => {
                onSelectStage(id);
                setConfirmStage(null);
                setPicking(null);
              }}
              onInsert={(at) => {
                const res = insertStage(scenario, proc.id, defaultSkill, at);
                update(() => res.scenario);
                onSelectStage(res.id);
              }}
              onMove={(id, to) => {
                update((s) => moveStageTo(s, proc.id, id, to));
                onSelectStage(id);
              }}
              pickingFor={pickingHere ? picking : null}
              onPick={(targetId) => {
                if (stage) update((s) => setReworkTarget(s, proc.id, stage.id, targetId));
                setPicking(null);
              }}
            />
          </div>

          {stage
            ? (() => {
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
                <section
                  key={stage.id}
                  className={`card${hasErrorUnder(issues, sp) ? ' card-invalid' : ''}`}
                  aria-label={`Stage ${index + 1} of ${proc.stages.length}: ${stage.name}`}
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
                      title="Move this stage one place earlier"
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
                          onSelectStage(proc.stages[index + 1]?.id ?? proc.stages[index - 1]?.id ?? null);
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
                    {checks ? (
                      <div className="field">
                        <span className="field-label" aria-hidden="true">
                          &nbsp;
                        </span>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={earlier.length === 0}
                          aria-pressed={pickingHere}
                          onClick={() => setPicking(pickingHere ? null : stage.id)}
                        >
                          {pickingHere ? 'Cancel choosing' : 'Choose in the drawing'}
                        </button>
                      </div>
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
                      max={MAX_MATERIAL_COST}
                      step={100}
                      value={stage.materialCost ?? 0}
                      hint="Charged on each entry"
                      onCommit={(materialCost) => set({ materialCost: materialCost === 0 ? undefined : materialCost })}
                    />
                    <NumberField
                      label="WIP limit"
                      width={110}
                      min={1}
                      max={1000}
                      integer
                      step={1}
                      placeholder="none"
                      value={stage.wipLimit}
                      error={issueAt(issues, `${sp}.wipLimit`)}
                      hint="Items at once; empty = no limit"
                      onCommit={(wipLimit) => set({ wipLimit: Math.max(1, Math.round(wipLimit)) })}
                      onClear={() => set({ wipLimit: undefined })}
                    />
                  </div>
                </section>
              );
            })()
            : null}
        </>
      ) : (
        <div className="card">There are no processes. Add one to give deliverables something to follow.</div>
      )}
    </>
  );
}
