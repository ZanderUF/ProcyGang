import { Fragment, useState } from 'react';
import type { Dependency, Deliverable, Scenario } from '../../engine/types';
import { MAX_BUILD_QUANTITY, MAX_SIZE } from '../../model';
import { NumberField, ScrollArea, SelectField, Tag, TextField } from '../components';
import { addDeliverable, patchDeliverable, removeDeliverable, setDeliverableProcess } from './setupEdits';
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

export function DeliverablesEditor({ scenario, issues, update }: EditorProps) {
  const [open, setOpen] = useState<string | null>(null);
  const { deliverables } = scenario.project;
  const processOptions = scenario.processes.map((p) => ({ value: p.id, label: p.name }));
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
        The work products of the project. Each follows a process; its size scales every stage's effort, and its
        build quantity (units built per pass, 1 if left empty) multiplies every stage's material cost. A dependency
        holds one of its stages until another deliverable gets far enough.
      </p>
      <ScrollArea className="table-wrap" label="Deliverables table">
        <table className="table table-deliverables">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Kind</th>
              <th scope="col">Type</th>
              <th scope="col">Process</th>
              <th scope="col" title="Scales the effort of every stage. 1 = nominal.">
                Size
              </th>
              <th scope="col" title="Units built on each pass. Multiplies the material cost of a stage every time the deliverable enters it.">
                Build quantity
              </th>
            </tr>
          </thead>
          <tbody>
            {deliverables.map((d) => {
              const base = `deliverables.${d.id}`;
              const depError = hasErrorUnder(issues, `${base}.dependsOn`);
              const isOpen = open === d.id;
              const others = deliverables.filter((x) => x.id !== d.id);
              const own = stagesOf(scenario, d.id);
              return (
                <Fragment key={d.id}>
                  <tr className="dep-main">
                    <td style={{ minWidth: 150, width: '22%' }}>
                      <TextField
                        label="Name"
                        hideLabel
                        required
                        value={d.name}
                        onCommit={(name) => update((s) => patchDeliverable(s, d.id, { name }))}
                      />
                    </td>
                    <td>
                      <div style={{ paddingTop: 5 }}>
                        <Tag tone={d.kind === 'hardware' ? 'hw' : 'sw'} title="Set by the process it follows">
                          {d.kind === 'hardware' ? '■ Hardware' : '● Digital'}
                        </Tag>
                      </div>
                    </td>
                    <td style={{ minWidth: 100 }}>
                      <TextField
                        label={`Type of ${d.name}`}
                        hideLabel
                        value={d.type}
                        onCommit={(type) => update((s) => patchDeliverable(s, d.id, { type }))}
                      />
                    </td>
                    <td style={{ minWidth: 150, width: '18%' }}>
                      <SelectField
                        label={`Process of ${d.name}`}
                        hideLabel
                        value={d.processId}
                        options={processOptions}
                        error={issueAt(issues, `${base}.processId`)}
                        onChange={(processId) => update((s) => setDeliverableProcess(s, d.id, processId))}
                      />
                    </td>
                    <td style={{ minWidth: 72, width: 72 }}>
                      <NumberField
                        label={`Size of ${d.name}`}
                        hideLabel
                        min={0.05}
                        max={MAX_SIZE}
                        step={0.1}
                        value={d.size}
                        error={issueAt(issues, `${base}.size`)}
                        onCommit={(size) => update((s) => patchDeliverable(s, d.id, { size }))}
                      />
                    </td>
                    <td style={{ minWidth: 84, width: 84 }}>
                      {materialProcesses.has(d.processId) || d.buildQuantity !== undefined ? (
                        <NumberField
                          label={`Build quantity of ${d.name}`}
                          hideLabel
                          min={1}
                          max={MAX_BUILD_QUANTITY}
                          integer
                          step={1}
                          placeholder="1"
                          value={d.buildQuantity}
                          error={issueAt(issues, `${base}.buildQuantity`)}
                          onCommit={(n) =>
                            update((s) => patchDeliverable(s, d.id, { buildQuantity: n === 1 ? undefined : n }))
                          }
                          onClear={() => update((s) => patchDeliverable(s, d.id, { buildQuantity: undefined }))}
                        />
                      ) : (
                        <span className="cell-text muted" title="No stage of its process has a material cost, so a quantity would change nothing.">
                          no material
                        </span>
                      )}
                    </td>
                  </tr>
                  {/* Its own line under the fields, so the text is never squeezed into a narrow column. */}
                  <tr className="dep-line">
                    <td colSpan={6}>
                      <div className="dep-line-body">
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
                        <button
                          type="button"
                          className="btn btn-small"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? 'Close' : 'Edit'} dependencies of ${d.name}`}
                          onClick={() => setOpen(isOpen ? null : d.id)}
                        >
                          {isOpen ? 'Close' : 'Edit dependencies'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="sub">
                      <td colSpan={6}>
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
                              onClick={() => {
                                setOpen(null);
                                update((s) => removeDeliverable(s, d.id));
                              }}
                            >
                              Remove {d.name}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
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
