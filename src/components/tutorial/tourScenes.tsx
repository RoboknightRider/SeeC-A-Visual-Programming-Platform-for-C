/** Level 0's little pictures: each shows what a part of the screen does, so the card needs few words. */
import React from 'react';
import {
  Braces, Bug, Check, Cloud, Coffee, Download, Droplets, FileCode, FolderOpen, Laptop, Layout, Leaf, Lock, MousePointer2, Play, Redo2,
  Sparkles, Star, Sun, Terminal, Trash2, Type, Undo2, Variable, Volume2, Copy, X, type LucideIcon,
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

const Cursor = ({ className }: { className?: string }) => (
  <MousePointer2 size={16} className={cn('absolute fill-zinc-100 text-zinc-900', className)} />
);

/** The palette on the left, the canvas on the right. */
const Palette = ({ children }: { children: React.ReactNode }) => (
  <div className="flex w-28 flex-col justify-center gap-2 border-r border-zinc-800 px-2">{children}</div>
);

/** One click on Main, and it is on the canvas. */
export const ClickScene = () => (
  <Stage className="flex">
    <Palette>
      <span className="relative" style={moving('seec-tour-press')}>
        <Chip Icon={Play} label="Main" className="border-emerald-500" />
        <Cursor className="-bottom-2 right-3" />
      </span>
      <Chip Icon={Terminal} label="Printf" />
    </Palette>
    <span className="flex flex-1 items-center justify-center" style={moving('seec-tour-answer')}><Chip Icon={Play} label="Main" /></span>
  </Stage>
);

/** Printf is carried to the canvas, where Main already is. */
export const DragScene = () => (
  <Stage className="flex">
    <Palette>
      <Chip Icon={Play} label="Main" />
      <Chip Icon={Terminal} label="Printf" />
    </Palette>
    <Chip Icon={Play} label="Main" className="absolute left-[163px] top-3" />
    <div className="absolute left-2 top-[59px] w-24" style={moving('seec-tour-carry')}>
      <Chip Icon={Terminal} label="Printf" className="border-emerald-500" />
      <Cursor className="-bottom-2.5 right-1" />
    </div>
  </Stage>
);

export const MoveScene = () => (
  <Stage>
    <Chip Icon={Play} label="Main" className="absolute left-5 top-4" />
    <div className="absolute left-24 top-6" style={moving('seec-tour-move')}>
      <Chip Icon={Terminal} label="Printf" className="border-emerald-500" />
      <Cursor className="-bottom-2.5 right-1" />
    </div>
  </Stage>
);

/** The wire is drawn, and the line of code appears. */
export const ConnectScene = () => (
  <Stage>
    <svg viewBox="0 0 298 112" className="absolute inset-0 h-full w-full">
      <path d="M92 34H200" pathLength={1} strokeDasharray={1} strokeWidth={3} className="fill-none stroke-emerald-400" style={moving('seec-tour-draw')} />
      <circle cx={92} cy={34} r={5} className="fill-emerald-400" />
      <circle cx={200} cy={34} r={5} className="fill-zinc-500" />
    </svg>
    <Chip Icon={Play} label="Main" className="absolute left-5 top-[34px] -translate-y-1/2" />
    <Chip Icon={Terminal} label="Printf" className="absolute right-3 top-[34px] -translate-y-1/2" />
    <CodeLine className="absolute inset-x-0 bottom-3 mx-auto w-fit bg-zinc-900 py-1" style={moving('seec-tour-answer')}>printf("Hello World");</CodeLine>
  </Stage>
);

export const ToolsScene = () => (
  <Legend columns={3} items={[[Layout, 'Tidy up'], [Undo2, 'Undo'], [Redo2, 'Redo'], [Copy, 'Copy, paste'], [X, 'Delete one'], [Trash2, 'Clear all']]} />
);

/** Which node wrote which lines. */
export const CodeScene = () => (
  <Stage className="flex items-center justify-between gap-2 px-3">
    <div className="flex flex-col gap-2">
      <Chip Icon={Play} label="Main" />
      <Chip Icon={Terminal} label="Printf" className="border-emerald-500" />
    </div>
    <span className="text-lg text-emerald-400" style={moving('seec-tour-pulse')}>→</span>
    <div className="rounded-lg bg-zinc-900 py-1">
      <CodeLine>{'int main() {'}</CodeLine>
      <CodeLine className="bg-emerald-500/20">{'  printf("Hello World");'}</CodeLine>
      <CodeLine>{'}'}</CodeLine>
    </div>
  </Stage>
);

export const RunScene = () => (
  <Stage className="flex items-center justify-center gap-3">
    <Braces size={26} className="text-emerald-400" />
    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600" style={moving('seec-tour-press')}>
      <Play size={18} className="fill-white text-white" />
    </span>
    <CodeLine className="bg-zinc-900 py-1 text-zinc-100" style={moving('seec-tour-type')}>Hello World</CodeLine>
  </Stage>
);

/** Printf's words come out in the terminal. */
export const TerminalScene = () => (
  <Stage className="flex items-center justify-center gap-3">
    <Chip Icon={Terminal} label="Printf" />
    <span className="text-lg text-emerald-400" style={moving('seec-tour-pulse')}>→</span>
    <CodeLine className="border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-100" style={moving('seec-tour-type')}>Hello World</CodeLine>
  </Stage>
);

const TEA = { Icon: Leaf, text: 'Put tea in the cup' };
const DRINK = { Icon: Coffee, text: 'Drink it' };
const WATER = { Icon: Droplets, text: 'Pour hot water' };
/** What the learner sees after each press. `at`: the line that was just done. */
const TEA_STEPS = [
  { lines: [TEA, DRINK, WATER], at: -1, says: 'A computer follows lines one by one, from the top.', button: 'Do line 1' },
  { lines: [TEA, DRINK, WATER], at: 0, says: 'Good. The tea is in the cup.', button: 'Do line 2' },
  { lines: [TEA, DRINK, WATER], at: 1, says: 'Oops, there is no water yet! The lines are in the wrong order. That mistake is a bug.', button: 'Fix the bug' },
  { lines: [TEA, WATER, DRINK], at: 2, says: 'Water first, then drink. Going line by line to find and fix a mistake is debugging. The Debug Mode button does this with your program.', button: null },
];
const OOPS = 2;

/** Debugging without any code: tea made one line at a time, until a line goes wrong. */
export const BugScene = ({ onDone }: { onDone: () => void }) => {
  const [step, setStep] = React.useState(0);
  const { lines, at, says, button } = TEA_STEPS[step];
  const next = () => {
    setStep(step + 1);
    if (step + 1 === TEA_STEPS.length - 1) onDone();
  };
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3">
      <p className="text-[12px] font-bold text-zinc-100">How to make tea</p>
      <ol className="mt-2 space-y-1">
        {lines.map(({ Icon, text }, i) => {
          const wrong = step === OOPS && i === at;
          return (
            <li
              key={text}
              className={cn(
                'flex items-center gap-2 rounded-md border px-2 py-1.5 text-[12px] text-zinc-200 transition-colors',
                wrong ? 'border-amber-500 bg-amber-500/20' : i <= at ? 'border-emerald-500 bg-emerald-500/20' : 'border-zinc-800 bg-zinc-900',
              )}
            >
              <span className="w-3 text-zinc-400">{i + 1}</span>
              <Icon size={14} className={wrong ? 'text-amber-400' : 'text-emerald-400'} />
              <span className="flex-1">{text}</span>
              {wrong ? <Bug size={15} className="text-amber-400" /> : i <= at && <Check size={14} className="text-emerald-400" />}
            </li>
          );
        })}
      </ol>
      <p role="status" className="mt-2 text-[12px] leading-snug text-zinc-300">{says}</p>
      {button && (
        <button type="button" onClick={next} className="mt-2 w-full rounded-lg border border-emerald-500 px-3 py-1.5 text-[12px] font-bold text-emerald-400 transition-colors hover:bg-emerald-500/20">
          {button}
        </button>
      )}
    </div>
  );
};

