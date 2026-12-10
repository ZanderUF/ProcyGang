import { describe, expect, it } from 'vitest';
import { hiddenSides, watchOverflow } from './ScrollArea';
import type { HiddenSides, OverflowBox } from './ScrollArea';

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

describe('watchOverflow', () => {
  /** A scroll box and observers that record what is attached, with no DOM. */
  function setup(children: string[] = ['a']) {
    const listeners = new Map<string, Set<() => void>>();
    const el = (name: string) => ({ name }) as unknown as Element;
    const kids = new Map(children.map((c) => [c, el(c)]));
    const state = {
      scrollLeft: 0,
      scrollTop: 0,
      scrollWidth: 500,
      scrollHeight: 300,
      clientWidth: 500,
      clientHeight: 300,
      children: [...kids.values()],
    };
    const target: OverflowBox = Object.assign(state, {
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
      dispatchEvent: () => true,
    }) as unknown as OverflowBox;

    const log = { resizeMade: 0, childrenMade: 0, observed: new Set<unknown>(), disconnects: 0 };
    let onResize = () => {};
    let onChildren = () => {};
    const reports: HiddenSides[] = [];
    const stop = watchOverflow(target, (s) => reports.push(s), {
      resize: (cb) => {
        log.resizeMade++;
        onResize = cb;
        return {
          observe: (t) => void log.observed.add(t),
          unobserve: (t) => void log.observed.delete(t),
          disconnect: () => {
            log.disconnects++;
            log.observed.clear();
          },
        };
      },
      children: (_t, cb) => {
        log.childrenMade++;
        onChildren = cb;
        return { disconnect: () => void log.disconnects++ };
      },
    });
    return {
      state,
      kids,
      el,
      log,
      reports,
      stop,
      scrollListeners: () => listeners.get('scroll')?.size ?? 0,
      fireScroll: () => listeners.get('scroll')?.forEach((fn) => fn()),
      fireResize: () => onResize(),
      fireChildren: () => onChildren(),
    };
  }

  it('measures once at the start and attaches one of each observer', () => {
    const w = setup(['a', 'b']);
    expect(w.reports).toEqual([{ left: false, right: false, up: false, down: false }]);
    expect(w.log.resizeMade).toBe(1);
    expect(w.log.childrenMade).toBe(1);
    expect(w.scrollListeners()).toBe(1);
    // The box itself and its two children.
    expect(w.log.observed.size).toBe(3);
  });

  it('reports only when the answer changes, however often it is asked', () => {
    const w = setup();
    for (let i = 0; i < 200; i++) {
      w.fireResize();
      w.fireScroll();
      w.fireChildren();
    }
    expect(w.reports).toHaveLength(1);
    expect(w.log.resizeMade).toBe(1);
    expect(w.scrollListeners()).toBe(1);

    w.state.scrollWidth = 900;
    w.fireResize();
    w.fireResize();
    expect(w.reports).toHaveLength(2);
    expect(w.reports[1]).toMatchObject({ left: false, right: true });

    w.state.scrollLeft = 400;
    w.fireScroll();
    expect(w.reports[2]).toMatchObject({ left: true, right: false });
  });

  it('follows children that come and go without re-attaching', () => {
    const w = setup(['a']);
    const a = w.kids.get('a');
    const b = w.el('b');
    w.state.children = [b];
    w.fireChildren();
    expect(w.log.observed.has(b)).toBe(true);
    expect(w.log.observed.has(a)).toBe(false);
    expect(w.log.resizeMade).toBe(1);
    expect(w.log.childrenMade).toBe(1);
  });

  it('lets go of everything when stopped and stays quiet afterwards', () => {
    const w = setup();
    w.stop();
    expect(w.scrollListeners()).toBe(0);
    expect(w.log.disconnects).toBe(2);
    w.state.scrollWidth = 900;
    w.fireResize();
    w.fireChildren();
    expect(w.reports).toHaveLength(1);
  });
});
