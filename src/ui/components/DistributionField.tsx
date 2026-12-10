import type { Distribution } from '../../engine/types';
import { convertDistribution, distMean, distributionProblem, formatNumber } from './distribution';
import { NumberField, SelectField } from './fields';
import { shapeOutline, shapeWords } from './inputFormat';
import './components.css';

export interface DistributionFieldProps {
  /** What is being estimated: "Effort", "Lead time". */
  label: string;
  value: Distribution;
  onChange: (value: Distribution) => void;
  /** Unit of the values: "person-days", "days". */
  unit: string;
  error?: string;
}

/** Largest effort or lead time a field takes, in days: 40 working years. */
export const MAX_ESTIMATE_DAYS = 10_000;

const KINDS = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'triangular', label: 'Three-point' },
  { value: 'lognormal', label: 'Lognormal' },
] as const;

const SHAPE_W = 56;
const SHAPE_H = 22;

/** A small drawing of the distribution: an upright line for a fixed value, a hump for a spread. */
export function DistributionShape({ value }: { value: Distribution }) {
  const outline = shapeOutline(value, SHAPE_W, SHAPE_H);
  return (
    <svg
      className={outline.spike ? 'dist-shape dist-shape-spike' : 'dist-shape'}
      width={SHAPE_W}
      height={SHAPE_H}
      viewBox={`0 0 ${SHAPE_W} ${SHAPE_H}`}
      role="img"
      aria-label={shapeWords(value)}
    >
      <line className="dist-shape-base" x1={0} y1={SHAPE_H - 0.5} x2={SHAPE_W} y2={SHAPE_H - 0.5} />
      <path d={outline.path} />
    </svg>
  );
}

/** "d" for working days, "pd" for person-days: the short unit beside each value. */
function shortUnit(unit: string): string | undefined {
  if (unit === 'working days' || unit === 'days') return 'd';
  if (unit === 'person-days') return 'pd';
  return unit === '' ? undefined : unit;
}

/** Edits a distribution's kind and parameters, and shows its unit, its shape and its mean. */
export function DistributionField({ label, value, onChange, unit, error }: DistributionFieldProps) {
  const problem = error ?? distributionProblem(value);
  const short = shortUnit(unit);
  return (
    <div className="dist" role="group" aria-label={label}>
      <div className="dist-row">
        <SelectField
          label={label}
          width={116}
          value={value.kind}
          options={KINDS}
          onChange={(kind) => onChange(convertDistribution(value, kind))}
        />
        {value.kind === 'fixed' ? (
          <NumberField
            label="Value"
            width={84}
            unit={short}
            min={0}
            max={MAX_ESTIMATE_DAYS}
            step={0.5}
            value={value.value}
            onCommit={(v) => onChange({ ...value, value: v })}
          />
        ) : null}
        {value.kind === 'triangular' ? (
          <>
            <NumberField
              label="Minimum"
              width={84}
              unit={short}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.min}
              onCommit={(v) => onChange({ ...value, min: v })}
            />
            <NumberField
              label="Most likely"
              width={84}
              unit={short}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.mode}
              onCommit={(v) => onChange({ ...value, mode: v })}
            />
            <NumberField
              label="Maximum"
              width={84}
              unit={short}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.max}
              onCommit={(v) => onChange({ ...value, max: v })}
            />
          </>
        ) : null}
        {value.kind === 'lognormal' ? (
          <>
            <NumberField
              label="Median"
              width={84}
              unit={short}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.median}
              onCommit={(v) => onChange({ ...value, median: v })}
            />
            <NumberField
              label="Spread (sigma)"
              width={88}
              min={0}
              max={2}
              step={0.05}
              value={value.sigma}
              onCommit={(v) => onChange({ ...value, sigma: v })}
            />
          </>
        ) : null}
      </div>
      <div className="dist-mean">
        <DistributionShape value={value} />
        <span>
          Mean <b>{formatNumber(distMean(value), 2)}</b> {unit}
        </span>
      </div>
      {problem ? (
        <div className="field-error" role="alert">
          {problem}
        </div>
      ) : null}
    </div>
  );
}
