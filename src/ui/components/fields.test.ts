import { describe, expect, it } from 'vitest';
import { resolveNumberEntry } from './fields';

describe('resolveNumberEntry', () => {
  it('takes a number inside the limits as it is, with nothing to say', () => {
    expect(resolveNumberEntry('12.5', { min: 0, max: 100 })).toEqual({ value: 12.5 });
    expect(resolveNumberEntry(' 7 ', {})).toEqual({ value: 7 });
    expect(resolveNumberEntry('1e3', { max: 1000 })).toEqual({ value: 1000 });
  });
  it('changes an entry that is too large or too small to the limit and says so', () => {
    expect(resolveNumberEntry('99999999999999999999', { min: 0, max: 999_999_999 })).toEqual({
      value: 999_999_999,
      note: 'Too large: the most this field takes is 999,999,999.',
    });
    expect(resolveNumberEntry('1e400', { max: 52_000 })).toEqual({
      value: 52_000,
      note: 'Too large: the most this field takes is 52,000.',
    });
    expect(resolveNumberEntry('-3', { min: 0.05 })).toEqual({
      value: 0.05,
      note: 'Too small: the least this field takes is 0.05.',
    });
  });
  it('keeps the old value for something that is not a usable number', () => {
    expect(resolveNumberEntry('abc', {}).value).toBeNull();
    expect(resolveNumberEntry('', {}).value).toBeNull();
    expect(resolveNumberEntry('1e400', {})).toEqual({ value: null, note: 'That number is too large, so the value was kept.' });
  });
  it('rounds where only whole numbers make sense', () => {
    expect(resolveNumberEntry('2.6', { min: 1, max: 10, integer: true })).toEqual({
      value: 3,
      note: 'This field takes whole numbers, so the entry was rounded to 3.',
    });
    expect(resolveNumberEntry('4', { integer: true })).toEqual({ value: 4 });
  });
});
