import type { MetricKey } from '../../engine/types';
import { NumberField, PEAK_LOAD_HINT, PEAK_LOAD_LABEL, ScrollArea, SelectField, TextField } from '../components';
import { addObjective, patchObjective, removeObjective, setScorePercentile } from './setupEdits';
import { issueAt } from './shared';
import type { EditorProps } from './shared';

/** Targets and worst values are days, cost units, counts or shares; none is useful above this. */
const MAX_OBJECTIVE_VALUE = 1_000_000_000_000;

const UNITS: Record<string, string> = {
  finishDay: 'working days',
  cost: 'cost units',
  escapedDefects: 'defects',
  peakUtilization: `1 = 100%, 2.5 = 250%. ${PEAK_LOAD_HINT}`,
};

export function ScorecardEditor({ scenario, issues, update }: EditorProps) {
  const { scorecard } = scenario;
  const metricOptions: { value: MetricKey; label: string }[] = [
    { value: 'finishDay', label: 'Finish day' },
    { value: 'cost', label: 'Cost (labor + material)' },
    { value: 'escapedDefects', label: 'Escaped defects' },
    { value: 'peakUtilization', label: PEAK_LOAD_LABEL },
    ...scenario.project.milestones.map((m) => ({
      value: `milestone:${m.id}` as const,
      label: `Day reached: ${m.name}`,
    })),
  ];
  const totalWeight = scorecard.objectives.reduce((sum, o) => sum + Math.max(0, o.weight), 0);

  return (
    <>
      <h2>Scorecard</h2>
      <p className="setup-lead">
        Lower is better for every metric. An objective scores 100 at its target and 0 at its worst value, in a
        straight line between. The total is the weighted average.
      </p>
      <div className="card">
        <div className="row">
          <SelectField
            label="Score batches on"
            width={300}
            value={String(scorecard.percentile) as '50' | '80' | '90'}
            options={[
              { value: '50', label: 'P50: the typical run' },
              { value: '80', label: 'P80: 4 runs in 5 are at least this good' },
              { value: '90', label: 'P90: 9 runs in 10 are at least this good' },
            ]}
            hint="A higher percentile rewards configurations with fewer bad surprises"
            onChange={(v) => update((s) => setScorePercentile(s, v === '50' ? 50 : v === '90' ? 90 : 80))}
          />
        </div>
      </div>
      <ScrollArea className="table-wrap" label="Objectives table">
        <table className="table table-scorecard">
          <thead>
            <tr>
              <th scope="col">Objective</th>
              <th scope="col">Metric</th>
              <th scope="col">Target (scores 100)</th>
              <th scope="col">Worst (scores 0)</th>
              <th scope="col">Weight</th>
              <th scope="col">Share</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {scorecard.objectives.map((o) => {
              const base = `scorecard.objectives.${o.id}`;
              const unit = o.metric.startsWith('milestone:') ? 'working days' : (UNITS[o.metric] ?? '');
              return (
                <tr key={o.id}>
                  <td style={{ minWidth: 150 }}>
                    <TextField
                      label="Objective label"
                      hideLabel
                      required
                      value={o.label}
                      onCommit={(label) => update((s) => patchObjective(s, o.id, { label }))}
                    />
                  </td>
                  <td style={{ minWidth: 180 }}>
                    <SelectField
                      label={`Metric of ${o.label}`}
                      hideLabel
                      value={o.metric}
                      options={metricOptions}
                      error={issueAt(issues, `${base}.metric`)}
                      hint={unit}
                      onChange={(metric) => update((s) => patchObjective(s, o.id, { metric }))}
                    />
                  </td>
                  <td style={{ width: 120 }}>
                    <NumberField
                      label={`Target of ${o.label}`}
                      hideLabel
                      min={0}
                      max={MAX_OBJECTIVE_VALUE}
                      value={o.target}
                      onCommit={(target) => update((s) => patchObjective(s, o.id, { target }))}
                    />
                  </td>
                  <td style={{ width: 120 }}>
                    <NumberField
                      label={`Worst value of ${o.label}`}
                      hideLabel
                      min={0}
                      max={MAX_OBJECTIVE_VALUE}
                      value={o.worst}
                      error={issueAt(issues, `${base}.worst`) ? 'Must be above the target' : undefined}
                      onCommit={(worst) => update((s) => patchObjective(s, o.id, { worst }))}
                    />
                  </td>
                  <td style={{ width: 84 }}>
                    <NumberField
                      label={`Weight of ${o.label}`}
                      hideLabel
                      min={0}
                      max={1000}
                      step={1}
                      value={o.weight}
                      onCommit={(weight) => update((s) => patchObjective(s, o.id, { weight }))}
                    />
                  </td>
                  <td>
                    <div className="mono" style={{ paddingTop: 7 }}>
                      {totalWeight > 0 ? `${Math.round((Math.max(0, o.weight) / totalWeight) * 100)}%` : '–'}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      aria-label={`Remove objective ${o.label}`}
                      onClick={() => update((s) => removeObjective(s, o.id))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
            {scorecard.objectives.length === 0 ? (
              <tr>
                <td colSpan={7} className="muted">
                  No objectives. Add one to get a score.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </ScrollArea>
      {issueAt(issues, 'scorecard.weights') ? (
        <div className="field-error" role="alert">
          {issueAt(issues, 'scorecard.weights')}
        </div>
      ) : null}
      <div>
        <button type="button" className="btn" onClick={() => update((s) => addObjective(s))}>
          Add objective
        </button>
      </div>
    </>
  );
}
