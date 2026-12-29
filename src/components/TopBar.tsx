import React from 'react';
import { Bug, Code, Copy, Cpu, Download, GraduationCap, MessageSquare, Play, Settings, SkipForward, Square } from 'lucide-react';
import type { RunState } from '../hooks/useProgramRunner';
import { cn } from '../lib/utils';
import type { StepMode } from '../shared/protocol';

const toolbarButtonClass = 'flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap';
const toolbarActionClass = 'flex items-center gap-2 px-4 py-1.5 rounded-lg font-bold text-xs transition-all whitespace-nowrap';

interface TopBarProps {
  runState: RunState;
  debugLine: number | null;
  onRun: () => void;
  onDebug: () => void;
  /** Stops the program or the debugger. */
  onStop: () => void;
  onStep: (mode: StepMode) => void;
  onExportC: () => void;
  onSaveProject: () => void;
  onLoadProject: () => void;
  showChat: boolean;
  setShowChat: (show: boolean) => void;
  onOpenSettings: () => void;
  onOpenTutorials: () => void;
}

export const TopBar = React.memo(({
  runState, debugLine, onRun, onDebug, onStop, onStep, onExportC, onSaveProject, onLoadProject,
  showChat, setShowChat, onOpenSettings, onOpenTutorials,
}: TopBarProps) => {
  // The debugger's buttons need the room: on a narrow window the file buttons show only their icon.
  const fileLabelClass = cn(runState === 'debugging' && 'hidden xl:inline');
  return (
  <header className="h-14 border-b border-zinc-800 bg-zinc-900/80 backdrop-blur-md px-4 sm:px-6 shrink-0 z-50 overflow-x-auto overflow-y-hidden">
    <div className="flex min-w-max items-center justify-between gap-3 h-full">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-3">
          <Cpu className="w-6 h-6 text-emerald-500" />
          <h1 className="text-xl font-bold tracking-tight text-white">SeeC</h1>
        </div>
        <div className="hidden h-6 w-px bg-zinc-800 sm:block" />
        <nav data-tour="files" className="flex items-center gap-1">
          <button type="button" onClick={onSaveProject} title="Save Project" aria-label="Save Project" className={cn(toolbarButtonClass, "hover:bg-zinc-800 text-zinc-400 hover:text-white")}>
            <Download size={14} />
            <span className={fileLabelClass}>Save Project</span>
          </button>
          <button type="button" onClick={onLoadProject} title="Load Project" aria-label="Load Project" className={cn(toolbarButtonClass, "hover:bg-zinc-800 text-zinc-400 hover:text-white")}>
            <Copy size={14} className="rotate-180" />
            <span className={fileLabelClass}>Load Project</span>
          </button>
          <div className="hidden h-4 w-px bg-zinc-800 mx-1 sm:block" />
          <button type="button" onClick={onExportC} title="Export C" aria-label="Export C" className={cn(toolbarButtonClass, "hover:bg-zinc-800 text-zinc-400 hover:text-white")}>
            <Code size={14} />
            <span className={fileLabelClass}>Export C</span>
          </button>
        </nav>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 ml-auto">
        <button
          type="button"
          data-tour="chat"
          onClick={() => setShowChat(!showChat)}
          className={cn(
            toolbarActionClass,
            showChat
              ? "bg-blue-600 text-white"
              : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700"
          )}
        >
          <MessageSquare size={14} />
          Chat
        </button>

        {runState === 'debugging' ? (
          <div data-tour="debug-buttons" className="flex items-center gap-2 bg-zinc-950 px-2 py-1 rounded-lg border border-amber-500/30 animate-fade-in whitespace-nowrap">
            <div className="flex items-center gap-1 text-[10px] uppercase font-mono text-amber-500 font-bold px-1.5 bg-amber-500/10 border border-amber-500/20 rounded mr-1">
              {debugLine === null ? 'Starting' : `Line ${debugLine}`}
            </div>

            <button
              type="button"
              onClick={() => onStep('INTO')}
              disabled={debugLine === null}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-700 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-all"
              title="Step Into Function Calls (-exec-step)"
            >
              <SkipForward size={12} fill="currentColor" className="rotate-90" />
              Step Into
            </button>

            <button
              type="button"
              onClick={() => onStep('OVER')}
              disabled={debugLine === null}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-all"
              title="Execute Next Line (-exec-next)"
            >
              <SkipForward size={12} fill="currentColor" />
              Step Over
            </button>

            <button
              type="button"
              onClick={() => onStep('OUT')}
              disabled={debugLine === null}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-800 hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-all"
              title="Run Until Current Function Returns (-exec-finish)"
            >
              <SkipForward size={12} fill="currentColor" className="-rotate-90" />
              Step Out
            </button>

            <button
              type="button"
              onClick={onStop}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-zinc-800 hover:bg-red-950 hover:text-red-400 text-zinc-400 border border-zinc-700 hover:border-red-950 text-xs font-bold transition-all"
              title="Terminate GDB Debugger Instance"
            >
              <Square size={12} fill="currentColor" />
              Stop
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              data-tour="debug"
              onClick={onDebug}
              disabled={runState === 'running'}
              className={cn(
                toolbarActionClass,
                runState === 'running'
                  ? "bg-zinc-800 text-zinc-500 cursor-not-allowed"
                  : "bg-amber-600 hover:bg-amber-500 text-white"
              )}
            >
              <Bug size={14} />
              Debug Mode
            </button>

            <button
              type="button"
              data-tutorial="run-button"
              onClick={runState === 'running' ? onStop : onRun}
              className={cn(
                toolbarActionClass,
                runState === 'running'
                  ? "bg-red-600 hover:bg-red-500 text-white"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white"
              )}
            >
              {runState === 'running' ? (
                <>
                  <Square size={14} fill="currentColor" />
                  Stop
                </>
              ) : (
                <>
                  <Play size={14} fill="currentColor" />
                  Run
                </>
              )}
            </button>
          </>
        )}

        <div className="hidden h-6 w-px bg-zinc-800 mx-1 sm:block" />
        <button type="button" onClick={onOpenTutorials} data-tutorial="levels-button" title="Tutorial levels" className={cn(toolbarButtonClass, "hover:bg-zinc-800 text-zinc-400 hover:text-white shrink-0")}>
          <GraduationCap size={14} />
          Levels
        </button>
        <button type="button" onClick={onOpenSettings} data-tour="settings" title="Settings" aria-label="Open settings" className="p-2 hover:bg-zinc-800 rounded-lg text-zinc-400 hover:text-white transition-all shrink-0">
          <Settings size={18} />
        </button>
      </div>
    </div>
  </header>
  );
});
