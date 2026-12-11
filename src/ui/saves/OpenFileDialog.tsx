/**
 * What is in a project file, shown before anything is opened: its name, when
 * it was saved, its variants with structure and score, and whether the same
 * project is already here. Then the choice: open it as a new project, or
 * replace the one that is here. A file that cannot be opened gets the reasons.
 */
import { useMemo, useState } from 'react';
import type { ParsedProjectFile, Project } from '../../model/projectFile';
import { structureLabel } from '../components/labels';
import { reviveEntry } from '../results/persist';
import { useAppStore } from '../store';
import { openProjectAsNew, replaceWithProject } from './actions';
import { Modal } from './Modal';
import { entryFits, filePresence, formatDateTime } from './savesLogic';

interface Row {
  id: string;
  name: string;
  structure: string;
  score: string;
  scoreNote: string;
  active: boolean;
}

function rowsOf(project: Project): Row[] {
  return project.variants.map((v) => {
    const entry = reviveEntry(project.results.batches[v.id], v.id);
    const fits = entry ? entryFits(entry, v) : false;
    return {
      id: v.id,
      name: v.name,
      structure: structureLabel(v.org.preset),
      score: entry ? String(Math.round(entry.result.score.total)) : '–',
      scoreNote: !entry ? 'not run' : fits ? `${entry.result.n.toLocaleString('en-US')} runs` : 'edited since it was run',
      active: v.id === project.activeVariantId,
    };
  });
}

function list(names: readonly string[]): string {
  const quoted = names.map((n) => `“${n}”`);
  if (quoted.length <= 3) return quoted.join(', ');
  return `${quoted.slice(0, 3).join(', ')} and ${quoted.length - 3} more`;
}

function Contents({ project, fileName, warnings, onClose }: { project: Project; fileName: string; warnings: string[]; onClose: () => void }) {
  const scenarios = useAppStore((s) => s.scenarios);
  const rows = useMemo(() => rowsOf(project), [project]);
  const presence = useMemo(() => filePresence(project, scenarios), [project, scenarios]);
  const [confirming, setConfirming] = useState(false);
  const present = presence.families.length > 0;
  const here = presence.families.flatMap((f) => f.variants);
  const hereName = presence.families[0]?.name ?? project.name;
  const rankings = Object.keys(project.results.rankings).length;
  const savedAt = project.savedAt === null ? null : Date.parse(project.savedAt);

  return (
    <>
      <h2 className="pj-title" id="pj-open-title">
        Open project file
      </h2>
      <dl className="pj-facts">
        <dt>Project</dt>
        <dd>{project.name}</dd>
        <dt>File</dt>
        <dd className="pj-break">{fileName}</dd>
        <dt>Saved</dt>
        <dd>{savedAt === null ? 'The file does not say when' : formatDateTime(savedAt)}</dd>
      </dl>
      <div className="pj-scroll">
        <table className="pj-table">
          <caption className="sr-only">Variants in the file</caption>
          <thead>
            <tr>
              <th scope="col">Variant</th>
              <th scope="col">Structure</th>
              <th scope="col" className="pj-num">
                Score
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  {r.name}
                  {r.active ? <span className="pj-tag">was open</span> : null}
                </th>
                <td>{r.structure}</td>
                <td className="pj-num">
                  <b className="mono">{r.score}</b> <span className="muted">{r.scoreNote}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rankings > 0 ? (
        <p className="muted pj-line">
          The file also holds the ranking of inputs (“What matters most”) for {rankings} of {rows.length}{' '}
          {rows.length === 1 ? 'variant' : 'variants'}.
        </p>
      ) : null}
      {warnings.map((w) => (
        <p key={w} className="muted pj-line">
          {w}
        </p>
      ))}
      <p className={`pj-presence${present ? ' is-present' : ''}`}>
        {present ? (
          <>
            <b>Already here.</b> “{hereName}” is open in this browser with {here.length}{' '}
            {here.length === 1 ? 'variant' : 'variants'}
            {presence.inBoth > 0 ? `, ${presence.inBoth} of them also in the file` : ''}. Open the file beside it, or
            replace what is here.
          </>
        ) : (
          <>This project is not open in this browser. Opening it replaces nothing.</>
        )}
      </p>
      {confirming ? (
        <div className="pj-confirm" role="alertdialog" aria-labelledby="pj-replace-title" aria-describedby="pj-replace-text">
          <b id="pj-replace-title">Replace “{hereName}” with the file?</b>
          <span id="pj-replace-text">
            The {here.length} {here.length === 1 ? 'variant' : 'variants'} here {here.length === 1 ? 'is' : 'are'}{' '}
            replaced by the {rows.length} in the file, edits made here since the file was saved included.
            {presence.notInFile.length > 0
              ? ` Not in the file, so removed: ${list(presence.notInFile.map((v) => v.name))}.`
              : ''}{' '}
            A save point of what is here is made first, so you can go back from Save points.
          </span>
          <div className="pj-actions">
            <button
              type="button"
              className="btn btn-danger"
              data-action="confirm-replace"
              onClick={() => {
                onClose();
                replaceWithProject(project, fileName);
              }}
            >
              Replace what I have
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <div className="pj-actions">
          <button
            type="button"
            className="btn btn-primary"
            data-autofocus
            data-action="open-new"
            onClick={() => {
              onClose();
              openProjectAsNew(project, fileName);
            }}
          >
            Open as a new project
          </button>
          {present ? (
            <button type="button" className="btn" data-action="replace" onClick={() => setConfirming(true)}>
              Replace the one I have…
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      )}
    </>
  );
}

export function OpenFileDialog({ fileName, parsed, onClose }: { fileName: string; parsed: ParsedProjectFile; onClose: () => void }) {
  return (
    <Modal titleId="pj-open-title" onClose={onClose}>
      {parsed.ok ? (
        <Contents project={parsed.project} fileName={fileName} warnings={parsed.warnings} onClose={onClose} />
      ) : (
        <>
          <h2 className="pj-title" id="pj-open-title">
            This file cannot be opened
          </h2>
          <p className="pj-text pj-break">{fileName}</p>
          <ul className="pj-problems" role="alert">
            {parsed.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="muted pj-line">Nothing was changed. A project file is made with Project › Save project to file.</p>
          <div className="pj-actions">
            <button type="button" className="btn" data-autofocus onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
