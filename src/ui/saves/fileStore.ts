/**
 * Which file each project was last saved to or opened from, and whether
 * results go into project files. Kept in localStorage so the indicator in the
 * top bar survives a reload. The file handles themselves (for "Save" straight
 * back to the same file) cannot be stored and last for the session only.
 */
import { create } from 'zustand';
import type { FileStatus } from './savesLogic';

export const FILES_STORAGE_KEY = 'procygang.files.v1';

export interface FileStoreState {
  /** Project key → the file it was last saved to or opened from. */
  statuses: Record<string, FileStatus>;
  /** Whether batch results and rankings are written into project files. */
  includeResults: boolean;
  setStatus: (projectKey: string, status: FileStatus) => void;
  forget: (projectKey: string) => void;
  setIncludeResults: (on: boolean) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read what was stored; anything of another shape is dropped. Exported for tests. */
export function parseFileStore(raw: string | null | undefined): Pick<FileStoreState, 'statuses' | 'includeResults'> {
  const out: Pick<FileStoreState, 'statuses' | 'includeResults'> = { statuses: {}, includeResults: true };
  if (!raw) return out;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return out;
    if (data['includeResults'] === false) out.includeResults = false;
    const statuses = data['statuses'];
    if (!isRecord(statuses)) return out;
    for (const key of Object.keys(statuses)) {
      const s = statuses[key];
      if (!isRecord(s)) continue;
      const { fileName, at, kind, signature } = s;
      if (typeof fileName !== 'string' || typeof at !== 'number' || typeof signature !== 'string') continue;
      out.statuses[key] = { fileName, at, kind: kind === 'opened' ? 'opened' : 'saved', signature };
    }
    return out;
  } catch {
    return out;
  }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read(): string | null {
  try {
    return storage()?.getItem(FILES_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export const useFileStore = create<FileStoreState>((set, get) => ({
  ...parseFileStore(read()),
  setStatus: (projectKey, status) => set({ statuses: { ...get().statuses, [projectKey]: status } }),
  forget: (projectKey) => {
    if (!(projectKey in get().statuses)) return;
    const statuses = { ...get().statuses };
    delete statuses[projectKey];
    set({ statuses });
  },
  setIncludeResults: (includeResults) => set({ includeResults }),
}));

useFileStore.subscribe((state) => {
  try {
    storage()?.setItem(FILES_STORAGE_KEY, JSON.stringify({ statuses: state.statuses, includeResults: state.includeResults }));
  } catch {
    // Storage full or blocked: the indicator starts over after a reload.
  }
});
