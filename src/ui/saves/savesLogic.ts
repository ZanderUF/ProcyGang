/**
 * Save points and project files: the logic without the browser. Names,
 * retention of automatic save points, the plans for restoring, replacing and
 * opening as a new project (as input to the app store's `replaceScenarios`),
 * what changed since a save point, and the "saved to a file" state.
 *
 * A project is one scenario family (see `familyKey` in the app store): the
 * key of the family is the key of the project.
 */
import type { Scenario } from '../../engine/types';
import { referencedIds, remapProjectIds } from '../../model/projectFile';
import type { Project, ProjectResults } from '../../model/projectFile';
import { scoringFingerprint, simulationFingerprint } from '../results/logic';
import type { BatchEntry } from '../results/resultsStore';
import { buildSetupDiff } from '../results/setupDiff';
import { familyKey, scenarioFamilies } from '../store';

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export interface ProjectState {
  /** Key of the scenario family. */
  key: string;
  /** Project name of the first variant. */
  name: string;
  variants: Scenario[];
  /** The variant being edited when it is one of this project's, else the first. */
  activeId: string;
}

function nameOf(variants: readonly Scenario[]): string {
  return variants[0]?.project.name.trim() || 'Unnamed project';
}

/** The project a scenario belongs to. Null only when the id is unknown. */
export function projectOf(scenarios: readonly Scenario[], scenarioId: string): ProjectState | null {
  const scenario = scenarios.find((s) => s.id === scenarioId);
  if (!scenario) return null;
  const key = familyKey(scenario, scenarios);
  const variants = scenarios.filter((s) => familyKey(s, scenarios) === key);
  return { key, name: nameOf(variants), variants, activeId: scenario.id };
}

/** The project with a key, or null when none of its variants is open. */
export function projectByKey(scenarios: readonly Scenario[], key: string, activeId?: string): ProjectState | null {
  const variants = scenarios.filter((s) => familyKey(s, scenarios) === key);
  const first = variants[0];
  if (!first) return null;
  const active = variants.find((s) => s.id === activeId) ?? first;
  return { key, name: nameOf(variants), variants, activeId: active.id };
}

// ---------------------------------------------------------------------------
// Dates and sizes in words
// ---------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function two(n: number): string {
  return String(n).padStart(2, '0');
}

function clock(d: Date): string {
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "10:42" for today, "10 Dec, 10:42" for this year, "10 Dec 2025, 10:42" before that. Local time. */
export function formatWhen(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  if (Number.isNaN(d.getTime())) return 'unknown time';
  const sameYear = d.getFullYear() === n.getFullYear();
  if (sameYear && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) return clock(d);
  const day = `${d.getDate()} ${MONTHS[d.getMonth()] ?? ''}`;
  return sameYear ? `${day}, ${clock(d)}` : `${day} ${d.getFullYear()}, ${clock(d)}`;
}

/** Always with the date: "11 Dec 2026, 10:42". Local time. */
export function formatDateTime(at: number): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return 'unknown time';
  return `${d.getDate()} ${MONTHS[d.getMonth()] ?? ''} ${d.getFullYear()}, ${clock(d)}`;
}

/** "640 bytes", "12 KB", "1.4 MB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 bytes';
  if (bytes < 1000) return `${Math.round(bytes)} bytes`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Save points
// ---------------------------------------------------------------------------

/** How many automatic save points are kept per project. Named ones are never removed automatically. */
export const AUTO_LIMIT = 10;

export interface SavePoint {
  id: string;
  /** Key of the project (scenario family) it is a copy of. */
  projectKey: string;
  projectName: string;
  name: string;
  /** Milliseconds since 1970. */
  createdAt: number;
  /** 'auto' = made by the app before something that replaces or removes work. */
  kind: 'named' | 'auto';
  variants: Scenario[];
  /** The variant that was being edited. */
  activeId: string;
  /** Aggregate of each variant's last batch at the time (no single runs), by variant id. */
  batches: Record<string, BatchEntry>;
  /** Score of the active variant at the time, when it had a batch that fitted it. */
  score: number | null;
  /** Rough size in storage. */
  bytes: number;
}

