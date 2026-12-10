/**
 * One field for one input of the catalog (`model/inputs.ts`). The label, unit,
 * limits and choices come from the input's `InputDef`; the kind of the input
 * picks the control, so a chance, a share, a duration, money, a count and a
 * factor each look different wherever they appear:
 *
 *   chance        [ 10 ]%  with a small meter
 *   share         [ 60 ]%  with a slider
 *   duration      [ 15 ] d  and "15 d · 3 weeks" underneath
 *   money         ¤ [ 410,000 ]  right-aligned, thousands separators
 *   count         [−] 3 [+]
 *   factor        × [ 1.25 ]
 *   spread        ± [ 0.25 ]
 *   distribution  kind, points, unit and a small drawing of the shape
 *   choice, flag, text: select, checkbox, text box
 *
 * Around the control the field shows the label, the hint, the note after an
 * entry was changed to fit the limits, the validation message, the "changed"
 * marker with a reset when the value differs from its default, and the impact
 * of the input when a ranking is provided (see ImpactContext).
 */
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { Distribution } from '../../engine/types';
import { formatInputValue } from '../../model';
import type { InputDef, InputOption } from '../../model';
import { DistributionField } from './DistributionField';
import { STALE_IMPACT_TEXT, useImpact } from './ImpactContext';
import type { ImpactInfo } from './ImpactContext';
import { formatNumber } from './distribution';
import {
  defaultText,
  formatEntry,
  HIGH_IMPACT_RANKS,
  impactText,
  isNumericKind,
  kindAffix,
  kindWords,
  parseEntry,
  stepEntry,
  weeksHint,
} from './inputFormat';
import type { NumberSpec } from './inputFormat';
import { inputHint } from './inputHints';
import './components.css';

