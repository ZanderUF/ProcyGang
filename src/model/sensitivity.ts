/**
 * "What matters most": ranks a scenario's inputs by how much they move the
 * score. One input at a time is nudged down and up (`numericVariants`), a
 * batch is run for each nudge, and the change in the score is recorded.
 *
 * - Every batch uses the SAME seeds as the baseline (common random numbers),
 *   so a difference comes from the nudge and not from the draw.
 * - Two passes keep it quick: every input is screened with a few runs, then
 *   the inputs that moved the score most are run again with the full number.
 * - Inputs that only change the scoring (the scorecard) are re-scored from
 *   the baseline runs; nothing is simulated for them.
 * - The noise floor says how far the score moves by chance alone: the
 *   baseline is run again on other seed blocks and the floor is the mean
 *   distance of their scores from the baseline score. A swing at or under the
 *   floor is "no clear effect". This is cautious: nudges are compared on the
 *   same seeds, so their differences are steadier than the score itself.
 *
 * `sensitivitySteps` is a generator that yields after every few runs, so a
 * worker can report progress, pause and stop. No browser APIs.
 */
import { percentile } from '../engine/batch';
import { metricValue, scoreValues } from '../engine/score';
import { runSimulation, toSummary } from '../engine/simulate';
import type { MetricKey, RunSummary, Scenario, Scorecard } from '../engine/types';
import { listInputs, numericVariants, readInputs, setInput } from './inputs';
import type { InputDef, InputGroup } from './inputs';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SensitivityOptions {
  /** Runs per nudge for the inputs that matter most, and for the baseline. Default 400. */
  runs?: number;
  /** Runs per nudge in the first pass over every input. Default 100; at `runs` or more there is one pass. */
  screenRuns?: number;
  /** How many inputs get the full number of runs after the first pass. Default 40. */
  refineTop?: number;
  /** Other seed blocks the baseline is run on to find the noise floor. Default 6. */
  noiseBlocks?: number;
  /** Seed of the first run. Defaults to the scenario's seed. */
  baseSeed?: number;
}

export const SENSITIVITY_DEFAULTS = { runs: 400, screenRuns: 100, refineTop: 40, noiseBlocks: 6 } as const;

/** One metric before and after the nudges, in its own unit (days, cost units, defects, share). */
export interface MetricShift {
  metric: MetricKey;
  /** The objective's label, or "Finish day" / "Cost" when the scorecard has no objective for it. */
  label: string;
  /** At the scorecard percentile. */
  base: number;
  low: number;
  high: number;
  meanBase: number;
  meanLow: number;
  meanHigh: number;
}

/** What raising the input does to the score. 'mixed': both nudges move it the same way. */
export type SensitivityDirection = 'helps' | 'hurts' | 'mixed' | 'none';

export interface InputSensitivity {
  def: InputDef;
  /** The scenario's value, and the two values tried in its place. One can equal `value` at a limit. */
  value: unknown;
  low: unknown;
  high: unknown;
  /** Score with the lower and the higher value, and the change from the baseline score. */
  scoreLow: number;
  scoreHigh: number;
  deltaLow: number;
  deltaHigh: number;
  /** |scoreHigh − scoreLow|, in score points. */
  swing: number;
  direction: SensitivityDirection;
  /** Every scorecard metric (and finish day and cost), compared over the same runs. */
  metrics: MetricShift[];
  /** The metric that moved most, or null when none moved. */
  topMetric: MetricShift | null;
  /** Runs behind each nudge: `runs`, or `screenRuns` for an input that was only screened. */
  n: number;
  /** False when the swing is at or under the noise floor for its number of runs. */
  clear: boolean;
}

/** A rankable input that was not tried, and why. */
export interface SkippedInput {
  def: InputDef;
  /** 'not a number': choices, yes/no, lists, empty values. 'failed': the nudged scenario could not be simulated. */
  reason: 'not a number' | 'failed';
}

