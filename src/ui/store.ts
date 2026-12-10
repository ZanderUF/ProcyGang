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

export type View = 'flow' | 'org' | 'setup';

export const STORAGE_KEY = 'procygang.v1';
export const HISTORY_LIMIT = 100;
/** Edits with the same coalesce key closer together than this share one undo step. */
const COALESCE_MS = 1000;

interface HistoryStack {
  past: Scenario[];
  future: Scenario[];
}

export type ImportResult = { ok: true; id: string } | { ok: false; error: string };

export interface AppState {
  /** All scenarios (variants). Never empty. */
  scenarios: Scenario[];
  activeId: string;
  view: View;
  /** Scenario id → undo/redo stacks. Not persisted. */
  history: Record<string, HistoryStack>;

  setView: (view: View) => void;
  setActive: (id: string) => void;
  /**
   * Replace a scenario with `recipe(current)`. The recipe must not mutate its
   * argument. Returning the same object is a no-op. Pass `coalesceKey` for
   * continuous edits (a slider drag) so they become one undo step.
   */
  updateScenario: (id: string, recipe: (draft: Scenario) => Scenario, coalesceKey?: string) => void;
  /** Copy a scenario as a new variant and make it active. Returns the new id ('' if `fromId` is unknown). */
  addVariant: (fromId: string, name: string) => string;
  renameScenario: (id: string, name: string) => void;
  /** Does nothing when only one scenario is left. */
  deleteScenario: (id: string) => void;
  applyPreset: (id: string, preset: PresetName) => void;
  resetToSample: () => void;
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

function hasErrors(s: Scenario): boolean {
  try {
    return validateScenario(s).some((i) => i.level === 'error');
  } catch {
    return true;
  }
}

function initialScenarios(): Scenario[] {
  const base = sampleScenario();
  const product = applyOrgPreset(makeVariant(base, 'Product team'), 'product');
  return [base, product];
}

function isView(v: unknown): v is View {
  return v === 'flow' || v === 'org' || v === 'setup';
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Read saved state. Scenarios of another schema version, or with validation errors, are discarded. */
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
      if (!isScenarioLike(s) || seen.has(s.id) || hasErrors(s)) continue;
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

/**
 * Last error-free version of each scenario. A scenario that currently has
 * validation errors is saved as this version, so that what is in storage
 * always loads.
 */
const lastValid = new Map<string, Scenario>();

function save(state: AppState): void {
  const store = storage();
  if (!store) return;
  try {
    const scenarios: Scenario[] = [];
    for (const s of state.scenarios) {
      if (!hasErrors(s)) {
        lastValid.set(s.id, s);
        scenarios.push(s);
      } else {
        const fallback = lastValid.get(s.id);
        if (fallback) scenarios.push(fallback);
      }
    }
    for (const id of [...lastValid.keys()]) {
      if (!state.scenarios.some((s) => s.id === id)) lastValid.delete(id);
    }
    const data: Persisted = { version: 1, scenarios, activeId: state.activeId, view: state.view };
    store.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or unavailable: keep working in memory.
  }
}

let lastEdit: { id: string; key: string; at: number } | null = null;

function freshState(): Pick<AppState, 'scenarios' | 'activeId' | 'view' | 'history'> {
  const scenarios = initialScenarios();
  return { scenarios, activeId: scenarios[0]?.id ?? '', view: 'flow', history: {} };
}

function uniqueName(name: string, scenarios: readonly Scenario[]): string {
  const taken = new Set(scenarios.map((s) => s.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.has(candidate)) return candidate;
  }
}

export const useAppStore = create<AppState>((set, get) => {
  const loaded = load();
  const start = loaded ? { ...loaded, history: {} } : freshState();

  return {
    ...start,

    setView: (view) => set({ view }),

    setActive: (id) => {
      if (get().scenarios.some((s) => s.id === id)) set({ activeId: id });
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
      set({ scenarios: [...state.scenarios, variant], activeId: variant.id });
      return variant.id;
    },

    renameScenario: (id, name) => {
      const trimmed = name.trim();
      if (trimmed === '') return;
      get().updateScenario(id, (s) => (s.name === trimmed ? s : { ...s, name: trimmed }));
    },

    deleteScenario: (id) => {
      const state = get();
      if (state.scenarios.length <= 1) return;
      const index = state.scenarios.findIndex((s) => s.id === id);
      if (index < 0) return;
      const scenarios = state.scenarios.filter((s) => s.id !== id);
      const history = { ...state.history };
      delete history[id];
      const fallback = scenarios[Math.min(index, scenarios.length - 1)];
      set({
        scenarios,
        history,
        activeId: state.activeId === id && fallback ? fallback.id : state.activeId,
      });
    },

    applyPreset: (id, preset) => {
      get().updateScenario(id, (s) => applyOrgPreset(s, preset));
    },

    resetToSample: () => {
      lastEdit = null;
      set({ ...freshState(), view: get().view });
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
        name: uniqueName(data.name.trim() || 'Imported scenario', state.scenarios),
      };
      set({ scenarios: [...state.scenarios, scenario], activeId: scenario.id });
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
for (const s of useAppStore.getState().scenarios) if (!hasErrors(s)) lastValid.set(s.id, s);
useAppStore.subscribe((state, prev) => {
  if (state.scenarios !== prev.scenarios || state.activeId !== prev.activeId || state.view !== prev.view) {
    save(state);
  }
});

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
