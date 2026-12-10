import { MAX_BUDGET, MAX_SEED, MAX_TARGET_DAY, formatLimit } from '../../model';
import { NumberField, TextField, deadlineLabel, plural } from '../components';
import { useAppStore } from '../store';
import { patchProject, setSeed } from './setupEdits';
import type { EditorProps } from './shared';

export function ProjectEditor({ scenario, update }: EditorProps) {
  const renameScenario = useAppStore((s) => s.renameScenario);
  const { project } = scenario;
  const hw = project.deliverables.filter((d) => d.kind === 'hardware').length;
  return (
    <>
      <h2>Project</h2>
      <p className="setup-lead">
        What is being built and by when. Time is in working days, five per week; day 0 is the project start.
      </p>
      <div className="card">
        <div className="form-grid">
          <TextField
            label="Variant name"
            required
            value={scenario.name}
            hint="Names this variant of the project in menus and comparisons"
            onCommit={(name) => renameScenario(scenario.id, name)}
          />
          <TextField
            label="Project name"
            required
            value={project.name}
            hint="Shown in the top bar; variants with the same project name are listed together"
            onCommit={(name) => update((s) => patchProject(s, { name }))}
          />
          <NumberField
            label="Target finish"
            unit="working days"
            min={1}
            max={MAX_TARGET_DAY}
            step={5}
            value={project.targetDay}
            hint={`Deadline: ${deadlineLabel(project.targetDay)}`}
            onCommit={(targetDay) => update((s) => patchProject(s, { targetDay }))}
          />
          <NumberField
            label="Budget"
            unit="cost units"
            min={0}
            max={MAX_BUDGET}
            step={5000}
            value={project.budget}
            hint="Labor plus material"
            onCommit={(budget) => update((s) => patchProject(s, { budget }))}
          />
          <NumberField
            label="Random seed"
            min={0}
            max={MAX_SEED}
            integer
            step={1}
            value={scenario.seed}
            hint={`A whole number from 0 to ${formatLimit(MAX_SEED)}. Same scenario and seed give the same run; batches count up from it`}
            onCommit={(seed) => update((s) => setSeed(s, seed))}
          />
        </div>
      </div>
      <div className="card">
        <h3 className="section-title">In this scenario</h3>
        <div className="muted">
          {plural(project.deliverables.length, 'deliverable')} ({hw} hardware, {project.deliverables.length - hw}{' '}
          digital) · {plural(scenario.processes.length, 'process', 'processes')} ·{' '}
          {plural(project.milestones.length, 'milestone')} · {plural(scenario.org.people.length, 'person', 'people')} in{' '}
          {plural(scenario.org.groups.filter((g) => g.parentId !== null).length, 'group')}
          {scenario.basedOn ? ' · copied from another variant' : ''}
        </div>
      </div>
    </>
  );
}