export interface SensitivityResult {
  /** Score of the scenario itself over `runs` runs, at the scorecard percentile. */
  baseScore: number;
  percentile: 50 | 80 | 90;
  runs: number;
  screenRuns: number;
  baseSeed: number;
  /**
   * How far the score moves by chance: the mean distance between the baseline
   * score and the score of the same scenario on each other seed block, `runs`
   * runs each. 0 when no other block was run.
   */
  noiseFloor: number;
  /** The same for blocks of `screenRuns` runs: the floor for inputs that were only screened. */
  screenNoiseFloor: number;
  /** Largest swing first. */
  inputs: InputSensitivity[];
  skipped: SkippedInput[];
  /** Simulated runs in total. */
  simulated: number;
}

export interface SensitivityProgress {
  phase: 'baseline' | 'noise' | 'screen' | 'refine';
  /** Simulated runs so far, and the number expected in total. */
  done: number;
  total: number;
}

export type SensitivityLevel = 'inputs' | 'items' | 'groups';

/** Several inputs read as one row: everything on one stage or person, or one whole group of inputs. */
export interface SensitivityRollup {
  key: string;
  label: string;
  /** For an item: the group it is in, in words. */
  sub: string;
  group: InputGroup | null;
  /** Inputs that were tried, and how many of them have a clear effect. */
  count: number;
  clearCount: number;
  /** Score points lost if every clear input took its worse nudge, and gained if each took its better one. */
  loss: number;
  gain: number;
  /** loss + gain. */
  swing: number;
  /** The clear input with the largest swing, or null. */
  top: InputSensitivity | null;
  /** Members, largest swing first. */
  inputs: InputSensitivity[];
}

// ---------------------------------------------------------------------------
// Scoring a set of runs
// ---------------------------------------------------------------------------

/** Metric → its value in every run, in run order. */
type Vectors = Map<MetricKey, number[]>;

interface Evaluation {
  score: number;
  /** Metric → [at the percentile, mean, weighted objective score]. */
  metrics: Map<MetricKey, { at: number; mean: number; points: number }>;
}

function metricKeys(scorecard: Scorecard): MetricKey[] {
  const keys = new Set<MetricKey>();
  for (const o of scorecard.objectives) keys.add(o.metric);
  keys.add('finishDay');
  keys.add('cost');
  return [...keys];
}

function emptyVectors(keys: readonly MetricKey[]): Vectors {
  return new Map(keys.map((k) => [k, [] as number[]]));
}

function push(vectors: Vectors, summary: RunSummary): void {
  for (const [key, list] of vectors) list.push(metricValue(summary, key));
}

/**
 * Scores the first `n` runs the way `aggregateBatch` does: each metric at the
 * scorecard percentile of its finite values (a milestone never reached in any
 * run is Infinity and scores 0).
 */
function evaluate(scorecard: Scorecard, vectors: Vectors, n: number, from = 0): Evaluation {
  const p = scorecard.percentile === 50 ? 50 : scorecard.percentile === 90 ? 90 : 80;
  const stats = new Map<MetricKey, { at: number; mean: number; points: number }>();
  for (const [key, all] of vectors) {
    const sorted = all
      .slice(from, from + n)
      .filter((v) => Number.isFinite(v))
      .sort((a, b) => a - b);
    let sum = 0;
    for (const v of sorted) sum += v;
    stats.set(key, {
      at: percentile(sorted, p),
      mean: sorted.length > 0 ? sum / sorted.length : Infinity,
      points: 0,
    });
  }
  const score = scoreValues(scorecard, (key) => stats.get(key)?.at ?? Infinity);
  let weightSum = 0;
  for (const o of score.objectives) weightSum += Number.isFinite(o.weight) && o.weight > 0 ? o.weight : 0;
  for (const o of score.objectives) {
    const entry = stats.get(o.metric);
    const weight = Number.isFinite(o.weight) && o.weight > 0 ? o.weight : 0;
    if (entry && weightSum > 0) entry.points += (weight * o.score) / weightSum;
  }
  return { score: score.total, metrics: stats };
}

function metricLabel(scorecard: Scorecard, key: MetricKey): string {
  const objective = scorecard.objectives.find((o) => o.metric === key);
  if (objective) return objective.label;
  return key === 'finishDay' ? 'Finish day' : key === 'cost' ? 'Cost' : key;
}

/** Change between two numbers where either can be Infinity (never reached): 0 when both are. */
function gap(a: number, b: number): number {
  if (a === b) return 0;
  const d = Math.abs(a - b);
  return Number.isNaN(d) ? 0 : d;
}

