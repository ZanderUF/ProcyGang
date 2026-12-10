/**
 * The on-screen half of `focusInput`: once the view, section and selection
 * the store set have been drawn (and the "More settings" around the field has
 * opened), scroll the field into view, move keyboard focus to its control and
 * highlight it for a moment. Used once, by App.
 */
import { useEffect } from 'react';
import { useAppStore } from './store';

/** How long the highlight stays, and how long the field is waited for before giving up. */
export const FLASH_MS = 1500;
const WAIT_MS = 1200;

function fieldOf(path: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('[data-input]')) {
    if (el.dataset['input'] === path) return el;
  }
  return null;
}

/** The control a person would type or pick in; a field made of buttons only (a list) gives its first button. */
function controlOf(field: HTMLElement): HTMLElement | null {
  return (
    field.querySelector<HTMLElement>('input:not([disabled]):not([type="range"]), select:not([disabled]), textarea:not([disabled])') ??
    field.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')
  );
}

export function useFocusedInput(): void {
  const focus = useAppStore((s) => s.focus);
  const clearFocus = useAppStore((s) => s.clearFocus);
  useEffect(() => {
    if (!focus) return;
    let frame = 0;
    const started = performance.now();
    const attempt = () => {
      const field = fieldOf(focus.path);
      if (!field) {
        // The view may still be mounting, or a fold opening.
        if (performance.now() - started < WAIT_MS) frame = requestAnimationFrame(attempt);
        else clearFocus();
        return;
      }
      field.scrollIntoView({ block: 'center', inline: 'nearest' });
      controlOf(field)?.focus({ preventScroll: true });
      // Restart the highlight when the same field is asked for twice in a row.
      field.removeAttribute('data-flash');
      void field.offsetWidth;
      field.setAttribute('data-flash', 'true');
      window.setTimeout(() => {
        if (field.getAttribute('data-flash') === 'true') field.removeAttribute('data-flash');
      }, FLASH_MS);
      clearFocus();
    };
    // One frame for the fold around the field to open before it is looked for.
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [focus, clearFocus]);
}
