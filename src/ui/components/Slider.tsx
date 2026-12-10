import { useId } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import './components.css';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Text shown for the value, with its unit: "1.5 d", "12%". */
  format: (value: number) => string;
  /** Called continuously while dragging; pass a coalesce key to the store so a drag is one undo step. */
  onChange: (value: number) => void;
  hint?: ReactNode;
}

/** Labelled range input in the style of the mockups. Keyboard: arrow keys, Home, End. */
export function Slider({ label, value, min, max, step, format, onChange, hint }: SliderProps) {
  const id = useId();
  const span = max - min;
  const pct = span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0;
  const style: CSSProperties & Record<'--pct', string> = { '--pct': `${pct}%` };
  return (
    <div className="slider">
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <span className="slider-value">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={style}
        aria-valuetext={format(value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n !== value) onChange(n);
        }}
      />
      {hint ? (
        <div className="field-hint" id={`${id}-hint`}>
          {hint}
        </div>
      ) : null}
    </div>
  );
}
