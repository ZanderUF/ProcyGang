/** A small, fixed scenario for the edit-function tests. Not used by the app. */
import type { Scenario } from '../../engine/types';
import { sampleScenario } from '../../model';

/**
 * Two processes, three deliverables, one milestone, a three-level organization:
 *
 *   hw process:  design (work, ee) > review (gate, rework to design) > fab (wait) > test (test, rework to design)
 *   doc process: draft (work, sys) > check (review, rework to draft)
 *
 *   board (hw), spec (doc), manual (doc; its `check` waits until board completes `fab`, and it starts after spec)
 *
 *   top > electrical (ee-1, ee-2), top > systems (sys-1) > writers (nobody), top > project (second lead of ee-1)
 */
export function fixtureScenario(): Scenario {
  const defaults = sampleScenario();
  return {
    schemaVersion: 1,
    id: 'fx',
    name: 'Fixture',
    basedOn: null,
    seed: 7,
    project: {
      name: 'Fixture project',
      targetDay: 40,
      budget: 50000,
      deliverables: [
        { id: 'board', name: 'Board', kind: 'hardware', type: 'board', processId: 'hw', size: 1, dependsOn: [] },
        { id: 'spec', name: 'Spec', kind: 'digital', type: 'document', processId: 'doc', size: 1, dependsOn: [] },
        {
          id: 'manual',
          name: 'Manual',
          kind: 'digital',
          type: 'document',
          processId: 'doc',
          size: 0.5,
          dependsOn: [
            { deliverableId: 'board', upstreamStageId: 'fab', blockedStageId: 'check' },
            { deliverableId: 'spec' },
          ],
        },
      ],
      milestones: [
        {
          id: 'built',
          name: 'Built',
          conditions: [{ deliverableId: 'board', stageId: 'fab' }, { deliverableId: 'manual', stageId: 'check' }, { deliverableId: 'spec' }],
        },
      ],
    },
    processes: [
      {
        id: 'hw',
        name: 'Hardware process',
        kind: 'hardware',
        stages: [
          { id: 'design', name: 'Design', kind: 'work', skill: 'ee', effort: { kind: 'fixed', value: 3 }, defectProb: 0.2 },
          { id: 'review', name: 'Review', kind: 'gate', catchProb: 0.5, reworkTo: 'design' },
          { id: 'fab', name: 'Fab', kind: 'wait', leadTime: { kind: 'fixed', value: 5 }, materialCost: 1000 },
          { id: 'test', name: 'Test', kind: 'test', skill: 'ee', effort: { kind: 'fixed', value: 1 }, catchProb: 0.8, reworkTo: 'design' },
        ],
      },
      {
        id: 'doc',
        name: 'Document process',
        kind: 'digital',
        stages: [
          { id: 'draft', name: 'Draft', kind: 'work', skill: 'sys', effort: { kind: 'fixed', value: 2 }, defectProb: 0.1 },
          { id: 'check', name: 'Check', kind: 'review', skill: 'sys', effort: { kind: 'fixed', value: 1 }, catchProb: 0.6, reworkTo: 'draft' },
        ],
      },
    ],
    org: {
      preset: 'matrix',
      groups: [
        { id: 'top', name: 'Head of engineering', kind: 'root', parentId: null, leadTitle: 'Head of engineering', canApproveGates: true },
        { id: 'g-ee', name: 'Electrical', kind: 'function', parentId: 'top', leadTitle: 'Electrical lead', canApproveGates: false },
        { id: 'g-sys', name: 'Systems', kind: 'function', parentId: 'top', leadTitle: 'Systems lead', canApproveGates: false },
        { id: 'g-proj', name: 'Gateway', kind: 'project', parentId: 'top', leadTitle: 'Project lead', canApproveGates: false },
      ],
      people: [
        person('ee-1', 'EE 1', 'ee', 'g-ee', 'g-proj'),
        person('ee-2', 'EE 2', 'ee', 'g-ee', null),
        person('sys-1', 'Sys 1', 'sys', 'g-sys', null),
      ],
    },
    effects: defaults.effects,
    rules: defaults.rules,
    scorecard: {
      percentile: 80,
      objectives: [
        { id: 'o-finish', label: 'Finish', metric: 'finishDay', target: 40, worst: 60, weight: 1 },
        { id: 'o-built', label: 'Built', metric: 'milestone:built', target: 20, worst: 40, weight: 1 },
      ],
    },
  };
}

function person(id: string, name: string, skill: string, groupId: string, secondLeadGroupId: string | null) {
  return {
    id,
    name,
    skill,
    level: 1,
    variability: 0.2,
    errorFactor: 1,
    allocation: 1,
    costPerDay: 800,
    groupId,
    secondLeadGroupId,
    shared: false,
  };
}
