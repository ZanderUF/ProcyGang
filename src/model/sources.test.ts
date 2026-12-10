import { describe, expect, it } from 'vitest';
import { inputSource, markManual, sampleScenario } from './index';

describe('recorded sources', () => {
  it('the sample records everything as a template value', () => {
    const s = sampleScenario();
    expect(inputSource(s, 'project.targetDay')?.source).toBe('template');
  });
  it('marks only what is asked, once, and returns the same object when nothing changes', () => {
    const s = sampleScenario();
    const once = markManual(s, ['seed', 'project.budget']);
    expect(once.sources).toEqual({ ...s.sources, seed: { source: 'manual' }, 'project.budget': { source: 'manual' } });
    expect(markManual(once, ['seed'])).toBe(once);
    expect(markManual(s, [])).toBe(s);
    expect(s.sources).toEqual(sampleScenario().sources);
  });
  it('leaves a scenario without sources alone', () => {
    const s = sampleScenario();
    delete s.sources;
    expect(markManual(s, ['seed'])).toBe(s);
    expect(inputSource(s, 'seed')).toBeUndefined();
  });
});
