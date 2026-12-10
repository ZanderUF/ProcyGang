import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import './components.css';

interface FieldShellProps {
  id: string;
  label: string;
  hideLabel?: boolean;
  unit?: string;
  hint?: ReactNode;
  error?: string;
  width?: number | string;
  children: ReactNode;
}

function FieldShell({ id, label, hideLabel, unit, hint, error, width, children }: FieldShellProps) {
  return (
    <div className="field" style={width !== undefined ? { width } : undefined}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'field-label'}>
        {label}
      </label>
      <div className="field-control">
        {children}
        {unit ? <span className="field-unit">{unit}</span> : null}
      </div>
      {hint ? <div className="field-hint">{hint}</div> : null}
      {error ? (
        <div className="field-error" id={`${id}-err`} role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

interface CommonProps {
  label: string;
  /** Keep the label for screen readers only (table cells with a column header). */
  hideLabel?: boolean;
  hint?: ReactNode;
  /** Validation message; also marks the control invalid. */
  error?: string;
  width?: number | string;
  disabled?: boolean;
}

export interface TextFieldProps extends CommonProps {
  value: string;
  /** Called on blur or Enter when the text changed. */
  onCommit: (value: string) => void;
  /** Suggestions (rendered as a datalist). */
  options?: readonly string[];
  placeholder?: string;
  /** Refuse an empty value (revert to the previous one). */
  required?: boolean;
}

/** Text input that commits on blur or Enter, so one edit is one undo step. Escape reverts. */
export function TextField(props: TextFieldProps) {
  const { label, hideLabel, hint, error, width, disabled, value, onCommit, options, placeholder, required } = props;
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (required && draft.trim() === '') return;
    if (draft !== value) onCommit(draft);
  };
  return (
    <FieldShell id={id} label={label} hideLabel={hideLabel} hint={hint} error={error} width={width}>
      <input
        id={id}
        className="input"
        type="text"
        value={draft ?? value}
        disabled={disabled}
        placeholder={placeholder}
        list={options ? `${id}-list` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setDraft(null);
        }}
      />
      {options ? (
        <datalist id={`${id}-list`}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
    </FieldShell>
  );
}

export interface NumberFieldProps extends CommonProps {
  /** undefined shows an empty box (only useful with `onClear`). */
  value: number | undefined;
  /** Called on blur or Enter with a finite number clamped to [min, max]. */
  onCommit: (value: number) => void;
  /** If given, emptying the box is allowed and calls this. */
  onClear?: () => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
}

/** Number input that commits on blur or Enter. Out-of-range entries are clamped; non-numbers revert. */
export function NumberField(props: NumberFieldProps) {
  const { label, hideLabel, hint, error, width, disabled, value, onCommit, onClear, min, max, step, unit, placeholder } =
    props;
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    setDraft(null);
    if (text === '') {
      if (onClear && value !== undefined) onClear();
      return;
    }
    let n = Number(text);
    if (!Number.isFinite(n)) return;
    if (min !== undefined && n < min) n = min;
    if (max !== undefined && n > max) n = max;
    if (n !== value) onCommit(n);
  };
  return (
    <FieldShell id={id} label={label} hideLabel={hideLabel} unit={unit} hint={hint} error={error} width={width}>
      <input
        id={id}
        className="input num"
        type="number"
        inputMode="decimal"
        value={draft ?? (value === undefined ? '' : String(value))}
        min={min}
        max={max}
        step={step ?? 'any'}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setDraft(null);
        }}
      />
    </FieldShell>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps<T extends string> extends CommonProps {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
}

/** Native select. If `value` is not among the options it is shown as "(missing)". */
export function SelectField<T extends string>(props: SelectFieldProps<T>) {
  const { label, hideLabel, hint, error, width, disabled, value, options, onChange } = props;
  const id = useId();
  const known = options.some((o) => o.value === value);
  return (
    <FieldShell id={id} label={label} hideLabel={hideLabel} hint={hint} error={error} width={width}>
      <select
        id={id}
        className="select"
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => {
          const picked = options.find((o) => o.value === e.target.value);
          if (picked) onChange(picked.value);
        }}
      >
        {known ? null : <option value={value}>(missing: {value || 'none'})</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export interface CheckFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}

export function CheckField({ label, checked, onChange, hint, disabled }: CheckFieldProps) {
  const id = useId();
  return (
    <div className="field">
      <div className="check">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <label htmlFor={id}>{label}</label>
      </div>
      {hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}
