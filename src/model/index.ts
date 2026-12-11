import type { Scenario } from '../engine/types';
import { newId } from './ids';

export { newId, slug } from './ids';
export {
  PROJECT_FILE_EXTENSION,
  PROJECT_FILE_FORMAT,
  PROJECT_FILE_VERSION,
  RESULTS_SCHEMA_VERSION,
  SCENARIO_SCHEMA_VERSION,
  buildProjectFile,
  migrate,
  parseProjectFile,
  projectFileName,
  projectName,
  referencedIds,
  remapProjectIds,
  serializeProjectFile,
} from './projectFile';
export type { ParsedProjectFile, Project, ProjectFile, ProjectResults } from './projectFile';
export { sampleScenario } from './sample';
export {
  applyOrgPreset,
  skillLabel,
  skillCounts,
  PRESET_NAMES,
  ROOT_GROUP_ID,
  PRESET_DESCRIPTIONS,
} from './presets';
export type { PresetName } from './presets';
export { structureStats } from './structure';
export type { StructureStats } from './structure';
export { validateScenario, isScenarioLike, distributionIssue } from './validate';
export type { ValidationIssue } from './validate';
export { inputSource, markManual } from './sources';
export {
  processToText,
  parseProcessText,
  scenarioToMermaid,
  sameProcess,
  stageKeys,
  PROCESS_TEMPLATES,
} from './processText';
export type { ProcessTextError, ProcessTextResult, ProcessTextOptions, ProcessTemplate } from './processText';
export {
  MAX_SEED,
  MAX_VARIABILITY,
  MAX_TARGET_DAY,
  MAX_BUDGET,
  MAX_SIZE,
  MAX_BUILD_QUANTITY,
  MAX_COST_PER_DAY,
  MAX_MATERIAL_COST,
  formatLimit,
} from './limits';
export {
  DEFAULT_BUILD_QUANTITY,
  DEFAULT_CATCH_PROB,
  DEFAULT_DEFECT_PROB,
  DEFAULT_DELIVERABLE_SIZE,
  DEFAULT_EFFECTS,
  DEFAULT_GROUP_CAN_APPROVE_GATES,
  DEFAULT_OBJECTIVE_WEIGHT,
  DEFAULT_PERSON,
  DEFAULT_RULES,
  DEFAULT_SCORE_PERCENTILE,
  DEFAULT_STAGE_KIND,
  FALLBACK_SKILL,
  defaultEffort,
  defaultLeadTime,
  defaultObjectiveWorst,
  stageKindPatch,
} from './defaults';
export { clearStageRefs } from './stageRefs';
export {
  BASIC_FIELDS,
  listInputs,
  readInputs,
  getInput,
  setInput,
  defaultValue,
  isChanged,
  formatInputValue,
  numericVariants,
  diffInputs,
} from './inputs';
export type {
  InputDef,
  InputDiff,
  InputGroup,
  InputKind,
  InputOption,
  InputTier,
  SetupTab,
} from './inputs';

export {
  SENSITIVITY_DEFAULTS,
  INPUT_GROUP_LABELS,
  sensitivitySteps,
  runSensitivity,
  rollupByEntity,
  rollupByGroup,
  sensitivityRanks,
} from './sensitivity';
export type {
  SensitivityOptions,
  SensitivityResult,
  SensitivityProgress,
  SensitivityLevel,
  SensitivityRollup,
  SensitivityDirection,
  InputSensitivity,
  MetricShift,
  SkippedInput,
} from './sensitivity';

/** Deep copy with a new id, traceable to the original through `basedOn`. */
export function makeVariant(scenario: Scenario, name: string): Scenario {
  const copy = structuredClone(scenario);
  return { ...copy, id: newId('scn'), name, basedOn: scenario.id };
}