// ---------------------------------------------------------------------------
// The analysis
// ---------------------------------------------------------------------------

interface Side {
  /** Null when the nudge equals the current value: the baseline stands in. */
  scenario: Scenario | null;
  vectors: Vectors;
}

interface Plan {
  def: InputDef;
  value: unknown;
  low: unknown;
  high: unknown;
  sides: [Side, Side];
  n: number;
  failed: boolean;
}

const YIELD_EVERY = 8;

function whole(value: number | undefined, fallback: number, min: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.floor(value as number)) : fallback;
}

function summarize(
  plan: Plan,
  base: Scenario,
  baseVectors: Vectors,
  baseScore: number,
  floor: number,
): InputSensitivity {
  const { def, n } = plan;
  // Compared over the same runs: the first n of the baseline against the n of each nudge.
  const baseEval = evaluate(base.scorecard, baseVectors, n);
  const evalOf = (side: Side): Evaluation =>
    side.scenario === null
      ? baseEval
      : evaluate(side.scenario.scorecard, def.affectsSimulation ? side.vectors : baseVectors, n);
  const low = evalOf(plan.sides[0]);
  const high = evalOf(plan.sides[1]);
  const deltaLow = low.score - baseEval.score;
  const deltaHigh = high.score - baseEval.score;
  const swing = Math.abs(high.score - low.score);

  let direction: SensitivityDirection = 'none';
  if (deltaLow * deltaHigh > 0) direction = 'mixed';
  else if (deltaHigh > deltaLow) direction = 'helps';
  else if (deltaHigh < deltaLow) direction = 'hurts';

  const metrics: MetricShift[] = [];
  let topMetric: MetricShift | null = null;
  let topPoints = 0;
  let topRelative = 0;
  for (const [key, b] of baseEval.metrics) {
    const l = low.metrics.get(key) ?? b;
    const h = high.metrics.get(key) ?? b;
    const shift: MetricShift = {
      metric: key,
      label: metricLabel(base.scorecard, key),
      base: b.at,
      low: l.at,
      high: h.at,
      meanBase: b.mean,
      meanLow: l.mean,
      meanHigh: h.mean,
    };
    metrics.push(shift);
    // Most score points moved wins; with none, the largest change relative to the baseline.
    const points = Math.abs(h.points - l.points);
    const moved = Math.max(gap(l.at, h.at), gap(l.mean, h.mean));
    const scale = Math.abs(Number.isFinite(b.mean) ? b.mean : 0) || 1;
    const relative = Number.isFinite(moved) ? moved / scale : Number.MAX_VALUE;
    if (moved === 0) continue;
    if (points > topPoints + 1e-9 || (Math.abs(points - topPoints) <= 1e-9 && relative > topRelative)) {
      topMetric = shift;
      topPoints = points;
      topRelative = relative;
    }
  }

  return {
    def,
    value: plan.value,
    low: plan.low,
    high: plan.high,
    scoreLow: baseScore + deltaLow,
    scoreHigh: baseScore + deltaHigh,
    deltaLow,
    deltaHigh,
    swing,
    direction,
    metrics,
    topMetric,
    n,
    clear: swing > floor + 1e-9,
  };
}

/**
 * The analysis as a generator: yields progress after every few simulated
 * runs and returns the result. Stop calling `next()` to cancel; nothing needs
 * cleaning up. The scenario is not changed.
 */
