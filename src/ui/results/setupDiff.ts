/**
 * How the SETUPS of two variants differ, shaped for display: the catalog's
 * `diffInputs` grouped by area, with the organization preset and the order of
 * stages added (neither is in the catalog), repeated moves of people folded
 * into one row, a one-line summary and counts. Pure functions, no UI.
 *
 * Side "a" is always the active variant ("this variant"), side "b" the other.
 */
import type { Scenario } from '../../engine';
import { diffInputs, listInputs, readInputs, setInput } from '../../model/inputs';
import type { InputDef, InputDiff, InputGroup, SetupTab } from '../../model/inputs';
import { presetLabel } from './format';

export type SetupAreaId =
  | 'structure'
  | 'people'
  | 'effects'
  | 'rules'
  | 'project'
  | 'deliverables'
  | 'processes'
  | 'milestones'
  | 'scorecard';

/** The areas in the order they are listed. */
export const SETUP_AREAS: readonly { id: SetupAreaId; label: string }[] = [
  { id: 'structure', label: 'Organization structure' },
  { id: 'people', label: 'People' },
  { id: 'effects', label: 'Structure effects' },
  { id: 'rules', label: 'Rules' },
  { id: 'project', label: 'Project' },
  { id: 'deliverables', label: 'Deliverables' },
  { id: 'processes', label: 'Processes and stages' },
  { id: 'milestones', label: 'Milestones' },
  { id: 'scorecard', label: 'Scorecard' },
];

const AREA_OF_GROUP: Record<InputGroup, SetupAreaId> = {
  group: 'structure',
  person: 'people',
  orgEffects: 'effects',
  rules: 'rules',
  project: 'project',
  deliverable: 'deliverables',
  process: 'processes',
  stage: 'processes',
  milestone: 'milestones',
  scorecard: 'scorecard',
};

/** What an entity that only one side has is called: [one, many]. */
const ENTITY_NOUN: Record<InputGroup, readonly [string, string]> = {
  group: ['Group', 'groups'],
  person: ['Person', 'people'],
  orgEffects: ['Setting', 'settings'],
  rules: ['Rule', 'rules'],
  project: ['Setting', 'settings'],
  deliverable: ['Deliverable', 'deliverables'],
  process: ['Process', 'processes'],
  stage: ['Stage', 'stages'],
  milestone: ['Milestone', 'milestones'],
  scorecard: ['Objective', 'objectives'],
};

export type SetupWhere = { view: 'setup' | 'org'; tab?: SetupTab };

/** One `setInput` call that makes the active variant like the other one. */
export interface CopyEdit {
  path: string;
  value: unknown;
}

export interface SetupRow {
  /** Stable for the same difference against any variant, so a matrix can line rows up. */
  key: string;
  area: SetupAreaId;
  kind: 'preset' | 'value' | 'moved' | 'onlyIn' | 'order';
  /** The input: "Defect chance", "Place in the organization", "Group". */
  label: string;
  /** What it belongs to: "Board process › Layout", "All 2 Firmware people". Empty for the preset. */
  entity: string;
  /** The value in this (the active) variant and in the other one. */
  aText: string;
  bText: string;
  /** For numbers: the other variant relative to this one ("+2 d", "×1.5"). */
  delta: string | null;
  /** False when the difference only changes how runs are scored or named, not the runs. */
  changesRuns: boolean;
  /** Where the input is edited; null when there is no single place. */
  where: SetupWhere | null;
  /**
   * What `focusInput` is given to land on it: the path of the input, or of
   * the person, process or other thing the row is about. Absent when the row
   * is about a place only (the structure preset, several things at once).
   */
  focus?: string;
  /** Edits that give this variant the other one's value. Empty when it cannot be copied. */
  edits: CopyEdit[];
  /** People, entities or settings the row stands for (1 unless rows were folded together). */
  count: number;
}

