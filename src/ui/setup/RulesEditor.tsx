import type { AssignmentPolicy } from '../../engine/types';
import { NumberField, SelectField, formatNumber } from '../components';
import { issueAt } from './shared';
import type { EditorProps } from './shared';

const POLICIES: { value: AssignmentPolicy; label: string; note: string }[] = [
  { value: 'fifo', label: 'Oldest first', note: 'A free person takes the item that has waited longest.' },
  { value: 'smallest-first', label: 'Smallest first', note: 'A free person takes the item with the least effort left.' },
  {
    value: 'most-blocking-first',
    label: 'Most blocking first',
    note: 'A free person takes the item that most other deliverables are waiting on.',
  },
];

export function RulesEditor({ scenario, issues, update }: EditorProps) {
  const { rules, effects } = scenario;
  const policy = POLICIES.find((p) => p.value === rules.assignment);
  return (
    <>
      <h2>Rules</h2>
      <p className="setup-lead">
        How waiting work is handed to people. Per-stage limits are on each stage in Processes; the strength of the
        organization effects is in the Organization view.
      </p>
      <div className="card">
        <div className="form-grid">
          <SelectField
            label="Who gets served first"
            value={rules.assignment}
            options={POLICIES}
            hint={policy?.note}
            onChange={(assignment) => update((s) => ({ ...s, rules: { ...s.rules, assignment } }))}
          />
          <NumberField
            label="Items per person at once"
            min={1}
            max={10}
            step={1}
            value={rules.wipPerPerson}
            error={issueAt(issues, 'rules.wipPerPerson')}
            hint={
              rules.wipPerPerson <= 1
                ? '1 = no multitasking'
                : `Each extra item slows a person by ${formatNumber(effects.multitaskPenalty * 100, 0)}% (multitasking penalty)`
            }
            onCommit={(n) => update((s) => ({ ...s, rules: { ...s.rules, wipPerPerson: Math.max(1, Math.round(n)) } }))}
          />
        </div>
      </div>
    </>
  );
}
