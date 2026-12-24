import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  addEdge,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  useNodesState,
  useEdgesState,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  Panel,
  useReactFlow,
  ConnectionLineType,
  useNodesInitialized,
} from '@xyflow/react';
import { EyeOff, Map as MapIcon } from 'lucide-react';
import { useStableCallback } from '../hooks/useStableCallback';
import { generateCCode } from '../services/codeGenerator';
import { parseCodeToNodes } from '../services/codeParser';
import { GRID_SIZE, layoutCodeLike, snapToGrid } from '../services/flowLayout';
import { CanvasToolbar } from './canvas/CanvasToolbar';
import { canConnect, duplicateFlow, newId, projectJson, readFlow, selectionOf, type FlowSnapshot } from './canvas/flowData';
import { useCanvasShortcuts } from './canvas/useCanvasShortcuts';
import { useCanvasView } from './canvas/useCanvasView';
import { useFlowHistory } from './canvas/useFlowHistory';
import { BaseNode, NODE_REGISTRY } from './Nodes';
import { useTutorialCanvasBridge } from './tutorial/TutorialContext';
import type { FlowLoadOptions, TutorialFlowActions } from './tutorial/types';

export type FlowCanvasActions = TutorialFlowActions & {
  addNode: (type: string) => void;
  exportProject: () => string;
  importProject: (json: string) => void;
  importCode: (code: string) => void;
};

interface FlowCanvasProps {
  onCodeChange: (code: string) => void;
  onNodesCountChange: (count: number) => void;
  editingDisabled: boolean;
  registerActions: (actions: FlowCanvasActions | null) => void;
}

const NODE_TYPES = Object.fromEntries(Object.keys(NODE_REGISTRY).map(type => [type, BaseNode]));
const EDGE_STYLE = { strokeWidth: 2, stroke: '#52525b' };
const EDGE_OPTIONS = { type: 'smoothstep', style: EDGE_STYLE };
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const DELETE_KEYS = ['Backspace', 'Delete'];
/** Marks nodes on the clipboard, so other copied text is never pasted as nodes. */
const CLIPBOARD_PREFIX = 'seec-flow:';

const allowDrop = (event: React.DragEvent) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
};

