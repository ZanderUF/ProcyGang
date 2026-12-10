/**
 * The starter scenario: a small sensor module with two boards, an enclosure,
 * a test fixture, firmware and documents, built by eight people over about
 * 35 weeks.
 *
 * Shape of the workload (measured, 1,000 runs per organization preset):
 *  - The two firmware engineers are the busiest function, working about
 *    three quarters of the run; work queues for them at Firmware and Code
 *    review.
 *  - The single systems engineer is the early bottleneck: every deliverable
 *    starts with requirements or a document, so work queues at Requirements
 *    and document Review in the first weeks.
 *  - Hardware people are busy in bursts around the boards and the enclosure;
 *    one electrical and one mechanical engineer give this project half their
 *    time (allocation 0.5).
 *
 * Every number here is a hand-entered default, recorded in `sources` as
 * "template" (FR-P0).
 */
import type {
  Deliverable,
  Milestone,
  Person,
  ProcessFlow,
  Scenario,
  Scorecard,
} from '../engine/types';
import { applyOrgPreset, ROOT_GROUP_ID } from './presets';

const processes: ProcessFlow[] = [
  {
    id: 'hw-board',
    name: 'Board process',
    kind: 'hardware',
    stages: [
      {
        id: 'hw-req',
        name: 'Requirements',
        kind: 'work',
        skill: 'systems',
        effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
        defectProb: 0.1,
      },
      {
        id: 'hw-schematic',
        name: 'Schematic & layout',
        kind: 'work',
        skill: 'electrical',
        effort: { kind: 'triangular', min: 10, mode: 16, max: 26 },
        defectProb: 0.3,
        reworkEffortFactor: 0.4,
      },
      {
        id: 'hw-review',
        name: 'Design review',
        kind: 'gate',
        catchProb: 0.5,
        reworkTo: 'hw-schematic',
      },
      {
        id: 'hw-fab',
        name: 'Fab & assembly',
        kind: 'wait',
        leadTime: { kind: 'lognormal', median: 15, sigma: 0.25 },
        materialCost: 4000,
      },
      {
        id: 'hw-bringup',
        name: 'Bring-up test',
        kind: 'test',
        skill: 'test',
        effort: { kind: 'triangular', min: 4, mode: 6, max: 10 },
        catchProb: 0.8,
        reworkTo: 'hw-schematic',
      },
    ],
  },
  {
    id: 'hw-mech',
    name: 'Mechanical process',
    kind: 'hardware',
    stages: [
      {
        id: 'me-req',
        name: 'Requirements',
        kind: 'work',
        skill: 'systems',
        effort: { kind: 'triangular', min: 1, mode: 1.5, max: 3 },
        defectProb: 0.1,
      },
      {
        id: 'me-design',
        name: 'Mechanical design',
        kind: 'work',
        skill: 'mechanical',
        effort: { kind: 'triangular', min: 10, mode: 15, max: 24 },
        defectProb: 0.25,
        reworkEffortFactor: 0.4,
      },
      {
        id: 'me-review',
        name: 'Design review',
        kind: 'gate',
        catchProb: 0.5,
        reworkTo: 'me-design',
      },
      {
        id: 'me-build',
        name: 'Fabrication',
        kind: 'wait',
        leadTime: { kind: 'lognormal', median: 10, sigma: 0.3 },
        materialCost: 1500,
      },
      {
        id: 'me-fit',
        name: 'Fit check',
        kind: 'test',
        skill: 'mechanical',
        effort: { kind: 'triangular', min: 2, mode: 3, max: 5 },
        catchProb: 0.8,
        reworkTo: 'me-design',
      },
    ],
  },
  {
    id: 'fw',
    name: 'Firmware process',
    kind: 'digital',
    stages: [
      {
        id: 'fw-spec',
        name: 'Firmware spec',
        kind: 'work',
        skill: 'firmware',
        effort: { kind: 'triangular', min: 2, mode: 3, max: 6 },
        defectProb: 0.1,
      },
      {
        id: 'fw-code',
        name: 'Firmware',
        kind: 'work',
        skill: 'firmware',
        effort: { kind: 'triangular', min: 36, mode: 52, max: 80 },
        defectProb: 0.3,
        reworkEffortFactor: 0.3,
      },
      {
        id: 'fw-review',
        name: 'Code review',
        kind: 'review',
        skill: 'firmware',
        effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
        catchProb: 0.6,
        reworkTo: 'fw-code',
      },
      {
        id: 'fw-integration',
        name: 'Integration test',
        kind: 'test',
        skill: 'test',
        effort: { kind: 'triangular', min: 2, mode: 4, max: 7 },
        catchProb: 0.75,
        reworkTo: 'fw-code',
      },
      {
        id: 'fw-release',
        name: 'Release',
        kind: 'work',
        skill: 'firmware',
        effort: { kind: 'fixed', value: 0.5 },
      },
    ],
  },
  {
    id: 'doc',
    name: 'Document process',
    kind: 'digital',
    stages: [
      {
        id: 'doc-draft',
        name: 'Draft',
        kind: 'work',
        skill: 'systems',
        effort: { kind: 'triangular', min: 2, mode: 4, max: 7 },
        defectProb: 0.2,
        reworkEffortFactor: 0.3,
      },
      {
        id: 'doc-review',
        name: 'Review',
        kind: 'review',
        skill: 'systems',
        effort: { kind: 'triangular', min: 0.5, mode: 1, max: 2 },
        catchProb: 0.6,
        reworkTo: 'doc-draft',
      },
      { id: 'doc-approve', name: 'Approve', kind: 'gate', catchProb: 0.3, reworkTo: 'doc-draft' },
    ],
  },
];

