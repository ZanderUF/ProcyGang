import { useId, useRef, useState } from 'react';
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
