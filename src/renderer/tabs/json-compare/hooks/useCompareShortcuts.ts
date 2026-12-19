/**
 * Hook: keyboard shortcuts for JSON Compare.
 *  - Cmd/Ctrl+Enter   force compare
 *  - Alt+ArrowDown    next diff
 *  - Alt+ArrowUp      previous diff
 *  - Cmd/Ctrl+Shift+F format both
 */
import { useEffect } from 'react';

interface ShortcutHandlers {
  onCompare: () => void;
  onNextDiff: () => void;
  onPrevDiff: () => void;
  onUndoClear?: () => void;
  onFormatBoth?: () => void;
}

export function useCompareShortcuts(handlers: ShortcutHandlers): void {
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const tab = document.querySelector('#json-compare-tab.active');
      if (!tab || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target !== document.body &&
        !tab.contains(target)
      )
        return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      let action: (() => void) | undefined;
      if (mod && key === 'enter') action = handlers.onCompare;
      else if (mod && event.shiftKey && key === 'f')
        action = handlers.onFormatBoth;
      else if (mod && !event.shiftKey && key === 'z' && handlers.onUndoClear) {
        if (
          target instanceof Element &&
          target.closest('input,textarea,[contenteditable=true]') &&
          !target.closest('.monaco-editor')
        )
          return;
        action = handlers.onUndoClear;
      } else if (event.altKey && !mod && !event.shiftKey) {
        if (key === 'arrowdown') action = handlers.onNextDiff;
        if (key === 'arrowup') action = handlers.onPrevDiff;
      }
      if (!action) return;
      // Capture before Monaco handles Alt+Arrow as a line edit.
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [handlers]);
}