export interface SetupCounts {
  /** People whose place in the organization differs. */
  peopleMoved: number;
  /** Settings with a different value, the order of stages included; the preset is not counted. */
  settings: number;
  /** Groups, stages, people and so on that only one of the two has. */
  onlyInOne: number;
  /** Differences that do not change the simulated runs. */
  scoringOnly: number;
  /** Rows listed. */
  rows: number;
}

export interface SetupDiff {
  otherId: string;
  otherName: string;
  identical: boolean;
  presetDiffers: boolean;
  /** "Structure: Matrix vs Hybrid · 6 people moved · 2 settings differ", or "Same setup". */
  summary: string;
  counts: SetupCounts;
  /** True when there are differences and none of them changes the simulated runs. */
  scoringOnly: boolean;
  /** Only the areas that have rows, in the fixed order. */
  areas: { id: SetupAreaId; label: string; rows: SetupRow[] }[];
}

// ---------------------------------------------------------------------------
// Size and direction of a numeric difference
// ---------------------------------------------------------------------------

function plain(n: number, digits = 2): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function shortUnit(def: InputDef): string {
  if (def.kind === 'duration' || def.unit === 'working days') return ' d';
  if (def.kind === 'effort') return ' person-days';
  return '';
}

function signed(diff: number, text: string): string {
  return `${diff > 0 ? '+' : '-'}${text}`;
}

/** "×1.5" when both are positive and the ratio is not 1 at two decimals. */
function ratio(from: number, to: number): string | null {
  if (!(from > 0) || !(to > 0)) return null;
  const r = Math.round((to / from) * 100) / 100;
  return r === 1 ? null : `×${plain(r)}`;
}

interface Points {
  centre: number;
  all: number[];
}

function points(v: unknown): Points | null {
  if (typeof v !== 'object' || v === null) return null;
  const d = v as Record<string, unknown>;
  if (d['kind'] === 'fixed' && isNumber(d['value'])) return { centre: d['value'], all: [d['value']] };
  if (d['kind'] === 'triangular' && isNumber(d['min']) && isNumber(d['mode']) && isNumber(d['max'])) {
    return { centre: d['mode'], all: [d['min'], d['mode'], d['max']] };
  }
  if (d['kind'] === 'lognormal' && isNumber(d['median'])) return { centre: d['median'], all: [d['median']] };
  return null;
}

/**
 * How `to` differs from `from`, in the input's own unit:
 * - chances and shares: percentage points ("+5 pts")
 * - other numbers: the difference, with the ratio when both are positive ("+2 d (×1.5)")
 * - estimates: "×1.5" when every point is scaled alike, else the change of the
 *   most likely value ("most likely +2 d")
 * Null for anything that is not a number on both sides, or when nothing
 * would show at the precision used.
 */
