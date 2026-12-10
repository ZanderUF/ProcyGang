import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ProcessFlow } from '../../engine/types';
import { PROCESS_TEMPLATES, parseProcessText, processToText, sameProcess } from '../../model';
import type { ProcessTemplate } from '../../model';
import { plural } from '../components';
import { ProcessDiagram, reworkArcs } from './ProcessDiagram';
import { StageForm, orgSkills, usePicking } from './StageForm';
import { insertStage, moveStageTo, processUsers, replaceProcess, setReworkTarget } from './setupEdits';
import type { EditorProps } from './shared';

/** Narrowest the drawing can get before it scrolls (see ProcessDiagram): used for "fit". */
const MIN_SLOT = 80;
const MIN_GAP = 28;
const ZOOM_MIN = 0.4;
const ZOOM_MAX = 2;
/** Line height of the code pane in pixels; the gutter and the caret scrolling rely on it. */
const LINE = 20;

/** Left padding of the text box in px; the same number as `.pt-text` in setup.css. */
const TEXT_PAD_LEFT = 12;

/** 1-based line and column of a position in a text. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, offset));
  const line = before.split('\n').length;
  return { line, column: before.length - before.lastIndexOf('\n') };
}

/** Position in a text of a 1-based line and column (clamped to the line). */
export function offsetOf(text: string, line: number, column: number): number {
  const lines = text.split('\n');
  const at = Math.max(1, Math.min(lines.length, line));
  let offset = 0;
  for (let i = 0; i < at - 1; i += 1) offset += (lines[i] ?? '').length + 1;
  return offset + Math.max(0, Math.min((lines[at - 1] ?? '').length, column - 1));
}

/** The text of a template as it replaces a process: a process that was given a name keeps it. */
function templateText(template: ProcessTemplate, proc: ProcessFlow): string {
  if (proc.name.trim() === '' || proc.name === 'New process') return template.text;
  const kind = parseProcessText(template.text).process.kind;
  return template.text.replace(/^.*$/m, `process ${proc.name.replace(/\s+/g, ' ').trim()} (${kind})`);
}

/**
 * A process as text: code on the left, the drawing of the last version
 * without errors in the middle, the form of the stage under the caret on the
 * right. The scenario follows the text whenever it reads without errors.
 */
