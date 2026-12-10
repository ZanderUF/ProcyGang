import { useEffect, useState } from 'react';
import type { ProcessFlow, Stage, StageKind } from '../../engine/types';
import { MAX_MATERIAL_COST } from '../../model';
import { DistributionField, NumberField, SelectField, TextField } from '../components';
import { moveStage, patchStage, removeStage, setStageKind } from './setupEdits';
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

/**
 * The id of the stage whose rework target is being chosen by clicking in the
 * drawing, and its setter. Esc cancels the choosing.
 */
export function usePicking(): [string | null, (id: string | null) => void] {
  const [picking, setPicking] = useState<string | null>(null);
  useEffect(() => {
    if (picking === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicking(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);
  return [picking, setPicking];
}

/** The skills people in the organization have, and the one a new stage gets. */
export function orgSkills(scenario: EditorProps['scenario']): { skills: string[]; defaultSkill: string } {
  const skills = [...new Set(scenario.org.people.map((p) => p.skill))];
  return { skills, defaultSkill: skills[0] ?? 'electrical' };
}

export interface StageFormProps extends EditorProps {
  proc: ProcessFlow;
  stage: Stage;
  onSelectStage: (id: string | null) => void;
  /** Whether this stage's rework target is being chosen in the drawing. */
  picking: boolean;
  onPicking: (on: boolean) => void;
}

/** Every field of one stage, with move and remove. Used by the form editor and beside the text editor. */
export function StageForm({ scenario, issues, update, proc, stage, onSelectStage, picking: pickingHere, onPicking }: StageFormProps) {
  const [confirmStage, setConfirmStage] = useState<string | null>(null);
  const { skills, defaultSkill } = orgSkills(scenario);
  const index = proc.stages.indexOf(stage);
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
              onClick={() => onPicking(!pickingHere)}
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
}
