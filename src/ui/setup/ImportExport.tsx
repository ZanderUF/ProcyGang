import { useId, useRef, useState } from 'react';
import { useAppStore } from '../store';
import type { EditorProps } from './shared';

export function ImportExport({ scenario }: Pick<EditorProps, 'scenario'>) {
  const importScenario = useAppStore((s) => s.importScenario);
  const exportScenario = useAppStore((s) => s.exportScenario);
  const exportId = useId();
  const pasteId = useId();
  const fileId = useId();
  const exportBox = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState('');
  const [paste, setPaste] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const json = exportScenario(scenario.id);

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
    if (res.ok) {
      // The import becomes the active scenario, which remounts this view.
      setResult({ ok: true, text: `Imported from ${source} as a new variant.` });
    } else {
      setResult({ ok: false, text: res.error });
    }
  };

  return (
    <>
      <h2>Import / export</h2>
      <p className="setup-lead">
        A scenario is plain JSON. Keep scenario content abstract (roles, effort, generic names): this tool is not meant
        to hold export-controlled or customer-proprietary data.
      </p>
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
          <button type="button" className="btn" disabled={paste.trim() === ''} onClick={() => doImport(paste, 'pasted text')}>
            Import pasted JSON
          </button>
          {result ? (
            <span className={result.ok ? 'io-msg io-ok' : 'field-error'} role={result.ok ? 'status' : 'alert'}>
              {result.text}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
}
