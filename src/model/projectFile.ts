/**
 * Project files: one JSON document that holds a whole project, to move work
 * between browsers, machines and people, and to keep as a backup.
 *
 * A project is one scenario family: every variant of it, which one is being
 * edited and, optionally, the aggregate of each variant's last batch and its
 * sensitivity ranking. Results carry the fingerprints the app's stores use,
 * so results that no longer fit their variant are detected after loading.
 *
 *   {
 *     "format": "procygang-project",
 *     "formatVersion": 1,
 *     "app": { "name": "ProcyGang", "scenarioSchema": 1, "resultsSchema": 1 },
 *     "savedAt": "2026-12-11T10:42:07.000Z",
 *     "name": "Sensor module rev B",
 *     "projectId": "sample-sensor-module",
 *     "activeVariantId": "scn-…",
 *     "variants": [ { "schemaVersion": 1, "id": "…", … }, … ],
 *     "results": { "batches": { "<variant id>": { … } }, "rankings": { "<variant id>": { … } } }
 *   }
 *
 * Everything here is pure: no browser APIs, and `parseProjectFile` never
 * throws. The shape of a batch or ranking is checked by the stores that own
 * it; here they are only tied to their variants.
 *
 * Versions. `formatVersion` is the version of this document; a file of a
 * later version than `PROJECT_FILE_VERSION` is refused with a message. When
 * the format changes, raise `PROJECT_FILE_VERSION` and add one step to
 * `MIGRATIONS` (from the old version to the next): `migrate` runs the steps
 * in order, so every older file keeps opening.
 */
import type { Scenario } from '../engine/types';
import { slug } from './ids';
import { nonFiniteReplacer, nonFiniteReviver } from './jsonNumbers';
import { isScenarioLike } from './validate';

export const PROJECT_FILE_FORMAT = 'procygang-project';
export const PROJECT_FILE_VERSION = 1;
export const PROJECT_FILE_EXTENSION = '.procygang.json';
/** `Scenario.schemaVersion` this build reads and writes. */
export const SCENARIO_SCHEMA_VERSION = 1;
/** Version of the shape of the batch aggregates and rankings in a file. */
export const RESULTS_SCHEMA_VERSION = 1;

/** Results by variant id. The values are checked by the stores that own them. */
export interface ProjectResults {
  /** Aggregate of the variant's last batch (no single runs), with its fingerprints. */
  batches: Record<string, unknown>;
  /** The variant's sensitivity ranking ("What matters most"), with its fingerprints. */
  rankings: Record<string, unknown>;
}

/** The document as it is written. */
export interface ProjectFile {
  format: typeof PROJECT_FILE_FORMAT;
  formatVersion: number;
  app: { name: 'ProcyGang'; scenarioSchema: number; resultsSchema: number };
  /** ISO 8601 date and time. */
  savedAt: string;
  name: string;
  /** Key of the scenario family: the same project saved twice has the same one. */
  projectId: string;
  activeVariantId: string;
  variants: Scenario[];
  results?: ProjectResults;
}

/** A project read from a file, ready to be shown and opened. */
export interface Project {
  name: string;
  /** Null when the file does not say (an old single-scenario export). */
  savedAt: string | null;
  projectId: string | null;
  activeVariantId: string;
  /** Never empty; ids are unique. */
  variants: Scenario[];
  results: ProjectResults;
  /** True for an old single-scenario export read as a project of one variant. */
  legacy: boolean;
}

export type ParsedProjectFile =
  | { ok: true; project: Project; /** Things left out or put right, in plain words. */ warnings: string[] }
  | { ok: false; problems: string[] };

