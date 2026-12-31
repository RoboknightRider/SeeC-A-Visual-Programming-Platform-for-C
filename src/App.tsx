import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { BuildOnCanvas } from './components/chat/ChatMessage';
import { FlowCanvas, type FlowCanvasActions } from './components/FlowCanvas';
import { CodePreview } from './components/GeneratedCodePanel';
import { Sidebar } from './components/NodePalette';
import { LooseNodesDialog, type LooseNodesQuestion } from './components/LooseNodesDialog';
import type { Theme } from './components/SettingsDialog';
import { TerminalPanel } from './components/TerminalPanel';
import { TopBar } from './components/TopBar';
import { TutorialProvider, useTutorial, useTutorialActions } from './components/tutorial/TutorialContext';
import { TutorialOverlay } from './components/tutorial/TutorialOverlay';
import { WelcomeModal } from './components/tutorial/WelcomeModal';
import { usePanelWidth } from './hooks/usePanelWidth';
import { useProgramRunner } from './hooks/useProgramRunner';
import { useStableCallback } from './hooks/useStableCallback';
import { lastRunLog, useTerminal } from './hooks/useTerminal';
import { isRunnable } from './services/codeGenerator';
import { downloadText } from './lib/download';
import { readText, writeText } from './lib/storage';
import { CODE_SIZES, TEXT_SCALES, useSetting } from './services/settings';

// Not on the first screen: fetched right after it, so it shows sooner.
const Chatbox = lazy(() => import('./components/Chatbox').then(m => ({ default: m.Chatbox })));
const SettingsDialog = lazy(() => import('./components/SettingsDialog').then(m => ({ default: m.SettingsDialog })));
const LevelSelector = lazy(() => import('./components/tutorial/LevelSelector').then(m => ({ default: m.LevelSelector })));
const UiTour = lazy(() => import('./components/tutorial/UiTour').then(m => ({ default: m.UiTour })));

const THEME_KEY = 'seec-theme';

