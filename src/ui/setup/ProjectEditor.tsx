import { MAX_SEED, formatLimit } from '../../model';
import { Input, MoreSettings, TextField, deadlineLabel, plural, tierPaths, useInputs, weeksHint } from '../components';
import { useAppStore } from '../store';
import type { EditorProps } from './shared';

export function ProjectEditor({ scenario }: EditorProps) {
  const renameScenario = useAppStore((s) => s.renameScenario);
  const { catalog, onlyChanged } = useInputs();
  const { project } = scenario;
  const hw = project.deliverables.filter((d) => d.kind === 'hardware').length;
  // The seed belongs to the scenario, not to the project, but is edited here.
  const advanced = [...tierPaths(catalog, 'project').advanced, 'seed'];
  const weeks = weeksHint(project.targetDay);
  return (
    <>
      <h2>Project</h2>
      <p className="setup-lead">
        What is being built and by when. Time is in working days, five per week; day 0 is the project start.
      </p>
      <div className="card">
        <div className="form-grid">
          <Input
            path="project.targetDay"
            hint={`${weeks ? `${weeks}. ` : ''}Deadline: ${deadlineLabel(project.targetDay)}`}
          />
          <Input path="project.budget" />
        </div>
        {onlyChanged ? <div className="muted">The target finish and the budget belong to this project and have no default to compare with.</div> : null}
        <MoreSettings paths={advanced} extra={1} of="the project">
          <div className="form-grid grow">
            {onlyChanged ? null : (
              <TextField
                label="Variant name"
                required
                value={scenario.name}
                hint="Names this variant of the project in menus and comparisons"
                onCommit={(name) => renameScenario(scenario.id, name)}
              />
            )}
            <Input
              path="project.name"
              required
              hint="Shown in the top bar; variants with the same project name are listed together"
            />
            <Input
              path="seed"
              hint={`A whole number from 0 to ${formatLimit(MAX_SEED)}. Same scenario and seed give the same run; batches count up from it`}
            />
          </div>
        </MoreSettings>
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
