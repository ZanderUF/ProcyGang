/**
 * Save points: named copies of a whole project, kept in this browser. Make
 * one, and for each: restore it, open it as a copy, see what changed since,
 * rename or delete it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store';
import { openSavePointAsCopy, restoreSavePoint, savePointNow } from './actions';
import { Modal } from './Modal';
import {
  AUTO_LIMIT,
  changesSince,
  changesSummary,
  defaultSavePointName,
  formatBytes,
  formatDateTime,
  formatWhen,
  projectByKey,
  quoted,
  totalBytes,
} from './savesLogic';
import type { SavePoint, VariantChange } from './savesLogic';
import { useSavesStore } from './savesStore';
import { useProjectUi } from './uiStore';
import { useCurrentProject } from './useCurrentProject';

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const STATUS_WORDS: Record<VariantChange['status'], string> = {
  same: 'Same',
  changed: 'Changed',
  added: 'Added',
  removed: 'Deleted',
};

/** The settings that differ between a save point and its project now. Read-only. */
function Changes({ point }: { point: SavePoint }) {
  const scenarios = useAppStore((s) => s.scenarios);
  const current = useMemo(() => projectByKey(scenarios, point.projectKey), [scenarios, point.projectKey]);
  const changes = useMemo(() => (current ? changesSince(point.variants, current.variants) : null), [current, point.variants]);
  if (!changes) {
    return (
      <div className="sp-changes">
        <p className="pj-line">This project is not open now, so there is nothing to compare with. Restore puts it back.</p>
      </div>
    );
  }
  return (
    <div className="sp-changes" role="region" aria-label={`What changed since ${point.name}`}>
      <p className="pj-line">
        <b>{changesSummary(changes)}</b>
      </p>
      {changes
        .filter((c) => c.status !== 'same')
        .map((c) => (
          <div key={c.id} className="sp-change">
            <div className="sp-change-head">
              <b>{c.name}</b>
              <span className="pj-tag">{STATUS_WORDS[c.status]}</span>
              <span className="muted">{c.summary}</span>
            </div>
            {c.rows.length > 0 ? (
              <table className="pj-table sp-change-table">
                <thead>
                  <tr>
                    <th scope="col">Setting</th>
                    <th scope="col">In the save point</th>
                    <th scope="col">Now</th>
                  </tr>
                </thead>
                <tbody>
                  {c.rows.map((r) => (
                    <tr key={r.key}>
                      <th scope="row">
                        {r.label}
                        {r.entity ? <span className="muted sp-entity">{r.entity}</span> : null}
                      </th>
                      <td>{r.then}</td>
                      <td>
                        {r.now}
                        {r.delta ? <span className="muted mono"> {r.delta}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
        ))}
    </div>
  );
}

function RenameField({ point, onDone }: { point: SavePoint; onDone: () => void }) {
  const rename = useSavesStore((s) => s.rename);
  const [draft, setDraft] = useState(point.name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const commit = () => {
    rename(point.id, draft);
    onDone();
  };
  return (
    <input
      ref={input}
      className="input sp-rename"
      type="text"
      maxLength={80}
      aria-label={`New name for the save point ${point.name}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') {
          // Leave the rename, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }
      }}
    />
  );
}

interface RowProps {
  point: SavePoint;
  /** Shown for save points of other projects. */
  showProject: boolean;
  now: number;
  onClose: () => void;
  say: (text: string) => void;
}

function Row({ point, showProject, now, onClose, say }: RowProps) {
  const remove = useSavesStore((s) => s.remove);
  const [mode, setMode] = useState<'idle' | 'rename' | 'delete' | 'changes'>('idle');
  const renameButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLLIElement>(null);
  // What opens under a row (the confirmation, the list of changes) is brought into view.
  useEffect(() => {
    if (mode === 'delete' || mode === 'changes') row.current?.scrollIntoView({ block: 'nearest' });
  }, [mode]);
  const active = point.variants.find((v) => v.id === point.activeId);
  const meta = [
    formatWhen(point.createdAt, now),
    plural(point.variants.length, 'variant'),
    point.score === null ? 'no score' : `score ${point.score}`,
  ];
  return (
    <li className="sp-row" data-kind={point.kind} ref={row}>
      <div className="sp-main">
        <div className="sp-info">
          {mode === 'rename' ? (
            <RenameField
              point={point}
              onDone={() => {
                setMode('idle');
                requestAnimationFrame(() => renameButton.current?.focus());
              }}
            />
          ) : (
            <span className="sp-name">
              {point.name}
              {point.kind === 'auto' ? (
                <span className="pj-tag" title={`Made by the app. The newest ${AUTO_LIMIT} automatic save points of a project are kept.`}>
                  Automatic
                </span>
              ) : null}
            </span>
          )}
          <span
            className="sp-meta"
            title={`${formatDateTime(point.createdAt)} · open variant: ${active?.name ?? 'unknown'}${
              point.score === null ? ' · no batch result that fitted it' : ` · its score was ${point.score} of 100`
            }`}
          >
            {showProject ? `${point.projectName} · ` : ''}
            {meta.join(' · ')}
          </span>
        </div>
        <div className="sp-actions">
          <button
            type="button"
            className="btn btn-small"
            aria-label={`Restore ${point.name}`}
            title="Put the project back as it was here. What you have now is kept as an automatic save point first."
            onClick={() => {
              const result = restoreSavePoint(point.id);
              if (result.ok) onClose();
              else say(result.message);
            }}
          >
            Restore
          </button>
          <button
            type="button"
            className="btn btn-small"
            aria-label={`Open ${point.name} as a copy`}
            title="Open it beside what you have, as a new project. Nothing is replaced."
            onClick={() => {
              const result = openSavePointAsCopy(point.id);
              if (result.ok) onClose();
              else say(result.message);
            }}
          >
            Open as a copy
          </button>
          <button
            type="button"
            className="btn btn-small"
            aria-expanded={mode === 'changes'}
            aria-label={`What changed since ${point.name}`}
            onClick={() => setMode(mode === 'changes' ? 'idle' : 'changes')}
          >
            What changed since
          </button>
          <button
            ref={renameButton}
            type="button"
            className="btn btn-small"
            aria-label={`Rename ${point.name}`}
            onClick={() => setMode('rename')}
          >
            Rename
          </button>
          <button
            ref={deleteButton}
            type="button"
            className="btn btn-small btn-danger"
            aria-label={`Delete ${point.name}`}
            aria-expanded={mode === 'delete'}
            onClick={() => setMode(mode === 'delete' ? 'idle' : 'delete')}
          >
            Delete
          </button>
        </div>
      </div>
      {mode === 'delete' ? (
        <div className="pj-confirm" role="alertdialog" aria-label="Confirm delete">
          <span>Delete the save point {quoted(point.name)}? It cannot be brought back. Your project stays as it is.</span>
          <div className="pj-actions">
            <button
              type="button"
              className="btn btn-small btn-danger"
              data-action="confirm-delete"
              onClick={() => {
                remove(point.id);
                say(`Save point ${quoted(point.name)} deleted.`);
              }}
            >
              Delete save point
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setMode('idle');
                deleteButton.current?.focus();
              }}
            >
              Keep it
            </button>
          </div>
        </div>
      ) : null}
      {mode === 'changes' ? <Changes point={point} /> : null}
    </li>
  );
}

export function SavePointsDialog({ naming, onClose }: { naming: boolean; onClose: () => void }) {
  const project = useCurrentProject();
  const points = useSavesStore((s) => s.points);
  const ready = useSavesStore((s) => s.ready);
  const backend = useSavesStore((s) => s.backend);
  const problem = useSavesStore((s) => s.problem);
  const notify = useProjectUi((s) => s.notify);
  const notice = useProjectUi((s) => s.notice);
  // Only what happened while this dialog is open is shown in it.
  const [openedAt] = useState(() => notice?.seq ?? 0);
  const [now] = useState(() => Date.now());
  const mine = useMemo(() => points.filter((p) => p.projectKey === project?.key), [points, project]);
  const others = useMemo(() => points.filter((p) => p.projectKey !== project?.key), [points, project]);
  const [name, setName] = useState(() => defaultSavePointName(now, mine.map((p) => p.name)));
  const nameInput = useRef<HTMLInputElement>(null);
  const status = notice && notice.seq > openedAt ? notice : null;

  const make = () => {
    const point = savePointNow(name);
    setName(defaultSavePointName(Date.now(), [point.name, ...mine.map((p) => p.name)]));
    nameInput.current?.focus();
    nameInput.current?.select();
  };

  return (
    <Modal titleId="sp-title" className="sp-dialog" onClose={onClose}>
      <div className="pj-head">
        <h2 className="pj-title" id="sp-title">
          Save points
        </h2>
        <button type="button" className="btn btn-small" data-autofocus={naming ? undefined : true} onClick={onClose}>
          Close
        </button>
      </div>
      <p className="pj-text">
        A save point is a copy of a whole project, with all its variants, kept in this browser. Make one before trying
        something; restore it to go back. To move work to another computer, use Project › Save project to file.
      </p>
      <form
        className="sp-new"
        onSubmit={(e) => {
          e.preventDefault();
          make();
        }}
      >
        <label className="field grow">
          <span className="field-label">Name of a new save point of “{project?.name ?? ''}”</span>
          <input
            ref={nameInput}
            className="input"
            type="text"
            maxLength={80}
            value={name}
            data-autofocus={naming ? true : undefined}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        <button type="submit" className="btn btn-primary" data-action="save-point">
          Save point now
        </button>
      </form>
      <p className="sp-status" role="status" aria-live="polite">
        {status ? status.text : ''}
      </p>
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="pj-scroll sp-lists">
        <h3 className="section-title">This project: {project?.name ?? ''}</h3>
        {mine.length === 0 ? (
          <p className="muted pj-line">{ready ? 'No save points of this project yet.' : 'Reading the save points…'}</p>
        ) : (
          <ul className="sp-list" aria-label="Save points of this project, newest first">
            {mine.map((p) => (
              <Row key={p.id} point={p} showProject={false} now={now} onClose={onClose} say={(text) => notify(text)} />
            ))}
          </ul>
        )}
        {others.length > 0 ? (
          <>
            <h3 className="section-title">Other projects</h3>
            <ul className="sp-list" aria-label="Save points of other projects, newest first">
              {others.map((p) => (
                <Row key={p.id} point={p} showProject now={now} onClose={onClose} say={(text) => notify(text)} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <p className="muted pj-line sp-storage">
        {backend === 'memory'
          ? 'This browser gives the app no storage for save points here, so they last until you close this tab. Save the project to a file to keep it. '
          : ''}
        {points.length === 0
          ? 'Nothing stored yet.'
          : `${plural(points.length, 'save point')} ${points.length === 1 ? 'uses' : 'use'} about ${formatBytes(totalBytes(points))} ${
              backend === 'memory' ? 'of memory' : 'of this browser’s storage'
            }.`}{' '}
        Automatic save points are made before a restore, a replace, a reset and a deleted variant; the newest{' '}
        {AUTO_LIMIT} per project are kept. Named ones stay until you delete them.
      </p>
    </Modal>
  );
}