export interface InputFieldProps {
  def: InputDef;
  /** The value as `getInput` returns it. */
  value: unknown;
  /** Write the value through the normal edit path. A key is passed for continuous edits (slider, stepper). */
  onChange: (value: unknown, coalesceKey?: string) => void;
  /** The input's default (`defaultValue`). Undefined = it has none: no marker, no reset. */
  fallback?: unknown;
  /** Whether the value differs from the default (`isChanged`). */
  changed?: boolean;
  /** Validation message; also marks the control invalid. */
  error?: string;
  /** Replaces the catalog label, for a table cell that names its row: "Size of Main board". */
  label?: string;
  /** Keep the label for screen readers only (table cells with a column header). */
  hideLabel?: boolean;
  /** Replaces the standard hint of the input. Pass null for no hint. */
  hint?: ReactNode;
  width?: number | string;
  /** Text only: refuse an empty value. */
  required?: boolean;
  disabled?: boolean;
  /** Replaces the impact from ImpactContext. Null = show none. */
  impact?: ImpactInfo | null;
  /** Shown beside the control: a button that belongs to the input. */
  after?: ReactNode;
  /** A control of the caller's own, for inputs that are lists. */
  children?: ReactNode;
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isDistribution(v: unknown): v is Distribution {
  return typeof v === 'object' && v !== null && typeof (v as { kind?: unknown }).kind === 'string';
}

// ---------------------------------------------------------------------------
// Number box: commits on blur or Enter, Escape reverts, arrow keys step
// ---------------------------------------------------------------------------

interface NumberBoxProps {
  id: string;
  spec: NumberSpec;
  value: number | null;
  onCommit: (value: number) => void;
  /** If given, emptying the box is allowed and calls this. */
  onClear?: (() => void) | undefined;
  onNote: (note: string | undefined) => void;
  placeholder?: string | undefined;
  invalid: boolean;
  describedBy?: string | undefined;
  disabled?: boolean | undefined;
  unit?: string | undefined;
  /** Right-aligned digits (money). */
  right?: boolean;
  /** Centred digits (count). */
  centre?: boolean;
  className?: string;
}

function NumberBox(props: NumberBoxProps) {
  const { id, spec, value, onCommit, onClear, onNote, placeholder, invalid, describedBy, disabled, unit } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const { prefix, suffix } = spec.kind === 'money' ? { prefix: '¤', suffix: undefined } : kindAffix(spec.kind, unit);
  const words = kindWords(spec.kind, unit);
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    setDraft(null);
    if (text === '') {
      if (onClear && value !== null) onClear();
      return;
    }
    const entry = parseEntry(text, spec);
    onNote(entry.note);
    if (entry.value !== null && entry.value !== value) onCommit(entry.value);
  };
  const step = (direction: 1 | -1) => {
    const typed = draft === null ? null : parseEntry(draft, spec).value;
    const next = stepEntry(spec, typed ?? value, direction);
    setDraft(formatEntry(spec.kind, next));
    onNote(undefined);
  };
  const cls = ['fx', props.right ? 'fx-right' : '', props.centre ? 'fx-centre' : '', props.className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <span className={cls} data-invalid={invalid ? 'true' : undefined} data-disabled={disabled ? 'true' : undefined}>
      {prefix ? (
        <span className="fx-affix fx-prefix" aria-hidden="true" title={words}>
          {prefix}
        </span>
      ) : null}
      <input
        id={id}
        className="fx-input"
        type="text"
        inputMode={spec.kind === 'count' ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={draft ?? formatEntry(spec.kind, value)}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          setDraft(e.target.value);
          onNote(undefined);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setDraft(null);
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            step(e.key === 'ArrowUp' ? 1 : -1);
          }
        }}
      />
      {suffix ? (
        <span className="fx-affix fx-suffix" aria-hidden="true" title={words}>
          {suffix}
        </span>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Changed marker and impact
// ---------------------------------------------------------------------------

function ChangedMark({ def, label, fallback, onReset }: { def: InputDef; label: string; fallback: unknown; onReset: () => void }) {
  const text = defaultText(def, fallback);
  return (
    <div className="chg" title={text}>
      <span className="chg-dot" aria-hidden="true" />
      <span className="chg-word">changed</span>
      <span className="chg-default" aria-hidden="true">
        {text}
      </span>
      <button
        type="button"
        className="chg-reset"
        aria-label={`Reset ${label} to the default: ${formatInputValue(def, fallback)}`}
        onClick={onReset}
      >
        Reset
      </button>
    </div>
  );
}

function ImpactMark({ info }: { info: ImpactInfo }) {
  const high = info.rank <= HIGH_IMPACT_RANKS;
  const stale = info.stale === true;
  return (
    <span
      className={high ? 'impact' : 'impact impact-low'}
      data-stale={stale ? 'true' : undefined}
      title={`Ranked ${info.rank} of the inputs by how much it moves the score (swing ${formatNumber(info.swing, 1)})${
        stale ? `. This is ${STALE_IMPACT_TEXT}: the scenario has changed since` : ''
      }`}
    >
      {high ? <span aria-hidden="true">▲ </span> : null}
      {impactText(info.rank)}
      {stale ? <span className="sr-only">, {STALE_IMPACT_TEXT}</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The field
// ---------------------------------------------------------------------------

const DEFAULT_WIDTH: Partial<Record<InputDef['kind'], number>> = {
  chance: 150,
  share: 230,
  duration: 124,
  effort: 124,
  money: 140,
  count: 124,
  factor: 140,
  spread: 140,
  number: 124,
  choice: 200,
  text: 170,
};

function optionKey(value: InputOption['value']): string {
  return value === null ? '' : String(value);
}

export function InputField(props: InputFieldProps) {
  const { def, value, onChange, fallback, error, hideLabel, required, disabled, after } = props;
  const id = useId();
  const [note, setNote] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const ranked = useImpact(def.path);
  const impact = props.impact === undefined ? ranked : props.impact;
  const label = props.label ?? def.label;
  const changed = props.changed === true && fallback !== undefined;
  const width = props.width ?? DEFAULT_WIDTH[def.kind];
  const errId = error ? `${id}-err` : undefined;
  let hint: ReactNode = props.hint === undefined ? inputHint(def) : props.hint;
  let control: ReactNode;
  /** The checkbox and the distribution carry their own label. */
  let ownLabel = false;
  const custom = props.children !== undefined;

  if (props.children !== undefined) {
    control = props.children;
  } else if (isNumericKind(def.kind)) {
    const spec: NumberSpec = { kind: def.kind };
    if (def.min !== undefined) spec.min = def.min;
    if (def.max !== undefined) spec.max = def.max;
    if (def.step !== undefined) spec.step = def.step;
    const n = isNumber(value) ? value : null;
    const box = (extra?: Partial<NumberBoxProps>) => (
      <NumberBox
        id={id}
        spec={spec}
        value={n}
        onCommit={(v) => onChange(v)}
        onClear={def.emptyLabel !== undefined ? () => onChange(null) : undefined}
        onNote={setNote}
        placeholder={def.emptyLabel}
        invalid={error !== undefined}
        describedBy={errId}
        disabled={disabled}
        unit={def.unit}
        {...extra}
      />
    );
    if (def.kind === 'chance') {
      const pct = Math.min(100, Math.max(0, (n ?? 0) * 100));
      control = (
        <div className="inp-row">
          {box({ className: 'fx-narrow' })}
          <span className="meter" aria-hidden="true" title={`${formatNumber(pct, 1)}% of 100%`}>
            <span style={{ width: `${pct}%` }} />
          </span>
        </div>
      );
    } else if (def.kind === 'share') {
      const min = def.min ?? 0;
      const max = def.max ?? 1;
      const at = Math.min(max, Math.max(min, n ?? min));
      const span = max - min;
      const pct = span > 0 ? ((at - min) / span) * 100 : 0;
      control = (
        <div className="inp-row">
          {box({ className: 'fx-narrow' })}
          <span className="slider inp-slider">
            <input
              type="range"
              min={min}
              max={max}
              step={def.step ?? 0.01}
              value={at}
              disabled={disabled}
              style={{ ['--pct' as string]: `${pct}%` }}
              aria-label={`${label}, slider`}
              aria-valuetext={formatInputValue(def, at)}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value) * 1000) / 1000;
                if (Number.isFinite(v) && v !== n) onChange(v, `input:${def.path}`);
              }}
            />
          </span>
        </div>
      );
    } else if (def.kind === 'count') {
      const atMin = n !== null && def.min !== undefined && n <= def.min;
      const atMax = n !== null && def.max !== undefined && n >= def.max;
      const stepTo = (direction: 1 | -1) => {
        const next = stepEntry(spec, n, direction);
        setNote(undefined);
        if (next !== n) onChange(next, `step:${def.path}`);
      };
      control = (
        <div className="stepper">
          <button
            type="button"
            className="step-btn"
            aria-label={`Decrease ${label}`}
            disabled={disabled || atMin || n === null}
            onClick={() => stepTo(-1)}
          >
            <span aria-hidden="true">−</span>
          </button>
          {box({ centre: true })}
          <button
            type="button"
            className="step-btn"
            aria-label={`Increase ${label}`}
            disabled={disabled || atMax}
            onClick={() => stepTo(1)}
          >
            <span aria-hidden="true">+</span>
          </button>
        </div>
      );
    } else if (def.kind === 'money') {
      control = box({ right: true });
    } else {
      control = box();
      if (def.kind === 'duration' && props.hint === undefined) hint = weeksHint(n) ?? hint;
    }
  } else if (def.kind === 'distribution') {
    ownLabel = true;
    control = isDistribution(value) ? (
      <DistributionField
        label={label}
        unit={def.unit ?? ''}
        value={value}
        onChange={(v) => onChange(v)}
        {...(error !== undefined ? { error } : {})}
      />
    ) : (
      <div className="field">
        <span className="field-label">{label}</span>
        <span className="field-error">{error ?? `No ${label.toLowerCase()} set.`}</span>
        <button type="button" className="btn btn-small" disabled={fallback === undefined} onClick={() => onChange(fallback)}>
          Set it to the default
        </button>
      </div>
    );
  } else if (def.kind === 'choice') {
    const options = def.options ?? [];
    const key = optionKey(value as InputOption['value']);
    const known = options.some((o) => optionKey(o.value) === key);
    control = (
      <select
        id={id}
        className="select"
        value={key}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={errId}
        onChange={(e) => {
          const picked = options.find((o) => optionKey(o.value) === e.target.value);
          if (picked) onChange(picked.value);
        }}
      >
        {known ? null : <option value={key}>(missing: {key || 'none'})</option>}
        {options.map((o) => (
          <option key={optionKey(o.value)} value={optionKey(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (def.kind === 'flag') {
    ownLabel = true;
    control = (
      <div className="check">
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          aria-describedby={errId}
          onChange={(e) => onChange(e.target.checked)}
        />
        <label htmlFor={id}>{label}</label>
      </div>
    );
  } else {
    // Text; a list without a control of its own shows its summary.
    const text = typeof value === 'string' ? value : def.kind === 'list' ? formatInputValue(def, value) : '';
    const commit = () => {
      if (draft === null) return;
      setDraft(null);
      if (required && draft.trim() === '') return;
      if (draft !== text) onChange(draft);
    };
    control = (
      <>
        <input
          id={id}
          className="input"
          type="text"
          value={draft ?? text}
          disabled={disabled || def.kind === 'list'}
          list={def.options ? `${id}-list` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={errId}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') setDraft(null);
          }}
        />
        {def.options ? (
          <datalist id={`${id}-list`}>
            {def.options.map((o) => (
              <option key={optionKey(o.value)} value={optionKey(o.value)} />
            ))}
          </datalist>
        ) : null}
      </>
    );
  }

  return (
    <div
      className={`field inp inp-${def.kind}`}
      style={width !== undefined ? { width } : undefined}
      data-kind={def.kind}
      data-tier={def.tier}
      data-input={def.path}
      data-changed={changed ? 'true' : undefined}
      {...(custom ? { role: 'group', 'aria-label': label } : {})}
    >
      {!ownLabel ? (
        <div className={hideLabel ? 'inp-head inp-head-bare' : 'inp-head'}>
          {custom ? (
            <span className={hideLabel ? 'sr-only' : 'field-label'}>{label}</span>
          ) : (
            <label htmlFor={id} className={hideLabel ? 'sr-only' : 'field-label'}>
              {label}
            </label>
          )}
          {impact && !hideLabel ? <ImpactMark info={impact} /> : null}
        </div>
      ) : null}
      {after ? (
        <div className="inp-row inp-with-after">
          <div className="grow">{control}</div>
          {after}
        </div>
      ) : (
        control
      )}
      {/* Without a visible label line (a table cell, a control with its own label) the mark goes under the control, so cells stay aligned. */}
      {(ownLabel || hideLabel) && impact ? <ImpactMark info={impact} /> : null}
      {hint ? <div className="field-hint">{hint}</div> : null}
      {note ? (
        <div className="field-note" role="status">
          {note}
        </div>
      ) : null}
      {error && def.kind !== 'distribution' ? (
        <div className="field-error" id={errId} role="alert">
          {error}
        </div>
      ) : null}
      {changed ? <ChangedMark def={def} label={label} fallback={fallback} onReset={() => onChange(fallback)} /> : null}
    </div>
  );
}
