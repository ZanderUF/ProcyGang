import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  /** Id of the heading inside that names the dialog. */
  titleId: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A modal dialog on the browser's own <dialog>: focus stays inside while it
 * is open, Escape and a click beside it close it. Focus starts on the element
 * marked `data-autofocus` (else on the first control) and goes back to where
 * it was when the dialog opened, or to the Project menu button when that
 * element is gone.
 */
export function Modal({ titleId, className, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) {
      dialog.showModal();
      const first = dialog.querySelector<HTMLElement>('[data-autofocus]');
      first?.focus();
      if (first instanceof HTMLInputElement) first.select();
    }
    return () => {
      const back = opener && opener.isConnected && opener !== document.body ? opener : document.getElementById('project-menu-button');
      const lost = () => document.activeElement === document.body || document.activeElement === null;
      // The dialog has left the page by now. The browser returns the focus itself when it can; this is for when it cannot.
      if (lost()) back?.focus();
      requestAnimationFrame(() => {
        if (lost()) back?.focus();
      });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`pj-dialog${className ? ` ${className}` : ''}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onKeyDown={(e) => {
        // Tab goes round inside the dialog, never out to the browser's own controls.
        if (e.key !== 'Tab' || !ref.current) return;
        const stops = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (!first || !last) return;
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === ref.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="pj-dialog-body">{children}</div>
    </dialog>
  );
}