export function ProcessTextEditor({
  scenario,
  issues,
  update,
  proc,
  stageId,
  onSelectStage,
}: EditorProps & {
  proc: ProcessFlow;
  stageId: string | null;
  onSelectStage: (id: string | null) => void;
}) {
  const { defaultSkill } = orgSkills(scenario);
  // What was typed, and the process it was typed against.
  const [draft, setDraft] = useState(() => ({ text: processToText(proc), proc }));
  const [pane, setPane] = useState<'code' | 'templates'>('code');
  const [confirmTemplate, setConfirmTemplate] = useState<string | null>(null);
  const [caret, setCaret] = useState({ line: 1, column: 1 });
  const [help, setHelp] = useState(false);
  const [copied, setCopied] = useState('');
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [viewWidth, setViewWidth] = useState(0);
  const [picking, setPicking] = usePicking();
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const helpButton = useRef<HTMLButtonElement>(null);
  const textId = useId();
  const statusId = useId();
  const helpId = useId();

  // When the scenario changed from outside the text (undo, the form on the
  // right, the drawing) the text is written again, unless what was typed
  // already says the same.
  const text = useMemo(() => {
    if (draft.proc === proc) return draft.text;
    const res = parseProcessText(draft.text, proc, { defaultSkill });
    return res.errors.length > 0 || !sameProcess(res.process, proc) ? processToText(proc) : draft.text;
  }, [draft, proc, defaultSkill]);

  const parsed = useMemo(() => parseProcessText(text, proc, { defaultSkill }), [text, proc, defaultSkill]);
  const errors = parsed.errors;
  const broken = errors.length > 0;
  const lines = useMemo(() => text.split('\n'), [text]);
  const errorLines = new Set(errors.map((e) => e.line));
  // After the text was written again the caret may point past its end.
  const at = caret.line > lines.length ? lineColumn(text, text.length) : caret;

  const stage = proc.stages.find((s) => s.id === stageId) ?? proc.stages[0];
  const lineOfStage = (id: string): number | undefined => {
    const i = parsed.process.stages.findIndex((s) => s.id === id);
    return i < 0 ? undefined : parsed.stageLines[i];
  };
  const stageLine = stage ? lineOfStage(stage.id) : undefined;

  // Problems the checks find in this process once the text is saved, by line.
  const found = broken
    ? []
    : issues
        .filter((i) => i.path === `processes.${proc.id}` || i.path?.startsWith(`processes.${proc.id}.`))
        .map((i) => {
          const id = i.path?.split('.')[3];
          return { level: i.level, message: i.message, line: (id !== undefined ? lineOfStage(id) : undefined) ?? 1 };
        });

  const change = (value: string, options: { matchByNameOnly?: boolean } = {}) => {
    const res = parseProcessText(value, proc, { defaultSkill, ...options });
    const next = res.errors.length === 0 ? replaceProcess(scenario, res.process) : scenario;
    if (next !== scenario) update(() => next, `process-text:${proc.id}`);
    // The draft belongs to the process it produced, so that undo (which brings
    // back an earlier process) is seen as a change from outside.
    setDraft({ text: value, proc: next.processes.find((p) => p.id === proc.id) ?? proc });
  };

  const readCaret = () => {
    const el = area.current;
    if (!el) return;
    const here = lineColumn(el.value, el.selectionStart);
    if (here.line !== caret.line || here.column !== caret.column) setCaret(here);
    // Only a caret the user moved chooses the stage; the text being rewritten does not.
    if (document.activeElement !== el) return;
    const res = parseProcessText(el.value, proc, { defaultSkill });
    // A line that cannot be read is no stage yet: the stage shown stays.
    if (res.errors.some((e) => e.line === here.line)) return;
    let index = -1;
    res.stageLines.forEach((line, i) => {
      if (line <= here.line) index = i;
    });
    const id = res.process.stages[Math.max(0, index)]?.id;
    if (id !== undefined && id !== stage?.id && proc.stages.some((s) => s.id === id)) {
      onSelectStage(id);
      setPicking(null);
    }
  };

  const goTo = (line: number, column: number, focus: boolean) => {
    const el = area.current;
    if (!el) return;
    const offset = offsetOf(el.value, line, column);
    if (focus) el.focus();
    el.setSelectionRange(offset, offset);
    const top = (line - 1) * LINE;
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 2 * LINE) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 2);
    }
    setCaret(lineColumn(el.value, offset));
  };

  const syncGutter = () => {
    const el = area.current;
    if (!el) return;
    // The browser brings the caret back into view by the smallest scroll, which
    // stops with the left padding scrolled away and the first character of
    // every line against the edge. Never rest inside the padding.
    if (el.scrollLeft > 0 && el.scrollLeft <= TEXT_PAD_LEFT) el.scrollLeft = 0;
    if (gutter.current) gutter.current.style.transform = `translateY(${-el.scrollTop}px)`;
  };

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => setViewWidth(el.clientWidth);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  useEffect(() => {
    if (!help) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setHelp(false);
      helpButton.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [help]);

  // "Fit" is the largest size, up to 100%, at which every stage is in view.
  const n = proc.stages.length;
  const needed = n * MIN_SLOT + (n + 1) * MIN_GAP + 8;
  // 26 px = the padding of the pane and of the drawing's own scroll box.
  const room = Math.max(0, viewWidth - 26);
  const fit = room > 0 ? Math.max(ZOOM_MIN, Math.min(1, Math.floor((room / needed) * 100) / 100)) : 1;
  const scale = zoom === 'fit' ? fit : zoom;
  const step = (by: number) => setZoom(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round((scale + by) * 10) / 10)));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied.');
    } catch {
      area.current?.focus();
      area.current?.select();
      setCopied('The text is selected. Press Ctrl+C (Cmd+C on a Mac) to copy it.');
    }
  };

  const users = processUsers(scenario, proc.id);
  const loops = reworkArcs(proc.stages).length;
  const state = broken ? `${plural(errors.length, 'error')}, not saved` : 'Ready';
  const pickingHere = picking !== null && picking === stage?.id;

  // The drawing is not drawn again for every key typed, only when what it shows changes.
  const latest = useRef({ lineOfStage, goTo });
  useEffect(() => {
    latest.current = { lineOfStage, goTo };
  });
  const selectedId = stage?.id ?? null;
  const drawing = useMemo(
    () => (
      <div className={broken ? 'pt-stale' : undefined} style={{ zoom: scale }} inert={broken}>
        <ProcessDiagram
          proc={proc}
          issues={issues}
          selectedId={selectedId}
          onSelect={(id) => {
            onSelectStage(id);
            setPicking(null);
            const line = latest.current.lineOfStage(id);
            if (line !== undefined) latest.current.goTo(line, 1, false);
          }}
          onInsert={(at) => {
            const res = insertStage(scenario, proc.id, defaultSkill, at);
            update(() => res.scenario);
            onSelectStage(res.id);
          }}
          onMove={(id, to) => {
            update((s) => moveStageTo(s, proc.id, id, to));
            onSelectStage(id);
          }}
          pickingFor={pickingHere ? picking : null}
          onPick={(targetId) => {
            if (stage) update((s) => setReworkTarget(s, proc.id, stage.id, targetId));
            setPicking(null);
          }}
        />
      </div>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [proc, issues, scenario, selectedId, scale, broken, pickingHere, defaultSkill],
  );

  return (
    <div className="pt">
      <div className="pt-bar">
        <div className="seg" role="group" aria-label="Left pane">
          <button type="button" className="seg-btn" aria-pressed={pane === 'code'} onClick={() => setPane('code')}>
            Code
          </button>
          <button
            type="button"
            className="seg-btn"
            aria-pressed={pane === 'templates'}
            onClick={() => {
              setPane('templates');
              setConfirmTemplate(null);
            }}
          >
            Templates
          </button>
        </div>
        <span className="pt-bar-msg" role="status">
          {copied}
        </span>
        <span className="grow" />
        <button
          ref={helpButton}
          type="button"
          className="btn btn-small"
          aria-expanded={help}
          aria-controls={helpId}
          onClick={() => setHelp((on) => !on)}
        >
          How to write it
        </button>
        <button type="button" className="btn btn-small" onClick={() => void copy()}>
          Copy text
        </button>
      </div>

      {help ? (
        <div className="pt-help" id={helpId} role="dialog" aria-label="How to write a process as text">
          <div className="row" style={{ alignItems: 'center' }}>
            <h3 className="section-title">How to write a process as text</h3>
            <span className="grow" />
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setHelp(false);
                helpButton.current?.focus();
              }}
            >
              Close
            </button>
          </div>
          <pre className="pt-sample">
            {[
              'process Board process (hardware)',
              '  layout[Schematic & layout] work electrical effort 28/42/64 defect 20%',
              '  review{Design review} gate catch 50% -> layout',
              '  fab(Fab & assembly) wait 15d cost 4000',
              '  test[Bring-up test] test test effort 3/5/8 catch 75% -> layout',
            ].join('\n')}
          </pre>
          <ul className="pt-help-list">
            <li>
              The first line names the process and says whether its deliverables are <code>(hardware)</code> or{' '}
              <code>(digital)</code>.
            </li>
            <li>
              Every other line is one stage: a short key, the name in brackets, the kind (<code>work</code>,{' '}
              <code>review</code>, <code>test</code>, <code>gate</code> or <code>wait</code>), then its numbers. Stages
              run in the order of the lines.
            </li>
            <li>
              After <code>work</code>, <code>review</code> and <code>test</code> comes the skill needed. After{' '}
              <code>wait</code> comes the lead time in working days.
            </li>
            <li>
              <code>effort 5</code> is a fixed amount in person-days, <code>effort 3/5/8</code> is low / likely / high,{' '}
              <code>effort 5~0.3</code> is a median with a spread. Lead times are written the same way:{' '}
              <code>wait 15d</code>, <code>wait 10/15/20d</code>, <code>wait 15d~0.25</code>.
            </li>
            <li>
              <code>defect 20%</code>: chance one pass adds a hidden defect. <code>catch 75%</code>: chance each hidden
              defect is found here. <code>-&gt; layout</code>: where a caught defect sends the item back (the key of
              an earlier stage).
            </li>
            <li>
              <code>cost 4000</code>: material cost per pass. <code>limit 2</code>: most items in the stage at once.{' '}
              <code>rework 40%</code>: effort of a repeat pass, as a share of the first.
            </li>
            <li>
              What you leave out gets the same starting values as a new stage in the editor: effort 1/2/4, defect 10%,
              catch 50%, lead time 10d~0.3. Write <code>none</code> to leave one empty.
            </li>
            <li>
              Brackets can be <code>[ ]</code>, <code>{'{ }'}</code> or <code>( )</code>. Without a kind word they
              mean work, gate and wait. Put a name in double quotes if it contains a bracket. <code>%%</code> starts
              a comment. Comments and your own keys are kept only until the process is changed in the drawing or
              the form, or by undo, which write the text again.
            </li>
          </ul>
        </div>
      ) : null}

      <div className="pt-grid">
        <section className="pt-pane pt-code" aria-label="Process text">
          {pane === 'code' ? (
            <>
              <div className="pt-code-area">
                <div className="pt-gutter" aria-hidden="true">
                  <div ref={gutter}>
                    {lines.map((_, i) => (
                      <div
                        key={i}
                        className={`pt-ln${i + 1 === at.line ? ' pt-ln-cur' : ''}${errorLines.has(i + 1) ? ' pt-ln-err' : ''}${i + 1 === stageLine ? ' pt-ln-stage' : ''}`}
                      >
                        {errorLines.has(i + 1) ? '!' : ''}
                        {i + 1}
                      </div>
                    ))}
                  </div>
                </div>
                <label htmlFor={textId} className="sr-only">
                  Text of {proc.name}
                </label>
                <textarea
                  id={textId}
                  ref={area}
                  className="pt-text"
                  wrap="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  aria-invalid={broken}
                  aria-describedby={statusId}
                  value={text}
                  onChange={(e) => {
                    change(e.target.value);
                    setCopied('');
                  }}
                  onSelect={readCaret}
                  onScroll={syncGutter}
                />
              </div>
              {broken ? (
                <div className="pt-problems" role="alert">
                  <div className="pt-problems-head">
                    <b>{plural(errors.length, 'error')}.</b> The scenario is not changed until{' '}
                    {errors.length === 1 ? 'it is' : 'they are'} fixed.
                  </div>
                  <ul>
                    {errors.map((e, i) => (
                      <li key={i}>
                        <button type="button" className="pt-problem" onClick={() => goTo(e.line, e.column, true)}>
                          <span className="pt-problem-at pt-problem-error">
                            Line {e.line}, column {e.column}
                          </span>
                          <span>{e.message}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : found.length > 0 ? (
                <div className="pt-problems">
                  <div className="pt-problems-head">
                    <b>Saved.</b> The checks found {plural(found.length, 'problem')} in this process:
                  </div>
                  <ul>
                    {found.map((f, i) => (
                      <li key={i}>
                        <button type="button" className="pt-problem" onClick={() => goTo(f.line, 1, true)}>
                          <span className={`pt-problem-at${f.level === 'error' ? ' pt-problem-error' : ''}`}>
                            {f.level === 'error' ? 'Error' : 'Warning'}, line {f.line}
                          </span>
                          <span>{f.message}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="pt-status" id={statusId}>
                <span role="status" className={broken ? 'pt-status-bad' : undefined}>
                  {state}
                </span>
                {' · '}Ln {at.line}, Col {at.column} · {plural(lines.length, 'line')}
              </div>
            </>
          ) : (
            <div className="pt-templates">
              <p className="muted">
                A template replaces the whole text of “{proc.name}”. You can undo it with Undo in the top bar.
              </p>
              {PROCESS_TEMPLATES.map((t) => {
                const next = parseProcessText(t.text).process;
                return (
                  <div className="pt-template" key={t.id}>
                    <div className="row" style={{ alignItems: 'center' }}>
                      <b>{t.label}</b>
                      <span className="muted">
                        {next.kind === 'hardware' ? '■ hardware' : '● digital'} · {plural(next.stages.length, 'stage')}
                      </span>
                    </div>
                    <div className="muted">{t.description}</div>
                    <pre className="pt-sample" tabIndex={0} aria-label={`Text of the template ${t.label}`}>
                      {t.text.trimEnd()}
                    </pre>
                    {confirmTemplate === t.id ? (
                      <div className="pt-confirm" role="alert">
                        <span>
                          Replace the {plural(proc.stages.length, 'stage')} of “{proc.name}” with this template?
                          Dependencies and milestones that point at a replaced stage fall back to the start or the
                          finish.
                          {users.length > 0 && next.kind !== proc.kind
                            ? ` ${users.map((d) => d.name).join(', ')} will become ${next.kind}.`
                            : ''}
                        </span>
                        <div className="row">
                          <button
                            type="button"
                            className="btn btn-small btn-primary"
                            onClick={() => {
                              change(templateText(t, proc), { matchByNameOnly: true });
                              onSelectStage(null);
                              setPicking(null);
                              setConfirmTemplate(null);
                              setPane('code');
                            }}
                          >
                            Replace the text
                          </button>
                          <button type="button" className="btn btn-small" onClick={() => setConfirmTemplate(null)}>
                            Keep the text
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <button
                          type="button"
                          className="btn btn-small"
                          aria-label={`Use the template ${t.label}`}
                          onClick={() => setConfirmTemplate(t.id)}
                        >
                          Use this template
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="pt-pane pt-view" aria-label="Drawing">
          <div className="pt-pane-head">
            <h3 className="section-title">Drawing</h3>
            <span className="grow" />
            <div className="pt-zoom" role="group" aria-label="Size of the drawing">
              <button
                type="button"
                className="btn btn-small btn-icon"
                aria-label="Zoom out"
                title="Zoom out"
                disabled={scale <= ZOOM_MIN}
                onClick={() => step(-0.1)}
              >
                −
              </button>
              <span className="pt-zoom-value mono" aria-live="polite">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                className="btn btn-small btn-icon"
                aria-label="Zoom in"
                title="Zoom in"
                disabled={scale >= ZOOM_MAX}
                onClick={() => step(0.1)}
              >
                +
              </button>
              <button
                type="button"
                className="btn btn-small"
                aria-pressed={zoom === 'fit'}
                title="Show every stage without scrolling"
                onClick={() => setZoom('fit')}
              >
                Fit
              </button>
            </div>
          </div>
          <div className="pt-view-body" ref={view}>
            {broken ? (
              <div className="pt-note" role="status">
                Showing the last text without errors.
              </div>
            ) : null}
            {drawing}
          </div>
          <div className="pt-status">
            {pickingHere
              ? `Click the earlier stage that “${stage?.name ?? ''}” sends rework back to. Esc cancels.`
              : `${proc.kind === 'hardware' ? '■ hardware' : '● digital'} · ${plural(n, 'stage')} · ${plural(loops, 'rework loop')} · ${
                  users.length > 0 ? `used by ${users.map((d) => d.name).join(', ')}` : 'not used by a deliverable yet'
                }`}
          </div>
        </section>

        <section className="pt-pane pt-props" aria-label="Stage under the caret">
          <div className="pt-pane-head">
            <h3 className="section-title">{stageLine !== undefined ? `Stage on line ${stageLine}` : 'Stage'}</h3>
          </div>
          {broken ? (
            <div className="pt-note" role="status">
              Fix the text to edit the stage here.
            </div>
          ) : null}
          {stage ? (
            <div className={broken ? 'pt-stale' : undefined} inert={broken}>
              <StageForm
                key={stage.id}
                {...{ scenario, issues, update, proc, stage, onSelectStage }}
                picking={pickingHere}
                onPicking={(on) => setPicking(on ? stage.id : null)}
              />
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