export type AutoReason =
  | { kind: 'restore'; name: string; /** The save point being restored is an automatic one. */ auto?: boolean }
  | { kind: 'replace'; fileName: string }
  | { kind: 'reset' }
  | { kind: 'delete'; name: string };

/** The name of an automatic save point: what was about to happen. */
export function autoSavePointName(reason: AutoReason): string {
  switch (reason.kind) {
    case 'restore':
      // An automatic save point has a name of this kind already: no names inside names.
      return reason.auto ? 'Before restoring an automatic save point' : `Before restoring “${reason.name}”`;
    case 'replace':
      return `Before replacing with ${reason.fileName}`;
    case 'reset':
      return 'Before reset to sample';
    case 'delete':
      return `Before deleting “${reason.name}”`;
  }
}

/** A save point's name inside a sentence: in quotes, unless it has quotes of its own (automatic names do). */
export function quoted(name: string): string {
  return /[“”]/.test(name) ? name : `“${name}”`;
}

/** `name`, or `name (2)`, `name (3)`… when it is taken. */
export function uniqueAmong(name: string, taken: readonly string[]): string {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!used.has(candidate)) return candidate;
  }
}

/** The name offered for a new save point: "Save point 11 Dec, 10:42". The user types over it. */
export function defaultSavePointName(now: number, taken: readonly string[] = []): string {
  const d = new Date(now);
  return uniqueAmong(`Save point ${d.getDate()} ${MONTHS[d.getMonth()] ?? ''}, ${clock(d)}`, taken);
}

/** A name as typed, tidied; the default when nothing is left. */
export function cleanSavePointName(typed: string, now: number, taken: readonly string[] = []): string {
  const name = typed.replace(/\s+/g, ' ').trim().slice(0, 80);
  return name === '' ? defaultSavePointName(now, taken) : name;
}

/** True when the batch no longer describes the scenario (the rule of `isStale` in the results store, for a batch without runs). */
export function entryFits(entry: BatchEntry, scenario: Scenario): boolean {
  return entry.fingerprint === simulationFingerprint(scenario) && entry.scoreFingerprint === scoringFingerprint(scenario);
}

function withoutRuns(entry: BatchEntry): BatchEntry {
  return { ...entry, restored: true, result: { ...entry.result, summaries: [] } };
}

export interface SavePointInput {
  id: string;
  name: string;
  kind: SavePoint['kind'];
  now: number;
  project: ProjectState;
  /** The latest batch of each scenario, by id. Batches of other scenarios are ignored. */
  entries: Readonly<Record<string, BatchEntry | undefined>>;
}

/** A copy of a project as it is now. The variants are shared, not cloned: scenarios are never mutated. */
export function makeSavePoint(input: SavePointInput): SavePoint {
  const { project } = input;
  const batches: Record<string, BatchEntry> = {};
  for (const v of project.variants) {
    const entry = input.entries[v.id];
    if (entry) batches[v.id] = withoutRuns(entry);
  }
  const active = project.variants.find((v) => v.id === project.activeId) ?? project.variants[0];
  const activeEntry = active ? batches[active.id] : undefined;
  const score = active && activeEntry && entryFits(activeEntry, active) ? Math.round(activeEntry.result.score.total) : null;
  let bytes = 0;
  try {
    bytes = JSON.stringify(project.variants).length + JSON.stringify(batches).length;
  } catch {
    bytes = 0;
  }
  return {
    id: input.id,
    projectKey: project.key,
    projectName: project.name,
    name: input.name,
    createdAt: input.now,
    kind: input.kind,
    variants: project.variants,
    activeId: active?.id ?? project.activeId,
    batches,
    score,
    bytes,
  };
}