export const ChatScene = () => (
  <Stage className="flex flex-col justify-center gap-2 px-3">
    <span className="self-end rounded-xl rounded-br-sm bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white">What does printf do?</span>
    <span className="flex items-center gap-1.5 self-start rounded-xl rounded-bl-sm bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200" style={moving('seec-tour-answer')}>
      <Sparkles size={12} className="text-emerald-400" /> It shows words on the screen.
    </span>
  </Stage>
);

/** The two AIs the learner can switch between. */
export const AiScene = () => (
  <ul className="grid grid-cols-2 gap-2 text-center text-[11px] leading-snug text-zinc-300">
    <li className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
      <Laptop size={20} className="mx-auto text-emerald-400" /><b className="mt-1 block text-zinc-100">Offline AI</b>Lives on this computer. No internet needed.
    </li>
    <li className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
      <Cloud size={20} className="mx-auto text-emerald-400" /><b className="mt-1 block text-zinc-100">Online AI</b>A bigger AI on the internet.
    </li>
  </ul>
);

export const FilesScene = () => <Legend items={[[Download, 'Save'], [FolderOpen, 'Open again'], [FileCode, 'Get the C file']]} />;

/** Levels teach one node after another. */
export const PathScene = () => (
  <Stage className="flex items-center justify-center gap-2">
    <Chip Icon={Play} label="Main" />
    <span className="text-emerald-400" style={moving('seec-tour-pulse')}>→</span>
    <Chip Icon={Terminal} label="Printf" />
    <span className="text-emerald-400" style={moving('seec-tour-pulse', 0.6)}>→</span>
    <Chip Icon={Variable} label="Variable" />
  </Stage>
);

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