export function* sensitivitySteps(
  scenario: Scenario,
  options: SensitivityOptions = {},
): Generator<SensitivityProgress, SensitivityResult, void> {
  const runs = whole(options.runs, SENSITIVITY_DEFAULTS.runs, 1);
  const screenRuns = Math.min(runs, whole(options.screenRuns, SENSITIVITY_DEFAULTS.screenRuns, 1));
  const refineTop = whole(options.refineTop, SENSITIVITY_DEFAULTS.refineTop, 0);
  const noiseBlocks = whole(options.noiseBlocks, SENSITIVITY_DEFAULTS.noiseBlocks, 0);
  const seed = options.baseSeed ?? scenario.seed;
  // Seeds count up from the base, so it must be a whole number that still changes when 1 is added.
  const baseSeed =
    Number.isSafeInteger(seed) && Number.isSafeInteger(seed + runs * (noiseBlocks + 1))
      ? seed
      : Number.isFinite(seed)
        ? Math.floor(Math.abs(seed)) % 2147483647
        : 1;
  const keys = metricKeys(scenario.scorecard);

  // What to try.
  const values = readInputs(scenario);
  const plans: Plan[] = [];
  const skipped: SkippedInput[] = [];
  for (const def of listInputs(scenario)) {
    if (!def.rankable) continue;
    const value = values.get(def.path);
    const variants = numericVariants(def, value);
    if (!variants) {
      skipped.push({ def, reason: 'not a number' });
      continue;
    }
    const side = (v: unknown): Side => {
      const next = setInput(scenario, def.path, v, { recordSource: false });
      return { scenario: next === scenario ? null : next, vectors: emptyVectors(keys) };
    };
    const sides: [Side, Side] = [side(variants.low), side(variants.high)];
    if (sides[0].scenario === null && sides[1].scenario === null) {
      skipped.push({ def, reason: 'not a number' });
      continue;
    }
    plans.push({ def, value, low: variants.low, high: variants.high, sides, n: 0, failed: false });
  }
  const simulated = plans.filter((p) => p.def.affectsSimulation);
  const liveSides = (list: readonly Plan[]) =>
    list.reduce((sum, p) => sum + p.sides.filter((s) => s.scenario !== null).length, 0);

  const progress: SensitivityProgress = { phase: 'baseline', done: 0, total: 0 };
  const refineCount = screenRuns < runs ? Math.min(refineTop, simulated.length) : 0;
  progress.total =
    runs * (1 + noiseBlocks) + liveSides(simulated) * screenRuns + refineCount * 2 * (runs - screenRuns);

  /** Runs seeds `from`..`to` − 1 (offsets from `first`) of a scenario into its vectors. */
  function* extend(target: Scenario, vectors: Vectors, from: number, to: number, first = baseSeed) {
    for (let i = from; i < to; i++) {
      push(vectors, toSummary(runSimulation(target, first + i, false)));
      progress.done++;
      if (progress.done % YIELD_EVERY === 0) yield { ...progress };
    }
  }

  // Baseline.
  const baseVectors = emptyVectors(keys);
  yield* extend(scenario, baseVectors, 0, runs);
  const baseScore = evaluate(scenario.scorecard, baseVectors, runs).score;

  // Noise floor: the same scenario on other seeds.
  progress.phase = 'noise';
  const noiseVectors = emptyVectors(keys);
  yield* extend(scenario, noiseVectors, 0, runs * noiseBlocks, baseSeed + runs);
  const floorOf = (n: number): number => {
    const blocks = Math.floor((runs * noiseBlocks) / n);
    if (blocks === 0) return 0;
    const own = evaluate(scenario.scorecard, baseVectors, n).score;
    let sum = 0;
    for (let b = 0; b < blocks; b++) {
      sum += Math.abs(evaluate(scenario.scorecard, noiseVectors, n, b * n).score - own);
    }
    return sum / blocks;
  };
  const noiseFloor = floorOf(runs);
  const screenNoiseFloor = screenRuns < runs ? floorOf(screenRuns) : noiseFloor;

  /** Brings both nudges of an input up to `n` runs. An engine error drops the input. */
  function* bring(plan: Plan, n: number) {
    try {
      for (const side of plan.sides) {
        if (side.scenario === null) continue;
        yield* extend(side.scenario, side.vectors, plan.n, n);
      }
      plan.n = n;
    } catch {
      plan.failed = true;
    }
  }

  // First pass: every input.
  progress.phase = 'screen';
  for (const plan of simulated) yield* bring(plan, screenRuns);

  // Second pass: the inputs that moved the score most.
  if (refineCount > 0) {
    progress.phase = 'refine';
    const screenBase = evaluate(scenario.scorecard, baseVectors, screenRuns).score;
    const ranked = simulated
      .filter((p) => !p.failed)
      .map((p) => ({ p, swing: summarize(p, scenario, baseVectors, screenBase, 0).swing }))
      .sort((a, b) => b.swing - a.swing)
      .slice(0, refineCount);
    progress.total = progress.done + liveSides(ranked.map((r) => r.p)) * (runs - screenRuns);
    for (const { p } of ranked) yield* bring(p, runs);
  }
  // Scoring-only inputs are judged on every baseline run.
  for (const plan of plans) if (!plan.def.affectsSimulation) plan.n = runs;

  const inputs: InputSensitivity[] = [];
  for (const plan of plans) {
    if (plan.failed) {
      skipped.push({ def: plan.def, reason: 'failed' });
      continue;
    }
    inputs.push(summarize(plan, scenario, baseVectors, baseScore, plan.n >= runs ? noiseFloor : screenNoiseFloor));
  }
  // Stable: equal swings stay in reading order.
  inputs.sort((a, b) => b.swing - a.swing);

  progress.total = progress.done;
  yield { ...progress };
  return {
    baseScore,
    percentile: scenario.scorecard.percentile === 50 ? 50 : scenario.scorecard.percentile === 90 ? 90 : 80,
    runs,
    screenRuns,
    baseSeed,
    noiseFloor,
    screenNoiseFloor,
    inputs,
    skipped,
    simulated: progress.done,
  };
}

