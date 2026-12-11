import { useId, useRef, useState } from 'react';
import { scenarioToMermaid, slug } from '../../model';
import { useAppStore } from '../store';
import type { EditorProps } from './shared';

export function ImportExport({ scenario }: Pick<EditorProps, 'scenario'>) {
  const importScenario = useAppStore((s) => s.importScenario);
  const exportScenario = useAppStore((s) => s.exportScenario);
  // Set by the store when this scenario was just imported; survives the remount that the import causes.
  const imported = useAppStore((s) => (s.lastImport?.id === scenario.id ? s.lastImport : null));
  const exportId = useId();
  const pasteId = useId();
  const fileId = useId();
  const exportBox = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState('');
  const [paste, setPaste] = useState('');
  const [result, setResult] = useState<{ ok: false; text: string } | null>(null);

  const json = exportScenario(scenario.id);
  const mermaidId = useId();
  const mermaidBox = useRef<HTMLTextAreaElement>(null);
  const [mermaidMsg, setMermaidMsg] = useState('');
  const mermaid = scenarioToMermaid(scenario);
  const mermaidFile = `${slug(scenario.name)}-flow.mmd`;

  const copyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(mermaid);
      setMermaidMsg('Copied to the clipboard.');
    } catch {
      mermaidBox.current?.focus();
      mermaidBox.current?.select();
      setMermaidMsg('The text is selected. Press Ctrl+C (Cmd+C on a Mac) to copy it.');
    }
  };

  const downloadMermaid = () => {
    const url = URL.createObjectURL(new Blob([mermaid], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = mermaidFile;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMermaidMsg(`Saved as ${mermaidFile}.`);
  };

  const copy = async () => {
    exportBox.current?.focus();
    exportBox.current?.select();
    try {
      await navigator.clipboard.writeText(json);
      setCopied('Copied to the clipboard.');
    } catch {
      setCopied('The text is selected. Press Ctrl+C (Cmd+C on a Mac) to copy it.');
    }
  };

  const doImport = (text: string, source: string) => {
    const res = importScenario(text);
    // On success the import becomes the active scenario, which remounts this
    // view; the confirmation then comes from the store's `lastImport`.
    setResult(res.ok ? null : { ok: false, text: `${source}: ${res.error}` });
  };

  return (
    <>
      <h2>Import / export</h2>
      <p className="setup-lead">
        A scenario is plain JSON. Keep scenario content abstract (roles, effort, generic names): this tool is not meant
        to hold export-controlled or customer-proprietary data.
      </p>
      <div className="card io-pointer">
        <h3 className="section-title">Saving or opening a whole project?</h3>
        <div className="muted">
          This page handles one variant at a time. To save every variant of a project to one file (with scores), to
          open such a file, or to keep save points to go back to, use the Project menu in the top bar: Save project
          to file, Open project file, Save points.
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              const button = document.getElementById('project-menu-button');
              button?.focus();
              if (button?.getAttribute('aria-expanded') !== 'true') button?.click();
            }}
          >
            Show the Project menu
          </button>
        </div>
      </div>
      <div className="card">
        <label className="section-title" htmlFor={exportId}>
          Export “{scenario.name}”
        </label>
        <textarea
          id={exportId}
          ref={exportBox}
          className="textarea"
          readOnly
          rows={12}
          value={json}
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="row" style={{ alignItems: 'center' }}>
          <button type="button" className="btn" onClick={() => void copy()}>
            Copy JSON
          </button>
          <span className="io-msg" role="status">
            {copied}
          </span>
        </div>
      </div>
      <div className="card">
        <label className="section-title" htmlFor={mermaidId}>
          Flow of “{scenario.name}” as a Mermaid flowchart
        </label>
        <div className="muted">
          A drawing of every process for use in documents and wikis that show Mermaid: one box per process, rework as
          dotted arrows back, dependencies between deliverables as thick labelled arrows. It is for reading only and
          cannot be imported.
        </div>
        <textarea
          id={mermaidId}
          ref={mermaidBox}
          className="textarea io-mermaid"
          readOnly
          wrap="off"
          rows={10}
          value={mermaid}
        />
        <div className="row" style={{ alignItems: 'center' }}>
          <button type="button" className="btn" onClick={() => void copyMermaid()}>
            Copy flow as Mermaid
          </button>
          <button type="button" className="btn" onClick={downloadMermaid}>
            Download .mmd
          </button>
          <span className="io-msg" role="status">
            {mermaidMsg}
          </span>
        </div>
      </div>
      <div className="card">
        <h3 className="section-title">Import a scenario as a new variant</h3>
        <div className="field">
          <label className="field-label" htmlFor={fileId}>
            From a .json file
          </label>
          <input
            id={fileId}
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              file.text().then(
                (text) => doImport(text, file.name),
                () => setResult({ ok: false, text: `Could not read ${file.name}.` }),
              );
            }}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={pasteId}>
            Or paste JSON here
          </label>
          <textarea
            id={pasteId}
            className="textarea"
            rows={6}
            value={paste}
            placeholder='{ "schemaVersion": 1, … }'
            onChange={(e) => setPaste(e.target.value)}
          />
        </div>
        <div className="row" style={{ alignItems: 'center' }}>
          <button type="button" className="btn" disabled={paste.trim() === ''} onClick={() => doImport(paste, 'Pasted text')}>
            Import pasted JSON
          </button>
          {result ? (
            <span className="field-error" role="alert">
              {result.text}
            </span>
          ) : imported ? (
            <span className="io-msg io-ok" role="status">
              ✓ Imported as “{imported.name}”. It is now the scenario you are editing.
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
}
