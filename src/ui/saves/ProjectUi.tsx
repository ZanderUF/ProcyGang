/**
 * The Project menu of the top bar (save to a file, open a file, save points,
 * reset), the "saved to a file" indicator beside the project name, and the
 * parts that are always there: the file picker, the drop target for a
 * project file, the Ctrl/Cmd+S shortcut, the notice line and the dialogs.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store';
import { hasFileFor, previewFile, resetToSample, saveProject } from './actions';
import { useFileStore } from './fileStore';
import { Modal } from './Modal';
import { OpenFileDialog } from './OpenFileDialog';
import { SavePointsDialog } from './SavePointsDialog';
import { fileState, fileStateHint, fileStateText, projectSignature } from './savesLogic';
import { useSavesStore } from './savesStore';
import { useProjectUi } from './uiStore';
import { useCurrentProject } from './useCurrentProject';
import './saves.css';

export const PROJECT_MENU_BUTTON_ID = 'project-menu-button';
export const PROJECT_FILE_INPUT_ID = 'project-file-input';

function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
}

/** Open the file picker for a project file. */
export function pickProjectFile(): void {
  document.getElementById(PROJECT_FILE_INPUT_ID)?.click();
}

// ---------------------------------------------------------------------------
// Saved to a file, or not
// ---------------------------------------------------------------------------

/** "Not saved to a file" / "Saved 10:42" / "Changes since last save", quietly, beside the project name. */
export function FileStateBadge() {
  const project = useCurrentProject();
  const status = useFileStore((s) => (project ? s.statuses[project.key] : undefined));
  const signature = useMemo(() => (project ? projectSignature(project.variants) : ''), [project]);
  if (!project) return null;
  const state = fileState(status, signature);
  return (
    <span className="file-state" data-state={state} title={fileStateHint(status, signature)}>
      <span className="file-state-dot" aria-hidden="true" />
      {fileStateText(status, signature, Date.now())}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  title?: string;
  checked?: boolean;
  /** A rule is drawn above the item. */
  group?: boolean;
  run: () => void;
}

export function ProjectMenu() {
  const project = useCurrentProject();
  const openDialog = useProjectUi((s) => s.openDialog);
  const includeResults = useFileStore((s) => s.includeResults);
  const setIncludeResults = useFileStore((s) => s.setIncludeResults);
  const status = useFileStore((s) => (project ? s.statuses[project.key] : undefined));
  const pointCount = useSavesStore((s) => (project ? s.points.filter((p) => p.projectKey === project.key).length : 0));
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const mod = isMac() ? '⌘' : 'Ctrl+';

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  // Opened: the first item has the focus, so the arrow keys work at once.
  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
  }, [open]);

  const savedTo = project && status && hasFileFor(project.key) ? status.fileName : null;
  const items: MenuItem[] = [
    {
      id: 'save',
      label: 'Save project to file',
      hint: `${mod}S`,
      title: savedTo
        ? `Save every variant of this project to ${savedTo}`
        : 'Save every variant of this project to a file you can keep, move to another computer or send to someone',
      run: () => void saveProject({ saveAs: false }),
    },
    {
      id: 'save-as',
      label: 'Save as…',
      hint: isMac() ? '⇧⌘S' : 'Ctrl+Shift+S',
      title: 'Save the project to another file',
      run: () => void saveProject({ saveAs: true }),
    },
    {
      id: 'open',
      label: 'Open project file…',
      title: 'Open a .procygang.json file. You see what is in it before anything changes. You can also drop a file on the window.',
      run: pickProjectFile,
    },
    {
      id: 'point-now',
      label: 'Save point now…',
      group: true,
      title: 'Keep a named copy of this project in this browser, to come back to',
      run: () => openDialog({ kind: 'savePoints', naming: true }),
    },
    {
      id: 'points',
      label: 'Save points…',
      hint: pointCount > 0 ? String(pointCount) : undefined,
      title: 'List the save points: restore one, open it as a copy, or see what changed since',
      run: () => openDialog({ kind: 'savePoints', naming: false }),
    },
    {
      id: 'include',
      label: 'Put scores in project files',
      group: true,
      checked: includeResults,
      title: 'When on, a project file also holds the last batch result and the ranking of inputs of each variant, so scores show without running again',
      run: () => setIncludeResults(!includeResults),
    },
    {
      id: 'reset',
      label: 'Reset to sample…',
      group: true,
      title: 'Replace everything with the two sample variants. Save points of your projects are made first.',
      run: () => openDialog({ kind: 'reset' }),
    },
  ];

  const move = (from: HTMLElement, step: number | 'first' | 'last') => {
    const all = [...(wrap.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (all.length === 0) return;
    const at = all.indexOf(from);
    const next = step === 'first' ? 0 : step === 'last' ? all.length - 1 : (at + step + all.length) % all.length;
    all[next]?.focus();
  };

  return (
    <div className="proj-menu-wrap" ref={wrap}>
      <button
        ref={button}
        id={PROJECT_MENU_BUTTON_ID}
        type="button"
        className="bar-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'project-menu' : undefined}
        title="Save this project to a file, open a file, save points"
        onClick={() => setOpen((on) => !on)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        Project
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div
          id="project-menu"
          className="proj-menu"
          role="menu"
          aria-labelledby={PROJECT_MENU_BUTTON_ID}
          onKeyDown={(e) => {
            const from = e.target instanceof HTMLElement ? e.target : null;
            if (!from) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close(true);
            } else if (e.key === 'Tab') close(false);
            else if (e.key === 'ArrowDown') (e.preventDefault(), move(from, 1));
            else if (e.key === 'ArrowUp') (e.preventDefault(), move(from, -1));
            else if (e.key === 'Home') (e.preventDefault(), move(from, 'first'));
            else if (e.key === 'End') (e.preventDefault(), move(from, 'last'));
          }}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              className={`proj-menu-item${item.group ? ' is-group' : ''}`}
              data-item={item.id}
              tabIndex={-1}
              title={item.title}
              onClick={() => {
                // A setting stays open so its new state can be seen; anything else closes the menu.
                if (item.checked === undefined) close(true);
                item.run();
              }}
            >
              <span className="proj-menu-check" aria-hidden="true">
                {item.checked ? '✓' : ''}
              </span>
              <span className="proj-menu-label">{item.label}</span>
              {item.hint ? <span className="proj-menu-hint mono">{item.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Always there
// ---------------------------------------------------------------------------

function ResetDialog({ onClose }: { onClose: () => void }) {
  const scenarios = useAppStore((s) => s.scenarios);
  return (
    <Modal titleId="pj-reset-title" className="pj-narrow" onClose={onClose}>
      <h2 className="pj-title" id="pj-reset-title">
        Reset to the sample?
      </h2>
      <p className="pj-text">
        All {scenarios.length} {scenarios.length === 1 ? 'variant is' : 'variants are'} replaced with the two sample
        variants. A save point of each of your projects is made first, so you can bring them back from Save points in
        this browser. To keep them elsewhere, save each project to a file first.
      </p>
      <div className="pj-actions">
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            onClose();
            resetToSample();
          }}
        >
          Reset to sample
        </button>
        <button type="button" className="btn" data-autofocus onClick={onClose}>
          Keep my work
        </button>
      </div>
    </Modal>
  );
}

function hasFiles(e: DragEvent): boolean {
  return e.dataTransfer !== null && [...e.dataTransfer.types].includes('Files');
}

function isFileInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target.type === 'file';
}

/** A file dragged over the window: show where to drop it, and read it when it is dropped. */
function useFileDrop(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const dragOver = (e: DragEvent) => {
      if (!hasFiles(e) || isFileInput(e.target)) return;
      // Without this the browser would leave the app and show the file instead.
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!hasFiles(e) || isFileInput(e.target)) return;
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) void previewFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', dragOver);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', dragOver);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}