const deliverables: Deliverable[] = [
  {
    id: 'req-spec',
    name: 'Requirements spec',
    kind: 'digital',
    type: 'requirements',
    processId: 'doc',
    size: 1,
    dependsOn: [],
  },
  {
    id: 'if-spec',
    name: 'Interface spec',
    kind: 'digital',
    type: 'specification',
    processId: 'doc',
    size: 0.8,
    dependsOn: [],
  },
  {
    id: 'main-board',
    name: 'Main board',
    kind: 'hardware',
    type: 'board',
    processId: 'hw-board',
    size: 1.2,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'hw-schematic' }],
  },
  {
    id: 'sensor-board',
    name: 'Sensor board',
    kind: 'hardware',
    type: 'board',
    processId: 'hw-board',
    size: 0.8,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'hw-schematic' }],
  },
  {
    id: 'enclosure',
    name: 'Enclosure',
    kind: 'hardware',
    type: 'mechanical part',
    processId: 'hw-mech',
    size: 1.5,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'me-design' }],
  },
  {
    id: 'test-fixture',
    name: 'Test fixture',
    kind: 'hardware',
    type: 'fixture',
    processId: 'hw-mech',
    size: 0.6,
    dependsOn: [{ deliverableId: 'if-spec', blockedStageId: 'me-design' }],
  },
  {
    id: 'fw-drivers',
    name: 'Firmware drivers',
    kind: 'digital',
    type: 'firmware',
    processId: 'fw',
    size: 1.4,
    dependsOn: [
      { deliverableId: 'if-spec', blockedStageId: 'fw-code' },
      { deliverableId: 'main-board', upstreamStageId: 'hw-fab', blockedStageId: 'fw-integration' },
    ],
  },
  {
    id: 'fw-app',
    name: 'Firmware application',
    kind: 'digital',
    type: 'firmware',
    processId: 'fw',
    size: 1.5,
    dependsOn: [
      { deliverableId: 'main-board', upstreamStageId: 'hw-fab', blockedStageId: 'fw-integration' },
      { deliverableId: 'fw-drivers', upstreamStageId: 'fw-review', blockedStageId: 'fw-integration' },
    ],
  },
  {
    id: 'test-sw',
    name: 'Test software',
    kind: 'digital',
    type: 'code',
    processId: 'fw',
    size: 1.0,
    dependsOn: [{ deliverableId: 'test-fixture', blockedStageId: 'fw-integration' }],
  },
  {
    id: 'test-report',
    name: 'Test report',
    kind: 'digital',
    type: 'report',
    processId: 'doc',
    size: 0.8,
    dependsOn: [
      { deliverableId: 'main-board' },
      { deliverableId: 'sensor-board' },
      { deliverableId: 'fw-app', upstreamStageId: 'fw-integration' },
    ],
  },
];

const milestones: Milestone[] = [
  {
    id: 'design-freeze',
    name: 'Design freeze',
    conditions: [
      { deliverableId: 'main-board', stageId: 'hw-review' },
      { deliverableId: 'sensor-board', stageId: 'hw-review' },
      { deliverableId: 'enclosure', stageId: 'me-review' },
    ],
  },
  {
    // Every hardware part of the module exists and the main board powers up.
    id: 'first-prototype',
    name: 'First prototype',
    conditions: [
      { deliverableId: 'main-board', stageId: 'hw-bringup' },
      { deliverableId: 'sensor-board', stageId: 'hw-fab' },
      { deliverableId: 'enclosure', stageId: 'me-build' },
    ],
  },
  {
    id: 'release',
    name: 'Release',
    conditions: [
      { deliverableId: 'fw-drivers' },
      { deliverableId: 'fw-app' },
      { deliverableId: 'test-report' },
    ],
  },
];