export interface BuildProjectInput {
  /** Defaults to the project name of the first variant. */
  name?: string;
  projectId: string;
  variants: readonly Scenario[];
  /** Defaults to the first variant. */
  activeVariantId?: string;
  /** Left out of the file when absent or empty. Entries of other scenarios are dropped. */
  results?: Partial<ProjectResults>;
  savedAt?: Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The name a project is shown under: the project name of its first variant. */
export function projectName(variants: readonly Scenario[]): string {
  return variants[0]?.project.name.trim() || 'Unnamed project';
}

/** "Sensor module rev B" → "sensor-module-rev-b.procygang.json". */
export function projectFileName(name: string): string {
  return `${slug(name).slice(0, 60)}${PROJECT_FILE_EXTENSION}`;
}

function onlyFor(ids: ReadonlySet<string>, values: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!values) return out;
  for (const id of Object.keys(values)) {
    const value = values[id];
    if (ids.has(id) && isRecord(value)) out[id] = value;
  }
  return out;
}

/** The document for a project. Throws only when there is no variant at all. */
export function buildProjectFile(input: BuildProjectInput): ProjectFile {
  const variants = [...input.variants];
  const first = variants[0];
  if (!first) throw new Error('A project file needs at least one variant.');
  const ids = new Set(variants.map((v) => v.id));
  const active = input.activeVariantId !== undefined && ids.has(input.activeVariantId) ? input.activeVariantId : first.id;
  const file: ProjectFile = {
    format: PROJECT_FILE_FORMAT,
    formatVersion: PROJECT_FILE_VERSION,
    app: { name: 'ProcyGang', scenarioSchema: SCENARIO_SCHEMA_VERSION, resultsSchema: RESULTS_SCHEMA_VERSION },
    savedAt: (input.savedAt ?? new Date()).toISOString(),
    name: input.name?.trim() || projectName(variants),
    projectId: input.projectId,
    activeVariantId: active,
    variants,
  };
  const batches = onlyFor(ids, input.results?.batches);
  const rankings = onlyFor(ids, input.results?.rankings);
  if (Object.keys(batches).length > 0 || Object.keys(rankings).length > 0) file.results = { batches, rankings };
  return file;
}

