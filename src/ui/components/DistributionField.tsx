import type { Distribution } from '../../engine/types';
import { convertDistribution, distMean, distributionProblem, formatNumber } from './distribution';
import { NumberField, SelectField } from './fields';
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

/** Edits a distribution's kind and parameters and shows its mean. */
export function DistributionField({ label, value, onChange, unit, error }: DistributionFieldProps) {
  const problem = error ?? distributionProblem(value);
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
            width={72}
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
              width={72}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.min}
              onCommit={(v) => onChange({ ...value, min: v })}
            />
            <NumberField
              label="Most likely"
              width={72}
              min={0}
              max={MAX_ESTIMATE_DAYS}
              step={0.5}
              value={value.mode}
              onCommit={(v) => onChange({ ...value, mode: v })}
            />
            <NumberField
              label="Maximum"
              width={72}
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
              width={72}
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
        Mean <b>{formatNumber(distMean(value), 2)}</b> {unit}
      </div>
      {problem ? (
        <div className="field-error" role="alert">
          {problem}
        </div>
      ) : null}
    </div>
  );
}
