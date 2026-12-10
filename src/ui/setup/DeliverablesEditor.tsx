import { Fragment, useContext } from 'react';
import type { ReactNode } from 'react';
import type { Dependency, Deliverable, Scenario } from '../../engine/types';
import {
  ImpactContext,
  ImpactGlyph,
  Input,
  MoreButton,
  ScrollArea,
  SelectField,
  Tag,
  isFilteredOut,
  summariseImpact,
  useFold,
  useInputs,
} from '../components';
import { addDeliverable, patchDeliverable, removeDeliverable } from './setupEdits';
import { hasErrorUnder, issueAt } from './shared';
import type { EditorProps } from './shared';

function stagesOf(scenario: Scenario, deliverableId: string) {
  const d = scenario.project.deliverables.find((x) => x.id === deliverableId);
  return scenario.processes.find((p) => p.id === d?.processId)?.stages ?? [];
}

function describe(scenario: Scenario, d: Deliverable, dep: Dependency): string {
  const up = scenario.project.deliverables.find((x) => x.id === dep.deliverableId);
  const upStage = stagesOf(scenario, dep.deliverableId).find((s) => s.id === dep.upstreamStageId);
  const blocked = stagesOf(scenario, d.id).find((s) => s.id === dep.blockedStageId);
  const what = blocked ? blocked.name : 'Start';
  const until = upStage ? `completes ${upStage.name}` : 'is finished';
  return `${what} waits until ${up?.name ?? '(missing deliverable)'} ${until}`;
}

/**
 * The second line of a deliverable: what it waits for, with "More settings"
 * at its end and the advanced inputs under it when that is open.
 */
function FoldedLine({ paths, of, line, children }: { paths: string[]; of: string; line: ReactNode; children: ReactNode }) {
  const { onlyChanged } = useInputs();
  const fold = useFold(paths);
  return (
    <>
      <div className="dep-line-body">
        {line}
        {onlyChanged ? null : <MoreButton fold={fold} of={of} />}
      </div>
      {onlyChanged ? (
        fold.changed > 0 || fold.problem ? <div className="more-flat dep-more">{children}</div> : null
      ) : fold.open ? (
        <div className="more-body dep-more" id={fold.id}>
          {children}
        </div>
      ) : null}
    </>
  );
}

