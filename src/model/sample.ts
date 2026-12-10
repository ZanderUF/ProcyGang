/**
 * The starter scenario: a small sensor module with two boards, an enclosure,
 * a test fixture, firmware and documents, built by ten people.
 *
 * Every number here is a hand-entered default (FR-P0: source = "template").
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
        effort: { kind: 'triangular', min: 6, mode: 10, max: 18 },
        defectProb: 0.35,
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
        effort: { kind: 'triangular', min: 2, mode: 4, max: 7 },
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
        effort: { kind: 'triangular', min: 4, mode: 7, max: 12 },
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
        effort: { kind: 'triangular', min: 1, mode: 2, max: 3 },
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
        effort: { kind: 'triangular', min: 1, mode: 2, max: 4 },
        defectProb: 0.1,
      },
      {
        id: 'fw-code',
        name: 'Firmware',
        kind: 'work',
        skill: 'firmware',
        effort: { kind: 'triangular', min: 6, mode: 10, max: 20 },
        defectProb: 0.3,
        reworkEffortFactor: 0.3,
      },
      {
        id: 'fw-review',
        name: 'Code review',
        kind: 'review',
        skill: 'firmware',
        effort: { kind: 'triangular', min: 0.5, mode: 1, max: 2 },
        catchProb: 0.6,
        reworkTo: 'fw-code',
      },
      {
        id: 'fw-integration',
        name: 'Integration test',
        kind: 'test',
        skill: 'test',
        effort: { kind: 'triangular', min: 2, mode: 3, max: 6 },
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
    size: 1,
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
    size: 1,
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
    size: 1.4,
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
    size: 0.6,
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
): Person {
  return {
    id,
    name,
    skill,
    level,
    variability,
    errorFactor,
    costPerDay,
    allocation: 1,
    groupId: ROOT_GROUP_ID,
    secondLeadGroupId: null,
    shared: false,
  };
}

const people: Person[] = [
  person('p-electrical-1', 'Electrical 1', 'electrical', 1.2, 0.2, 0.8, 900),
  person('p-electrical-2', 'Electrical 2', 'electrical', 1.0, 0.25, 1.0, 800),
  person('p-electrical-3', 'Electrical 3', 'electrical', 0.8, 0.35, 1.3, 650),
  person('p-mechanical-1', 'Mechanical 1', 'mechanical', 1.1, 0.2, 0.9, 850),
  person('p-mechanical-2', 'Mechanical 2', 'mechanical', 0.9, 0.3, 1.1, 700),
  person('p-firmware-1', 'Firmware 1', 'firmware', 1.2, 0.2, 0.8, 900),
  person('p-firmware-2', 'Firmware 2', 'firmware', 1.0, 0.25, 1.0, 800),
  person('p-firmware-3', 'Firmware 3', 'firmware', 0.85, 0.35, 1.25, 650),
  person('p-test-1', 'Test 1', 'test', 1.0, 0.25, 1.0, 750),
  person('p-systems-1', 'Systems 1', 'systems', 1.1, 0.2, 0.9, 950),
];

/**
 * Targets and worst values are estimated by hand from mean efforts and lead
 * times (the engine was not available when this was written); they are meant
 * to put this scenario mid-range and should be tuned against real batches.
 */
const scorecard: Scorecard = {
  percentile: 80,
  objectives: [
    {
      id: 'obj-prototype',
      label: 'Time to first prototype',
      metric: 'milestone:first-prototype',
      target: 50,
      worst: 100,
      weight: 3,
    },
    { id: 'obj-finish', label: 'Finish date', metric: 'finishDay', target: 80, worst: 140, weight: 2 },
    { id: 'obj-cost', label: 'Cost', metric: 'cost', target: 120000, worst: 240000, weight: 2 },
    {
      id: 'obj-quality',
      label: 'Quality (escaped defects)',
      metric: 'escapedDefects',
      target: 0,
      worst: 6,
      weight: 2,
    },
    {
      id: 'obj-load',
      label: 'Team load (peak utilization)',
      metric: 'peakUtilization',
      target: 0.7,
      worst: 1,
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
      targetDay: 100,
      budget: 180000,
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
      approvalDaysPerLevel: 2,
      switchingCost: 0.12,
      pooledWaitDays: 2,
      multitaskPenalty: 0.15,
    },
    rules: { assignment: 'fifo', wipPerPerson: 1 },
    scorecard: structuredClone(scorecard),
  };
  return applyOrgPreset(draft, 'matrix');
}
