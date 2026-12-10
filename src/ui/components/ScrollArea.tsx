import { useEffect, useRef, useState } from 'react';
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

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const update = () => {
      const next = hiddenSides(el);
      setSides((prev) =>
        prev.left === next.left && prev.right === next.right && prev.up === next.up && prev.down === next.down
          ? prev
          : next,
      );
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(el);
    for (const child of el.children) observer?.observe(child);
    return () => {
      el.removeEventListener('scroll', update);
      observer?.disconnect();
    };
    // Re-attached on every render: children come and go, and re-measuring is cheap.
  });

  const setRef = (el: HTMLDivElement | null) => {
    view.current = el;
    if (typeof viewRef === 'function') viewRef(el);
    else if (viewRef) viewRef.current = el;
  };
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