/** Newest first; a stable order for equal times. */
export function newestFirst(points: readonly SavePoint[]): SavePoint[] {
  return [...points].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * The automatic save points to remove so that each project keeps its `limit`
 * newest ones. Named save points are never in the answer.
 */
export function autoToPrune(points: readonly SavePoint[], limit = AUTO_LIMIT): string[] {
  const seen = new Map<string, number>();
  const out: string[] = [];
  for (const p of newestFirst(points)) {
    if (p.kind !== 'auto') continue;
    const n = (seen.get(p.projectKey) ?? 0) + 1;
    seen.set(p.projectKey, n);
    if (n > Math.max(0, limit)) out.push(p.id);
  }
  return out;
}

/** Total rough size of the save points. */
export function totalBytes(points: readonly SavePoint[]): number {
  return points.reduce((sum, p) => sum + (Number.isFinite(p.bytes) ? p.bytes : 0), 0);
}

// ---------------------------------------------------------------------------
// Plans: what to take out of and put into the scenario list
// ---------------------------------------------------------------------------

export interface ScenarioPlan {
  /** Ids to take out of the list. */
  remove: string[];
  /** Scenarios to put in. */
  add: Scenario[];
  activeId: string;
  /** Results that belong to `add`, by (possibly new) scenario id. */
  results: ProjectResults;
  /** True when the scenarios got new ids so that nothing here is overwritten. */
  remapped: boolean;
}

export interface NewProjectInput {
  variants: readonly Scenario[];
  activeVariantId: string;
  results?: ProjectResults;
}

const NO_RESULTS: ProjectResults = { batches: {}, rankings: {} };

/** Ids that are taken here: every scenario and every family key (which may be the id of a deleted scenario). */
function idsHere(scenarios: readonly Scenario[]): Set<string> {
  const out = new Set(scenarios.map((s) => s.id));
  for (const family of scenarioFamilies(scenarios)) out.add(family.key);
  return out;
}

function withProjectName(variants: readonly Scenario[], name: string): Scenario[] {
  return variants.map((v) => (v.project.name === name ? v : { ...v, project: { ...v.project, name } }));
}

/**
 * Open variants as a project of their own: nothing here is removed or
 * overwritten. When one of their ids (or of the scenarios they were copied
 * from) is in use here, all of them get new ids, with the links between them
 * kept. When a project here has the same name, the new one gets a number
 * after its name so the two can be told apart.
 */
export function newProjectPlan(input: NewProjectInput, scenarios: readonly Scenario[], makeId: () => string): ScenarioPlan {
  const results = input.results ?? NO_RESULTS;
  const here = idsHere(scenarios);
  const clash = [...referencedIds(input.variants)].some((id) => here.has(id));
  const base = clash
    ? remapProjectIds({ variants: [...input.variants], activeVariantId: input.activeVariantId, results }, makeId)
    : { variants: [...input.variants], activeVariantId: input.activeVariantId, results };
  const names = scenarioFamilies(scenarios).map((f) => nameOf(f.variants));
  const name = nameOf(base.variants);
  const unique = uniqueAmong(name, names);
  return {
    remove: [],
    add: unique === name ? base.variants : withProjectName(base.variants, unique),
    activeId: base.activeVariantId,
    results: base.results,
    remapped: clash,
  };
}

export interface FilePresence {
  /** The projects here that the file is a state of: same project id, or a variant with the same id. */
  families: { key: string; name: string; variants: Scenario[] }[];
  /** Variants here, in those projects, that the file does not have: replacing removes them. */
  notInFile: Scenario[];
  /** Variants of the file that are here too (by id). */
  inBoth: number;
}

/** Whether the project of a file is already open here, and what replacing it would remove. */
export function filePresence(project: Pick<Project, 'projectId' | 'variants'>, scenarios: readonly Scenario[]): FilePresence {
  const fileIds = new Set(project.variants.map((v) => v.id));
  const refs = referencedIds(project.variants);
  const families = scenarioFamilies(scenarios)
    .filter((f) => f.key === project.projectId || refs.has(f.key) || f.variants.some((v) => refs.has(v.id)))
    .map((f) => ({ key: f.key, name: nameOf(f.variants), variants: f.variants }));
  const here = families.flatMap((f) => f.variants);
  return {
    families,
    notInFile: here.filter((v) => !fileIds.has(v.id)),
    inBoth: here.filter((v) => fileIds.has(v.id)).length,
  };
}

/**
 * Replace the project that is here with the one of a file: every variant of
 * the matching projects goes, the file's variants come in under their own
 * ids. Without a matching project this is the same as opening it as new.
 */
export function replacePlan(
  project: Pick<Project, 'projectId' | 'variants' | 'activeVariantId' | 'results'>,
  scenarios: readonly Scenario[],
  makeId: () => string,
): ScenarioPlan {
  const presence = filePresence(project, scenarios);
  if (presence.families.length === 0) return newProjectPlan(project, scenarios, makeId);
  return {
    remove: presence.families.flatMap((f) => f.variants.map((v) => v.id)),
    add: [...project.variants],
    activeId: project.activeVariantId,
    results: project.results,
    remapped: false,
  };
}

/**
 * Restore a save point: the variants its project has now go, the saved ones
 * come back under their own ids. When the project is no longer open it is
 * simply put back. Should a saved id be in use by another project (which
 * only hand-edited data can cause), the saved variants come in as a new
 * project instead, so nothing else is overwritten.
 */
export function restorePlan(point: SavePoint, scenarios: readonly Scenario[], makeId: () => string): ScenarioPlan {
  const current = scenarios.filter((s) => familyKey(s, scenarios) === point.projectKey);
  const remove = new Set(current.map((s) => s.id));
  const others = new Set(scenarios.filter((s) => !remove.has(s.id)).map((s) => s.id));
  const results: ProjectResults = { batches: point.batches, rankings: {} };
  if (point.variants.some((v) => others.has(v.id))) {
    return newProjectPlan({ variants: point.variants, activeVariantId: point.activeId, results }, scenarios, makeId);
  }
  return { remove: [...remove], add: [...point.variants], activeId: point.activeId, results, remapped: false };
}

/**
 * Which saved batches to put back for the scenarios of a plan: a saved batch
 * that fits its scenario, unless the batch that is here fits too (that one
 * may still have its single runs).
 */
export function batchesToInstall(
  add: readonly Scenario[],
  saved: Readonly<Record<string, BatchEntry | undefined>>,
  live: Readonly<Record<string, BatchEntry | undefined>>,
): Record<string, BatchEntry> {
  const out: Record<string, BatchEntry> = {};
  for (const scenario of add) {
    const entry = saved[scenario.id];
    if (!entry) continue;
    const mine = live[scenario.id];
    if (mine && mine.fingerprint === simulationFingerprint(scenario) && (!mine.restored || entryFits(mine, scenario))) continue;
    // A saved batch that does not fit is still put back when there is nothing else: it shows as "edited since".
    if (mine && !entryFits(entry, scenario)) continue;
    out[scenario.id] = withoutRuns({ ...entry, scenarioId: scenario.id });
  }
  return out;
}

// ---------------------------------------------------------------------------
// What changed since a save point
// ---------------------------------------------------------------------------

export interface ChangeRow {
  key: string;
  /** "Organization", "Processes"… */
  area: string;
  /** The setting: "Defect chance". */
  label: string;
  /** What it belongs to: "Board process › Layout". */
  entity: string;
  /** The value in the save point and now. */
  then: string;
  now: string;
  /** Now relative to then, for numbers ("+2 d"). */
  delta: string | null;
}

export interface VariantChange {
  id: string;
  name: string;
  /** 'added': made since the save point. 'removed': in the save point, gone now. */
  status: 'same' | 'changed' | 'added' | 'removed';
  /** One line: "3 settings differ", "Same as in the save point". */
  summary: string;
  rows: ChangeRow[];
}

/**
 * What differs between a save point and the project as it is now, variant by
 * variant (matched by id), using the same comparison as "Setup differences".
 * Read-only: there is nothing to copy across.
 */
export function changesSince(saved: readonly Scenario[], current: readonly Scenario[]): VariantChange[] {
  const then = new Map(saved.map((s) => [s.id, s]));
  const out: VariantChange[] = [];
  for (const now of current) {
    const before = then.get(now.id);
    if (!before) {
      out.push({ id: now.id, name: now.name, status: 'added', summary: 'Added since the save point', rows: [] });
      continue;
    }
    if (before === now) {
      out.push({ id: now.id, name: now.name, status: 'same', summary: 'Same as in the save point', rows: [] });
      continue;
    }
    const rows: ChangeRow[] = [];
    if (before.name !== now.name) {
      rows.push({ key: 'name', area: 'Variant', label: 'Variant name', entity: '', then: before.name, now: now.name, delta: null });
    }
    let summary = '';
    try {
      // The save point is "this" and now is "the other", so a delta reads as now relative to then.
      const diff = buildSetupDiff(before, now, { copy: false });
      for (const area of diff.areas) {
        for (const row of area.rows) {
          rows.push({
            key: `${area.id}:${row.key}`,
            area: area.label,
            label: row.label,
            entity: row.entity,
            then: row.aText,
            now: row.bText,
            delta: row.delta,
          });
        }
      }
      summary = diff.identical ? '' : diff.summary;
    } catch {
      summary = 'The two could not be compared setting by setting.';
    }
    if (rows.length === 0 && summary === '') {
      out.push({ id: now.id, name: now.name, status: 'same', summary: 'Same as in the save point', rows: [] });
    } else {
      const renamed = before.name !== now.name ? `Renamed from “${before.name}”` : '';
      out.push({
        id: now.id,
        name: now.name,
        status: 'changed',
        summary: [renamed, summary].filter((t) => t !== '').join(' · '),
        rows,
      });
    }
  }
  const nowIds = new Set(current.map((s) => s.id));
  for (const before of saved) {
    if (nowIds.has(before.id)) continue;
    out.push({ id: before.id, name: before.name, status: 'removed', summary: 'Deleted since the save point', rows: [] });
  }
  return out;
}

/** "Nothing changed", "2 variants changed, 1 added". */
export function changesSummary(changes: readonly VariantChange[]): string {
  const count = (status: VariantChange['status']) => changes.filter((c) => c.status === status).length;
  const parts = [
    count('changed') > 0 ? `${count('changed')} changed` : '',
    count('added') > 0 ? `${count('added')} added` : '',
    count('removed') > 0 ? `${count('removed')} deleted` : '',
  ].filter((t) => t !== '');
  if (parts.length === 0) return 'Nothing has changed since this save point.';
  const n = changes.length;
  return `Of ${n} ${n === 1 ? 'variant' : 'variants'}: ${parts.join(', ')}.`;
}

// ---------------------------------------------------------------------------
// Saved to a file, or not
// ---------------------------------------------------------------------------

const hashes = new WeakMap<Scenario, string>();

function hashOf(scenario: Scenario): string {
  const known = hashes.get(scenario);
  if (known !== undefined) return known;
  const text = JSON.stringify(scenario);
  // FNV-1a, 32 bit: enough to tell "edited" from "not edited".
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const out = `${(h >>> 0).toString(36)}.${text.length.toString(36)}`;
  hashes.set(scenario, out);
  return out;
}

/**
 * Identifies the content of a project: its variants, in order. Which variant
 * is open and the results are not part of it. Treats scenarios as immutable
 * (the value is cached per object).
 */
export function projectSignature(variants: readonly Scenario[]): string {
  return variants.map((v) => `${v.id}:${hashOf(v)}`).join('|');
}

export interface FileStatus {
  fileName: string;
  /** When it was saved to or opened from the file. */
  at: number;
  kind: 'saved' | 'opened';
  /** `projectSignature` at that moment. */
  signature: string;
}

export type FileState = 'none' | 'clean' | 'changed';

export function fileState(status: FileStatus | undefined, signature: string): FileState {
  if (!status) return 'none';
  return status.signature === signature ? 'clean' : 'changed';
}

/** The words of the indicator beside the project name. */
export function fileStateText(status: FileStatus | undefined, signature: string, now: number): string {
  const state = fileState(status, signature);
  if (!status || state === 'none') return 'Not saved to a file';
  if (state === 'changed') return status.kind === 'saved' ? 'Changes since last save' : 'Changes since opening';
  return `${status.kind === 'saved' ? 'Saved' : 'Opened'} ${formatWhen(status.at, now)}`;
}

/** The same in a sentence, for the tooltip and screen readers. */
export function fileStateHint(status: FileStatus | undefined, signature: string): string {
  const state = fileState(status, signature);
  const browser = 'The copy in this browser is saved as you work.';
  if (!status || state === 'none') return `This project has not been saved to a file. ${browser}`;
  const what = status.kind === 'saved' ? 'saved to' : 'opened from';
  const when = formatDateTime(status.at);
  if (state === 'changed') return `Edited since it was ${what} ${status.fileName} on ${when}. ${browser}`;
  return `No changes since it was ${what} ${status.fileName} on ${when}.`;
}
