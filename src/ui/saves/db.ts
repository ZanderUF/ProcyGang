/**
 * Where save points are kept: IndexedDB (one object store, one record per
 * save point), behind a small async interface. When IndexedDB is not there
 * (private windows of some browsers, tests) an in-memory store with the same
 * interface is used: save points then last until the tab is closed.
 *
 * localStorage is not used for this: whole copies of projects add up, and
 * localStorage is small and blocks while it writes.
 */
import { isScenarioLike } from '../../model/validate';
import { reviveEntry } from '../results/persist';
import type { BatchEntry } from '../results/resultsStore';
import type { SavePoint } from './savesLogic';

export const SAVES_DB_NAME = 'procygang-saves';
const STORE = 'points';

export interface SaveDb {
  kind: 'indexeddb' | 'memory';
  /** Every save point that can be read. Records of another shape are skipped. */
  all: () => Promise<SavePoint[]>;
  put: (point: SavePoint) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A record read back from storage as a save point, or null when it is not one. */
export function reviveSavePoint(value: unknown): SavePoint | null {
  if (!isRecord(value)) return null;
  const { id, projectKey, projectName, name, createdAt, kind, variants, activeId, batches, score, bytes } = value;
  if (typeof id !== 'string' || typeof projectKey !== 'string' || typeof name !== 'string') return null;
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return null;
  if (!Array.isArray(variants) || variants.length === 0) return null;
  const good: SavePoint['variants'] = [];
  const seen = new Set<string>();
  for (const v of variants as unknown[]) {
    let ok = false;
    try {
      ok = isScenarioLike(v);
    } catch {
      ok = false;
    }
    if (!ok) return null;
    const scenario = v as SavePoint['variants'][number];
    if (seen.has(scenario.id)) return null;
    seen.add(scenario.id);
    good.push(scenario);
  }
  const first = good[0];
  if (!first) return null;
  const kept: Record<string, BatchEntry> = {};
  if (isRecord(batches)) {
    for (const key of Object.keys(batches)) {
      const entry = seen.has(key) ? reviveEntry(batches[key], key) : null;
      if (entry) kept[key] = entry;
    }
  }
  return {
    id,
    projectKey,
    projectName: typeof projectName === 'string' ? projectName : first.project.name,
    name,
    createdAt,
    kind: kind === 'auto' ? 'auto' : 'named',
    variants: good,
    activeId: typeof activeId === 'string' && seen.has(activeId) ? activeId : first.id,
    batches: kept,
    score: typeof score === 'number' && Number.isFinite(score) ? score : null,
    bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0,
  };
}

/** Save points in memory only. Copies go in and come out, as with a real database. */
export function memoryDb(): SaveDb {
  const records = new Map<string, SavePoint>();
  return {
    kind: 'memory',
    all: () =>
      Promise.resolve(
        [...records.values()].flatMap((p) => {
          const point = reviveSavePoint(structuredClone(p));
          return point ? [point] : [];
        }),
      ),
    put: (point) => {
      records.set(point.id, structuredClone(point));
      return Promise.resolve();
    },
    remove: (id) => {
      records.delete(id);
      return Promise.resolve();
    },
  };
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The browser storage request failed.'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // A full disk shows up as an abort with a QuotaExceededError.
    tx.onabort = () => reject(tx.error ?? new Error('The browser storage transaction was aborted.'));
    tx.onerror = () => reject(tx.error ?? new Error('The browser storage transaction failed.'));
  });
}

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = factory.open(SAVES_DB_NAME, 1);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('IndexedDB could not be opened.'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('projectKey', 'projectKey', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB could not be opened.'));
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab.'));
  });
}

function indexedDb(db: IDBDatabase): SaveDb {
  return {
    kind: 'indexeddb',
    all: async () => {
      const tx = db.transaction(STORE, 'readonly');
      const records = await request(tx.objectStore(STORE).getAll() as IDBRequest<unknown[]>);
      const out: SavePoint[] = [];
      for (const record of records) {
        const point = reviveSavePoint(record);
        if (point) out.push(point);
      }
      return out;
    },
    put: async (point) => {
      const tx = db.transaction(STORE, 'readwrite');
      const finished = done(tx);
      tx.objectStore(STORE).put(point);
      await finished;
    },
    remove: async (id) => {
      const tx = db.transaction(STORE, 'readwrite');
      const finished = done(tx);
      tx.objectStore(STORE).delete(id);
      await finished;
    },
  };
}

/** The browser's IndexedDB when it works, otherwise memory. Never rejects. */
export async function openSaveDb(): Promise<SaveDb> {
  try {
    const factory = typeof indexedDB === 'undefined' ? null : indexedDB;
    if (!factory) return memoryDb();
    return indexedDb(await open(factory));
  } catch {
    return memoryDb();
  }
}

/** True for the error a browser gives when its storage is full. */
export function isQuotaError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const name = (err as { name?: unknown }).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

/** What to tell the user when a save point could not be written. */
export function storageProblem(err: unknown, pointName: string): string {
  const kept = `“${pointName}” is kept until you close this tab.`;
  if (isQuotaError(err)) {
    return `This browser has no room left to store save points. ${kept} Delete save points you no longer need, or save the project to a file.`;
  }
  return `The save point could not be written to this browser's storage. ${kept} To keep your work, save the project to a file.`;
}