function person(
  id: string,
  name: string,
  skill: string,
  level: number,
  variability: number,
  errorFactor: number,
  costPerDay: number,
  allocation: number,
): Person {
  return {
    id,
    name,
    skill,
    level,
    variability,
    errorFactor,
    costPerDay,
    allocation,
    groupId: ROOT_GROUP_ID,
    secondLeadGroupId: null,
    shared: false,
  };
}

const people: Person[] = [
  person('p-electrical-1', 'Electrical 1', 'electrical', 1.2, 0.2, 0.8, 900, 1),
  person('p-electrical-2', 'Electrical 2', 'electrical', 0.9, 0.3, 1.2, 700, 0.5),
  person('p-mechanical-1', 'Mechanical 1', 'mechanical', 1.1, 0.2, 0.9, 850, 1),
  person('p-mechanical-2', 'Mechanical 2', 'mechanical', 0.9, 0.3, 1.1, 700, 0.5),
  person('p-firmware-1', 'Firmware 1', 'firmware', 1.2, 0.2, 0.8, 900, 1),
  person('p-firmware-2', 'Firmware 2', 'firmware', 0.95, 0.3, 1.15, 750, 1),
  person('p-test-1', 'Test 1', 'test', 1.0, 0.25, 1.0, 750, 1),
  person('p-systems-1', 'Systems 1', 'systems', 1.1, 0.2, 0.9, 950, 1),
];

/**
 * Tuned against batches of 1,000 runs of each organization preset (seeds
 * 1-1000) so that the sample is neither trivially easy nor hopeless:
 *  - Targets sit where the default matrix organization reaches them in
 *    roughly a quarter to a third of runs; a product team reaches them in most.
 *  - Worst values sit a little beyond the matrix organization's P90.
 *  - Scores come out near 80 (product), 60-65 (hybrid, functional) and 40
 *    (matrix). `model.test.ts` pins these bands loosely.
 * The finish target is the project's target day, so the two never disagree.
 */
const TARGET_DAY = 175;

const scorecard: Scorecard = {
  percentile: 80,
  objectives: [
    {
      id: 'obj-prototype',
      label: 'Time to first prototype',
      metric: 'milestone:first-prototype',
      target: 100,
      worst: 160,
      weight: 3,
    },
    { id: 'obj-finish', label: 'Finish date', metric: 'finishDay', target: TARGET_DAY, worst: 250, weight: 2 },
    { id: 'obj-cost', label: 'Cost', metric: 'cost', target: 950000, worst: 1400000, weight: 2 },
    {
      id: 'obj-quality',
      label: 'Quality (escaped defects)',
      metric: 'escapedDefects',
      target: 0,
      worst: 4,
      weight: 2,
    },
    {
      // 1 = someone fully busy for four weeks with nothing waiting for them;
      // the single systems engineer starts with several items in line.
      id: 'obj-load',
      label: 'Team load (peak four-week load)',
      metric: 'peakUtilization',
      target: 2,
      worst: 7,
      weight: 1,
    },
  ],
};

/** "Sensor module rev B" in a matrix organization. Returns a fresh copy each call. */
export function sampleScenario(): Scenario {
  const draft: Scenario = {
    schemaVersion: 1,
    id: 'sample-sensor-module',
    name: 'Sensor module rev B',
    basedOn: null,
    seed: 1,
    project: {
      name: 'Sensor module rev B',
      targetDay: TARGET_DAY,
      budget: 1050000,
      deliverables: structuredClone(deliverables),
      milestones: structuredClone(milestones),
    },
    processes: structuredClone(processes),
    org: {
      preset: 'custom',
      groups: [],
      people: structuredClone(people),
    },
    effects: {
      handoffDelayDays: 1.5,
      handoffDefectProb: 0.05,
      approvalDaysPerLevel: 3,
      switchingCost: 0.12,
      pooledWaitDays: 1,
      multitaskPenalty: 0.15,
    },
    rules: { assignment: 'fifo', wipPerPerson: 1 },
    scorecard: structuredClone(scorecard),
    sources: { '*': { source: 'template', note: 'Hand-entered defaults of the starter scenario.' } },
  };
  return applyOrgPreset(draft, 'matrix');
}
