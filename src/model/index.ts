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
  MATRIX_SPLIT_ALLOCATION,
} from './presets';
export type { PresetName } from './presets';
export { structureStats } from './structure';
export type { StructureStats } from './structure';
export { validateScenario, isScenarioLike } from './validate';
export type { ValidationIssue } from './validate';

/** Deep copy with a new id, traceable to the original through `basedOn`. */
export function makeVariant(scenario: Scenario, name: string): Scenario {
  const copy = structuredClone(scenario);
  return { ...copy, id: newId('scn'), name, basedOn: scenario.id };
}