/** The text of a project file. Infinity and NaN in results survive (see jsonNumbers). */
export function serializeProjectFile(file: ProjectFile): string {
  return JSON.stringify(file, nonFiniteReplacer, 1);
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

/** A step takes a document of version n and returns it as version n + 1. */
export type MigrationStep = (file: Record<string, unknown>) => Record<string, unknown>;

/**
 * One step per old version, keyed by the version it starts from. Empty today:
 * version 1 is the only one.
 */
export const MIGRATIONS: Readonly<Record<number, MigrationStep>> = {};

/**
 * Bring a document of an older `formatVersion` up to `current` by running the
 * steps in order. A document that is already current is returned as it is.
 * Throws when a step is missing; `parseProjectFile` turns that into a message.
 */
export function migrateWith(
  file: Record<string, unknown>,
  steps: Readonly<Record<number, MigrationStep>>,
  current: number,
): Record<string, unknown> {
  let out = file;
  let version = typeof out['formatVersion'] === 'number' ? out['formatVersion'] : current;
  while (version < current) {
    const step = steps[version];
    if (!step) throw new Error(`No migration from file format ${version}.`);
    out = { ...step(out), formatVersion: version + 1 };
    version += 1;
  }
  return out;
}

/** `migrateWith` for this build: the identity while version 1 is the only one. */
export function migrate(file: Record<string, unknown>): Record<string, unknown> {
  return migrateWith(file, MIGRATIONS, PROJECT_FILE_VERSION);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function variantLabel(value: unknown, index: number): string {
  const name = isRecord(value) && typeof value['name'] === 'string' && value['name'].trim() !== '' ? ` (“${value['name']}”)` : '';
  return `Variant ${index + 1}${name}`;
}

/** Why something is not a scenario this build can read, in plain words. */
function scenarioProblem(value: unknown, label: string): string | null {
  if (!isRecord(value)) return `${label} is not a scenario.`;
  const version = value['schemaVersion'];
  if (typeof version === 'number' && version > SCENARIO_SCHEMA_VERSION) {
    return `${label} was made by a newer version of ProcyGang (scenario version ${version}; this version reads ${SCENARIO_SCHEMA_VERSION}).`;
  }
  let ok = false;
  try {
    ok = isScenarioLike(value);
  } catch {
    ok = false;
  }
  return ok ? null : `${label} is not a complete scenario: settings it needs are missing or of the wrong type.`;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

function readResults(raw: unknown, ids: ReadonlySet<string>, warnings: string[], resultsSchema: unknown): ProjectResults {
  const empty: ProjectResults = { batches: {}, rankings: {} };
  if (raw === undefined || raw === null) return empty;
  if (typeof resultsSchema === 'number' && resultsSchema > RESULTS_SCHEMA_VERSION) {
    warnings.push('The results in the file were saved by a newer version of ProcyGang and are left out. Run a batch to get scores.');
    return empty;
  }
  if (!isRecord(raw)) {
    warnings.push('The results in the file could not be read and are left out. Run a batch to get scores.');
    return empty;
  }
  const out: ProjectResults = { batches: {}, rankings: {} };
  let dropped = 0;
  for (const kind of ['batches', 'rankings'] as const) {
    const part = raw[kind];
    if (part === undefined) continue;
    if (!isRecord(part)) {
      dropped++;
      continue;
    }
    for (const id of Object.keys(part)) {
      const value = part[id];
      if (ids.has(id) && isRecord(value)) out[kind][id] = value;
      else dropped++;
    }
  }
  if (dropped > 0) {
    warnings.push(
      dropped === 1
        ? 'One result in the file belongs to no variant in it and is left out.'
        : `${dropped} results in the file belong to no variant in it and are left out.`,
    );
  }
  return out;
}

function legacyProject(data: Record<string, unknown>): ParsedProjectFile {
  const problem = scenarioProblem(data, 'The scenario in this file');
  if (problem !== null) return { ok: false, problems: [problem] };
  const scenario = data as unknown as Scenario;
  return {
    ok: true,
    project: {
      name: projectName([scenario]),
      savedAt: null,
      projectId: null,
      activeVariantId: scenario.id,
      variants: [scenario],
      results: { batches: {}, rankings: {} },
      legacy: true,
    },
    warnings: ['This is a single-variant export, not a project file: it holds one variant and no results.'],
  };
}

/**
 * Read the text of a project file. Returns the project, or the reasons it
 * cannot be opened in plain words. Also reads the single-scenario JSON of
 * Setup › Import / export as a project of one variant. Never throws.
 */
export function parseProjectFile(text: unknown): ParsedProjectFile {
  try {
    return parse(text);
  } catch {
    return { ok: false, problems: ['The file could not be read as a ProcyGang project.'] };
  }
}

function parse(text: unknown): ParsedProjectFile {
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, problems: ['The file is empty.'] };
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''), nonFiniteReviver);
  } catch {
    return {
      ok: false,
      problems: ['This is not a ProcyGang project file: it is not JSON. The file may be cut short, or be another kind of file.'],
    };
  }
  if (!isRecord(data)) {
    return { ok: false, problems: ['This is JSON, but not a ProcyGang project file: a project file is one object with a list of variants.'] };
  }
  if (data['format'] === undefined && 'schemaVersion' in data) return legacyProject(data);
  if (data['format'] !== PROJECT_FILE_FORMAT) {
    const found = typeof data['format'] === 'string' ? ` It says its format is “${data['format']}”.` : '';
    return {
      ok: false,
      problems: [`This is JSON, but not a ProcyGang project file: it is not marked as “${PROJECT_FILE_FORMAT}”.${found}`],
    };
  }
  const version = data['formatVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, problems: ['The file does not say which version of the project format it is (formatVersion must be a whole number from 1).'] };
  }
  if (version > PROJECT_FILE_VERSION) {
    return {
      ok: false,
      problems: [
        `This file was saved by a newer version of ProcyGang (file format ${version}; this version reads up to ${PROJECT_FILE_VERSION}). Update ProcyGang to open it.`,
      ],
    };
  }
  let file: Record<string, unknown>;
  try {
    file = migrate(data);
  } catch {
    return { ok: false, problems: [`This version of ProcyGang can no longer read file format ${version}.`] };
  }

  const problems: string[] = [];
  const warnings: string[] = [];
  const rawVariants = file['variants'];
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
    return { ok: false, problems: ['The file has no variants in it, so there is nothing to open.'] };
  }
  const variants: Scenario[] = [];
  const seen = new Map<string, number>();
  (rawVariants as unknown[]).forEach((raw, index) => {
    const label = variantLabel(raw, index);
    const problem = scenarioProblem(raw, label);
    if (problem !== null) {
      problems.push(problem);
      return;
    }
    const scenario = raw as Scenario;
    const earlier = seen.get(scenario.id);
    if (earlier !== undefined) {
      problems.push(`${label} has the same id as variant ${earlier + 1} (“${scenario.id}”). Every variant needs its own id.`);
      return;
    }
    seen.set(scenario.id, index);
    variants.push(scenario);
  });
  const first = variants[0];
  if (problems.length > 0 || !first) return { ok: false, problems };

  const ids = new Set(variants.map((v) => v.id));
  let activeVariantId = first.id;
  const wanted = file['activeVariantId'];
  if (typeof wanted === 'string' && ids.has(wanted)) activeVariantId = wanted;
  else warnings.push(`The file does not say which variant was open, so “${first.name}” is opened.`);

  const app = isRecord(file['app']) ? file['app'] : {};
  const name = typeof file['name'] === 'string' && file['name'].trim() !== '' ? file['name'].trim() : projectName(variants);
  return {
    ok: true,
    project: {
      name,
      savedAt: isoOrNull(file['savedAt']),
      projectId: typeof file['projectId'] === 'string' && file['projectId'] !== '' ? file['projectId'] : null,
      activeVariantId,
      variants,
      results: readResults(file['results'], ids, warnings, app['resultsSchema']),
      legacy: false,
    },
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/** Every scenario id a set of variants uses: their own and the ones they say they were copied from. */
export function referencedIds(variants: readonly Scenario[]): Set<string> {
  const out = new Set<string>();
  for (const v of variants) {
    out.add(v.id);
    if (typeof v.basedOn === 'string' && v.basedOn !== '') out.add(v.basedOn);
  }
  return out;
}

export interface Remapped {
  variants: Scenario[];
  activeVariantId: string;
  results: ProjectResults;
  /** Old id → new id, for every id of `referencedIds`. */
  ids: Map<string, string>;
}

/**
 * The same project under new scenario ids, so that it can sit beside the
 * project it was copied from without overwriting anything. `basedOn` links
 * are kept: a link to a variant of the project points at its new id, and a
 * link to a scenario outside it (one that was deleted, say) gets one new id
 * for all the variants that share it, so they stay one family. Results move
 * to the new ids. The ids of stages, people and so on are local to a scenario
 * and stay as they are.
 */
export function remapProjectIds(
  project: Pick<Project, 'variants' | 'activeVariantId' | 'results'>,
  makeId: () => string,
): Remapped {
  const ids = new Map<string, string>();
  for (const id of referencedIds(project.variants)) ids.set(id, makeId());
  const mapped = (id: string): string => ids.get(id) ?? id;
  const variants = project.variants.map((v) => ({
    ...v,
    id: mapped(v.id),
    basedOn: typeof v.basedOn === 'string' && v.basedOn !== '' ? mapped(v.basedOn) : null,
  }));
  const move = (values: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const id of Object.keys(values)) {
      const value = values[id];
      out[mapped(id)] = isRecord(value) && 'scenarioId' in value ? { ...value, scenarioId: mapped(id) } : value;
    }
    return out;
  };
  return {
    variants,
    activeVariantId: mapped(project.activeVariantId),
    results: { batches: move(project.results.batches), rankings: move(project.results.rankings) },
    ids,
  };
}
