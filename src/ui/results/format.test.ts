import { describe, expect, it } from 'vitest';
import {
  formatCost,
  formatCount,
  formatDays,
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
