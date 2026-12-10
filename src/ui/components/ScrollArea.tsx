import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import './components.css';

/** Which sides of a scroll box have content out of view. */
export interface HiddenSides {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}

/**
 * Which sides of a box have content scrolled out of view. A pixel of slack
 * absorbs fractional sizes, so a box that fits exactly reports nothing.
 */
export function hiddenSides(box: {
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
}): HiddenSides {
  return {
    left: box.scrollLeft > 1,
    right: box.scrollLeft < box.scrollWidth - box.clientWidth - 1,
    up: box.scrollTop > 1,
    down: box.scrollTop < box.scrollHeight - box.clientHeight - 1,
  };
}

const NONE: HiddenSides = { left: false, right: false, up: false, down: false };

export function sameSides(a: HiddenSides, b: HiddenSides): boolean {
  return a.left === b.left && a.right === b.right && a.up === b.up && a.down === b.down;
}

/** The part of an element `watchOverflow` uses; a test can pass a plain object. */
export interface OverflowBox extends EventTarget {
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
  children: ArrayLike<Element>;
}

interface Observer {
  disconnect(): void;
}

export interface OverflowObservers {
  /** Calls back when a watched element changes size. */
  resize?: (onChange: () => void) => (Observer & { observe(target: Element): void; unobserve(target: Element): void }) | null;
  /** Calls back when the children of `target` come or go. */
  children?: (target: OverflowBox, onChange: () => void) => Observer | null;
}

const BROWSER_OBSERVERS: OverflowObservers = {
  resize: (onChange) => (typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onChange)),
  children: (target, onChange) => {
    if (typeof MutationObserver === 'undefined') return null;
    const observer = new MutationObserver(onChange);
    observer.observe(target as unknown as Node, { childList: true });
    return observer;
  },
};

/**
 * Follow which sides of `box` have content out of view and report every
 * change, starting with the first measurement. Attached once: it listens for
 * scrolling, for the box and its children changing size, and for children
 * coming and going (new ones are watched, removed ones let go). `report` is
 * only called when the answer differs from the last one, so a caller that
 * re-renders on it cannot loop. Returns what stops it.
 */
export function watchOverflow(
  box: OverflowBox,
  report: (sides: HiddenSides) => void,
  observers: OverflowObservers = BROWSER_OBSERVERS,
): () => void {
  let last: HiddenSides | null = null;
  let stopped = false;
  const measure = () => {
    if (stopped) return;
    const next = hiddenSides(box);
    if (last !== null && sameSides(last, next)) return;
    last = next;
    report(next);
  };
  const resize = observers.resize?.(measure) ?? null;
  let watched = new Set<Element>();
  const watchChildren = () => {
    if (!resize) return;
    const now = new Set<Element>(Array.from(box.children));
    for (const child of watched) if (!now.has(child)) resize.unobserve(child);
    for (const child of now) if (!watched.has(child)) resize.observe(child);
    watched = now;
  };
  resize?.observe(box as unknown as Element);
  watchChildren();
  const children =
    observers.children?.(box, () => {
      watchChildren();
      measure();
    }) ?? null;
  box.addEventListener('scroll', measure, { passive: true });
  measure();
  return () => {
    stopped = true;
    box.removeEventListener('scroll', measure);
    resize?.disconnect();
    children?.disconnect();
  };
}

export interface ScrollAreaProps {
  /** What is inside, for assistive technology: "Organization chart". */
  label: string;
  /** Class of the outer box (sizing in the surrounding layout). */
  className?: string;
  /** Class of the scrolling box itself (padding). */
  viewClassName?: string;
  /** The scrolling element, for callers that measure it or scroll it. */
  viewRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

/**
 * A box whose content scrolls inside it when it does not fit. Each side with
 * content out of view gets a shaded edge and a "more" button that scrolls
 * that way, so nothing is cut off without a sign. The box takes keyboard
 * focus while it overflows, so arrow keys scroll it.
 */
export function ScrollArea({ label, className, viewClassName, viewRef, children }: ScrollAreaProps) {
  const view = useRef<HTMLDivElement | null>(null);
  const [sides, setSides] = useState<HiddenSides>(NONE);

  // Attached once for the life of the box, not on every render: the watcher
  // itself follows children that come and go.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    return watchOverflow(el, (next) => setSides((prev) => (sameSides(prev, next) ? prev : next)));
  }, []);

  // One ref callback for the life of the box, so React does not detach and
  // re-attach it on every render; the caller's ref is read when it runs.
  const outer = useRef(viewRef);
  outer.current = viewRef;
  const setRef = useCallback((el: HTMLDivElement | null) => {
    view.current = el;
    const target = outer.current;
    if (typeof target === 'function') target(el);
    else if (target) target.current = el;
  }, []);
  const scroll = (dx: number, dy: number) => {
    const el = view.current;
    if (!el) return;
    el.scrollBy({ left: dx * el.clientWidth * 0.8, top: dy * el.clientHeight * 0.8, behavior: 'smooth' });
  };
  const overflowing = sides.left || sides.right || sides.up || sides.down;

  return (
    <div className={`scroll-area${className ? ` ${className}` : ''}`}>
      <div
        ref={setRef}
        className={`scroll-view${viewClassName ? ` ${viewClassName}` : ''}`}
        role="group"
        aria-label={overflowing ? `${label} (scrolls)` : label}
        tabIndex={overflowing ? 0 : undefined}
      >
        {children}
      </div>
      {sides.left ? (
        <button type="button" className="scroll-cue scroll-cue-left" tabIndex={-1} aria-hidden="true" onClick={() => scroll(-1, 0)}>
          ← more
        </button>
      ) : null}
      {sides.right ? (
        <button type="button" className="scroll-cue scroll-cue-right" tabIndex={-1} aria-hidden="true" onClick={() => scroll(1, 0)}>
          more →
        </button>
      ) : null}
      {sides.up ? (
        <button type="button" className="scroll-cue scroll-cue-up" tabIndex={-1} aria-hidden="true" onClick={() => scroll(0, -1)}>
          ↑ more
        </button>
      ) : null}
      {sides.down ? (
        <button type="button" className="scroll-cue scroll-cue-down" tabIndex={-1} aria-hidden="true" onClick={() => scroll(0, 1)}>
          ↓ more
        </button>
      ) : null}
    </div>
  );
}
