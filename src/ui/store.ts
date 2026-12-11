/**
 * Application state: the scenarios (variants) being edited, which one is
 * active, and which view is open. Persisted to localStorage.
 *
 * Scenario edits are immutable: `updateScenario` takes a recipe that returns
 * a new scenario. Each scenario has its own undo/redo history.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { Scenario } from '../engine/types';
import {
  applyOrgPreset,
  isScenarioLike,
  makeVariant,
  newId,
  sampleScenario,
  validateScenario,
} from '../model';
import type { PresetName } from '../model';
import { focusTarget } from './focusTarget';
import type { OrgSelection } from './focusTarget';
import { locateIssue } from './setup/shared';
import type { SetupTab } from './setup/shared';

export type View = 'dashboard' | 'flow' | 'schedule' | 'org' | 'setup';

export const STORAGE_KEY = 'procygang.v1';
export const HISTORY_LIMIT = 100;
/** Edits with the same coalesce key closer together than this share one undo step. */
const COALESCE_MS = 1000;

interface HistoryStack {
  past: Scenario[];
  future: Scenario[];
}

export type { OrgSelection };

/** The process and stage open under Setup › Processes. Null = the first one. */
export interface SetupSelection {
  /** The scenario the selection was made in; it does not carry over to another. */
  scenarioId: string;
  processId: string | null;
  stageId: string | null;
}

/** A request to bring the field of one input into view; see `focusInput`. */
export interface FocusRequest {
  path: string;
  /** Changes with every request, so asking for the same input twice works. */
  seq: number;
}

export type ImportResult = { ok: true; id: string } | { ok: false; error: string };

export interface AppState {
  /** All scenarios (variants). Never empty. */
  scenarios: Scenario[];
  activeId: string;
  view: View;
  /** Scenario id → undo/redo stacks. Not persisted. */
  history: Record<string, HistoryStack>;
  /**
   * The scenario the last import created, until the user moves on (another
   * scenario or view). Lets the Setup view stay on Import / export and
   * confirm the import. Not persisted.
   */
  lastImport: { id: string; name: string } | null;
  /** The section of Setup that is open. Kept while the app is open; not persisted. */
  setupTab: SetupTab;
  /**
   * What is selected in Setup › Processes and in the Organization view. Here
   * (not in the views) so `focusInput` can select the thing an input belongs
   * to. Kept while the view stays open, forgotten when the view changes; a
   * selection made in another scenario does not count. Not persisted.
   */
  setupSelection: SetupSelection | null;
  /** Null = nothing chosen yet (the view selects the first person); `selection: null` = deselected. */
  orgSelection: { scenarioId: string; selection: OrgSelection } | null;
  /** The input the app is jumping to, until its field has been focused. Not persisted. */
  focus: FocusRequest | null;

