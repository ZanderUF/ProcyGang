/**
 * The one-line help under an input, by `group.field` of the input catalog.
 * The catalog has the label, unit and limits; this has the sentence that says
 * what the input does. An editor can pass its own hint where the text depends
 * on the scenario.
 */
import type { InputDef } from '../../model';

const HINTS: Readonly<Record<string, string>> = {
  'project.budget': 'Labor plus material',
  'deliverable.size': 'Scales the effort of every stage. 1 = nominal',
  'deliverable.buildQuantity': 'Units built per pass; multiplies material cost',
  'stage.defectProb': 'Chance one pass adds a hidden defect',
  'stage.catchProb': 'Chance each hidden defect is found here',
  'stage.reworkEffortFactor': 'Effort of repeat passes',
  'stage.materialCost': 'Charged on each entry',
  'stage.wipLimit': 'Items at once; empty = no limit',
  'person.skill': 'Matches the skill a stage needs',
  'person.level': '1 = nominal, 1.25 = 25% faster',
  'person.costPerDay': 'Cost units for a full day',
  'person.variability': 'Spread of task durations, about 0.1 to 0.4',
  'person.errorFactor': "Multiplies each stage's defect chance",
  'group.canApproveGates': 'If not, a gate climbs to the next group up, adding an approval level.',
  'orgEffects.handoffDelayDays':
    'Average wait when work passes between people in unconnected groups; half of it through a shared second lead.',
  'orgEffects.handoffDefectProb': 'Added chance of a defect in the work that receives a hand-off.',
  'orgEffects.approvalDaysPerLevel': 'Average days a gate takes for each level that has to sign it off.',
  'orgEffects.switchingCost': 'Share of capacity a person loses by answering to two leads.',
  'orgEffects.pooledWaitDays': 'Average extra wait before a shared specialist starts each assignment.',
  'orgEffects.multitaskPenalty':
    'Speed lost for each extra item a person works on at once (items per person is in Setup, Rules).',
  'orgEffects.gateVariability':
    'How much the time of one gate differs from the average. 0 = every gate takes exactly the average; 0.3 is typical.',
  'scorecard.percentile': 'A higher percentile rewards configurations with fewer bad surprises',
};

export function inputHint(def: InputDef): string | undefined {
  return HINTS[`${def.group}.${def.field}`];
}