export const FlowCanvas = React.memo(({ onCodeChange, onNodesCountChange, editingDisabled, registerActions }: FlowCanvasProps) => {
  const { screenToFlowPosition, deleteElements, getNodes, getEdges } = useReactFlow();
  const view = useCanvasView();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [showMiniMap, setShowMiniMap] = useState(true);
  const nodesInitialized = useNodesInitialized();
  // Lets the tutorial validate steps; null when no TutorialProvider is mounted.
  const tutorialBridge = useTutorialCanvasBridge();

  const isDraggingRef = useRef(false);
  const hasAutoLayoutedRef = useRef(false);
  const clipboardRef = useRef<string | null>(null);

  const getFlow = useCallback((): FlowSnapshot => ({ nodes: getNodes(), edges: getEdges() }), [getNodes, getEdges]);

  // ----- Telling the rest of the app -----
  const publishedRef = useRef('');
  /**
   * Generates the code and reports the flow. Without `changed`, only if fields or connections are
   * different from last time; with it, always (the code panel may hold edits of its own).
   */
  const publish = useStableCallback((changed?: FlowSnapshot) => {
    const flow = changed ?? getFlow();
    const signature = JSON.stringify([
      flow.nodes.map(node => [node.id, node.data]),
      flow.edges.map(edge => [edge.source, edge.target, edge.sourceHandle, edge.targetHandle]),
    ]);
    if (!changed && signature === publishedRef.current) return;
    publishedRef.current = signature;
    onCodeChange(generateCCode(flow.nodes, flow.edges));
    onNodesCountChange(flow.nodes.length);
    tutorialBridge?.onFlowChange(flow.nodes, flow.edges);
  });
  /** Once React Flow has finished the change that is under way. */
  const publishSoon = useCallback((flow?: FlowSnapshot) => { setTimeout(() => publish(flow), 0); }, [publish]);

  const applyFlow = useCallback((flow: FlowSnapshot) => {
    setNodes(flow.nodes);
    setEdges(flow.edges);
    publish(flow);
  }, [publish, setEdges, setNodes]);

  const { record: recordHistory, undo, redo } = useFlowHistory({ nodes, edges }, getFlow, applyFlow);

  // The nodes' own fields report through these events (NodeHelpers.tsx).
  useEffect(() => {
    // Once: StrictMode runs effects twice, and by then a restored level may be on its way to the
    // canvas, so getFlow() would still report the empty one.
    if (!publishedRef.current) publish();
    const handleDataChange = () => publish();
    window.addEventListener('seec-data-change', handleDataChange);
    window.addEventListener('seec-before-data-change', recordHistory);
    return () => {
      window.removeEventListener('seec-data-change', handleDataChange);
      window.removeEventListener('seec-before-data-change', recordHistory);
    };
  }, [recordHistory, publish]);

  // ----- Changes made on the canvas -----
  const handleNodesChange = useStableCallback((changes: NodeChange[]) => {
    if (editingDisabled) return;
    // 'dimensions' is React Flow measuring a node, not an edit: recording it added empty Undo steps
    // and threw away Redo.
    const isEdit = changes.some(change => !['select', 'position', 'dimensions'].includes(change.type));
    if (isEdit && !isDraggingRef.current) recordHistory();
    tutorialBridge?.onNodesChange(changes);
    onNodesChange(changes);
    if (changes.some(change => change.type === 'add' || change.type === 'remove')) publish();
  });

  const handleEdgesChange = useStableCallback((changes: EdgeChange[]) => {
    if (editingDisabled) return;
    if (changes.some(change => change.type !== 'select')) recordHistory();
    tutorialBridge?.onEdgesChange(changes);
    onEdgesChange(changes);
    if (changes.some(change => change.type === 'add' || change.type === 'remove')) publish();
  });

  const handleConnect = useStableCallback((connection: Connection) => {
    if (editingDisabled) return;
    tutorialBridge?.onConnect(connection);
    recordHistory();
    // A handle holds one connection: the new one replaces what was there.
    const others = getEdges().filter(edge =>
      !(edge.source === connection.source && edge.sourceHandle === connection.sourceHandle) &&
      !(edge.target === connection.target && edge.targetHandle === connection.targetHandle));
    const nextEdges = addEdge(connection, others);
    setEdges(nextEdges);
    publishSoon({ nodes: getNodes(), edges: nextEdges });
  });

  const handleEdgeDoubleClick = useStableCallback((_: React.MouseEvent, edge: Edge) => {
    if (editingDisabled) return;
    recordHistory();
    const nextEdges = getEdges().filter(other => other.id !== edge.id);
    setEdges(nextEdges);
    publishSoon({ nodes: getNodes(), edges: nextEdges });
  });

  const isValidConnection = useCallback((connection: Edge | Connection) => canConnect(connection, getFlow()), [getFlow]);

  /** `at`: where on the screen; the middle of the window when left out. */
  const addNode = useStableCallback((type: string, at?: { x: number; y: number }) => {
    const item = NODE_REGISTRY[type];
    if (editingDisabled || !item) return;
    recordHistory();
    const position = screenToFlowPosition(at ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const nextNodes = getNodes().concat({
      id: newId(),
      type,
      position: { x: snapToGrid(position.x), y: snapToGrid(position.y) },
      data: { label: item.label, type, ...item.defaultData },
    });
    setNodes(nextNodes);
    publishSoon({ nodes: nextNodes, edges: getEdges() });
  });

  const handleDrop = useStableCallback((event: React.DragEvent) => {
    event.preventDefault();
    const type = event.dataTransfer.getData('application/reactflow');
    if (type) addNode(type, { x: event.clientX, y: event.clientY });
  });

  const handleNodeDragStart = useCallback(() => {
    isDraggingRef.current = true;
    recordHistory();
  }, [recordHistory]);

  const handleNodeDragStop = useCallback(() => {
    isDraggingRef.current = false;
    publish();
  }, [publish]);

  const handleDeleted = useCallback(() => publishSoon(), [publishSoon]);

  // ----- Toolbar -----
  /** `undoable` false: part of a change that is already in the history. */
  const autoLayout = useStableCallback((options: FlowLoadOptions = {}, undoable = true) => {
    if (editingDisabled) return;
    if (undoable) recordHistory();
    const laidOut = layoutCodeLike(getNodes(), getEdges());
    applyFlow({ nodes: laidOut.nodes, edges: [...laidOut.edges] });
    setTimeout(() => view.fit(options), 50);
  });

  const copySelection = useStableCallback(async () => {
    const selection = selectionOf(getFlow());
    if (!selection.nodes.length) return;
    const json = JSON.stringify(selection);
    clipboardRef.current = json;
    try {
      await navigator.clipboard.writeText(CLIPBOARD_PREFIX + json);
    } catch { /* not allowed: pasting still works in this window */ }
  });

  const pasteSelection = useStableCallback(async () => {
    if (editingDisabled) return;
    let json = clipboardRef.current;
    try {
      const text = await navigator.clipboard.readText();
      if (text.startsWith(CLIPBOARD_PREFIX)) json = text.slice(CLIPBOARD_PREFIX.length);
    } catch { /* not allowed: use what was copied in this window */ }
    const copied = json ? readFlow(json) : null;
    if (!copied?.nodes.length) return;

    recordHistory();
    const pasted = duplicateFlow(copied);
    applyFlow({
      nodes: [...getNodes().map(node => ({ ...node, selected: false })), ...pasted.nodes],
      edges: getEdges().concat(pasted.edges),
    });
  });

  const deleteSelection = useStableCallback(() => {
    const selectedNodes = getNodes().filter(node => node.selected);
    const selectedEdges = getEdges().filter(edge => edge.selected);
    if (editingDisabled || (!selectedNodes.length && !selectedEdges.length)) return;
    recordHistory();
    void deleteElements({ nodes: selectedNodes, edges: selectedEdges });
    publishSoon();
  });

  const clearCanvas = useStableCallback(() => {
    if (editingDisabled) return;
    recordHistory();
    applyFlow({ nodes: [], edges: [] });
  });

  useCanvasShortcuts({ disabled: editingDisabled, undo, redo, copy: copySelection, paste: pasteSelection });

  // ----- Replacing the whole canvas -----
  /**
   * For tutorial levels, project files, and code turned into nodes. Layout runs once the nodes have
   * rendered and been measured; the returned snapshot is the content, not positions.
   */
  const replaceFlow = useStableCallback((newNodes: Node[], newEdges: Edge[], options: FlowLoadOptions = {}): FlowSnapshot | null => {
    if (editingDisabled) return null;
    const flow = { nodes: newNodes, edges: newEdges };
    recordHistory();
    applyFlow(flow);
    // We lay out below; without this the first-load auto layout would move the nodes again.
    hasAutoLayoutedRef.current = true;
    if (newNodes.length) {
      // Wait until React Flow has measured the new nodes: fitView skips unmeasured nodes (so they
      // could end up off-screen) and the layout needs their real sizes.
      view.whenMeasured(newNodes.map(node => node.id), () => {
        if (options.keepPositions) view.fit(options, 500);
        else autoLayout(options, false); // part of loading: one Undo takes both back
      });
    }
    return flow;
  });

  const loadCode = useStableCallback((code: string, options?: FlowLoadOptions) => {
    let flow: FlowSnapshot = { nodes: [], edges: [] };
    try {
      if (code.trim()) flow = parseCodeToNodes(code);
    } catch (error) {
      console.error('Failed to load tutorial starter code', error);
    }
    return replaceFlow(flow.nodes, flow.edges, options);
  });

  const importCode = useStableCallback((code: string) => {
    if (editingDisabled) return;
    try {
      const flow = parseCodeToNodes(code);
      if (flow.nodes.length) replaceFlow(flow.nodes, flow.edges);
      else alert('Could not parse the code. Please ensure it is valid C code.');
    } catch (error) {
      console.error('Parsing failed:', error);
      alert('Failed to parse code. Please check the console for details.');
    }
  });

  const importProject = useStableCallback((json: string) => {
    if (editingDisabled) return;
    const project = readFlow(json);
    if (!project) {
      // Any other JSON file must not empty the canvas.
      alert('This is not a valid SeeC project file, so nothing was changed.');
      return;
    }
    replaceFlow(project.nodes, project.edges, { keepPositions: true });
    if (project.leftOut) alert(`${project.leftOut} node(s) in this project no longer exist in SeeC and were left out. Check the connections around them.`);
  });

  const actions = useMemo<FlowCanvasActions>(() => ({
    addNode: type => addNode(type),
    getFlow,
    replaceFlow,
    loadCode,
    focusNodes: view.focusNodes,
    exportProject: () => projectJson(getFlow()),
    importProject,
    importCode,
  }), [addNode, getFlow, importCode, importProject, loadCode, replaceFlow, view]);

  useEffect(() => {
    registerActions(actions);
    return () => registerActions(null);
  }, [actions, registerActions]);

  useEffect(() => {
    if (!nodesInitialized || hasAutoLayoutedRef.current || !nodes.length) return;
    hasAutoLayoutedRef.current = true;
    autoLayout();
  }, [nodesInitialized, nodes.length, autoLayout]);

  const miniMapLabel = showMiniMap ? 'Hide minimap' : 'Show minimap';

  return (
    <div className="seec-flow-canvas relative h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onConnect={handleConnect}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onDrop={handleDrop}
        onDragOver={allowDrop}
        isValidConnection={isValidConnection}
        nodeTypes={NODE_TYPES}
        onNodesDelete={handleDeleted}
        onEdgesDelete={handleDeleted}
        defaultEdgeOptions={EDGE_OPTIONS}
        connectionLineType={ConnectionLineType.SmoothStep}
        connectionLineStyle={EDGE_STYLE}
        fitView
        snapToGrid={true}
        snapGrid={SNAP_GRID}
        onlyRenderVisibleElements={true}
        nodesDraggable={!editingDisabled}
        nodesConnectable={!editingDisabled}
        elementsSelectable={!editingDisabled}
        selectionOnDrag={false}
        panOnDrag={true}
        deleteKeyCode={editingDisabled ? null : DELETE_KEYS}
        className={editingDisabled ? 'bg-zinc-950 seec-execution-view' : 'bg-zinc-950'}
      >
        <Background color="#27272a" gap={GRID_SIZE} />
        <Controls>
          <ControlButton
            onClick={() => setShowMiniMap(visible => !visible)}
            title={miniMapLabel}
            aria-label={miniMapLabel}
            aria-pressed={showMiniMap}
          >
            {showMiniMap ? <MapIcon /> : <EyeOff />}
          </ControlButton>
        </Controls>
        {showMiniMap && <MiniMap />}

        <Panel position="top-right" className="flex gap-2">
          <CanvasToolbar
            disabled={editingDisabled}
            onLayout={() => autoLayout()}
            onUndo={undo}
            onRedo={redo}
            onCopy={copySelection}
            onPaste={pasteSelection}
            onDelete={deleteSelection}
            onClear={clearCanvas}
          />
        </Panel>
      </ReactFlow>
    </div>
  );
});