  setView: (view: View) => void;
  setActive: (id: string) => void;
  setSetupTab: (tab: SetupTab) => void;
  /** Open a process under Setup › Processes, on its first stage. */
  selectProcess: (processId: string) => void;
  /** Open a stage of the selected process; null = its first stage. */
  selectStage: (stageId: string | null) => void;
  /** Select a person or a group in the Organization view; null = nothing. */
  selectOrg: (selection: OrgSelection) => void;
  /**
   * Jump to an input of the active scenario: open its view and Setup section,
   * select what it belongs to (the process and stage, the person or group),
   * and ask for its field to be opened up ("More settings"), scrolled into
   * view, focused and highlighted (`useFocusedInput` does that part). `path`
   * is a catalog path; the path of an entity or of a validation issue also
   * works and gets as close as it can. Returns false, changing nothing, when
   * the path names no place.
   */
  focusInput: (path: string) => boolean;
  /** The field of `focus` has been dealt with. */
  clearFocus: () => void;
  /**
   * Go to where the active scenario's first problem is: the input it is
   * about, or failing that the Setup section it is in or the Organization
   * view. Errors come before warnings. Without a problem that names a place,
   * Setup opens on the section it was last on.
   */
  openProblem: () => void;
  /**
   * Replace a scenario with `recipe(current)`. The recipe must not mutate its
   * argument. Returning the same object is a no-op. Pass `coalesceKey` for
   * continuous edits (a slider drag) so they become one undo step.
   */
  updateScenario: (id: string, recipe: (draft: Scenario) => Scenario, coalesceKey?: string) => void;
  /** Copy a scenario as a new variant and make it active. Returns the new id ('' if `fromId` is unknown). */
  addVariant: (fromId: string, name: string) => string;
  /** Copy a scenario under the next free "<name> copy" name and make it active. */
  duplicateScenario: (fromId: string) => string;
  /**
   * Add a new, small scenario that is not a copy of anything: one deliverable,
   * one process, one person and a default scorecard. Makes it active.
   */
  newScenario: (name?: string) => string;
  /** Rename; a name another scenario already has gets a number appended. */
  renameScenario: (id: string, name: string) => void;
  /** Does nothing when only one scenario is left. */
  deleteScenario: (id: string) => void;
  applyPreset: (id: string, preset: PresetName) => void;
  resetToSample: () => void;
  /**
   * Take scenarios out and put others in, in one step: how a project is
   * opened from a file, replaced or restored from a save point. The new ones
   * go where the first removed one was (at the end when nothing is removed).
   * Scenarios in `add` whose id is still in the list afterwards are skipped,
   * and nothing happens when the list would end up empty. The edit history of
   * everything removed or added is dropped. `activeId` is made active when it
   * is in the list afterwards; otherwise the active scenario stays if it
   * still exists, or the first added one takes over.
   */
  replaceScenarios: (plan: { remove: readonly string[]; add: readonly Scenario[]; activeId?: string }) => void;
  /** Add a scenario from JSON text and make it active. */
  importScenario: (json: string) => ImportResult;
  exportScenario: (id: string) => string;
  /** Undo/redo the last edit of a scenario (default: the active one). */
  undo: (id?: string) => void;
  redo: (id?: string) => void;
}

interface Persisted {
  version: 1;
  scenarios: Scenario[];
  activeId: string;
  view: View;
}

function initialScenarios(): Scenario[] {
  // Variants are named after what differs between them: the structure. The
  // project name is shown separately.
  const base: Scenario = { ...sampleScenario(), name: 'Matrix' };
  const product = applyOrgPreset(makeVariant(base, 'Product team'), 'product');
  return [base, product];
}

function isView(v: unknown): v is View {
  return v === 'dashboard' || v === 'flow' || v === 'schedule' || v === 'org' || v === 'setup';
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Read saved state. Scenarios are loaded as they were edited, validation
 * errors included (the editors show them); only data that is not a scenario
 * of this schema version is discarded.
 */
function load(): Pick<AppState, 'scenarios' | 'activeId' | 'view'> | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    const { version, scenarios, activeId, view } = data as Partial<Persisted>;
    if (version !== 1 || !Array.isArray(scenarios)) return null;
    const seen = new Set<string>();
    const good: Scenario[] = [];
    for (const s of scenarios as unknown[]) {
      if (!isScenarioLike(s) || seen.has(s.id)) continue;
      seen.add(s.id);
      good.push(s);
    }
    const first = good[0];
    if (!first) return null;
    return {
      scenarios: good,
      activeId: typeof activeId === 'string' && seen.has(activeId) ? activeId : first.id,
      view: isView(view) ? view : 'flow',
    };
  } catch {
    return null;
  }
}

/** Save the working copy exactly as it is, so a reload never loses an edit. */
function save(state: AppState): void {
  const store = storage();
  if (!store) return;
  try {
    const data: Persisted = {
      version: 1,
      scenarios: state.scenarios,
      activeId: state.activeId,
      view: state.view,
    };
    store.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or unavailable: keep working in memory.
  }
}

let lastEdit: { id: string; key: string; at: number } | null = null;
let focusSeq = 0;

/** The parts of the state that are about where the user is, not about the scenarios. */
const NO_SELECTION = { setupSelection: null, orgSelection: null, focus: null } as const;

type Fresh = Pick<
  AppState,
  'scenarios' | 'activeId' | 'view' | 'history' | 'lastImport' | 'setupTab' | 'setupSelection' | 'orgSelection' | 'focus'
>;

function freshState(): Fresh {
  const scenarios = initialScenarios();
  return {
    scenarios,
    activeId: scenarios[0]?.id ?? '',
    view: 'flow',
    history: {},
    lastImport: null,
    setupTab: 'project',
    ...NO_SELECTION,
  };
}