function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (readText(THEME_KEY) === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeText(THEME_KEY, theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

const onPaletteDragStart = (event: React.DragEvent, nodeType: string) => {
  event.dataTransfer.setData('application/reactflow', nodeType);
  event.dataTransfer.effectAllowed = 'move';
};

/** The compiler's complaint about the code, or null when it compiles. */
async function compileProblem(code: string): Promise<string | null> {
  try {
    const response = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const data = await response.json();
    if (!response.ok) return `Compile endpoint error: ${data.error || 'Unknown error'}`;
    return data.ok ? null : `Compilation failed:\n${data.output || 'No output'}`;
  } catch (error) {
    return `Network or compile error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Ready to send in the Chat during Level 0. */
const TOUR_QUESTION = 'What does printf do?';

function Workspace({ flowActionsRef }: { flowActionsRef: React.RefObject<FlowCanvasActions | null> }) {
  const tutorial = useTutorialActions();
  const { tourOpen } = useTutorial();
  const [theme, setTheme] = useTheme();
  const codeSize = useSetting('codeSize');
  const paletteSize = useSetting('paletteSize');
  const [generatedCode, setGeneratedCode] = useState('');
  const [nodesCount, setNodesCount] = useState(0);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, startSidebarResize] = usePanelWidth({ initial: 256, min: 168, max: 420, handle: 'right' });
  const [codePanelOpen, setCodePanelOpen] = useState(true);
  const [codePanelWidth, startCodePanelResize] = usePanelWidth({ initial: 384, min: 240, max: 600, handle: 'left' });
  const [showChat, setShowChat] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const openSettings = useCallback(() => setShowSettings(true), []);
  const closeSettings = useCallback(() => setShowSettings(false), []);
  /** A failed run the Chat should explain; '' = none. */
  const [errorToExplain, setErrorToExplain] = useState('');

  const terminal = useTerminal();
  const runner = useProgramRunner({ code: generatedCode, terminal, onRunFinished: tutorial.reportRunResult });
  const programRunning = runner.state !== 'idle';
  const { debugLine, debugFrame } = runner;
  const debug = useMemo(
    () => (debugLine === null ? null : { code: generatedCode, line: debugLine, frame: debugFrame }),
    [generatedCode, debugLine, debugFrame],
  );

  // The tutorial's Run & check shows its stages and output in this terminal, and uses this Run
  // when the tutor server is offline.
  useEffect(() => {
    tutorial.registerTerminal({ open: () => { terminal.setOpen(true); terminal.clearError(); }, log: terminal.log, run: runner.runWithInput });
    return () => tutorial.registerTerminal(null);
  }, [tutorial, terminal.setOpen, terminal.clearError, terminal.log, runner.runWithInput]);

  /** Level 0 points at every part of the screen, so none may be closed or covered. */
  const showWholeScreen = useCallback(() => {
    setSidebarOpen(true);
    setCodePanelOpen(true);
    terminal.setOpen(true);
    setShowChat(false);
    setShowSettings(false);
  }, [terminal.setOpen]);
  /** Level 0's question was sent in the Chat. */
  const [tourAsked, setTourAsked] = useState(false);
  const tidyForTour = useStableCallback(() => {
    setShowSettings(false);
    setShowChat(false);
    tutorial.closeLevelSelector();
    setTourAsked(false);
  });
  const stopProgram = useStableCallback(() => { if (programRunning) runner.stop(); });

  // ----- Chat -----
  const explainError = useStableCallback(() => {
    setErrorToExplain(lastRunLog(terminal.lines));
    setShowChat(true);
  });
  const markAsked = useCallback(() => setTourAsked(true), []);
  const clearErrorToExplain = useCallback(() => setErrorToExplain(''), []);
  const clearTerminal = useCallback(() => {
    terminal.clear();
    setErrorToExplain('');
  }, [terminal.clear]);
  /** What the Chat's AI sees: the canvas, the code, and the last run if it failed. */
  const getChatContext = useStableCallback(() => ({
    code: generatedCode,
    canvas: tutorial.describeCanvas(),
    compilerErrors: terminal.hasError ? lastRunLog(terminal.lines) : '',
  }));

  // ----- Canvas -----
  const registerFlowActions = useCallback((actions: FlowCanvasActions | null) => {
    flowActionsRef.current = actions;
  }, [flowActionsRef]);
  const addNode = useCallback((type: string) => flowActionsRef.current?.addNode(type), [flowActionsRef]);
  const buildOnCanvas = useCallback<BuildOnCanvas>(
    (nodes, edges) => Boolean(flowActionsRef.current?.replaceFlow(nodes, edges)),
    [flowActionsRef],
  );
  const reloadCodeToNodes = useStableCallback(() => {
    if (generatedCode.trim()) flowActionsRef.current?.importCode(generatedCode);
  });

  // ----- Run and Debug Mode: first a word about nodes that would be left out -----
  const [looseQuestion, setLooseQuestion] = useState<LooseNodesQuestion | null>(null);
  const closeLooseQuestion = useCallback(() => setLooseQuestion(null), []);
  const askThenStart = (start: () => void) => {
    // Without a Main nothing can run: the terminal says so. Level 0 has the screen to itself.
    const loose = isRunnable(generatedCode) && !tourOpen ? flowActionsRef.current?.looseNodes() ?? [] : [];
    if (loose.length) setLooseQuestion({ names: loose.map(node => String(node.data.label ?? node.data.type)), start });
    else start();
  };
  const runProgram = useStableCallback(() => askThenStart(runner.run));
  const debugProgram = useStableCallback(() => askThenStart(runner.debug));
  const showLooseNodes = useStableCallback(() => {
    flowActionsRef.current?.markLooseNodes();
    tutorial.showNodes((flowActionsRef.current?.looseNodes() ?? []).map(node => node.id));
  });

  // ----- Files -----
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadProject = useCallback(() => fileInputRef.current?.click(), []);
  const saveProject = useCallback(() => {
    const json = flowActionsRef.current?.exportProject();
    if (json) downloadText(json, 'application/json', 'project.seec');
  }, [flowActionsRef]);
  const openProjectFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // so the same file can be picked again
    if (!file) return;
    const text = await file.text();
    if (programRunning) alert('Stop the running program first, then load the file.');
    else if (/\.c$/i.test(file.name)) flowActionsRef.current?.importCode(text);
    else flowActionsRef.current?.importProject(text);
  };
  const exportC = useStableCallback(async () => {
    const code = generatedCode;
    terminal.logTimed('Status', 'Validating compilation before download...');
    const problem = await compileProblem(code);
    if (problem) {
      terminal.logTimed('Error', problem);
      terminal.setOpen(true);
      return;
    }
    downloadText(code, 'text/plain', 'program.c');
    terminal.logTimed('Status', 'Compilation OK — source downloaded.');
  });

  return (
    <div
      data-theme={theme}
      style={{
        '--code-size': `${CODE_SIZES[codeSize]}px`,
        '--palette-scale': TEXT_SCALES[paletteSize],
      } as React.CSSProperties}
      className="flex flex-col h-screen w-screen bg-zinc-950 overflow-hidden"
    >
      <input
        type="file"
        ref={fileInputRef}
        onChange={openProjectFile}
        accept=".seec,.c,application/json"
        className="hidden"
      />
      <TopBar
        runState={runner.state}
        debugLine={runner.debugLine}
        onRun={runProgram}
        onDebug={debugProgram}
        onStop={runner.stop}
        onStep={runner.step}
        onExportC={exportC}
        onSaveProject={saveProject}
        onLoadProject={loadProject}
        showChat={showChat}
        setShowChat={setShowChat}
        onOpenSettings={openSettings}
        onOpenTutorials={tutorial.openLevelSelector}
      />

      <Suspense fallback={null}>
        <SettingsDialog
          open={showSettings}
          theme={theme}
          onClose={closeSettings}
          onThemeChange={setTheme}
        />
      </Suspense>

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          sidebarWidth={sidebarWidth}
          onResizeStart={startSidebarResize}
          addNode={addNode}
          onDragStart={onPaletteDragStart}
        />

        <div className="flex-1 min-w-0 flex flex-col relative">
          <div className="flex-1 relative" data-tour="canvas">
            <FlowCanvas
              onCodeChange={setGeneratedCode}
              onNodesCountChange={setNodesCount}
              editingDisabled={programRunning}
              debug={debug}
              registerActions={registerFlowActions}
            />
            <TutorialOverlay code={generatedCode} />
          </div>

          <TerminalPanel
            open={terminal.open}
            setOpen={terminal.setOpen}
            lines={terminal.lines}
            onClear={clearTerminal}
            hasError={terminal.hasError}
            onExplainError={explainError}
            onSubmitInput={runner.submitInput}
            waitingForInput={runner.waitingForInput}
            programRunning={programRunning}
            inputEnabled={runner.acceptsInput}
          />
        </div>

        <CodePreview
          codePanelOpen={codePanelOpen}
          setCodePanelOpen={setCodePanelOpen}
          codePanelWidth={codePanelWidth}
          onResizeStart={startCodePanelResize}
          generatedCode={generatedCode}
          onCodeChange={setGeneratedCode}
          reloadCodeToNodes={reloadCodeToNodes}
          editingDisabled={programRunning}
          nodesCount={nodesCount}
          debugLine={runner.debugLine}
        />
      </div>

      <Suspense fallback={null}>
        <Chatbox
          showChat={showChat}
          setShowChat={setShowChat}
          initialError={errorToExplain}
          getContext={getChatContext}
          clearInitialError={clearErrorToExplain}
          buildOnCanvas={buildOnCanvas}
          starter={tourOpen ? TOUR_QUESTION : ''}
          onAsked={markAsked}
        />
      </Suspense>

      <LooseNodesDialog question={looseQuestion} onClose={closeLooseQuestion} onCheck={showLooseNodes} />

      <Suspense fallback={null}><LevelSelector /></Suspense>
      <Suspense fallback={null}><UiTour onOpen={showWholeScreen} onTidy={tidyForTour} onStopProgram={stopProgram} asked={tourAsked} /></Suspense>
      <WelcomeModal />
    </div>
  );
}

export default function App() {
  const flowActionsRef = useRef<FlowCanvasActions | null>(null);
  const getFlowActions = useCallback(() => flowActionsRef.current, []);
  return (
    <ReactFlowProvider>
      <TutorialProvider getFlowActions={getFlowActions}>
        <Workspace flowActionsRef={flowActionsRef} />
      </TutorialProvider>
    </ReactFlowProvider>
  );
}
