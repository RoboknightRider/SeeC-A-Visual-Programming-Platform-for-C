import { useEffect } from 'react';
import { useStableCallback } from '../../hooks/useStableCallback';

const isEditable = (element: HTMLElement | null) => Boolean(element && (element.isContentEditable
  || element.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')));

/** Focus falls back to <body> after clicking empty canvas, so treat that as the canvas too. */
const isCanvas = (element: HTMLElement | null) =>
  !element || element === document.body || Boolean(element.closest?.('.seec-flow-canvas'));

const hasTextSelection = () => Boolean(window.getSelection()?.toString().trim());

interface Shortcuts {
  disabled: boolean;
  undo: () => void;
  redo: () => void;
  copy: () => void;
  paste: () => void;
  selectAll: () => void;
}

/**
 * Ctrl/Cmd shortcuts belong to the canvas only when the keystroke is aimed at it. In a text field,
 * or with text selected anywhere (tutorial card, code panel, chat), the browser's own copy/paste
 * must work; otherwise copying instructions would put node JSON on the clipboard.
 */
export function useCanvasShortcuts({ disabled, undo, redo, copy, paste, selectAll }: Shortcuts) {
  const handleKeyDown = useStableCallback((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (disabled || !(event.ctrlKey || event.metaKey) || isEditable(target) || !isCanvas(target)) return;
    switch (event.key.toLowerCase()) {
      case 'z':
        event.preventDefault();
        return event.shiftKey ? redo() : undo();
      case 'y':
        event.preventDefault();
        return redo();
      case 'c':
        return hasTextSelection() ? undefined : copy(); // copying text, not nodes
      case 'v':
        event.preventDefault();
        return paste();
      case 'a':
        event.preventDefault(); // not the text of the whole page
        return selectAll();
    }
  });

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
}
