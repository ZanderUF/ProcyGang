import { describe, expect, it } from 'vitest';
import { hiddenSides } from './ScrollArea';

const box = (over: Partial<Parameters<typeof hiddenSides>[0]>) =>
  hiddenSides({ scrollLeft: 0, scrollTop: 0, scrollWidth: 500, scrollHeight: 300, clientWidth: 500, clientHeight: 300, ...over });

describe('hiddenSides', () => {
  it('reports nothing for content that fits, even with a fraction of a pixel to spare', () => {
    expect(box({})).toEqual({ left: false, right: false, up: false, down: false });
    expect(box({ scrollWidth: 501, scrollHeight: 300.6 })).toEqual({ left: false, right: false, up: false, down: false });
  });
  it('reports the side that has more content', () => {
    expect(box({ scrollWidth: 900 })).toMatchObject({ left: false, right: true });
    expect(box({ scrollWidth: 900, scrollLeft: 200 })).toMatchObject({ left: true, right: true });
    expect(box({ scrollWidth: 900, scrollLeft: 400 })).toMatchObject({ left: true, right: false });
    expect(box({ scrollHeight: 800 })).toMatchObject({ up: false, down: true });
    expect(box({ scrollHeight: 800, scrollTop: 500 })).toMatchObject({ up: true, down: false });
  });
});
