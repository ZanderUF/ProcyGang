/**
 * The input catalog as the editors read it: every input of a scenario with
 * its value, its default, whether it is changed and its validation message,
 * built once per scenario. Pure, no React: see catalog.test.ts.
 */
import type { Scenario } from '../../engine/types';
import { defaultValue, listInputs, readInputs } from '../../model';
import type { InputDef, ValidationIssue } from '../../model';

export interface CatalogItem {
  def: InputDef;
  /** The value as the editor shows it (`getInput`). */
  value: unknown;
  /** The default (`defaultValue`); undefined when the input has none. */
  fallback: unknown;
  /** Whether the value differs from the default (`isChanged`). Never true without a default. */
  changed: boolean;
  /** Message of the first validation issue at exactly this input. */
  error?: string;
  /** Whether an error (not a warning) sits at or under this input. */
  invalid: boolean;
}

export type Catalog = ReadonlyMap<string, CatalogItem>;

/** Deep comparison in which numbers that differ only by rounding noise are equal: the comparison of `isChanged`. */
export function sameInputValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameInputValue(x, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (!sameInputValue(ra[k], rb[k])) return false;
  }
  return true;
}

/** Every input of the scenario by path, in the reading order of `listInputs`. */
export function buildCatalog(scenario: Scenario, issues: readonly ValidationIssue[] = []): Map<string, CatalogItem> {
  const values = readInputs(scenario);
  const firstIssue = new Map<string, string>();
  const errorPaths: string[] = [];
  for (const issue of issues) {
    if (issue.path === undefined) continue;
    if (!firstIssue.has(issue.path)) firstIssue.set(issue.path, issue.message);
    if (issue.level === 'error') errorPaths.push(issue.path);
  }
  const out = new Map<string, CatalogItem>();
  for (const def of listInputs(scenario)) {
    const value = values.get(def.path);
    const fallback = defaultValue(scenario, def);
    const item: CatalogItem = {
      def,
      value,
      fallback,
      changed: fallback !== undefined && !sameInputValue(value, fallback),
      invalid: errorPaths.some((p) => p === def.path || p.startsWith(`${def.path}.`)),
    };
    const error = firstIssue.get(def.path);
    if (error !== undefined) item.error = error;
    out.set(def.path, item);
  }
  return out;
}

/** The inputs of one entity ("org.people.p-1", "processes.hw.stages.review"), in catalog order. */
export function entityItems(catalog: Catalog, entityPath: string): CatalogItem[] {
  const out: CatalogItem[] = [];
  for (const item of catalog.values()) if (item.def.entityPath === entityPath) out.push(item);
  return out;
}

/** The paths of one entity's inputs by tier, in catalog order. `skip` leaves fields out (a name shown in the heading). */
export function tierPaths(
  catalog: Catalog,
  entityPath: string,
  skip: readonly string[] = [],
): { basic: string[]; advanced: string[] } {
  const basic: string[] = [];
  const advanced: string[] = [];
  for (const item of entityItems(catalog, entityPath)) {
    if (skip.includes(item.def.field)) continue;
    (item.def.tier === 'basic' ? basic : advanced).push(item.def.path);
  }
  return { basic, advanced };
}

/** How many of these inputs differ from their default. Unknown paths count as unchanged. */
export function countChanged(catalog: Catalog, paths: Iterable<string>): number {
  let n = 0;
  for (const p of paths) if (catalog.get(p)?.changed) n++;
  return n;
}

/** How many inputs that pass `test` differ from their default. */
export function countChangedWhere(catalog: Catalog, test: (def: InputDef) => boolean): number {
  let n = 0;
  for (const item of catalog.values()) if (item.changed && test(item.def)) n++;
  return n;
}

/** "3 changed", for the count beside an entity or a tab. */
export function changedText(count: number): string {
  return `${count} changed`;
}