/** Ctrl/Cmd+S saves to the last file (or asks where); with Shift it always asks. */
function useSaveShortcut(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      if (e.repeat) return;
      // A field that is being typed in takes its value when it loses the focus: do that first.
      const typing = document.activeElement;
      if (typing instanceof HTMLInputElement || typing instanceof HTMLTextAreaElement) {
        typing.blur();
        typing.focus();
      }
      void saveProject({ saveAs: e.shiftKey });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const NOTICE_MS = 9000;

/** What just happened, in one line, with a way back where there is one. Announced to screen readers. */
function NoticeLine() {
  const notice = useProjectUi((s) => s.notice);
  const dialogOpen = useProjectUi((s) => s.dialog !== null);
  const dismiss = useProjectUi((s) => s.dismissNotice);
  const [held, setHeld] = useState(false);
  const seq = notice?.seq;

  // A new notice starts its own count: the pointer or focus that held the last one may have gone with it.
  useEffect(() => setHeld(false), [seq]);

  useEffect(() => {
    if (!notice || notice.tone === 'error' || held) return;
    const timer = setTimeout(dismiss, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, held, dismiss]);

  // While a dialog is open it shows the notice itself: a line under the window could not be reached.
  const shown = notice && !dialogOpen ? notice : null;
  return (
    <div
      className="pj-notice-area"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div role="status" aria-live="polite" aria-atomic="true">
        {shown && shown.tone === 'info' ? (
          <div className="pj-notice" key={shown.seq}>
            <span className="pj-notice-text">{shown.text}</span>
            {shown.action ? (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  const run = shown.action?.run;
                  dismiss();
                  run?.();
                }}
              >
                {shown.action.label}
              </button>
            ) : null}
            <button type="button" className="btn btn-small pj-notice-close" aria-label="Dismiss this message" onClick={dismiss}>
              ✕
            </button>
          </div>
        ) : null}
      </div>
      <div role="alert">
        {shown && shown.tone === 'error' ? (
          <div className="pj-notice is-error" key={shown.seq}>
            <span className="pj-notice-text">{shown.text}</span>
            <button type="button" className="btn btn-small pj-notice-close" aria-label="Dismiss this message" onClick={dismiss}>
              ✕
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Mounted once by the app: everything of the project menu that is not in the top bar. */
export function ProjectHost() {
  const dialog = useProjectUi((s) => s.dialog);
  const closeDialog = useProjectUi((s) => s.closeDialog);
  const load = useSavesStore((s) => s.load);
  const over = useFileDrop();
  useSaveShortcut();

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <input
        id={PROJECT_FILE_INPUT_ID}
        hidden
        type="file"
        accept=".json,application/json"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void previewFile(file);
        }}
      />
      {over ? (
        <div className="pj-drop" aria-hidden="true">
          <div className="pj-drop-frame">
            <div className="pj-drop-card">
              <b>Drop a project file to open it</b>
              <span>You see what is in the file first. Nothing is replaced until you choose.</span>
            </div>
          </div>
        </div>
      ) : null}
      {dialog?.kind === 'savePoints' ? <SavePointsDialog naming={dialog.naming} onClose={closeDialog} /> : null}
      {dialog?.kind === 'reset' ? <ResetDialog onClose={closeDialog} /> : null}
      {dialog?.kind === 'open' ? (
        <OpenFileDialog key={dialog.fileName} fileName={dialog.fileName} parsed={dialog.parsed} onClose={closeDialog} />
      ) : null}
      <NoticeLine />
    </>
  );
}
