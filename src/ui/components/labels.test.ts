import { describe, expect, it } from 'vitest';
import { deadlineLabel, PEAK_LOAD_LABEL, weekOfDay } from './labels';

describe('deadlineLabel', () => {
  it('names a day that closes a week by that week', () => {
    expect(deadlineLabel(100)).toBe('end of week 20 (day 100)');
    expect(deadlineLabel(5)).toBe('end of week 1 (day 5)');
    expect(deadlineLabel(200)).toBe('end of week 40 (day 200)');
  });
  it('names a day inside a week by the day, with its week', () => {
    expect(deadlineLabel(52)).toBe('day 52 (week 11)');
    expect(deadlineLabel(99)).toBe('day 99 (week 20)');
    expect(deadlineLabel(101)).toBe('day 101 (week 21)');
    expect(deadlineLabel(52.25)).toBe('day 52.3 (week 11)');
    expect(deadlineLabel(0)).toBe('day 0 (week 1)');
  });
  it('handles days that are not usable', () => {
    expect(deadlineLabel(NaN)).toBe('–');
    expect(deadlineLabel(Infinity)).toBe('never');
  });
  it('counts weeks from 1', () => {
    expect(weekOfDay(0)).toBe(1);
    expect(weekOfDay(4.9)).toBe(1);
    expect(weekOfDay(5)).toBe(2);
  });
  it('has one wording for the load metric', () => {
    expect(PEAK_LOAD_LABEL).toBe('Peak four-week load');
  });
});
