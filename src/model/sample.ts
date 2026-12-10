/**
 * The starter scenario: a small sensor module with three boards, three
 * mechanical parts, firmware and documents, built by eight people over about
 * 40 weeks.
 *
 * Shape of the workload (measured, 1,000 runs per organization preset):
 *  - In a product team seven of the eight people are busy 55-67% of the run.
 *    Hardware work starts on day 0 and runs alongside the firmware, so no
 *    function sits idle while another finishes.
 *  - One electrical and one mechanical engineer give this project half their
 *    time (allocation 0.5), and the lead electrical and mechanical engineers
 *    70% and 80%.
 *  - The single test engineer is needed in bursts (about a quarter of the
 *    run): board bring-up, integration tests and document reviews arrive
 *    together in the second half. Larger test tasks were tried and pushed that
 *    person's peak four-week load to 300-400% in every structure.
 *  - Work queues for the two firmware engineers (three firmware items, one
 *    waits) and for the electrical engineers (the fit check of each
 *    mechanical part waits behind board design).
 *  - Peak four-week load is driven by the single test and systems engineers.
 *    As shared specialists (functional, matrix, hybrid) every assignment
 *    costs them a pooled wait and a hand-off, so the same work piles higher.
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
        id: 'hw-schematic',
        name: 'Schematic & layout',
        kind: 'work',
        skill: 'electrical',
        effort: { kind: 'triangular', min: 28, mode: 42, max: 64 },
        defectProb: 0.2,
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
        effort: { kind: 'triangular', min: 3, mode: 5, max: 8 },
        catchProb: 0.75,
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
        id: 'me-design',
        name: 'Mechanical design',
        kind: 'work',
        skill: 'mechanical',
        effort: { kind: 'triangular', min: 25, mode: 38, max: 58 },
        defectProb: 0.2,
        reworkEffortFactor: 0.4,
      },
      {
        id: 'me-check',
        name: 'Electrical fit check',
        kind: 'review',
        skill: 'electrical',
        effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
        catchProb: 0.4,
        reworkTo: 'me-design',
      },
      {
        id: 'me-review',
        name: 'Design review',
        kind: 'gate',
        catchProb: 0.4,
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
        name: 'Fit test',
        kind: 'test',
        skill: 'mechanical',
        effort: { kind: 'triangular', min: 3, mode: 5, max: 8 },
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
        id: 'fw-spec-review',
        name: 'Spec review',
        kind: 'gate',
        catchProb: 0.3,
        reworkTo: 'fw-spec',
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
        effort: { kind: 'triangular', min: 3, mode: 4, max: 7 },
        catchProb: 0.75,
        reworkTo: 'fw-code',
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
        effort: { kind: 'triangular', min: 12, mode: 18, max: 28 },
        defectProb: 0.2,
        reworkEffortFactor: 0.3,
      },
      {
        id: 'doc-review',
        name: 'Review',
        kind: 'review',
        skill: 'test',
        effort: { kind: 'triangular', min: 1, mode: 2, max: 3 },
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
    size: 0.8,
    dependsOn: [],
  },
  {
    id: 'if-spec',
    name: 'Interface spec',
    kind: 'digital',
    type: 'specification',
    processId: 'doc',
    size: 0.8,
    dependsOn: [{ deliverableId: 'req-spec', upstreamStageId: 'doc-draft' }],
  },
  {
    id: 'test-plan',
    name: 'Test plan',
    kind: 'digital',
    type: 'plan',
    processId: 'doc',
    size: 1.2,
    dependsOn: [{ deliverableId: 'req-spec' }],
  },
  {
    id: 'main-board',
    name: 'Main board',
    kind: 'hardware',
    type: 'board',
    processId: 'hw-board',
    size: 1.2,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'hw-review' }],
  },
  {
    id: 'sensor-board',
    name: 'Sensor board',
    kind: 'hardware',
    type: 'board',
    processId: 'hw-board',
    size: 0.8,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'hw-review' }],
  },
  {
    id: 'power-board',
    name: 'Power board',
    kind: 'hardware',
    type: 'board',
    processId: 'hw-board',
    size: 0.9,
    dependsOn: [
      { deliverableId: 'main-board', upstreamStageId: 'hw-review' },
      { deliverableId: 'if-spec', blockedStageId: 'hw-review' },
    ],
  },
  {
    id: 'enclosure',
    name: 'Enclosure',
    kind: 'hardware',
    type: 'mechanical part',
    processId: 'hw-mech',
    size: 1.5,
    dependsOn: [{ deliverableId: 'req-spec', blockedStageId: 'me-review' }],
  },
  {
    id: 'test-fixture',
    name: 'Test fixture',
    kind: 'hardware',
    type: 'fixture',
    processId: 'hw-mech',
    size: 0.7,
    dependsOn: [{ deliverableId: 'if-spec', blockedStageId: 'me-review' }],
  },
  {
    id: 'heat-sink',
    name: 'Heat sink & brackets',
    kind: 'hardware',
    type: 'mechanical part',
    processId: 'hw-mech',
    size: 0.9,
    dependsOn: [{ deliverableId: 'main-board', upstreamStageId: 'hw-review' }],
  },
  {
    id: 'design-desc',
    name: 'Design description',
    kind: 'digital',
    type: 'specification',
    processId: 'doc',
    size: 1.4,
    dependsOn: [{ deliverableId: 'main-board', upstreamStageId: 'hw-review' }],
  },
  {
    id: 'user-guide',
    name: 'User guide',
    kind: 'digital',
    type: 'manual',
    processId: 'doc',
    size: 1.2,
    dependsOn: [{ deliverableId: 'fw-app', upstreamStageId: 'fw-review' }],
  },
  {
    id: 'fw-drivers',
    name: 'Firmware drivers',
    kind: 'digital',
    type: 'firmware',
    processId: 'fw',
    size: 1.4,
    dependsOn: [
      { deliverableId: 'if-spec', blockedStageId: 'fw-integration' },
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
    dependsOn: [
      { deliverableId: 'if-spec', upstreamStageId: 'doc-draft' },
      { deliverableId: 'test-fixture', blockedStageId: 'fw-integration' },
    ],
  },
  {
    id: 'test-report',
    name: 'Test report',
    kind: 'digital',
    type: 'report',
    processId: 'doc',
    size: 0.5,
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
  person('p-electrical-1', 'Electrical 1', 'electrical', 1.2, 0.2, 0.8, 900, 0.7),
  person('p-electrical-2', 'Electrical 2', 'electrical', 0.9, 0.3, 1.2, 700, 0.5),
  person('p-mechanical-1', 'Mechanical 1', 'mechanical', 1.1, 0.2, 0.9, 850, 0.8),
  person('p-mechanical-2', 'Mechanical 2', 'mechanical', 0.9, 0.3, 1.1, 700, 0.5),
  person('p-firmware-1', 'Firmware 1', 'firmware', 1.2, 0.2, 0.8, 900, 1),
  person('p-firmware-2', 'Firmware 2', 'firmware', 0.95, 0.3, 1.15, 750, 1),
  person('p-test-1', 'Test 1', 'test', 1.0, 0.25, 1.0, 750, 1),
  person('p-systems-1', 'Systems 1', 'systems', 1.1, 0.2, 0.9, 950, 1),
];

/**
 * Tuned against batches of 1,000 runs of each organization preset (seeds
 * 1-1000) so that the sample is neither trivially easy nor hopeless:
 *  - Day and cost targets sit where a product team reaches them in roughly
 *    60-70% of runs and the default matrix organization in 15-40%.
 *  - Worst values sit near the matrix organization's P90.
 *  - The load target (250%) is reached by a product team in about 83% of
 *    runs, so it scores 100 there at P80, and in 58-68% of runs elsewhere.
 *  - Scores come out near 76 (product), 70 (hybrid), 63 (functional) and 38
 *    (matrix). `sample.tuning.test.ts` pins these bands loosely.
 * The finish target is the project's target day, so the two never disagree.
 */
const TARGET_DAY = 200;

const scorecard: Scorecard = {
  percentile: 80,
  objectives: [
    {
      id: 'obj-prototype',
      label: 'Time to first prototype',
      metric: 'milestone:first-prototype',
      target: 130,
      worst: 190,
      weight: 3,
    },
    { id: 'obj-finish', label: 'Finish date', metric: 'finishDay', target: TARGET_DAY, worst: 280, weight: 2 },
    { id: 'obj-cost', label: 'Cost', metric: 'cost', target: 1100000, worst: 1550000, weight: 2 },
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
      // 2.5 = on average one and a half more items waiting in line.
      id: 'obj-load',
      label: 'Team load (peak four-week load)',
      metric: 'peakUtilization',
      target: 2.5,
      worst: 4.5,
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
      budget: 1200000,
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
