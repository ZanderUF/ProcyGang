import { TextField, SelectField, plural } from '../components';
import { ProcessDiagram } from './ProcessDiagram';
import { ProcessTextEditor } from './ProcessTextEditor';
import { StageForm, orgSkills, usePicking } from './StageForm';
import {
  addProcess,
  insertStage,
  moveStageTo,
  patchProcess,
  processUsers,
  removeProcess,
  setProcessKind,
  setReworkTarget,
} from './setupEdits';
import { hasErrorUnder, issueAt } from './shared';
import type { EditorProps } from './shared';

/** How the processes are edited: with the form and drawing, or as text. */
export type ProcessMode = 'form' | 'text';

export function ProcessesEditor({
  scenario,
  issues,
  update,
  selectedId,
  onSelect,
  stageId,
  onSelectStage,
  mode,
  onMode,
  checks,
}: EditorProps & {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Stage open in the form under the drawing; null = the first stage. */
  stageId: string | null;
  onSelectStage: (id: string | null) => void;
  mode: ProcessMode;
  onMode: (mode: ProcessMode) => void;
  /** The Checks panel is folded away in text mode to make room; this opens it. */
  checks: { errors: number; warnings: number; shown: boolean; onToggle: () => void };
}) {
  /** Stage whose rework target is being chosen by clicking in the drawing. */
  const [picking, setPicking] = usePicking();
  const proc = scenario.processes.find((p) => p.id === selectedId) ?? scenario.processes[0];
  const stage = proc?.stages.find((s) => s.id === stageId) ?? proc?.stages[0];
  const pickingHere = picking !== null && picking === stage?.id;
  const { defaultSkill } = orgSkills(scenario);
  const users = proc ? processUsers(scenario, proc.id) : [];

  return (
    <>
      <div className="proc-head">
        <h2>Processes</h2>
        <div className="seg" role="group" aria-label="How to edit processes">
          <button type="button" className="seg-btn" aria-pressed={mode === 'form'} onClick={() => onMode('form')}>
            Editor
          </button>
          <button type="button" className="seg-btn" aria-pressed={mode === 'text'} onClick={() => onMode('text')}>
            Text
          </button>
        </div>
        {mode === 'text' ? (
          <>
            <span className="grow" />
            <button type="button" className="btn btn-small" aria-expanded={checks.shown} onClick={checks.onToggle}>
              {checks.shown ? 'Hide checks' : 'Show checks'}: {plural(checks.errors, 'error')}, {plural(checks.warnings, 'warning')}
            </button>
          </>
        ) : null}
      </div>
      {mode === 'form' ? (
        <p className="setup-lead">
          The stages a deliverable passes through, drawn left to right as on the flow map. A review, test or gate
          that catches a defect sends the item back along its rework loop, and it repeats every stage from there.
          Stages run one after another: a process cannot branch or run stages in parallel (use separate deliverables
          with dependencies for parallel work).
        </p>
      ) : (
        <p className="setup-lead">
          One stage per line, in the order the stages run. The drawing and the scenario follow the text as you type,
          as long as it has no errors.
        </p>
      )}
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

      {proc && mode === 'text' ? (
        <ProcessTextEditor
          key={proc.id}
          {...{ scenario, issues, update, proc, onSelectStage }}
          stageId={stage?.id ?? null}
        />
      ) : proc ? (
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

          {stage ? (
            <StageForm
              key={stage.id}
              {...{ scenario, issues, update, proc, stage, onSelectStage }}
              picking={pickingHere}
              onPicking={(on) => setPicking(on ? stage.id : null)}
            />
          ) : null}
        </>
      ) : (
        <div className="card">There are no processes. Add one to give deliverables something to follow.</div>
      )}
    </>
  );
}
