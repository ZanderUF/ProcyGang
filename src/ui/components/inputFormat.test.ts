import { describe, expect, it } from 'vitest';
import type { InputDef } from '../../model';
import {
  defaultText,
  formatEntry,
  impactText,
  kindAffix,
  parseEntry,
  shapeOutline,
  shapeWords,
  stepEntry,
  weeksHint,
} from './inputFormat';

describe('chance and share: typed as a percentage, stored as 0..1', () => {
  it('shows the stored value as a percentage without rounding noise', () => {
    expect(formatEntry('chance', 0.1)).toBe('10');
    expect(formatEntry('chance', 0.07)).toBe('7');
    expect(formatEntry('share', 0.125)).toBe('12.5');
    expect(formatEntry('share', 1)).toBe('100');
    expect(kindAffix('chance')).toEqual({ suffix: '%' });
    expect(kindAffix('share')).toEqual({ suffix: '%' });
  });
  it('turns a typed percentage into the stored value, with or without the sign', () => {
    expect(parseEntry('35', { kind: 'chance', min: 0, max: 1 })).toEqual({ value: 0.35 });
    expect(parseEntry(' 35 % ', { kind: 'chance', min: 0, max: 1 })).toEqual({ value: 0.35 });
    expect(parseEntry('12.5%', { kind: 'share', min: 0.05, max: 1 })).toEqual({ value: 0.125 });
  });
  it('keeps the entry inside the limits and says so in percent', () => {
    expect(parseEntry('140', { kind: 'chance', min: 0, max: 1 })).toEqual({
      value: 1,
      note: 'Too large: the most this field takes is 100%.',
    });
    expect(parseEntry('1', { kind: 'share', min: 0.05, max: 1 })).toEqual({
      value: 0.05,
      note: 'Too small: the least this field takes is 5%.',
    });
    expect(parseEntry('abc', { kind: 'chance', min: 0, max: 1 }).value).toBeNull();
  });
  it('steps by the step of the input and stops at the limits', () => {
    expect(stepEntry({ kind: 'chance', min: 0, max: 1, step: 0.05 }, 0.1, 1)).toBe(0.15);
    expect(stepEntry({ kind: 'chance', min: 0, max: 1, step: 0.05 }, 0.02, -1)).toBe(0);
    expect(stepEntry({ kind: 'share', min: 0.05, max: 1, step: 0.05 }, 1, 1)).toBe(1);
  });
});

describe('duration: working days, with the weeks beside it', () => {
  it('shows and reads days', () => {
    expect(formatEntry('duration', 15)).toBe('15');
    expect(formatEntry('duration', 1.5)).toBe('1.5');
    expect(kindAffix('duration')).toEqual({ suffix: 'd' });
    expect(parseEntry('15 d', { kind: 'duration', min: 1 })).toEqual({ value: 15 });
    expect(parseEntry('2.5 days', { kind: 'duration' })).toEqual({ value: 2.5 });
    expect(parseEntry('0', { kind: 'duration', min: 1 })).toEqual({
      value: 1,
      note: 'Too small: the least this field takes is 1.',
    });
  });
  it('gives the weeks from five days on', () => {
    expect(weeksHint(15)).toBe('15 d · 3 weeks');
    expect(weeksHint(5)).toBe('5 d · 1 week');
    expect(weeksHint(12)).toBe('12 d · 2.4 weeks');
    expect(weeksHint(180)).toBe('180 d · 36 weeks');
    expect(weeksHint(4.5)).toBeUndefined();
    expect(weeksHint(null)).toBeUndefined();
  });
});

describe('money: thousands separators', () => {
  it('shows separators and reads them back', () => {
    expect(formatEntry('money', 410000)).toBe('410,000');
    expect(formatEntry('money', 800)).toBe('800');
    expect(formatEntry('money', 1234.5)).toBe('1,234.5');
    expect(parseEntry('410,000', { kind: 'money', min: 0 })).toEqual({ value: 410000 });
    expect(parseEntry('1,234,567.5', { kind: 'money', min: 0 })).toEqual({ value: 1234567.5 });
    expect(parseEntry('1 200', { kind: 'money', min: 0 })).toEqual({ value: 1200 });
  });
  it('does not take a decimal comma for a thousands separator', () => {
    expect(parseEntry('1,5', { kind: 'money', min: 0 }).value).toBeNull();
  });
  it('keeps the limits', () => {
    expect(parseEntry('-5', { kind: 'money', min: 0 })).toEqual({
      value: 0,
      note: 'Too small: the least this field takes is 0.',
    });
  });
});