/** The whole analysis in one call (blocks until done). */
export function runSensitivity(scenario: Scenario, options: SensitivityOptions = {}): SensitivityResult {
  const steps = sensitivitySteps(scenario, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// ---------------------------------------------------------------------------
// Reading the result at three levels
// ---------------------------------------------------------------------------

/** Plain names of the input groups, as headings. */
export const INPUT_GROUP_LABELS: Record<InputGroup, string> = {
  project: 'Project',
  deliverable: 'Deliverables',
  process: 'Processes',
  stage: 'Stages',
  milestone: 'Milestones',
  person: 'People',
  group: 'Groups',
  orgEffects: 'Structure effects',
  rules: 'Rules',
  scorecard: 'Scorecard',
};

function rollup(
  inputs: readonly InputSensitivity[],
  keyOf: (i: InputSensitivity) => { key: string; label: string; sub: string; group: InputGroup | null },
): SensitivityRollup[] {
  const rows = new Map<string, SensitivityRollup>();
  for (const input of inputs) {
    const id = keyOf(input);
    let row = rows.get(id.key);
    if (!row) {
      row = { ...id, count: 0, clearCount: 0, loss: 0, gain: 0, swing: 0, top: null, inputs: [] };
      rows.set(id.key, row);
    }
    row.count++;
    row.inputs.push(input);
    if (!input.clear) continue;
    row.clearCount++;
    row.loss += Math.max(0, -Math.min(input.deltaLow, input.deltaHigh));
    row.gain += Math.max(0, input.deltaLow, input.deltaHigh);
    if (row.top === null || input.swing > row.top.swing) row.top = input;
  }
  const out = [...rows.values()];
  for (const row of out) row.swing = row.loss + row.gain;
  return out.sort((a, b) => b.swing - a.swing);
}

/** One row per thing the inputs belong to: a stage, a person, a deliverable, the structure effects. */
export function rollupByEntity(result: Pick<SensitivityResult, 'inputs'>): SensitivityRollup[] {
  return rollup(result.inputs, (i) => ({
    key: i.def.entityPath,
    label: i.def.entityLabel,
    sub: INPUT_GROUP_LABELS[i.def.group],
    group: i.def.group,
  }));
}

/** One row per group of inputs: stages, people, structure effects… */
export function rollupByGroup(result: Pick<SensitivityResult, 'inputs'>): SensitivityRollup[] {
  return rollup(result.inputs, (i) => ({
    key: i.def.group,
    label: INPUT_GROUP_LABELS[i.def.group],
    sub: '',
    group: i.def.group,
  }));
}

/**
 * Rank and swing of every input with a clear effect, by path: rank 1 moves
 * the score most. Inputs under the noise floor are left out.
 */
export function sensitivityRanks(result: Pick<SensitivityResult, 'inputs'>): Map<string, { rank: number; swing: number }> {
  const out = new Map<string, { rank: number; swing: number }>();
  let rank = 0;
  for (const input of result.inputs) {
    if (!input.clear) continue;
    rank++;
    out.set(input.def.path, { rank, swing: input.swing });
  }
  return out;
}
