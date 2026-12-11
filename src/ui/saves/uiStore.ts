/**
 * What the project menu has open: one dialog at a time, and one notice (the
 * line that says what just happened, with a way back where there is one).
 */
import { create } from 'zustand';
import type { ParsedProjectFile } from '../../model/projectFile';

export type ProjectDialog =
  /** The list of save points; `naming` puts the caret in the name of a new one. */
  | { kind: 'savePoints'; naming: boolean }
  | { kind: 'reset' }
  /** A file that was picked or dropped, read and waiting for a choice. */
  | { kind: 'open'; fileName: string; parsed: ParsedProjectFile };

export interface Notice {
  /** Changes with every notice, so the same text twice is announced twice. */
  seq: number;
  text: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
}

export interface ProjectUiState {
  dialog: ProjectDialog | null;
  notice: Notice | null;
  openDialog: (dialog: ProjectDialog) => void;
  closeDialog: () => void;
  notify: (text: string, options?: { tone?: Notice['tone']; action?: Notice['action'] }) => void;
  dismissNotice: () => void;
}

let seq = 0;

export const useProjectUi = create<ProjectUiState>((set) => ({
  dialog: null,
  notice: null,
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  notify: (text, options) => set({ notice: { seq: ++seq, text, tone: options?.tone ?? 'info', action: options?.action } }),
  dismissNotice: () => set({ notice: null }),
}));
