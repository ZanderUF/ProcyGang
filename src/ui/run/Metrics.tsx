import type { RunResult, Scenario } from '../../engine';
import { formatDays, liveMetrics } from './runData';

function money(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function share(value: number | null): string {
  return value === null ? '–' : `${Math.round(value * 100)}%`;
}

/** Run-level figures from day 0 to the playhead (FR-V4). Every number moves with the playhead. */
export function Metrics({ scenario, run, t }: { scenario: Scenario; run: RunResult; t: number }) {
  const m = liveMetrics(scenario, run, t);
  const over = m.cost > scenario.project.budget;
  return (
    <dl className="rv-metrics" aria-label="This run so far">
      <div title={`Labor ${money(m.laborCost)} (everyone's allocated days so far) + material ${money(m.materialCost)} (charged when an item enters a stage). Budget ${money(scenario.project.budget)}.`}>
        <dt>Cost so far</dt>
        <dd className={`mono${over ? ' rv-late' : ''}`}>
          {money(m.cost)}
          {over ? ' · over budget' : ''}
        </dd>
      </div>
      <div title="Items somebody has started on that are not finished yet">
        <dt>In progress</dt>
        <dd className="mono">{m.inProgress}</dd>
      </div>
      <div title="Finished items out of all deliverables">
        <dt>Done</dt>
        <dd className="mono">
          {m.done}/{m.total}
        </dd>
      </div>
      <div title="Finished items per week elapsed">
        <dt>Throughput</dt>
        <dd className="mono">{m.throughputPerWeek === null ? '–' : `${m.throughputPerWeek.toFixed(2)}/wk`}</dd>
      </div>
      <div title="Mean days from the start of work on an item to its finish, over the items finished so far">
        <dt>Cycle time</dt>
        <dd className="mono">{m.meanCycleDays === null ? '–' : `${formatDays(m.meanCycleDays)} d`}</dd>
      </div>
      <div title="Share of all hands-on days so far that went into rework passes">
        <dt>Rework</dt>
        <dd className="mono">{share(m.reworkShare)}</dd>
      </div>
      <div title="Mean share of the time so far that each person spent working">
        <dt>Team working</dt>
        <dd className="mono">{share(m.teamBusy)}</dd>
      </div>
    </dl>
  );
}
