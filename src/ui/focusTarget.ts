/**
 * Where an input is edited, worked out from its path: the view, the Setup
 * section, and what has to be selected there for its field to be on screen.
 * `focusInput` of the app store acts on it. Pure: see focusTarget.test.ts.
 */
import type { Scenario } from '../engine/types';
import { listInputs } from '../model';
import type { InputDef, SetupTab } from '../model';
import { locateIssue } from './setup/shared';

/** The person or group selected in the Organization view. */
export type OrgSelection = { kind: 'person'; id: string } | { kind: 'group'; id: string } | null;

export interface FocusTarget {
  view: 'setup' | 'org';
  /** The Setup section; undefined for the Organization view. */
  tab?: SetupTab;
  /** The process, and the stage of it, to open under Setup › Processes. */
  processId?: string;
  stageId?: string | null;
  /** The person or group to select in the Organization view. */
  org?: OrgSelection;
  /**
   * The catalog path of the field to scroll to and focus; null when the path
   * names a place (an entity, a section) but no single field.
   */
  field: string | null;
}

function targetOf(def: InputDef, field: string | null): FocusTarget {
  const { where } = def;
  const target: FocusTarget = { view: where.view, field };
  if (where.view === 'setup' && where.tab !== undefined) target.tab = where.tab;
  if (def.group === 'stage' && where.parentId !== undefined) {
    target.processId = where.parentId;
    target.stageId = where.entityId ?? null;
  } else if (def.group === 'process' && where.entityId !== undefined) {
    target.processId = where.entityId;
  } else if ((def.group === 'person' || def.group === 'group') && where.entityId !== undefined) {
    target.org = { kind: def.group, id: where.entityId };
  }
  return target;
}

/**
 * The place of `path` in `scenario`. The path is a catalog path
 * ("org.people.p-1.allocation"), the path of an entity ("org.people.p-1":
 * the entity is selected, no field is focused), or the path of a validation
 * issue, which may point inside an input ("deliverables.d.dependsOn.0": the
 * input around it is the field). Null when it names nothing that can be opened.
 */
export function focusTarget(scenario: Scenario, path: string): FocusTarget | null {
  const defs = listInputs(scenario);
  const byPath = new Map(defs.map((d) => [d.path, d]));
  const segments = path.split('.');
  for (let n = segments.length; n > 0; n--) {
    const candidate = segments.slice(0, n).join('.');
    const def = byPath.get(candidate);
    if (def) return targetOf(def, def.path);
    // An entity with an id (a stage, a person): select it. Not "scorecard" or "project", which are sections.
    const ofEntity = defs.find((d) => d.entityPath === candidate && d.where.entityId !== undefined);
    if (ofEntity) return targetOf(ofEntity, null);
  }
  const place = locateIssue(path);
  if (!place) return null;
  if (place.tab === 'org') return { view: 'org', field: null };
  const target: FocusTarget = { view: 'setup', tab: place.tab, field: null };
  if (place.processId !== undefined) {
    target.processId = place.processId;
    target.stageId = place.stageId ?? null;
  }
  return target;
}