export function formatSetupDelta(def: InputDef, from: unknown, to: unknown): string | null {
  switch (def.kind) {
    case 'chance':
    case 'share': {
      if (!isNumber(from) || !isNumber(to)) return null;
      const pts = Math.round((to - from) * 1000) / 10;
      return pts === 0 ? null : signed(pts, `${plain(Math.abs(pts), 1)} pts`);
    }
    case 'duration':
    case 'effort':
    case 'money':
    case 'count':
    case 'factor':
    case 'spread':
    case 'number': {
      if (!isNumber(from) || !isNumber(to)) return null;
      const diff = Math.round((to - from) * 100) / 100;
      if (diff === 0) return null;
      const times = ratio(from, to);
      return `${signed(diff, plain(Math.abs(diff)))}${shortUnit(def)}${times ? ` (${times})` : ''}`;
    }
    case 'distribution': {
      const a = points(from);
      const b = points(to);
      if (!a || !b) return null;
      const scale = a.centre > 0 ? b.centre / a.centre : NaN;
      const sameShape =
        a.all.length === b.all.length &&
        (from as { kind: unknown }).kind === (to as { kind: unknown }).kind &&
        Number.isFinite(scale) &&
        a.all.every((x, i) => Math.abs(x * scale - (b.all[i] ?? NaN)) <= 1e-6 * Math.max(1, Math.abs(x * scale)));
      if (sameShape) {
        const times = ratio(a.centre, b.centre);
        if (times) return times;
      }
      const diff = Math.round((b.centre - a.centre) * 100) / 100;
      return diff === 0 ? null : `most likely ${signed(diff, plain(Math.abs(diff)))}${shortUnit(def)}`;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

function whereOf(def: InputDef): SetupWhere {
  return def.where.tab !== undefined ? { view: def.where.view, tab: def.where.tab } : { view: def.where.view };
}

const WHERE_OF_GROUP: Record<InputGroup, SetupWhere> = {
  group: { view: 'org' },
  person: { view: 'org' },
  orgEffects: { view: 'org' },
  rules: { view: 'setup', tab: 'rules' },
  project: { view: 'setup', tab: 'project' },
  deliverable: { view: 'setup', tab: 'deliverables' },
  process: { view: 'setup', tab: 'processes' },
  stage: { view: 'setup', tab: 'processes' },
  milestone: { view: 'setup', tab: 'milestones' },
  scorecard: { view: 'setup', tab: 'scorecard' },
};

const SETUP_TAB_LABELS: Record<SetupTab, string> = {
  project: 'Project',
  deliverables: 'Deliverables',
  processes: 'Processes',
  milestones: 'Milestones',
  rules: 'Rules',
  scorecard: 'Scorecard',
  io: 'Import / export',
};

/** "Organization", "Setup › Processes": the name of the place a row is edited. */
export function whereLabel(where: SetupWhere): string {
  if (where.view === 'org') return 'Organization';
  return where.tab ? `Setup › ${SETUP_TAB_LABELS[where.tab]}` : 'Setup';
}

function names(list: readonly string[], limit = 4): string {
  if (list.length <= limit) return list.join(', ');
  return `${list.slice(0, limit).join(', ')} and ${list.length - limit} more`;
}

function presetRow(a: Scenario, b: Scenario): SetupRow | null {
  if (a.org.preset === b.org.preset) return null;
  return {
    key: 'org.preset',
    area: 'structure',
    kind: 'preset',
    label: 'Structure',
    entity: '',
    aText: presetLabel(a.org.preset),
    bText: presetLabel(b.org.preset),
    delta: null,
    // Set by the caller: the name alone changes nothing, the groups and people under it do.
    changesRuns: false,
    where: { view: 'org' },
    edits: [],
    count: 1,
  };
}

/** One row per process whose shared stages are in a different order. */
function orderRows(a: Scenario, b: Scenario): SetupRow[] {
  const rows: SetupRow[] = [];
  for (const pa of a.processes) {
    const pb = b.processes.find((p) => p.id === pa.id);
    if (!pb) continue;
    const idsB = new Set(pb.stages.map((s) => s.id));
    const idsA = new Set(pa.stages.map((s) => s.id));
    const sharedA = pa.stages.filter((s) => idsB.has(s.id));
    const sharedB = pb.stages.filter((s) => idsA.has(s.id));
    if (sharedA.every((s, i) => sharedB[i]?.id === s.id)) continue;
    rows.push({
      key: `processes.${pa.id}#order`,
      area: 'processes',
      kind: 'order',
      label: 'Order of stages',
      entity: pa.name,
      aText: sharedA.map((s) => s.name).join(' → '),
      bText: sharedB.map((s) => s.name).join(' → '),
      delta: null,
      changesRuns: true,
      where: { view: 'setup', tab: 'processes' },
      focus: `processes.${pa.id}`,
      edits: [],
      count: 1,
    });
  }
  return rows;
}

type Moved = Extract<InputDiff, { type: 'moved' }>;
type OnlyIn = Extract<InputDiff, { type: 'onlyIn' }>;

/**
 * Rows for people whose place differs. People of one group (as this variant
 * has them) that moved the same way share a row: "All 2 Firmware people" when
 * that is the whole group, "2 of 3 Firmware people" otherwise.
 */
function movedRows(a: Scenario, b: Scenario, moved: Moved[], withCopy: boolean, fold: boolean): SetupRow[] {
  const valuesB = withCopy ? readInputs(b) : new Map<string, unknown>();
  const groupsA = new Set(a.org.groups.map((g) => g.id));
  const editsFor = (m: Moved): CopyEdit[] | null => {
    const edits: CopyEdit[] = [];
    for (const def of m.defs) {
      const value = valuesB.get(def.path);
      // A group this variant does not have cannot be moved into.
      if (def.field !== 'shared' && typeof value === 'string' && value !== '' && !groupsA.has(value)) return null;
      edits.push({ path: def.path, value });
    }
    return edits;
  };

  const buckets = new Map<string, Moved[]>();
  for (const m of moved) {
    const groupId = a.org.people.find((p) => p.id === m.entityId)?.groupId ?? '';
    const key = `${groupId}\u0000${m.a}\u0000${m.b}${fold ? '' : `\u0000${m.entityId}`}`;
    const list = buckets.get(key);
    if (list) list.push(m);
    else buckets.set(key, [m]);
  }

  const rows: SetupRow[] = [];
  for (const [key, list] of buckets) {
    const first = list[0];
    if (!first) continue;
    const groupId = key.slice(0, key.indexOf('\u0000'));
    let edits: CopyEdit[] = [];
    if (withCopy) {
      const all = list.map(editsFor);
      edits = all.every((e) => e !== null) ? all.flatMap((e) => e ?? []) : [];
    }
    let entity = first.entityLabel;
    if (list.length > 1) {
      const groupName = a.org.groups.find((g) => g.id === groupId)?.name;
      const size = a.org.people.filter((p) => p.groupId === groupId).length;
      const who = groupName ? `${groupName} people` : 'people';
      entity =
        list.length === size
          ? `All ${size} ${who}`
          : `${list.length} of ${size} ${who}: ${names(list.map((m) => m.entityLabel))}`;
    }
    rows.push({
      key: `moved:${list.map((m) => m.entityId).join('+')}`,
      area: 'people',
      kind: 'moved',
      label: 'Place in the organization',
      entity,
      aText: first.a,
      bText: first.b,
      delta: null,
      changesRuns: true,
      where: { view: 'org' },
      focus: `org.people.${first.entityId}.groupId`,
      edits,
      count: list.length,
    });
  }
  return rows;
}

/** Entities only one side has: one row each, or one row per kind and side when there are several. */
function onlyInRows(active: Scenario, only: OnlyIn[], fold: boolean): SetupRow[] {
  let defs: InputDef[] | null = null;
  const buckets = new Map<string, OnlyIn[]>();
  for (const o of only) {
    const key = `${o.group}:${o.onlyIn}${fold ? '' : `:${o.entityId}`}`;
    const list = buckets.get(key);
    if (list) list.push(o);
    else buckets.set(key, [o]);
  }
  const rows: SetupRow[] = [];
  for (const list of buckets.values()) {
    const first = list[0];
    if (!first) continue;
    const [one, many] = ENTITY_NOUN[first.group];
    const inA = first.onlyIn === 'a';
    const labels = list.map((o) => o.entityLabel);
    const present = list.length === 1 ? 'Exists' : names(labels, 6);
    // One thing that this variant has can be opened; one it lacks has nowhere to land.
    let focus: string | undefined;
    if (inA && list.length === 1) {
      defs ??= listInputs(active);
      focus = defs.find((d) => d.group === first.group && d.where.entityId === first.entityId)?.entityPath;
    }
    rows.push({
      key: `only:${first.onlyIn}:${first.group}:${list.map((o) => o.entityId).join('+')}`,
      area: AREA_OF_GROUP[first.group],
      kind: 'onlyIn',
      label: list.length === 1 ? one : `${list.length} ${many}`,
      entity: list.length === 1 ? first.entityLabel : inA ? 'Only in this variant' : 'Only in the other variant',
      aText: inA ? present : 'Not there',
      bText: inA ? 'Not there' : present,
      delta: null,
      // An objective only changes the score; everything else that exists on one side only changes the runs.
      changesRuns: first.group !== 'scorecard',
      where: WHERE_OF_GROUP[first.group],
      ...(focus !== undefined ? { focus } : {}),
      edits: [],
      count: list.length,
    });
  }
  return rows;
}

function part(n: number, one: string, many: string): string | null {
  return n === 0 ? null : `${n} ${n === 1 ? one : many}`;
}

export interface SetupDiffOptions {
  /**
   * Work out which rows can be copied into the active variant (default true).
   * Pass false where only the summary and counts are shown: it is cheaper.
   */
  copy?: boolean;
  /**
   * Fold people that moved alike, and entities that only one side has, into
   * one row (default true). The matrix passes false: a folded row stands for a
   * different set of people against each variant, so it folds afterwards.
   */
  fold?: boolean;
}

/** How the setup of `other` differs from that of `active`. */
export function buildSetupDiff(active: Scenario, other: Scenario, options?: SetupDiffOptions): SetupDiff {
  const withCopy = options?.copy !== false;
  const fold = options?.fold !== false;
  const diffs = diffInputs(active, other);
  const pathsA = withCopy ? new Set(listInputs(active).map((d) => d.path)) : new Set<string>();
  const pathsB = withCopy ? new Set(listInputs(other).map((d) => d.path)) : new Set<string>();

  const rows: SetupRow[] = [];
  const preset = presetRow(active, other);
  if (preset) rows.push(preset);

  const moved: Moved[] = [];
  const only: OnlyIn[] = [];
  for (const d of diffs) {
    if (d.type === 'moved') moved.push(d);
    else if (d.type === 'onlyIn') only.push(d);
    else {
      const path = d.def.path;
      // A field one side does not have (the stage is of another kind there) cannot be copied.
      const copyable =
        withCopy &&
        pathsA.has(path) &&
        pathsB.has(path) &&
        setInput(active, path, d.b, { recordSource: false }) !== active;
      rows.push({
        key: path,
        area: AREA_OF_GROUP[d.group],
        kind: 'value',
        label: d.def.label,
        entity: d.entityLabel,
        aText: d.aText,
        bText: d.bText,
        delta: formatSetupDelta(d.def, d.a, d.b),
        changesRuns: d.def.affectsSimulation,
        where: whereOf(d.def),
        focus: path,
        edits: copyable ? [{ path, value: d.b }] : [],
        count: 1,
      });
    }
  }
  rows.push(...movedRows(active, other, moved, withCopy, fold), ...onlyInRows(active, only, fold), ...orderRows(active, other));

  if (preset) {
    preset.changesRuns = rows.some(
      (r) => r !== preset && r.changesRuns && (r.area === 'structure' || r.area === 'people'),
    );
  }

  const counts: SetupCounts = {
    peopleMoved: moved.length,
    settings: rows.filter((r) => r.kind === 'value' || r.kind === 'order').length,
    onlyInOne: only.length,
    scoringOnly: rows.filter((r) => !r.changesRuns).length,
    rows: rows.length,
  };
  const identical = rows.length === 0;
  const scoringOnly = !identical && rows.every((r) => !r.changesRuns);

  const parts = [
    preset ? `Structure: ${preset.aText} vs ${preset.bText}` : null,
    part(counts.peopleMoved, 'person moved', 'people moved'),
    part(counts.settings, 'setting differs', 'settings differ'),
    part(counts.onlyInOne, 'part only in one of them', 'parts only in one of them'),
  ].filter((p) => p !== null);
  const summary = identical
    ? 'Same setup'
    : `${parts.join(' · ')}${scoringOnly ? ' · same simulated runs' : ''}`;

  return {
    otherId: other.id,
    otherName: other.name,
    identical,
    presetDiffers: preset !== null,
    summary,
    counts,
    scoringOnly,
    areas: SETUP_AREAS.map((area) => ({ ...area, rows: rows.filter((r) => r.area === area.id) })).filter(
      (area) => area.rows.length > 0,
    ),
  };
}

/** `scenario` with a row's edits applied through `setInput`. The same object when nothing could be applied. */
export function applyCopy(scenario: Scenario, edits: readonly CopyEdit[]): Scenario {
  return edits.reduce((s, edit) => setInput(s, edit.path, edit.value), scenario);
}

// ---------------------------------------------------------------------------
// Matrix: one column per variant
// ---------------------------------------------------------------------------

export interface MatrixCell {
  text: string;
  /** Whether it differs from the active variant (always false in the first column). */
  differs: boolean;
  delta: string | null;
}

export interface MatrixRow {
  key: string;
  label: string;
  entity: string;
  changesRuns: boolean;
  /** One per variant; the active variant first. */
  cells: MatrixCell[];
}

export interface SetupMatrix {
  /** The active variant first, then the others in the order given. */
  variants: { id: string; name: string }[];
  identical: boolean;
  /** Only rows where at least one variant differs from the active one. */
  areas: { id: SetupAreaId; label: string; rows: MatrixRow[] }[];
}

/**
 * The differences of every other variant from the active one, side by side.
 * A variant that does not differ on a row shows the active variant's value.
 * People, and entities only some variants have, share a row when every
 * column reads the same for them ("Electrical 1, Electrical 2").
 */
export function buildSetupMatrix(active: Scenario, others: readonly Scenario[]): SetupMatrix {
  const diffs = others.map((o) => buildSetupDiff(active, o, { copy: false, fold: false }));
  const byKey = new Map<string, { area: SetupAreaId; first: SetupRow; perVariant: (SetupRow | undefined)[] }>();
  diffs.forEach((diff, i) => {
    for (const area of diff.areas) {
      for (const row of area.rows) {
        let slot = byKey.get(row.key);
        if (!slot) {
          slot = { area: area.id, first: row, perVariant: others.map(() => undefined) };
          byKey.set(row.key, slot);
        }
        slot.perVariant[i] = row;
      }
    }
  });

  const folded = new Map<string, { area: SetupAreaId; row: MatrixRow; entities: string[] }>();
  for (const slot of byKey.values()) {
    const { first } = slot;
    const row: MatrixRow = {
      key: first.key,
      label: first.label,
      entity: first.entity,
      changesRuns: slot.perVariant.some((r) => r?.changesRuns === true),
      cells: [
        { text: first.aText, differs: false, delta: null },
        ...slot.perVariant.map((r) =>
          r ? { text: r.bText, differs: true, delta: r.delta } : { text: first.aText, differs: false, delta: null },
        ),
      ],
    };
    const foldable = first.kind === 'moved' || first.kind === 'onlyIn';
    const signature = foldable
      ? `${first.kind}\u0000${first.label}\u0000${row.cells.map((c) => `${c.differs ? '1' : '0'}${c.text}`).join('\u0000')}`
      : first.key;
    const same = folded.get(signature);
    if (same) same.entities.push(first.entity);
    else folded.set(signature, { area: slot.area, row, entities: [first.entity] });
  }
  const all = [...folded.values()].map((f) => ({
    area: f.area,
    row: f.entities.length > 1 ? { ...f.row, entity: names(f.entities, 6) } : f.row,
  }));

  return {
    variants: [{ id: active.id, name: active.name }, ...others.map((o) => ({ id: o.id, name: o.name }))],
    identical: all.length === 0,
    areas: SETUP_AREAS.map((area) => ({
      ...area,
      rows: all.filter((x) => x.area === area.id).map((x) => x.row),
    })).filter((area) => area.rows.length > 0),
  };
}
