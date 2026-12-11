/**
 * The save points, in memory and written through to the browser's IndexedDB
 * (see db.ts). A save point is in the list the moment it is made; the write
 * follows. When a write fails (storage full, storage blocked) the save point
 * stays in memory for this tab and `problem` says so.
 */
import { create } from 'zustand';
import { memoryDb, openSaveDb, storageProblem } from './db';
import type { SaveDb } from './db';
import { autoToPrune, newestFirst } from './savesLogic';
import type { SavePoint } from './savesLogic';

export interface SavesState {
  /** Every save point of every project, newest first. */
  points: SavePoint[];
  /** False until the stored save points have been read. */
  ready: boolean;
  /** Where they are kept; null until known. 'memory' = they last until the tab is closed. */
  backend: SaveDb['kind'] | null;
  /** A storage problem to show, or null. */
  problem: string | null;

  /** Read the stored save points. `db` replaces the storage (tests). Safe to call more than once. */
  load: (db?: SaveDb) => Promise<void>;
  /** Add a save point; automatic ones beyond the limit of its project are removed. */
  add: (point: SavePoint) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  clearProblem: () => void;
}

let dbPromise: Promise<SaveDb> | null = null;
let loading: Promise<void> | null = null;
/** Writes happen one after another, in the order they were asked for. */
let queue: Promise<void> = Promise.resolve();

function database(): Promise<SaveDb> {
  dbPromise ??= openSaveDb();
  return dbPromise;
}

function enqueue(work: (db: SaveDb) => Promise<void>, onError: (err: unknown) => void): void {
  queue = queue
    .then(() => database())
    .then(work)
    .catch(onError);
}

/** Resolves when every write asked for so far has finished. For tests. */
export function savesIdle(): Promise<void> {
  return queue;
}

export const useSavesStore = create<SavesState>((set, get) => ({
  points: [],
  ready: false,
  backend: null,
  problem: null,

  load: (db) => {
    if (db) {
      dbPromise = Promise.resolve(db);
      loading = null;
      set({ points: [], ready: false, problem: null });
    }
    loading ??= database()
      .then(async (store) => {
        let stored: SavePoint[] = [];
        try {
          stored = await store.all();
        } catch {
          // Unreadable storage: go on with memory, so new save points still work in this tab.
          dbPromise = Promise.resolve(memoryDb());
          set({
            problem: 'The save points stored in this browser could not be read. New ones last until you close this tab.',
          });
          store = await database();
        }
        const mine = new Set(get().points.map((p) => p.id));
        set({
          points: newestFirst([...get().points, ...stored.filter((p) => !mine.has(p.id))]),
          ready: true,
          backend: store.kind,
        });
      })
      .catch(() => set({ ready: true, backend: 'memory' }));
    return loading;
  },

  add: (point) => {
    const points = newestFirst([point, ...get().points.filter((p) => p.id !== point.id)]);
    const pruned = new Set(autoToPrune(points));
    set({ points: points.filter((p) => !pruned.has(p.id)) });
    enqueue(
      async (db) => {
        await db.put(point);
        for (const id of pruned) await db.remove(id);
      },
      (err) => set({ problem: storageProblem(err, point.name) }),
    );
  },

  rename: (id, name) => {
    const current = get().points.find((p) => p.id === id);
    const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!current || trimmed === '' || trimmed === current.name) return;
    const next: SavePoint = { ...current, name: trimmed };
    set({ points: get().points.map((p) => (p.id === id ? next : p)) });
    enqueue(
      (db) => db.put(next),
      (err) => set({ problem: storageProblem(err, next.name) }),
    );
  },

  remove: (id) => {
    if (!get().points.some((p) => p.id === id)) return;
    set({ points: get().points.filter((p) => p.id !== id) });
    enqueue(
      (db) => db.remove(id),
      () => set({ problem: "The save point could not be removed from this browser's storage. It may be back after a reload." }),
    );
  },

  clearProblem: () => set({ problem: null }),
}));
