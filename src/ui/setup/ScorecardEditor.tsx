import { formatInputValue } from '../../model';
import {
  Input,
  MoreButton,
  MoreSettings,
  PEAK_LOAD_HINT,
  ScrollArea,
  isFilteredOut,
  useFold,
  useInputs,
} from '../components';
import { addObjective, removeObjective } from './setupEdits';
import { issueAt } from './shared';
import type { EditorProps } from './shared';

/** What a target is measured in, where the field does not say it with a unit of its own. */
const UNITS: Record<string, string> = {
  finishDay: 'working days',
  cost: 'cost units',
  escapedDefects: 'defects',
  peakUtilization: `1 = 100%, 2.5 = 250%. ${PEAK_LOAD_HINT}`,
};

export function ScorecardEditor({ scenario, issues, update }: EditorProps) {
  const { scorecard } = scenario;
  const { catalog, onlyChanged } = useInputs();
  const totalWeight = scorecard.objectives.reduce((sum, o) => sum + Math.max(0, o.weight), 0);
  const bases = scorecard.objectives.map((o) => `scorecard.objectives.${o.id}`);
  // The advanced inputs of every objective: one fold for the whole table.
  const fold = useFold(bases.flatMap((base) => [`${base}.metric`, `${base}.worst`]));
  const wide = fold.open || onlyChanged;
  const columns = 5;
  const percentile = catalog.get('scorecard.percentile');
  const shown = (base: string) =>
    !onlyChanged ||
    ['metric', 'target', 'worst', 'weight'].some((f) => !isFilteredOut(catalog.get(`${base}.${f}`), true));

  return (
    <>
      <h2>Scorecard</h2>
      <p className="setup-lead">
        Lower is better for every metric. An objective scores 100 at its target and 0 at its worst value, in a
        straight line between. The total is the weighted average.
      </p>
      <div className="card">
        <div className="muted">
          Scores batches on {percentile ? formatInputValue(percentile.def, percentile.value) : '–'}
        </div>
        <MoreSettings paths={['scorecard.percentile']} of="the scorecard">
          <Input path="scorecard.percentile" width={320} />
        </MoreSettings>
      </div>
      {onlyChanged ? null : (
        <div className="row" style={{ alignItems: 'center' }}>
          <MoreButton fold={fold} of="the objectives table" />
          <span className="muted">
            {fold.open ? 'The metric and the worst value of every objective are shown.' : 'Metric and worst value of every objective.'}
          </span>
        </div>
      )}
      <ScrollArea className="table-wrap" label="Objectives table">
        <table className="table table-scorecard" id={fold.id}>
          <thead>
            <tr>
              <th scope="col">Objective</th>
              <th scope="col">Metric</th>
              <th scope="col">{wide ? 'Target (scores 100) and worst (scores 0)' : 'Target (scores 100)'}</th>
              <th scope="col" title="The share is the weight divided by the sum of all weights">
                Weight and share
              </th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {scorecard.objectives.map((o) => {
              const base = `scorecard.objectives.${o.id}`;
              if (!shown(base)) return null;
              const unit = o.metric.startsWith('milestone:') ? 'working days' : (UNITS[o.metric] ?? '');
              const metric = catalog.get(`${base}.metric`);
              return (
                <tr key={o.id}>
                  <td style={{ minWidth: 130 }}>
                    <Input path={`${base}.label`} hideLabel required always width="auto" />
                  </td>
                  <td style={{ minWidth: 150 }}>
                    {wide ? (
                      <Input path={`${base}.metric`} label={`Metric of ${o.label}`} hideLabel hint={unit} width="auto" />
                    ) : (
                      <span className="cell-text">
                        {metric ? formatInputValue(metric.def, metric.value) : o.metric}
                        <span className="muted"> · {unit.split('.')[0]}</span>
                      </span>
                    )}
                  </td>
                  <td style={{ width: 150, minWidth: 124 }}>
                    <div className="cell-stack">
                      <Input
                        path={`${base}.target`}
                        label={wide ? 'Target' : `Target of ${o.label}`}
                        hideLabel={!wide}
                        hint={null}
                        width="auto"
                      />
                      {wide ? (
                        <Input
                          path={`${base}.worst`}
                          label="Worst"
                          hint={null}
                          width="auto"
                          {...(issueAt(issues, `${base}.worst`) ? { error: 'Must be above the target' } : {})}
                        />
                      ) : null}
                    </div>
                  </td>
                  <td style={{ width: 124, minWidth: 112 }}>
                    <Input
                      path={`${base}.weight`}
                      label={`Weight of ${o.label}`}
                      hideLabel
                      always
                      hint={
                        totalWeight > 0
                          ? `${Math.round((Math.max(0, o.weight) / totalWeight) * 100)}% of the score`
                          : 'No share: all weights are 0'
                      }
                      width="auto"
                    />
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
            {onlyChanged && scorecard.objectives.length > 0 && !bases.some(shown) ? (
              <tr>
                <td colSpan={columns} className="muted">
                  Every objective is at its defaults.
                </td>
              </tr>
            ) : null}
            {scorecard.objectives.length === 0 ? (
              <tr>
                <td colSpan={columns} className="muted">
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
