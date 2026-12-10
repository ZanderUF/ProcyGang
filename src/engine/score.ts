import type { MetricKey, Objective, RunSummary, Scorecard, ScoreResult } from './types';

/** Value of one metric in one run. A milestone that was never reached is Infinity. */
export function metricValue(summary: RunSummary, key: MetricKey): number {
  switch (key) {
    case 'finishDay':
      return summary.finishDay;
    case 'cost':
      return summary.cost;
    case 'escapedDefects':
      return summary.escapedDefects;
    case 'peakUtilization':
      return summary.peakUtilization;
    default: {
      const day = summary.milestoneDays[key.slice('milestone:'.length)];
      return day === undefined ? Infinity : day;
    }
  }
}

/**
 * 100 at or under target, 0 at or over worst, linear between. A worst that is
 * not a finite number above the target makes it a step at the target. A
 * target that is not finite scores 0. Never NaN.
 */
export function objectiveScore(objective: Objective, value: number): number {
  const { target, worst } = objective;
  if (!Number.isFinite(value) || !Number.isFinite(target)) return 0;
  if (value <= target) return 100;
  if (!Number.isFinite(worst) || worst <= target || value >= worst) return 0;
  return (100 * (worst - value)) / (worst - target);
}

export function scoreValues(scorecard: Scorecard, valueOf: (key: MetricKey) => number): ScoreResult {
  let weightSum = 0;
  let weighted = 0;
  const objectives = scorecard.objectives.map((o) => {
    const value = valueOf(o.metric);
    const score = objectiveScore(o, value);
    const weight = Number.isFinite(o.weight) && o.weight > 0 ? o.weight : 0;
    weightSum += weight;
    weighted += weight * score;
    return { id: o.id, label: o.label, metric: o.metric, value, score, weight: o.weight };
  });
  return { total: weightSum > 0 ? weighted / weightSum : 0, objectives };
}

export function scoreSummary(scorecard: Scorecard, summary: RunSummary): ScoreResult {
  return scoreValues(scorecard, (key) => metricValue(summary, key));
}