/** `name`, or `name (2)`, `name (3)`… if a scenario other than `exceptId` already has it. */
function uniqueName(name: string, scenarios: readonly Scenario[], exceptId?: string): string {
  const taken = new Set(scenarios.filter((s) => s.id !== exceptId).map((s) => s.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * A small scenario to start a different project from: one digital deliverable
 * that is drafted and reviewed by one person in one team. Effect strengths and
 * rules start at the sample's values.
 */
function blankScenario(name: string): Scenario {
  const defaults = sampleScenario();
  const draft = newId('st');
  const processId = newId('proc');
  const deliverableId = newId('d');
  const skill = 'engineering';
  const scenario: Scenario = {
    schemaVersion: 1,
    id: newId('scn'),
    name,
    basedOn: null,
    seed: 1,
    project: {
      name,
      targetDay: 8,
      budget: 7000,
      deliverables: [
        {
          id: deliverableId,
          name: 'First deliverable',
          kind: 'digital',
          type: 'document',
          processId,
          size: 1,
          dependsOn: [],
        },
      ],
      milestones: [],
    },
    processes: [
      {
        id: processId,
        name: 'Default process',
        kind: 'digital',
        stages: [
          {
            id: draft,
            name: 'Draft',
            kind: 'work',
            skill,
            effort: { kind: 'triangular', min: 2, mode: 4, max: 8 },
            defectProb: 0.1,
          },
          {
            id: newId('st'),
            name: 'Review',
            kind: 'review',
            skill,
            effort: { kind: 'triangular', min: 0.5, mode: 1, max: 2 },
            catchProb: 0.6,
            reworkTo: draft,
          },
        ],
      },
    ],
    org: {
      preset: 'custom',
      groups: [],
      people: [
        {
          id: newId('p'),
          name: 'Engineering 1',
          skill,
          level: 1,
          variability: 0.25,
          errorFactor: 1,
          allocation: 1,
          costPerDay: 800,
          groupId: '',
          secondLeadGroupId: null,
          shared: false,
        },
      ],
    },
    effects: defaults.effects,
    rules: defaults.rules,
    scorecard: {
      percentile: defaults.scorecard.percentile,
      objectives: [
        { id: newId('obj'), label: 'Finish date', metric: 'finishDay', target: 6, worst: 12, weight: 2 },
        { id: newId('obj'), label: 'Cost', metric: 'cost', target: 5000, worst: 10000, weight: 2 },
        {
          id: newId('obj'),
          label: 'Quality (escaped defects)',
          metric: 'escapedDefects',
          target: 0,
          worst: 2,
          weight: 1,
        },
      ],
    },
  };
  return applyOrgPreset(scenario, 'product');
}

/**
 * Key of the family a scenario belongs to: the scenario it was first copied
 * from, found by following `basedOn`. A scenario made with "New scenario" or
 * imported on its own is a family of one. Variants are only compared, and
 * only run together, within a family: figures of different projects say
 * nothing about each other.
 *
 * The key is an id; it may be that of a scenario that has since been deleted
 * (see `deleteScenario`, which keeps the copies of a deleted scenario together).
 */
export function familyKey(scenario: Scenario, scenarios: readonly Scenario[]): string {
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  const path = [scenario.id];
  let current = scenario;
  for (;;) {
    const parentId = current.basedOn;
    if (typeof parentId !== 'string' || parentId === '') return current.id;
    const loopStart = path.indexOf(parentId);
    // Hand-edited data can point in a circle: every member of it gets the same key.
    if (loopStart >= 0) return path.slice(loopStart).sort()[0] ?? current.id;
    const parent = byId.get(parentId);
    if (!parent) return parentId;
    path.push(parentId);
    current = parent;
  }
}

/** The scenarios of the same family as `scenario` (itself included), in list order. */
export function familyOf(scenario: Scenario, scenarios: readonly Scenario[]): Scenario[] {
  const key = familyKey(scenario, scenarios);
  return scenarios.filter((s) => s.id === scenario.id || familyKey(s, scenarios) === key);
}

/** All scenarios grouped into families, in order of first appearance. */
export function scenarioFamilies(scenarios: readonly Scenario[]): { key: string; variants: Scenario[] }[] {
  const groups = new Map<string, Scenario[]>();
  for (const s of scenarios) {
    const key = familyKey(s, scenarios);
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }
  return [...groups].map(([key, variants]) => ({ key, variants }));
}

/** The path of the first problem of a scenario that names a place. Errors come before warnings. */
export function problemPath(scenario: Scenario): string | null {
  let issues: ReturnType<typeof validateScenario>;
  try {
    issues = validateScenario(scenario);
  } catch {
    return null;
  }
  for (const level of ['error', 'warning'] as const) {
    for (const issue of issues) {
      if (issue.level === level && issue.path !== undefined && locateIssue(issue.path)) return issue.path;
    }
  }
  return null;
}

/**
 * Where the first problem of a scenario is: a Setup section, 'org' for the
 * Organization view, or null when nothing is wrong (or no problem names a
 * place). Errors come before warnings.
 */
export function problemTarget(scenario: Scenario): SetupTab | 'org' | null {
  const path = problemPath(scenario);
  return path === null ? null : (locateIssue(path)?.tab ?? null);
}

/** "Matrix copy (2)" → "Matrix", so copies of copies do not pile up suffixes. */
function copyBaseName(name: string): string {
  return name.replace(/( copy)?( \(\d+\))?$/, '').trim() || name;
}

export const useAppStore = create<AppState>((set, get) => {
  const loaded = load();
  const start: Fresh = loaded
    ? { ...loaded, history: {}, lastImport: null, setupTab: 'project', ...NO_SELECTION }
    : freshState();

  return {
    ...start,

    // A selection lasts while its view is open, as it did when the views held it themselves.
    setView: (view) => set(view === get().view ? { view, lastImport: null } : { view, lastImport: null, ...NO_SELECTION }),

    setActive: (id) => {
      if (get().scenarios.some((s) => s.id === id)) set({ activeId: id, lastImport: null });
    },

    setSetupTab: (setupTab) => set({ setupTab }),

    selectProcess: (processId) => set({ setupSelection: { scenarioId: get().activeId, processId, stageId: null } }),

    selectStage: (stageId) => {
      const { activeId, setupSelection } = get();
      const processId = setupSelection?.scenarioId === activeId ? setupSelection.processId : null;
      set({ setupSelection: { scenarioId: activeId, processId, stageId } });
    },

    selectOrg: (selection) => set({ orgSelection: { scenarioId: get().activeId, selection } }),

    focusInput: (path) => {
      const state = get();
      const active = state.scenarios.find((s) => s.id === state.activeId);
      const target = active ? focusTarget(active, path) : null;
      if (!active || !target) return false;
      const sameView = state.view === target.view;
      const next: Partial<AppState> = {
        view: target.view,
        lastImport: null,
        focus: target.field === null ? null : { path: target.field, seq: ++focusSeq },
        // Arriving from another view starts from that view's own first selection.
        setupSelection: sameView ? state.setupSelection : null,
        orgSelection: sameView ? state.orgSelection : null,
      };
      if (target.tab !== undefined) next.setupTab = target.tab;
      if (target.processId !== undefined) {
        next.setupSelection = { scenarioId: active.id, processId: target.processId, stageId: target.stageId ?? null };
      }
      if (target.org !== undefined) next.orgSelection = { scenarioId: active.id, selection: target.org };
      set(next);
      return true;
    },

    clearFocus: () => {
      if (get().focus !== null) set({ focus: null });
    },

    openProblem: () => {
      const state = get();
      const active = state.scenarios.find((s) => s.id === state.activeId);
      const path = active ? problemPath(active) : null;
      if (path !== null && get().focusInput(path)) return;
      const target = path === null ? null : (locateIssue(path)?.tab ?? null);
      if (target === 'org') get().setView('org');
      else {
        get().setView('setup');
        set({ setupTab: target ?? state.setupTab });
      }
    },

    updateScenario: (id, recipe, coalesceKey) => {
      const state = get();
      const current = state.scenarios.find((s) => s.id === id);
      if (!current) return;
      const next = recipe(current);
      if (next === current) return;
      const now = Date.now();
      const stack = state.history[id] ?? { past: [], future: [] };
      const merge =
        coalesceKey !== undefined &&
        lastEdit !== null &&
        lastEdit.id === id &&
        lastEdit.key === coalesceKey &&
        now - lastEdit.at < COALESCE_MS &&
        stack.past.length > 0;
      lastEdit = coalesceKey !== undefined ? { id, key: coalesceKey, at: now } : null;
      const past = merge ? stack.past : [...stack.past, current].slice(-HISTORY_LIMIT);
      set({
        // The id is the scenario's identity in the store; a recipe cannot change it.
        scenarios: state.scenarios.map((s) => (s.id === id ? { ...next, id } : s)),
        history: { ...state.history, [id]: { past, future: [] } },
      });
    },

    addVariant: (fromId, name) => {
      const state = get();
      const from = state.scenarios.find((s) => s.id === fromId);
      if (!from) return '';
      const variant = makeVariant(from, uniqueName(name.trim() || `${from.name} copy`, state.scenarios));
      set({ scenarios: [...state.scenarios, variant], activeId: variant.id, lastImport: null });
      return variant.id;
    },

    duplicateScenario: (fromId) => {
      const from = get().scenarios.find((s) => s.id === fromId);
      if (!from) return '';
      return get().addVariant(fromId, `${copyBaseName(from.name)} copy`);
    },

    newScenario: (name) => {
      const state = get();
      const scenario = blankScenario(uniqueName(name?.trim() || 'New scenario', state.scenarios));
      set({ scenarios: [...state.scenarios, scenario], activeId: scenario.id, lastImport: null });
      return scenario.id;
    },

    renameScenario: (id, name) => {
      const trimmed = name.trim();
      if (trimmed === '') return;
      const unique = uniqueName(trimmed, get().scenarios, id);
      get().updateScenario(id, (s) => (s.name === unique ? s : { ...s, name: unique }));
    },

    deleteScenario: (id) => {
      const state = get();
      if (state.scenarios.length <= 1) return;
      const index = state.scenarios.findIndex((s) => s.id === id);
      if (index < 0) return;
      const removed = state.scenarios[index];
      // Copies of the deleted scenario stay one family: they move up to what it
      // was copied from, or keep pointing at its id when it was the first.
      const parentId = removed?.basedOn;
      const scenarios = state.scenarios
        .filter((s) => s.id !== id)
        .map((s) => (s.basedOn === id && typeof parentId === 'string' && parentId !== '' ? { ...s, basedOn: parentId } : s));
      const history = { ...state.history };
      delete history[id];
      const fallback = scenarios[Math.min(index, scenarios.length - 1)];
      set({
        scenarios,
        history,
        activeId: state.activeId === id && fallback ? fallback.id : state.activeId,
        lastImport: null,
      });
    },

    applyPreset: (id, preset) => {
      get().updateScenario(id, (s) => applyOrgPreset(s, preset));
    },

    resetToSample: () => {
      lastEdit = null;
      set({ ...freshState(), view: get().view });
    },

    replaceScenarios: ({ remove, add, activeId }) => {
      const state = get();
      const gone = new Set(remove);
      const firstRemoved = state.scenarios.findIndex((s) => gone.has(s.id));
      const kept = state.scenarios.filter((s) => !gone.has(s.id));
      const keptIds = new Set(kept.map((s) => s.id));
      const added: Scenario[] = [];
      for (const s of add) {
        if (keptIds.has(s.id)) continue;
        keptIds.add(s.id);
        added.push(s);
      }
      if (kept.length + added.length === 0) return;
      if (added.length === 0 && firstRemoved < 0) return;
      const at = firstRemoved < 0 ? kept.length : state.scenarios.slice(0, firstRemoved).filter((s) => !gone.has(s.id)).length;
      const scenarios = [...kept.slice(0, at), ...added, ...kept.slice(at)];
      const history = { ...state.history };
      for (const id of gone) delete history[id];
      for (const s of added) delete history[s.id];
      const has = (id: string | undefined): id is string => id !== undefined && scenarios.some((s) => s.id === id);
      const fallback = added[0] ?? scenarios[Math.min(at, scenarios.length - 1)];
      lastEdit = null;
      set({
        scenarios,
        history,
        activeId: has(activeId) ? activeId : has(state.activeId) ? state.activeId : (fallback?.id ?? state.activeId),
        lastImport: null,
        ...NO_SELECTION,
      });
    },

    importScenario: (json) => {
      let data: unknown;
      try {
        data = JSON.parse(json);
      } catch (e) {
        return { ok: false, error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
      }
      if (typeof data === 'object' && data !== null && 'schemaVersion' in data) {
        const v = (data as { schemaVersion: unknown }).schemaVersion;
        if (typeof v !== 'number') {
          return { ok: false, error: 'schemaVersion must be the number 1.' };
        }
        if (v !== 1) {
          return { ok: false, error: `This file is schema version ${String(v)}; this build reads version 1.` };
        }
      }
      if (!isScenarioLike(data)) {
        return { ok: false, error: 'This is not a ProcyGang scenario: required fields are missing or of the wrong type.' };
      }
      let errors: string[];
      try {
        errors = validateScenario(data)
          .filter((i) => i.level === 'error')
          .map((i) => i.message);
      } catch {
        errors = ['The scenario could not be checked.'];
      }
      if (errors.length > 0) {
        const shown = errors.slice(0, 3).join(' ');
        const more = errors.length > 3 ? ` (and ${errors.length - 3} more)` : '';
        return { ok: false, error: `The scenario has errors and was not imported. ${shown}${more}` };
      }
      const state = get();
      const clash = state.scenarios.some((s) => s.id === data.id);
      const scenario: Scenario = {
        ...data,
        id: clash ? newId('scn') : data.id,
        // A file exported from a scenario that is still here comes in as a variant of it.
        basedOn: clash ? data.id : (data.basedOn ?? null),
        name: uniqueName(data.name.trim() || 'Imported scenario', state.scenarios),
      };
      set({
        scenarios: [...state.scenarios, scenario],
        activeId: scenario.id,
        lastImport: { id: scenario.id, name: scenario.name },
        // Setup confirms the import on Import / export.
        setupTab: 'io',
      });
      return { ok: true, id: scenario.id };
    },

    exportScenario: (id) => {
      const s = get().scenarios.find((x) => x.id === id);
      return s ? JSON.stringify(s, null, 2) : '';
    },

    undo: (id) => {
      const state = get();
      const target = id ?? state.activeId;
      const stack = state.history[target];
      const current = state.scenarios.find((s) => s.id === target);
      const previous = stack?.past[stack.past.length - 1];
      if (!stack || !current || !previous) return;
      lastEdit = null;
      set({
        scenarios: state.scenarios.map((s) => (s.id === target ? previous : s)),
        history: {
          ...state.history,
          [target]: { past: stack.past.slice(0, -1), future: [current, ...stack.future].slice(0, HISTORY_LIMIT) },
        },
      });
    },

    redo: (id) => {
      const state = get();
      const target = id ?? state.activeId;
      const stack = state.history[target];
      const current = state.scenarios.find((s) => s.id === target);
      const next = stack?.future[0];
      if (!stack || !current || !next) return;
      lastEdit = null;
      set({
        scenarios: state.scenarios.map((s) => (s.id === target ? next : s)),
        history: {
          ...state.history,
          [target]: { past: [...stack.past, current].slice(-HISTORY_LIMIT), future: stack.future.slice(1) },
        },
      });
    },
  };
});

// Persist on every change of the saved parts.
useAppStore.subscribe((state, prev) => {
  if (state.scenarios !== prev.scenarios || state.activeId !== prev.activeId || state.view !== prev.view) {
    save(state);
  }
});

/** The variants of the active scenario's family (the active one included), in list order. */
export function activeFamily(state: Pick<AppState, 'scenarios' | 'activeId'>): Scenario[] {
  const active = state.scenarios.find((s) => s.id === state.activeId) ?? state.scenarios[0];
  return active ? familyOf(active, state.scenarios) : [];
}

/** The scenario being edited and shown. */
export function useActiveScenario(): Scenario {
  return useAppStore((state) => {
    const active = state.scenarios.find((s) => s.id === state.activeId) ?? state.scenarios[0];
    if (!active) throw new Error('The store has no scenarios.');
    return active;
  });
}

/** `update(recipe, coalesceKey?)` bound to the active scenario. */
export function useUpdateActive(): (recipe: (draft: Scenario) => Scenario, coalesceKey?: string) => void {
  const id = useAppStore((s) => s.activeId);
  const updateScenario = useAppStore((s) => s.updateScenario);
  return (recipe, coalesceKey) => updateScenario(id, recipe, coalesceKey);
}

export function useCanUndo(): boolean {
  return useAppStore((s) => (s.history[s.activeId]?.past.length ?? 0) > 0);
}

export function useCanRedo(): boolean {
  return useAppStore((s) => (s.history[s.activeId]?.future.length ?? 0) > 0);
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'range', 'button', 'file'].includes(target.type);
  }
  return false;
}

/**
 * Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes the active
 * scenario's edits. While the caret is in a text box the browser's own text
 * undo applies instead.
 */
export function useUndoShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      if (isTextEntry(e.target)) return;
      e.preventDefault();
      const { undo, redo } = useAppStore.getState();
      if (key === 'y' || e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
