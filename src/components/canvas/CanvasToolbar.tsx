import { Fragment, memo } from 'react';
import { Clipboard, Copy, Layout, Redo2, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

interface Tool {
  title: string;
  Icon: LucideIcon;
  onClick: () => void;
  /** Usable while a program is running too. */
  always?: boolean;
  danger?: boolean;
}

interface CanvasToolbarProps {
  disabled: boolean;
  onLayout: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDelete: () => void;
  onClear: () => void;
}

export const CanvasToolbar = memo(({ disabled, onLayout, onUndo, onRedo, onCopy, onPaste, onDelete, onClear }: CanvasToolbarProps) => {
  const groups: Tool[][] = [
    [{ title: 'Auto Layout', Icon: Layout, onClick: onLayout }],
    [{ title: 'Undo (Ctrl+Z)', Icon: Undo2, onClick: onUndo }, { title: 'Redo (Ctrl+Y)', Icon: Redo2, onClick: onRedo }],
    [
      { title: 'Copy Selected (Ctrl+C)', Icon: Copy, onClick: onCopy, always: true },
      { title: 'Paste Nodes (Ctrl+V)', Icon: Clipboard, onClick: onPaste },
    ],
    [{ title: 'Delete Selected', Icon: X, onClick: onDelete, danger: true }],
    [{ title: 'Clear Canvas', Icon: Trash2, onClick: onClear, danger: true }],
  ];
  return (
    <div data-tour="canvas-tools" className="bg-zinc-900/80 backdrop-blur-md border border-zinc-800 p-2 rounded-lg flex gap-2">
      {groups.map((tools, i) => (
        <Fragment key={i}>
          {i > 0 && <div className="w-px h-4 bg-zinc-800 my-auto mx-1" />}
          {tools.map(({ title, Icon, onClick, always, danger }) => (
            <button
              key={title}
              onClick={onClick}
              disabled={disabled && !always}
              className={cn(
                'p-2 hover:bg-zinc-800 rounded text-zinc-400 transition-colors',
                danger ? 'hover:text-red-400' : 'hover:text-emerald-400'
              )}
              title={title}
            >
              <Icon size={18} />
            </button>
          ))}
        </Fragment>
      ))}
    </div>
  );
});
