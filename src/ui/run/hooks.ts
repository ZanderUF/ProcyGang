import { useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

/** Width of an element in CSS pixels, kept up to date with a ResizeObserver. 0 until measured. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * Size of an element's content box (inside its padding and any scrollbar),
 * measured before the first paint and kept up to date. 0 until measured.
 */
export function useContentSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const px = (value: string) => parseFloat(value) || 0;
      const width = Math.max(0, Math.floor(el.clientWidth - px(style.paddingLeft) - px(style.paddingRight)));
      const height = Math.max(0, Math.floor(el.clientHeight - px(style.paddingTop) - px(style.paddingBottom)));
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Width of an element's content box. See `useContentSize`. */
export function useContentWidth(ref: RefObject<HTMLElement | null>): number {
  return useContentSize(ref).width;
}

export interface PlacedLabel<T> {
  item: T;
  /** Position of the marker itself, in pixels. */
  x: number;
  /** Left edge of the label, in pixels. */
  left: number;
  row: number;
}

interface Slot {
  x: number;
  left: number;
  right: number;
  row: number;
}

/** Whether each marker's line reaches its label from the track above the labels, or runs on down below them. */
export type LeaderSide = 'above' | 'below';

function conflicts(a: Slot, b: Slot, side: LeaderSide): boolean {
  if (a.row === b.row) return a.left < b.right + 6 && b.left < a.right + 6;
  const [upper, lower] = a.row < b.row ? [a, b] : [b, a];
  // 'above': the lower label's line passes the upper row. 'below': the upper label's line passes the lower row.
  return side === 'above'
    ? upper.left - 2 < lower.x && lower.x < upper.right + 2
    : lower.left - 2 < upper.x && upper.x < lower.right + 2;
}

/**
 * Lay marker labels out along a track of `width` pixels. A label hangs below
 * its marker on a leader line and either starts or ends at it. The layout
 * uses the fewest rows in which no two labels touch and no leader crosses a
 * label; if `maxRows` is not enough, the remaining labels share the last row.
 */
export function staggerLabels<T>(
  items: readonly T[],
  width: number,
  xOf: (item: T) => number,
  textOf: (item: T) => string,
  maxRows: number,
  side: LeaderSide = 'above',
  charWidth = 6.7,
): PlacedLabel<T>[] {
  const sorted = [...items].sort((a, b) => xOf(a) - xOf(b));
  const xs = sorted.map((item) => xOf(item));
  const ws = sorted.map((item) => textOf(item).length * charWidth + 8);

  const options = (i: number, row: number): Slot[] => {
    const x = xs[i] ?? 0;
    const w = ws[i] ?? 0;
    const list: Slot[] = [];
    if (x + w <= width) list.push({ x, left: x, right: x + w, row });
    if (x - w >= 0) list.push({ x, left: x - w, right: x, row });
    if (list.length === 0) list.push({ x, left: Math.max(0, Math.min(x, width - w)), right: Math.max(0, Math.min(x, width - w)) + w, row });
    return list;
  };

  let best: Slot[] | null = null;
  // Exhaustive search is cheap for a handful of markers; beyond that fall back to the greedy pass.
  if (sorted.length <= 7) {
    for (let rows = 1; rows <= maxRows && !best; rows++) {
      const placed: Slot[] = [];
      const search = (i: number): boolean => {
        if (i === sorted.length) return true;
        for (let row = 0; row < rows; row++) {
          for (const slot of options(i, row)) {
            if (placed.some((p) => conflicts(p, slot, side))) continue;
            placed.push(slot);
            if (search(i + 1)) return true;
            placed.pop();
          }
        }
        return false;
      };
      if (search(0)) best = [...placed];
    }
  }
  if (!best) {
    const placed: Slot[] = [];
    sorted.forEach((_, i) => {
      let chosen: Slot | undefined;
      for (let row = 0; row < maxRows && !chosen; row++) {
        chosen = options(i, row).find((slot) => !placed.some((p) => conflicts(p, slot, side)));
      }
      placed.push(chosen ?? options(i, maxRows - 1)[0] ?? { x: 0, left: 0, right: 0, row: 0 });
    });
    best = placed;
  }
  return sorted.map((item, i) => {
    const slot = best[i] ?? { x: 0, left: 0, right: 0, row: 0 };
    return { item, x: slot.x, left: slot.left, row: slot.row };
  });
}
