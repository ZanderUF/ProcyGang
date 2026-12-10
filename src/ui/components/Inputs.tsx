/**
 * The editors' connection to the input catalog. `InputsProvider` builds the
 * catalog once per scenario and holds the two view switches ("Show all
 * settings", "Only changed"); under it
 *
 *   <Input path="project.targetDay" />        one field, looked up by path
 *   <MoreSettings paths={advanced}>…</MoreSettings>
 *                                             the advanced inputs of one entity, folded away
 *   <ChangedCount paths={…} />                "3 changed" beside a heading
 *   <ChangedFilter … />                       the count and the "Only changed" switch of a tab
 *
 * Every write goes through `setInput`, the catalog's own edit, so a field
 * edit, a reset and an edit made elsewhere have the same consequences.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Scenario } from '../../engine/types';
import { setInput } from '../../model';
import type { ValidationIssue } from '../../model';
import { STALE_IMPACT_TEXT, highImpactText, useImpactSummary } from './ImpactContext';
import { InputField } from './InputField';
import type { InputFieldProps } from './InputField';
import { buildCatalog, changedText, countChanged } from './catalog';
import type { Catalog, CatalogItem } from './catalog';
import './components.css';

type Update = (recipe: (s: Scenario) => Scenario, coalesceKey?: string) => void;

export interface InputsValue {
  scenario: Scenario;
  catalog: Catalog;
  /** Set the input at `path` through the normal, undoable edit path. */
  write: (path: string, value: unknown, coalesceKey?: string) => void;
  /** "Show all settings": every "More settings" is open. */
  showAll: boolean;
  /** "Only changed": inputs that are at their default are hidden. */
  onlyChanged: boolean;
  /** The input the app is jumping to (`focusInput` of the store): a "More settings" that holds it opens. */
  focus: FocusRequest | null;
}

/** A request to bring one input into view. `seq` changes with every request, also for the same path. */
export interface FocusRequest {
  path: string;
  seq: number;
}

const InputsContext = createContext<InputsValue | null>(null);

export interface InputsProviderProps {
  scenario: Scenario;
  issues: readonly ValidationIssue[];
  update: Update;
  showAll?: boolean;
  onlyChanged?: boolean;
  focus?: FocusRequest | null;
  children: ReactNode;
}

export function InputsProvider({ scenario, issues, update, showAll, onlyChanged, focus, children }: InputsProviderProps) {
  const catalog = useMemo(() => buildCatalog(scenario, issues), [scenario, issues]);
  const value = useMemo<InputsValue>(
    () => ({
      scenario,
      catalog,
      write: (path, v, key) => update((s) => setInput(s, path, v), key),
      showAll: showAll ?? false,
      onlyChanged: onlyChanged ?? false,
      focus: focus ?? null,
    }),
    // `update` is a new function on every render of its owner; it always edits the active scenario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scenario, catalog, showAll, onlyChanged, focus],
  );
  return <InputsContext.Provider value={value}>{children}</InputsContext.Provider>;
}

export function useInputs(): InputsValue {
  const value = useContext(InputsContext);
  if (!value) throw new Error('useInputs needs an InputsProvider above it');
  return value;
}

/** Whether the "Only changed" filter leaves this input out. An input with a problem is never left out. */
export function isFilteredOut(item: CatalogItem | undefined, onlyChanged: boolean): boolean {
  if (!item) return true;
  return onlyChanged && !item.changed && !item.invalid && item.error === undefined;
}

export interface InputProps
  extends Omit<InputFieldProps, 'def' | 'value' | 'fallback' | 'changed' | 'onChange' | 'error'> {
  /** Path of the input in the catalog. Renders nothing when the scenario has no such input. */
  path: string;
  /** Replaces the validation message of the input. */
  error?: string;
  /** Replaces the catalog's own write, for an edit that does more than set the value. */
  onChange?: (value: unknown, coalesceKey?: string) => void;
  /** Stay visible under "Only changed": for the name that says which row or card this is. */
  always?: boolean;
}

/** One input of the catalog as a field. */
export function Input({ path, error, onChange, always, ...rest }: InputProps) {
  const { catalog, write, onlyChanged } = useInputs();
  const item = catalog.get(path);
  if (!item) return null;
  if (!always && isFilteredOut(item, onlyChanged)) return null;
  const message = error ?? item.error;
  return (
    <InputField
      def={item.def}
      value={item.value}
      fallback={item.fallback}
      changed={item.changed}
      onChange={onChange ?? ((v, key) => write(path, v, key))}
      {...(message !== undefined ? { error: message } : {})}
      {...rest}
    />
  );
}

/** "● 3 changed" when any of these inputs differs from its default; nothing otherwise. */
export function ChangedCount({ paths, className }: { paths: readonly string[]; className?: string }) {
  const { catalog } = useInputs();
  const n = countChanged(catalog, paths);
  if (n === 0) return null;
  return (
    <span className={`chg chg-count${className ? ` ${className}` : ''}`}>
      <span className="chg-dot" aria-hidden="true" />
      {changedText(n)}
    </span>
  );
}

export interface MoreSettingsProps {
  /** Paths of the advanced inputs inside. Paths the scenario does not have are ignored. */
  paths: readonly string[];
  /** Settings inside that are not in the catalog (the variant name). */
  extra?: number;
  /** What the settings belong to, for the button's accessible name: "Design review". */
  of?: string;
  className?: string;
  children: ReactNode;
}

export interface Fold {
  /** How many settings are folded away. 0 = there is nothing to fold. */
  total: number;
  /** How many of them differ from their default. */
  changed: number;
  /** Whether one of them has a validation problem. */
  problem: boolean;
  /** How many of them are high impact in the ranking, and whether that ranking is out of date. */
  impact: number;
  impactStale: boolean;
  open: boolean;
  /** Open because of "Show all settings" or a validation problem: the button cannot close it. */
  forced: 'showAll' | 'problem' | null;
  toggle: () => void;
  /** Id of the element the button controls. */
  id: string;
}

