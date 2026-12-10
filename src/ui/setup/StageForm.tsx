import { useEffect, useState } from 'react';
import type { ProcessFlow, Stage, StageKind } from '../../engine/types';
import { FALLBACK_SKILL } from '../../model';
import { ChangedCount, Input, MoreSettings, isFilteredOut, tierPaths, useInputs } from '../components';
import { moveStage, removeStage } from './setupEdits';
import { hasErrorUnder } from './shared';
import type { EditorProps } from './shared';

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
  return { skills, defaultSkill: skills[0] ?? FALLBACK_SKILL };
}

export interface StageFormProps extends EditorProps {
  proc: ProcessFlow;
  stage: Stage;
  onSelectStage: (id: string | null) => void;
  /** Whether this stage's rework target is being chosen in the drawing. */
  picking: boolean;
  onPicking: (on: boolean) => void;
}

/** Width of a stage's fields by catalog field; the others take the width of their kind. */
const FIELD_WIDTH: Readonly<Record<string, number>> = { skill: 150, reworkTo: 230 };

/**
 * One stage: its name and kind, the basic inputs of the input catalog, and
 * the rest behind "More settings". Used by the form editor and beside the
 * text editor.
 */
export function StageForm({ scenario, issues, update, proc, stage, onSelectStage, picking: pickingHere, onPicking }: StageFormProps) {
  const [confirmStage, setConfirmStage] = useState<string | null>(null);
  const { catalog, onlyChanged } = useInputs();
  const index = proc.stages.indexOf(stage);
  const sp = `processes.${proc.id}.stages.${stage.id}`;
  const earlier = proc.stages.slice(0, index);
  // The name and the kind sit in the heading; the catalog decides which of the others are basic.
  const { basic, advanced } = tierPaths(catalog, sp, ['name', 'kind']);
  const all = [`${sp}.kind`, ...basic, ...advanced];
  const nothingShown = onlyChanged && all.every((p) => isFilteredOut(catalog.get(p), true));
  const field = (path: string) => {
    const name = path.slice(sp.length + 1);
    if (name === 'reworkTo') {
      return (
        <Input
          key={path}
          path={path}
          width={FIELD_WIDTH[name]}
          hint={earlier.length === 0 ? 'Needs an earlier stage' : undefined}
          after={
            <button
              type="button"
              className="btn btn-small"
              disabled={earlier.length === 0}
              aria-pressed={pickingHere}
              onClick={() => onPicking(!pickingHere)}
            >
              {pickingHere ? 'Cancel choosing' : 'Choose in the drawing'}
            </button>
          }
        />
      );
    }
    return <Input key={path} path={path} width={FIELD_WIDTH[name]} />;
  };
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
        <Input path={`${sp}.name`} width={220} required always />
        <Input path={`${sp}.kind`} width={160} />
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
      <div className="stage-note stage-note-row">
        <span className="muted grow">{KIND_NOTE[stage.kind]}</span>
        <ChangedCount paths={all} />
      </div>
      {nothingShown ? (
        <div className="muted stage-note">Every setting of this stage is at its default.</div>
      ) : (
        <>
          <div className="stage-fields">{basic.map(field)}</div>
          <MoreSettings paths={advanced} of={stage.name} className="stage-more">
            {advanced.map(field)}
          </MoreSettings>
        </>
      )}
    </section>
  );
}
