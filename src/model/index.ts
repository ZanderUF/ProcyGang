import type { Scenario } from '../engine/types';
import { newId } from './ids';

export { newId, slug } from './ids';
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

/** Deep copy with a new id, traceable to the original through `basedOn`. */
export function makeVariant(scenario: Scenario, name: string): Scenario {
  const copy = structuredClone(scenario);
  return { ...copy, id: newId('scn'), name, basedOn: scenario.id };
}