/**
 * The state of one "More settings": closed to start with, opened by its
 * button, by "Show all settings", by a validation problem in one of the
 * inputs, when one of them becomes changed while it is on screen (an
 * undo, a reset elsewhere), and when the app jumps to one of them.
 */
export function useFold(paths: readonly string[], extra = 0): Fold {
  const { catalog, showAll, focus } = useInputs();
  const impact = useImpactSummary(paths);
  const id = useId();
  const items = paths.flatMap((p) => catalog.get(p) ?? []);
  const changed = items.filter((i) => i.changed).length;
  const problem = items.some((i) => i.invalid || i.error !== undefined);
  const [choice, setChoice] = useState(false);
  const before = useRef(changed);
  useEffect(() => {
    if (changed > before.current) setChoice(true);
    before.current = changed;
  }, [changed]);
  // Jumping to an input inside opens the fold; it then stays open like one the user opened.
  const focusSeq = focus && paths.includes(focus.path) ? focus.seq : null;
  useEffect(() => {
    if (focusSeq !== null) setChoice(true);
  }, [focusSeq]);
  const forced = showAll ? 'showAll' : problem ? 'problem' : null;
  const open = forced !== null || choice || focusSeq !== null;
  return {
    total: items.length + extra,
    changed,
    problem,
    impact: impact.high,
    impactStale: impact.stale,
    open,
    forced,
    id,
    toggle: () => setChoice(!open),
  };
}

/** The button of a "More settings": "More settings (5) ● 2 changed". */
export function MoreButton({ fold, of, noun = 'settings' }: { fold: Fold; of?: string | undefined; noun?: string }) {
  const { open, forced, total, changed } = fold;
  // A closed fold says when it hides an input that moves the score.
  const impact = open ? 0 : fold.impact;
  const impactWords = impact > 0 ? `${highImpactText(impact)}${fold.impactStale ? ` (${STALE_IMPACT_TEXT})` : ''}` : '';
  return (
    <button
      type="button"
      className="more-btn"
      aria-expanded={open}
      aria-controls={fold.id}
      aria-label={`${open ? 'Fewer' : 'More'} ${noun}${of ? ` of ${of}` : ''} (${total})${changed > 0 ? `, ${changedText(changed)}` : ''}${impactWords ? `, ${impactWords}` : ''}`}
      aria-disabled={forced ? true : undefined}
      title={
        forced === 'showAll'
          ? 'Open because “Show all settings” is on'
          : forced === 'problem'
            ? 'Open because a setting here has a problem'
            : undefined
      }
      onClick={() => {
        if (!forced) fold.toggle();
      }}
    >
      <span>
        {open ? 'Fewer' : 'More'} {noun} ({total})
      </span>
      {changed > 0 ? (
        <span className="chg chg-count">
          <span className="chg-dot" aria-hidden="true" />
          {changedText(changed)}
        </span>
      ) : null}
      {impact > 0 ? (
        <span className="more-impact" data-stale={fold.impactStale ? 'true' : undefined} title={impactWords}>
          <span aria-hidden="true">· ▲ </span>
          {highImpactText(impact)}
        </span>
      ) : null}
    </button>
  );
}

/**
 * The advanced inputs of one entity behind "More settings (N)". Closed to
 * start with; the button says how many of the inputs inside are changed. See
 * `useFold` for what opens it. Under "Only changed" the changed inputs are
 * shown without the fold.
 */
export function MoreSettings({ paths, extra = 0, of, className, children }: MoreSettingsProps) {
  const { onlyChanged } = useInputs();
  const fold = useFold(paths, extra);
  if (fold.total === 0) return null;
  if (onlyChanged) {
    if (fold.changed === 0 && !fold.problem) return null;
    return <div className={`more-flat${className ? ` ${className}` : ''}`}>{children}</div>;
  }
  return (
    <div className={`more${className ? ` ${className}` : ''}`} data-open={fold.open ? 'true' : undefined}>
      <MoreButton fold={fold} of={of} />
      {fold.open ? (
        <div className="more-body" id={fold.id}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface ChangedFilterProps {
  /** How many inputs of this tab or panel differ from their default. */
  count: number;
  onlyChanged: boolean;
  onOnlyChanged: (on: boolean) => void;
  /** What is counted: "on this tab", "in the organization". */
  where: string;
}

/** The count of changed inputs of a tab or panel, with the "Only changed" switch. */
export function ChangedFilter({ count, onlyChanged, onOnlyChanged, where }: ChangedFilterProps) {
  return (
    <div className="chg-bar" role="group" aria-label={`Changed settings ${where}`}>
      <span className="chg chg-count" role="status">
        {count > 0 ? <span className="chg-dot" aria-hidden="true" /> : null}
        {count > 0 ? `${changedText(count)} from default ${where}` : `Nothing changed from default ${where}`}
      </span>
      <button
        type="button"
        className="chip-btn"
        aria-pressed={onlyChanged}
        disabled={count === 0 && !onlyChanged}
        onClick={() => onOnlyChanged(!onlyChanged)}
      >
        Only changed
      </button>
    </div>
  );
}

export interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}

/** An on/off switch: Space or Enter toggles it. */
export function Switch({ label, checked, onChange, hint }: SwitchProps) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={checked} title={hint} onClick={() => onChange(!checked)}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
      <span className="switch-label">{label}</span>
      <span className="switch-state" aria-hidden="true">
        {checked ? 'On' : 'Off'}
      </span>
    </button>
  );
}
