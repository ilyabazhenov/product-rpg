import { useEffect, type RefObject } from 'react';

let shown = 0;

/** Closes a popover on outside click, Esc, or when another window takes over. `root` holds both the trigger (its first button) and the popover. */
export function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        // The focused item is about to go: the keyboard returns to where it opened the popover.
        root.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    // Another app or window took over: the popover goes, as in macOS.
    window.addEventListener('blur', close);
    // The window's title strip drags the window and gives the page no clicks: while a popover is open
    // it takes clicks, so a click there closes the popover instead of being lost.
    shown += 1;
    document.body.classList.add('hx-menu-open');
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      shown -= 1;
      if (shown === 0) document.body.classList.remove('hx-menu-open');
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}
