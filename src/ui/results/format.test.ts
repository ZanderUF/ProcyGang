import { describe, expect, it } from 'vitest';
import {
  formatCost,
  formatCount,
  formatDays,
  formatDeadline,
  formatDeadlineShort,
  formatTarget,
  formatTargetShort,
  presetLabel,
  formatDuration,
  formatInt,
  formatMetric,
  formatMetricDetail,
  formatMetricShort,
  formatPercent,
  formatRange,
  formatWeek,
  formatWeekShort,
  metricUnit,
  weekOf,
} from './format';

describe('weeks', () => {
  it('counts five working days per week, starting at week 1', () => {
    expect(weekOf(0)).toBe(1);
    expect(weekOf(4.99)).toBe(1);
    expect(weekOf(5)).toBe(2);
    expect(weekOf(100)).toBe(21);
    expect(weekOf(112.3)).toBe(23);
  });
  it('formats long and short', () => {
    expect(formatWeek(112.3)).toBe('week 23');
    expect(formatWeekShort(112.3)).toBe('wk 23');
  });
  it('says never for a day that does not come', () => {
    expect(formatWeek(Infinity)).toBe('never');
    expect(formatWeekShort(Infinity)).toBe('never');
    expect(formatWeek(NaN)).toBe('–');
  });
});

describe('days', () => {
  it('uses one decimal under ten days and none above', () => {
    expect(formatDays(7.46)).toBe('7.5 d');
    expect(formatDays(7)).toBe('7 d');
    expect(formatDays(0)).toBe('0 d');
    expect(formatDays(12.6)).toBe('13 d');
    expect(formatDays(104)).toBe('104 d');
    expect(formatDays(Infinity)).toBe('never');
  });
});

describe('cost and integers', () => {
  it('adds thousands separators', () => {
    expect(formatCost(182400)).toBe('182,400');
    expect(formatCost(999)).toBe('999');
    expect(formatCost(1000)).toBe('1,000');
    expect(formatCost(1234567.6)).toBe('1,234,568');
    expect(formatInt(5000)).toBe('5,000');
    expect(formatInt(-12345)).toBe('-12,345');
    expect(formatInt(Infinity)).toBe('–');
  });
});

describe('percent and count', () => {
  it('rounds shares to whole percentages', () => {
    expect(formatPercent(0.213)).toBe('21%');
    expect(formatPercent(1.12)).toBe('112%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(Infinity)).toBe('–');
  });
  it('drops a trailing .0 from counts', () => {
    expect(formatCount(2)).toBe('2');
    expect(formatCount(1.44)).toBe('1.4');
    expect(formatCount(10)).toBe('10');
  });
});

describe('metric formatting', () => {
  it('knows each metric unit', () => {
    expect(metricUnit('finishDay')).toBe('days');
    expect(metricUnit('milestone:first-prototype')).toBe('days');
    expect(metricUnit('cost')).toBe('cost');
    expect(metricUnit('escapedDefects')).toBe('count');
    expect(metricUnit('peakUtilization')).toBe('share');
  });
  it('formats in real units', () => {
    expect(formatMetric('finishDay', 112)).toBe('week 23');
    expect(formatMetric('milestone:x', Infinity)).toBe('never');
    expect(formatMetric('cost', 182400)).toBe('182,400');
    expect(formatMetric('escapedDefects', 1)).toBe('1 defect');
    expect(formatMetric('escapedDefects', 1.4)).toBe('1.4 defects');
    expect(formatMetric('peakUtilization', 0.96)).toBe('96%');
    expect(formatMetricShort('finishDay', 112)).toBe('wk 23');
    expect(formatMetricShort('escapedDefects', 3)).toBe('3');
    expect(formatMetricDetail('finishDay', 112.4)).toBe('week 23 (day 112)');
    expect(formatMetricDetail('cost', 1500)).toBe('1,500');
  });
  it('formats ranges', () => {
    expect(formatRange('finishDay', 100, 105)).toBe('day 100–105 (week 21)');
    expect(formatRange('finishDay', 84, 90)).toBe('day 84–90 (week 17–18)');
    expect(formatRange('finishDay', 10.25, 10.75)).toBe('day 10.3–10.8 (week 3)');
    expect(formatRange('cost', 180000, 184000)).toBe('180,000–184,000');
    expect(formatRange('peakUtilization', 0.9, 0.95)).toBe('90–95%');
  });
});

describe('durations', () => {
  it('switches from ms to s at one second', () => {
    expect(formatDuration(340.4)).toBe('340 ms');
    expect(formatDuration(1234)).toBe('1.2 s');
  });
});

describe('deadlines', () => {
  it('labels a deadline as the end of the week it closes, not the week after', () => {
    // Day 50 ends week 10; an outcome on day 52 is in week 11 and late.
    expect(formatDeadline(50)).toBe('end of week 10 (day 50)');
    expect(formatWeek(52)).toBe('week 11');
    expect(formatDeadline(100)).toBe('end of week 20 (day 100)');
    expect(formatDeadline(175)).toBe('end of week 35 (day 175)');
    expect(formatDeadlineShort(50)).toBe('end of week 10');
  });
  it('gives the day first for a deadline inside a week', () => {
    expect(formatDeadline(52)).toBe('day 52 (week 11)');
    expect(formatDeadline(0)).toBe('day 0 (week 1)');
    expect(formatDeadlineShort(52)).toBe('day 52');
    expect(formatDeadline(Infinity)).toBe('never');
    expect(formatDeadline(NaN)).toBe('–');
  });
  it('uses deadlines for day targets only', () => {
    expect(formatTarget('milestone:first-prototype', 50)).toBe('end of week 10 (day 50)');
    expect(formatTarget('finishDay', 175)).toBe('end of week 35 (day 175)');
    expect(formatTargetShort('finishDay', 175)).toBe('end of week 35');
    expect(formatTarget('cost', 950000)).toBe('950,000');
    expect(formatTarget('escapedDefects', 0)).toBe('0 defects');
    expect(formatTargetShort('peakUtilization', 2)).toBe('200%');
  });
});

describe('flow measures', () => {
  it('has units and nouns for rework, hand-offs and days by cause', () => {
    expect(metricUnit('reworkLoops')).toBe('count');
    expect(metricUnit('handoffs')).toBe('count');
    expect(metricUnit('days:queued')).toBe('itemDays');
    expect(metricUnit('milestone:days')).toBe('days');
    expect(formatMetric('reworkLoops', 1)).toBe('1 rework loop');
    expect(formatMetric('handoffs', 13.94)).toBe('13.9 hand-offs');
    expect(formatMetric('days:handoff', 55.3)).toBe('55 d');
    expect(formatMetricShort('days:approval', 7.25)).toBe('7.3 d');
    expect(formatRange('handoffs', 10, 12)).toBe('10–12 hand-offs');
    expect(formatRange('days:queued', 80, 90)).toBe('80–90 d');
  });
  it('names presets like the preset buttons', () => {
    expect(presetLabel('product')).toBe('Product team');
    expect(presetLabel('matrix')).toBe('Matrix');
    expect(presetLabel('something-else')).toBe('something-else');
  });
});
