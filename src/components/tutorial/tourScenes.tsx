/** Level 0's little pictures: each shows what a part of the screen does, so the card needs few words. */
import type React from 'react';
import {
  Braces, Check, CornerDownRight, CornerUpLeft, Download, FileCode, FolderOpen, Hash, Layout, Lock, MousePointer2, Play, Redo2,
  Send, Sparkles, Square, Star, StepForward, Sun, Terminal, Trash2, Type, Undo2, Variable, Volume2, Copy, X, type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';

/** `animation` is one of the seec-tour-* keyframes in index.css. */
const moving = (animation: string, delay = 0): React.CSSProperties =>
  ({ animation: `${animation} 4s ease-in-out ${delay}s infinite both` });

const Stage = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div aria-hidden="true" className={cn('seec-tour-scene relative h-28 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950', className)}>
    {children}
  </div>
);

const Chip = ({ Icon, label, className, style }: { Icon: LucideIcon; label: string; className?: string; style?: React.CSSProperties }) => (
  <span
    style={style}
    className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-[11px] font-medium text-zinc-200', className)}
  >
    <Icon size={12} className="shrink-0 text-emerald-400" /> {label}
  </span>
);

const CodeLine = ({ children, className, style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) => (
  <span className={cn('block whitespace-pre rounded px-1.5 font-mono text-[11px] leading-5 text-emerald-400', className)} style={style}>{children}</span>
);

/** What buttons do: an icon and a word or two each. */
const Legend = ({ items, columns = 3 }: { items: [LucideIcon, string][]; columns?: 2 | 3 | 4 }) => (
  <ul className={cn('grid gap-1.5', { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' }[columns])}>
    {items.map(([Icon, label]) => (
      <li key={label} className="flex flex-col items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-1 py-2.5 text-center text-[11px] font-medium leading-tight text-zinc-300">
        <Icon size={18} className="text-emerald-400" /> {label}
      </li>
    ))}
  </ul>
);

export const NodesScene = () => (
  <Stage className="flex">
    <div className="flex w-28 flex-col justify-center gap-1.5 border-r border-zinc-800 px-2">
      <Chip Icon={Hash} label="Include" />
      <Chip Icon={Variable} label="Variable" />
      <Chip Icon={Terminal} label="Printf" />
    </div>
    <div className="absolute left-2 top-1/2 -translate-y-1/2" style={moving('seec-tour-carry')}>
      <Chip Icon={Variable} label="Variable" className="border-emerald-500" />
      <MousePointer2 size={16} className="absolute -bottom-2.5 right-1 fill-zinc-100 text-zinc-900" />
    </div>
  </Stage>
);

export const CanvasScene = () => (
  <Stage>
    <svg viewBox="0 0 298 112" className="h-full w-full">
      <path d="M92 56H200" pathLength={1} strokeDasharray={1} strokeWidth={3} className="fill-none stroke-emerald-400" style={moving('seec-tour-draw')} />
      <circle cx={92} cy={56} r={5} className="fill-emerald-400" />
      <circle cx={200} cy={56} r={5} className="fill-zinc-500" />
    </svg>
    <Chip Icon={Play} label="Main" className="absolute left-5 top-1/2 -translate-y-1/2" />
    <Chip Icon={Terminal} label="Printf" className="absolute right-3 top-1/2 -translate-y-1/2" />
  </Stage>
);

export const ToolsScene = () => (
  <Legend columns={3} items={[[Layout, 'Tidy up'], [Undo2, 'Undo'], [Redo2, 'Redo'], [Copy, 'Copy, paste'], [X, 'Delete one'], [Trash2, 'Clear all']]} />
);

export const CodeScene = () => (
  <Stage className="flex items-center justify-center gap-3">
    <Chip Icon={Terminal} label={'Printf "Hi"'} />
    <span className="text-lg text-emerald-400" style={moving('seec-tour-pulse')}>→</span>
    <CodeLine className="bg-zinc-900 py-1" style={moving('seec-tour-type')}>printf("Hi");</CodeLine>
  </Stage>
);

export const RunScene = () => (
  <Stage className="flex items-center justify-center gap-3">
    <Braces size={26} className="text-emerald-400" />
    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600" style={moving('seec-tour-press')}>
      <Play size={18} className="fill-white text-white" />
    </span>
    <CodeLine className="bg-zinc-900 py-1 text-zinc-100" style={moving('seec-tour-type')}>&gt;_ Hello!</CodeLine>
  </Stage>
);

export const TerminalScene = () => (
  <Stage className="flex flex-col justify-between p-2">
    <div>
      <CodeLine>How old are you?</CodeLine>
      <CodeLine style={moving('seec-tour-answer')}>You are 21!</CodeLine>
    </div>
    <div className="flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1">
      <span className="flex-1 font-mono text-[11px] text-zinc-100"><span className="inline-block" style={moving('seec-tour-type')}>21</span></span>
      <Send size={13} className="text-emerald-400" />
    </div>
  </Stage>
);

export const DebugScene = () => (
  <Stage className="flex items-center justify-between px-3">
    <div className="relative">
      <span className="absolute inset-x-0 top-0 h-5 rounded border border-amber-500 bg-amber-500/20" style={moving('seec-tour-step')} />
      <CodeLine>int x = 1;</CodeLine>
      <CodeLine>x = x + 1;</CodeLine>
      <CodeLine>x = x * 5;</CodeLine> {/* Lit = runs next, as in the real debugger, so x still has its old value. */}
    </div>
    <div className="flex h-16 w-16 flex-col items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900">
      <span className="text-[11px] text-zinc-400">x</span>
      <span className="relative h-6 w-8 font-mono text-lg font-bold leading-6 text-zinc-100">
        {['?', 1, 2].map((value, i) => (
          <span key={value} className="absolute inset-0 text-center" style={moving(`seec-tour-value-${i + 1}`)}>{value}</span>
        ))}
      </span>
    </div>
  </Stage>
);

export const DebugButtonsScene = () => (
  <Legend columns={2} items={[[StepForward, 'Step Over: next line'], [CornerDownRight, 'Step Into: go inside a function'], [CornerUpLeft, 'Step Out: leave the function'], [Square, 'Stop']]} />
);

export const ChatScene = () => (
  <Stage className="flex flex-col justify-center gap-2 px-3">
    <span className="self-end rounded-xl rounded-br-sm bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white">Why is my answer 0?</span>
    <span className="flex items-center gap-1.5 self-start rounded-xl rounded-bl-sm bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200" style={moving('seec-tour-answer')}>
      <Sparkles size={12} className="text-emerald-400" /> 1 / 2 drops the decimals.
    </span>
  </Stage>
);

export const FilesScene = () => <Legend items={[[Download, 'Save'], [FolderOpen, 'Open again'], [FileCode, 'Get the C file']]} />;

export const LevelsScene = () => (
  <Stage className="flex items-center justify-center">
    {[Check, Check, Star, Lock].map((Icon, i) => (
      <span key={i} className="flex items-center">
        {i > 0 && <span className={cn('h-1 w-6', i < 3 ? 'bg-emerald-500' : 'bg-zinc-800')} />}
        <span
          className={cn('flex h-10 w-10 items-center justify-center rounded-full', i < 3 ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-400')}
          style={i === 2 ? moving('seec-tour-press') : undefined}
        >
          <Icon size={17} />
        </span>
      </span>
    ))}
  </Stage>
);

export const SettingsScene = () => (
  <Legend columns={3} items={[[Sun, 'Light or dark'], [Layout, 'Node layout'], [Type, 'Text size'], [Volume2, 'Sound'], [Sparkles, 'AI answers']]} />
);