export function DeliverablesEditor({ scenario, issues, update }: EditorProps) {
  const { catalog, onlyChanged } = useInputs();
  const ranking = useContext(ImpactContext);
  const { deliverables } = scenario.project;
  // The build quantity only multiplies material cost, so it is offered where a stage has one.
  const materialProcesses = new Set(
    scenario.processes.filter((p) => p.stages.some((st) => (st.materialCost ?? 0) > 0)).map((p) => p.id),
  );

  const setDeps = (d: Deliverable, dependsOn: Dependency[]) =>
    update((s) => patchDeliverable(s, d.id, { dependsOn }));

  return (
    <>
      <h2>Deliverables</h2>
      <p className="setup-lead">
        The work products of the project. Each follows a process and its size scales every stage's effort. Under
        More settings: its type, its build quantity (units built per pass, which multiplies every stage's material
        cost) and its dependencies, which hold one of its stages until another deliverable gets far enough.
      </p>
      <ScrollArea className="table-wrap" label="Deliverables table">
        <table className="table table-deliverables">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Kind</th>
              <th scope="col">Process</th>
              <th scope="col" title="Scales the effort of every stage. 1 = nominal.">
                Size
              </th>
            </tr>
          </thead>
          <tbody>
            {deliverables.map((d) => {
              const base = `deliverables.${d.id}`;
              const depError = hasErrorUnder(issues, `${base}.dependsOn`);
              const others = deliverables.filter((x) => x.id !== d.id);
              const own = stagesOf(scenario, d.id);
              // The build quantity only matters where a stage has a material cost.
              const hasQuantity = materialProcesses.has(d.processId) || d.buildQuantity !== undefined;
              const advanced = [`${base}.type`, ...(hasQuantity ? [`${base}.buildQuantity`] : []), `${base}.dependsOn`];
              const all = [`${base}.processId`, `${base}.size`, ...advanced];
              if (onlyChanged && all.every((p) => isFilteredOut(catalog.get(p), true))) return null;
              return (
                <Fragment key={d.id}>
                  <tr className="dep-main">
                    <td style={{ minWidth: 170, width: '30%' }}>
                      <Input path={`${base}.name`} hideLabel required always width="auto" />
                    </td>
                    <td>
                      <div className="dep-kind">
                        <Tag tone={d.kind === 'hardware' ? 'hw' : 'sw'} title="Set by the process it follows">
                          {d.kind === 'hardware' ? '■ Hardware' : '● Digital'}
                        </Tag>
                        <ImpactGlyph summary={summariseImpact(ranking, { under: base })} of={d.name} />
                      </div>
                    </td>
                    <td style={{ minWidth: 170, width: '26%' }}>
                      <Input path={`${base}.processId`} label={`Process of ${d.name}`} hideLabel width="auto" />
                    </td>
                    <td style={{ minWidth: 124, width: 124 }}>
                      <Input path={`${base}.size`} label={`Size of ${d.name}`} hideLabel hint={null} width="auto" />
                    </td>
                  </tr>
                  {/* Its own line under the fields, so the text is never squeezed into a narrow column. */}
                  <tr className="dep-line">
                    <td colSpan={4}>
                      <FoldedLine
                        paths={advanced}
                        of={d.name}
                        line={
                          <>
                        <span className="dep-line-label">Waits for</span>
                        <div className="grow">
                          {d.dependsOn.length === 0 ? (
                            <span className="muted">Nothing: can start on day 0</span>
                          ) : (
                            <ul className="dep-summary">
                              {d.dependsOn.map((dep, i) => (
                                <li key={i}>{describe(scenario, d, dep)}</li>
                              ))}
                            </ul>
                          )}
                          {depError ? (
                            <div className="field-error" role="alert">
                              {issues.find((i) => i.path?.startsWith(`${base}.dependsOn`))?.message}
                            </div>
                          ) : null}
                        </div>
                          </>
                        }
                      >
                        <Input path={`${base}.type`} label="Type" width={170} />
                        {hasQuantity ? <Input path={`${base}.buildQuantity`} /> : null}
                        {onlyChanged ? null : (
                        <Input path={`${base}.dependsOn`} width="100%" hint={null}>
                        <div className="dep-list">
                          {d.dependsOn.map((dep, i) => {
                            const upStages = stagesOf(scenario, dep.deliverableId);
                            const patch = (p: Partial<Dependency>) => {
                              const next: Dependency = { ...dep, ...p };
                              if (next.upstreamStageId === undefined) delete next.upstreamStageId;
                              if (next.blockedStageId === undefined) delete next.blockedStageId;
                              setDeps(d, d.dependsOn.map((x, j) => (j === i ? next : x)));
                            };
                            return (
                              <div className="dep-row" key={i}>
                                <SelectField
                                  label="This stage waits"
                                  width={190}
                                  value={dep.blockedStageId ?? ''}
                                  options={[
                                    { value: '', label: 'Start (first stage)' },
                                    ...own.map((s) => ({ value: s.id, label: s.name })),
                                  ]}
                                  onChange={(v) => patch({ blockedStageId: v === '' ? undefined : v })}
                                />
                                <SelectField
                                  label="until this deliverable"
                                  width={200}
                                  value={dep.deliverableId}
                                  options={others.map((x) => ({ value: x.id, label: x.name }))}
                                  error={issueAt(issues, `${base}.dependsOn.${i}`)}
                                  onChange={(deliverableId) => patch({ deliverableId, upstreamStageId: undefined })}
                                />
                                <SelectField
                                  label="has completed"
                                  width={190}
                                  value={dep.upstreamStageId ?? ''}
                                  options={[
                                    { value: '', label: 'Everything (finished)' },
                                    ...upStages.map((s) => ({ value: s.id, label: s.name })),
                                  ]}
                                  onChange={(v) => patch({ upstreamStageId: v === '' ? undefined : v })}
                                />
                                <button
                                  type="button"
                                  className="btn btn-small btn-danger"
                                  aria-label={`Remove dependency ${i + 1} of ${d.name}`}
                                  onClick={() => setDeps(d, d.dependsOn.filter((_, j) => j !== i))}
                                >
                                  Remove
                                </button>
                              </div>
                            );
                          })}
                          {d.dependsOn.length === 0 ? (
                            <span className="muted">{d.name} can start on day 0 and waits for nothing.</span>
                          ) : null}
                          <div className="row">
                            <button
                              type="button"
                              className="btn btn-small"
                              disabled={others.length === 0}
                              onClick={() => {
                                const first = others[0];
                                if (first) setDeps(d, [...d.dependsOn, { deliverableId: first.id }]);
                              }}
                            >
                              Add dependency
                            </button>
                            <span className="grow" />
                            <button
                              type="button"
                              className="btn btn-small btn-danger"
                              disabled={deliverables.length <= 1}
                              onClick={() => update((s) => removeDeliverable(s, d.id))}
                            >
                              Remove {d.name}
                            </button>
                          </div>
                        </div>
                        </Input>
                        )}
                        {hasQuantity ? null : (
                          <span className="muted grow">
                            No build quantity: no stage of its process has a material cost, so it would change nothing.
                          </span>
                        )}
                      </FoldedLine>
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </ScrollArea>
      <div>
        <button
          type="button"
          className="btn"
          disabled={scenario.processes.length === 0}
          onClick={() => {
            const res = addDeliverable(scenario);
            update(() => res.scenario);
          }}
        >
          Add deliverable
        </button>
      </div>
    </>
  );
}
