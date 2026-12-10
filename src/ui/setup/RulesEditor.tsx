import { Fragment } from 'react';
import type { StageKind } from '../../engine/types';
import { formatInputValue } from '../../model';
import {
  Input,
  MoreButton,
  MoreSettings,
  ScrollArea,
  formatNumber,
  isFilteredOut,
  plural,
  useFold,
  useInputs,
} from '../components';
import { hasErrorUnder } from './shared';
import type { EditorProps } from './shared';

/** What each serving order does, under its name from the input catalog. */
const POLICY_NOTE: Readonly<Record<string, string>> = {
  fifo: 'A free person takes the item that has waited longest.',
  'smallest-first': 'A free person takes the item with the least effort left.',
  'most-blocking-first': 'A free person takes the item that most other deliverables are waiting on.',
};

const KIND_LABEL: Record<StageKind, string> = {
  work: 'Work',
  review: 'Review',
  test: 'Test',
  gate: 'Gate (approval)',
  wait: 'Wait (lead time)',
};

export function RulesEditor({ scenario, issues }: EditorProps) {
  const { rules, effects } = scenario;
  const { catalog, onlyChanged } = useInputs();
  const stagePaths = scenario.processes.flatMap((proc) =>
    proc.stages.map((stage) => `processes.${proc.id}.stages.${stage.id}`),
  );
  // The columns of the table that are advanced inputs: one fold for the whole table.
  const advancedPaths = stagePaths.flatMap((sp) => [`${sp}.reworkTo`, `${sp}.wipLimit`]);
  const fold = useFold(advancedPaths);
  const wide = fold.open || onlyChanged;
  const columns = wide ? 6 : 4;
  const assignment = catalog.get('rules.assignment');
  const wip = catalog.get('rules.wipPerPerson');
  const shown = (sp: string) =>
    !onlyChanged ||
    [`${sp}.catchProb`, `${sp}.reworkTo`, `${sp}.wipLimit`].some((p) => !isFilteredOut(catalog.get(p), true));
  const anyRow = stagePaths.some(shown);
  return (
    <>
      <h2>Rules</h2>
      <p className="setup-lead">
        How waiting work is handed to people, and what each stage does when it finds a defect. The strength of the
        organization effects is in the Organization view.
      </p>
      <div className="card">
        <h3 className="section-title">For the whole scenario</h3>
        <div className="muted">
          {assignment ? formatInputValue(assignment.def, assignment.value) : '–'} ·{' '}
          {plural(rules.wipPerPerson, 'item')} per person at once
        </div>
        <MoreSettings paths={['rules.assignment', 'rules.wipPerPerson']} of="the whole scenario">
          <Input path="rules.assignment" width={240} hint={POLICY_NOTE[rules.assignment]} />
          <Input
            path="rules.wipPerPerson"
            width={200}
            hint={
              rules.wipPerPerson <= 1
                ? '1 = no multitasking'
                : `Each extra item slows a person by ${formatNumber(effects.multitaskPenalty * 100, 0)}% (multitasking penalty)`
            }
          />
        </MoreSettings>
        {onlyChanged && !assignment?.changed && !wip?.changed ? (
          <div className="muted">Both are at their default.</div>
        ) : null}
      </div>
      {onlyChanged ? null : (
        <div className="row" style={{ alignItems: 'center' }}>
          <MoreButton fold={fold} noun="columns" of="the stage table" />
          <span className="muted">
            {fold.open ? 'Rework target and WIP limit of every stage are shown.' : 'Rework target and WIP limit of every stage.'}
          </span>
        </div>
      )}
      <ScrollArea className="table-wrap" label="Rules of every stage">
        <table className="table table-rules" id={fold.id}>
          <caption className="sr-only">Rules of every stage, by process</caption>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Kind</th>
              <th scope="col">Done by</th>
              <th scope="col" title="Chance that this stage catches each defect on the item">
                Chance to catch each defect
              </th>
              {wide ? (
                <>
                  <th scope="col" title="Where the item goes back to when a defect is caught here">
                    On a caught defect, rework from
                  </th>
                  <th scope="col" title="Most items in this stage at once. Empty = no limit.">
                    Items at once (WIP limit)
                  </th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {!anyRow ? (
              <tr>
                <td colSpan={columns} className="muted">
                  Every stage is at its defaults here.
                </td>
              </tr>
            ) : null}
            {scenario.processes.map((proc) => (
              <Fragment key={proc.id}>
                <tr className="rules-proc" hidden={!proc.stages.some((st) => shown(`processes.${proc.id}.stages.${st.id}`))}>
                  <td colSpan={columns}>
                    {proc.name}{' '}
                    <small>
                      {proc.kind === 'hardware' ? '■ hardware' : '● digital'} · {plural(proc.stages.length, 'stage')}
                    </small>
                  </td>
                </tr>
                {proc.stages.map((stage, index) => {
                  const sp = `processes.${proc.id}.stages.${stage.id}`;
                  const checks = stage.kind === 'review' || stage.kind === 'test' || stage.kind === 'gate';
                  if (!shown(sp)) return null;
                  return (
                    <tr key={stage.id}>
                      <th scope="row" style={{ fontWeight: 500, color: 'var(--ink)', fontSize: 13 }}>
                        <span className="cell-text">
                          {index + 1}. {stage.name}
                          {hasErrorUnder(issues, sp) ? <span className="tab-flag"> (!)</span> : null}
                        </span>
                      </th>
                      <td>
                        <span className="cell-text">{KIND_LABEL[stage.kind]}</span>
                      </td>
                      <td>
                        <span className="cell-text">
                          {stage.kind === 'gate'
                            ? 'the leads who approve'
                            : stage.kind === 'wait'
                              ? 'nobody'
                              : `one person: ${stage.skill ?? 'no skill set'}`}
                        </span>
                      </td>
                      <td style={{ width: 170, minWidth: 150 }}>
                        {checks ? (
                          <Input
                            path={`${sp}.catchProb`}
                            label={`Catch probability of ${stage.name} in ${proc.name}`}
                            hideLabel
                            hint={null}
                            width="auto"
                          />
                        ) : (
                          <span className="cell-text muted">does not check</span>
                        )}
                      </td>
                      {wide ? (
                        <>
                          <td style={{ minWidth: 170 }}>
                            {checks ? (
                              <Input
                                path={`${sp}.reworkTo`}
                                label={`Rework target of ${stage.name} in ${proc.name}`}
                                hideLabel
                                width="auto"
                              />
                            ) : (
                              <span className="cell-text muted">–</span>
                            )}
                          </td>
                          <td style={{ width: 150, minWidth: 130 }}>
                            <Input
                              path={`${sp}.wipLimit`}
                              label={`WIP limit of ${stage.name} in ${proc.name}`}
                              hideLabel
                              hint={null}
                              width="auto"
                            />
                          </td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </ScrollArea>
      <div className="card">
        <h3 className="section-title">What the model does not have yet</h3>
        <div className="muted">
          One serving order and one items-per-person limit apply to every process and every group. A review or test is
          done by one person with the stage's skill, who may be the person who did the work. A caught defect either
          sends the item back to the chosen stage or, with no rework target, is removed at no cost; there are no
          required reviewers, pass criteria or per-team rules.
        </div>
      </div>
    </>
  );
}