describe('count: whole numbers', () => {
  it('rounds an entry with decimals and says so', () => {
    expect(parseEntry('3', { kind: 'count', min: 1, max: 10 })).toEqual({ value: 3 });
    expect(parseEntry('2.6', { kind: 'count', min: 1, max: 10 })).toEqual({
      value: 3,
      note: 'This field takes whole numbers, so the entry was rounded to 3.',
    });
    expect(formatEntry('count', 42)).toBe('42');
  });
  it('steps by one, stays whole, stops at the limits and starts an empty value at the lower limit', () => {
    const spec = { kind: 'count' as const, min: 1, max: 10, step: 1 };
    expect(stepEntry(spec, 3, 1)).toBe(4);
    expect(stepEntry(spec, 1, -1)).toBe(1);
    expect(stepEntry(spec, 10, 1)).toBe(10);
    expect(stepEntry(spec, null, 1)).toBe(1);
  });
});

describe('factor and spread: a sign before the number', () => {
  it('shows the number and reads it with or without the sign', () => {
    expect(formatEntry('factor', 1.25)).toBe('1.25');
    expect(kindAffix('factor')).toEqual({ prefix: '×' });
    expect(parseEntry('×1.25', { kind: 'factor', min: 0.1, max: 3 })).toEqual({ value: 1.25 });
    expect(parseEntry('x0.8', { kind: 'factor', min: 0.1, max: 3 })).toEqual({ value: 0.8 });
    expect(parseEntry('5', { kind: 'factor', min: 0.1, max: 3 })).toEqual({
      value: 3,
      note: 'Too large: the most this field takes is 3.',
    });
    expect(kindAffix('spread')).toEqual({ prefix: '±' });
    expect(parseEntry('±0.3', { kind: 'spread', min: 0, max: 2 })).toEqual({ value: 0.3 });
    expect(stepEntry({ kind: 'factor', min: 0, max: 2, step: 0.05 }, 0.5, 1)).toBe(0.55);
  });
  it('shows nothing for an input without a value', () => {
    expect(formatEntry('count', null)).toBe('');
    expect(formatEntry('factor', undefined)).toBe('');
  });
  it('puts the unit of a plain number after it', () => {
    expect(kindAffix('number', 'defects')).toEqual({ suffix: 'defects' });
    expect(kindAffix('number')).toEqual({});
    expect(kindAffix('money', 'cost units')).toEqual({});
  });
});

describe('distribution: a shape that tells a spread from a fixed number', () => {
  it('draws one upright line for a fixed value', () => {
    const shape = shapeOutline({ kind: 'fixed', value: 5 }, 56, 22);
    expect(shape.spike).toBe(true);
    expect(shape.path).toBe('M28,21 L28,2');
    expect(shapeWords({ kind: 'fixed', value: 5 })).toBe('Fixed value, no spread');
  });
  it('draws a triangle with its peak at the most likely value', () => {
    const shape = shapeOutline({ kind: 'triangular', min: 1, mode: 2, max: 5 }, 56, 22);
    expect(shape.spike).toBe(false);
    // 1 is at the left edge, 5 at the right, 2 a quarter of the way along.
    expect(shape.path).toBe('M3,21 L15.5,2 L53,21 Z');
  });
  it('draws a skewed hump for a lognormal, peaking left of the middle', () => {
    const shape = shapeOutline({ kind: 'lognormal', median: 10, sigma: 0.5 }, 56, 22);
    expect(shape.spike).toBe(false);
    const points = [...shape.path.matchAll(/L([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const peak = points.reduce((best, p) => (p[1] < best[1] ? p : best));
    expect(peak[1]).toBe(2);
    expect(peak[0]).toBeLessThan(28);
  });
  it('falls back to the upright line when there is no spread to draw', () => {
    expect(shapeOutline({ kind: 'triangular', min: 2, mode: 2, max: 2 }, 56, 22).spike).toBe(true);
    expect(shapeOutline({ kind: 'lognormal', median: 10, sigma: 0 }, 56, 22).spike).toBe(true);
  });
});

describe('texts beside a field', () => {
  const def = { kind: 'chance', label: 'Defect probability' } as InputDef;
  it('names the default', () => {
    expect(defaultText(def, 0.1)).toBe('Default 10%');
    expect(defaultText({ kind: 'count', emptyLabel: 'none' } as InputDef, null)).toBe('Default none');
    expect(defaultText({ kind: 'distribution', unit: 'person-days' } as InputDef, { kind: 'triangular', min: 1, mode: 2, max: 4 })).toBe(
      'Default 1–2–4 person-days',
    );
  });
  it('names the impact of a ranked input', () => {
    expect(impactText(3)).toBe('High impact · #3');
    expect(impactText(10)).toBe('High impact · #10');
    expect(impactText(14)).toBe('Impact · #14');
  });
});
