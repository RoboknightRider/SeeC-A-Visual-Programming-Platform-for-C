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
} from '@xyflow/react';
import { EyeOff, Map as MapIcon } from 'lucide-react';
import { useStableCallback } from '../hooks/useStableCallback';
import { generateCCode, nodeAtLine } from '../services/codeGenerator';
import { parseCodeToNodes } from '../services/codeParser';
import { GRID_SIZE, handleSides, layoutCodeLike, snapToGrid } from '../services/flowLayout';
import { useSetting } from '../services/settings';
import type { DebugFrame } from '../shared/protocol';
import { CanvasToolbar } from './canvas/CanvasToolbar';
import { canConnect, duplicateFlow, newId, projectJson, readFlow, selectionOf, type FlowSnapshot } from './canvas/flowData';
import { useCanvasShortcuts } from './canvas/useCanvasShortcuts';
import { useCanvasView } from './canvas/useCanvasView';
import { useFlowHistory } from './canvas/useFlowHistory';
import { DebugVariables } from './canvas/DebugVariables';
import { NodeMark } from './canvas/NodeMark';
import { BaseNode, NODE_REGISTRY } from './Nodes';
import { useTutorialCanvasBridge } from './tutorial/TutorialContext';
import { programNodeIds } from './tutorial/validation/canvasModel';
import type { FlowLoadOptions, TutorialFlowActions } from './tutorial/types';

export type FlowCanvasActions = TutorialFlowActions & {
  addNode: (type: string) => void;
  exportProject: () => string;
  importProject: (json: string) => void;
  importCode: (code: string) => void;
  /** The nodes that aren't part of the program: nothing leads to them from Main or another root. */
  looseNodes: () => Node[];
  /** Marks them "Not connected" until they all are connected or gone. */
  markLooseNodes: () => void;
};

interface FlowCanvasProps {
  onCodeChange: (code: string) => void;
  onNodesCountChange: (count: number) => void;
  editingDisabled: boolean;
  /** Where the debugger is, else null. */
  debug: { code: string; line: number; frame: DebugFrame | null } | null;
  registerActions: (actions: FlowCanvasActions | null) => void;
}

const NODE_TYPES = Object.fromEntries(Object.keys(NODE_REGISTRY).map(type => [type, BaseNode]));
/** The first node a learner adds shouldn't be blown up to fill the canvas. */
const FIRST_FIT = { maxZoom: 1 };
const EDGE_STYLE = { strokeWidth: 2, stroke: '#52525b' };
/** `offset`: how far a wire runs straight out of a port. Under half the layout's gap, or it would double back between neighbours. */
const EDGE_OPTIONS = { type: 'smoothstep', style: EDGE_STYLE, pathOptions: { offset: 10 } };
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const NOT_C_CODE = "SeeC couldn't read this as C code, so nothing was changed.";
const DELETE_KEYS = ['Backspace', 'Delete'];
/** Marks nodes on the clipboard, so other copied text is never pasted as nodes. */
const CLIPBOARD_PREFIX = 'seec-flow:';

const allowDrop = (event: React.DragEvent) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
};

const looseIn = (flow: FlowSnapshot) => {
  const inProgram = programNodeIds(flow);
  return flow.nodes.filter(node => !inProgram.has(node.id));
};

export const FlowCanvas = React.memo(({ onCodeChange, onNodesCountChange, editingDisabled, debug, registerActions }: FlowCanvasProps) => {
  const { screenToFlowPosition, deleteElements, getNodes, getEdges, setViewport } = useReactFlow();
  const view = useCanvasView();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodeLayout = useSetting('nodeLayout');
  /** Only after the learner asked for it (Run, then Check): a node just added isn't a mistake yet. */
  const [looseMarked, setLooseMarked] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(true);
  // Lets the tutorial validate steps; null when no TutorialProvider is mounted.
  const tutorialBridge = useTutorialCanvasBridge();

  const isDraggingRef = useRef(false);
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

  const showFlow = useCallback((flow: FlowSnapshot) => {
    const sides = (node: Node) => `${node.sourcePosition} ${node.targetPosition}`;
    const before = new Map(getNodes().map(node => [node.id, sides(node)]));
    // Without its size React Flow measures a node again: its handles are on other sides now, also
    // those of nodes outside the view.
    setNodes(flow.nodes.map(node => ((before.get(node.id) ?? sides(node)) === sides(node) ? node : { ...node, measured: undefined })));
    setEdges([...flow.edges]);
  }, [getNodes, setEdges, setNodes]);

  const applyFlow = useCallback((flow: FlowSnapshot) => {
    showFlow(flow);
    publish(flow);
  }, [publish, showFlow]);

  const { record: recordHistory, undo, redo } = useFlowHistory({ nodes, edges }, getFlow, applyFlow);

  // Once: StrictMode runs effects twice, and by then a restored level may be on its way to the
  // canvas, so getFlow() would still report the empty one.
  useEffect(() => { if (!publishedRef.current) publish(); }, [publish]);

  // ----- Changes made on the canvas (typing in a node's field is one too) -----
  const handleNodesChange = useStableCallback((changes: NodeChange[]) => {
    if (editingDisabled) return;
    // 'dimensions' is React Flow measuring a node, not an edit: recording it added empty Undo steps
    // and threw away Redo.
    const isEdit = changes.some(change => !['select', 'position', 'dimensions'].includes(change.type));
    // A drag was recorded when it began; otherwise a node moves with the arrow keys.
    const isMove = changes.some(change => change.type === 'position' && change.position);
    if ((isEdit || isMove) && !isDraggingRef.current) recordHistory();
    tutorialBridge?.onNodesChange(changes);
    onNodesChange(changes);
    if (isEdit) publishSoon();
  });

  const handleEdgesChange = useStableCallback((changes: EdgeChange[]) => {
    if (editingDisabled) return;
    const isEdit = changes.some(change => change.type !== 'select');
    if (isEdit) recordHistory();
    tutorialBridge?.onEdgesChange(changes);
    onEdgesChange(changes);
    if (isEdit) publishSoon();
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

  /** Where a clicked node goes: the middle of the canvas, moved on past any node already there. */
  const freeSpot = () => {
    const size = { width: 260, height: 100 }; // about a node's size
    const gap = 40;
    const canvas = document.querySelector('[data-tour="canvas"]')?.getBoundingClientRect();
    const middle = screenToFlowPosition(canvas
      ? { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const spot = { x: middle.x - size.width / 2, y: middle.y - size.height / 2 };
    const boxes = getNodes().map(({ position: { x, y }, measured }) => ({
      left: x, top: y, right: x + (measured?.width ?? size.width), bottom: y + (measured?.height ?? size.height),
    }));
    for (;;) {
      const hit = boxes.find(box => spot.x < box.right && spot.x + size.width > box.left && spot.y < box.bottom && spot.y + size.height > box.top);
      if (!hit) return spot;
      if (nodeLayout === 'horizontal') spot.x = hit.right + gap;
      else spot.y = hit.bottom + gap;
    }
  };

  /** `at`: where on the screen; a free spot when left out. */
  const addNode = useStableCallback((type: string, at?: { x: number; y: number }) => {
    const item = NODE_REGISTRY[type];
    if (editingDisabled || !item) return;
    recordHistory();
    const position = at ? screenToFlowPosition(at) : freeSpot();
    const nextNodes = getNodes().concat({
      id: newId(),
      type,
      position: { x: snapToGrid(position.x), y: snapToGrid(position.y) },
      ...handleSides(nodeLayout),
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

  // ----- Toolbar -----
  /** `undoable` false: part of a change that is already in the history. */
  const autoLayout = useStableCallback((options: FlowLoadOptions = {}, undoable = true) => {
    if (editingDisabled) return;
    if (undoable) recordHistory();
    const laidOut = layoutCodeLike(getNodes(), getEdges(), nodeLayout);
    showFlow(laidOut); // the program stays the same
    view.whenMeasured(laidOut.nodes.map(node => node.id), () => view.fit(options));
  });

  const handleLayout = useCallback(() => autoLayout(), [autoLayout]);

  // Choosing the other layout in Settings rearranges the canvas (once it's unlocked).
  const shownLayoutRef = useRef(nodeLayout);
  useEffect(() => {
    if (editingDisabled || shownLayoutRef.current === nodeLayout) return;
    shownLayoutRef.current = nodeLayout;
    if (getNodes().length) autoLayout();
  }, [nodeLayout, editingDisabled, autoLayout, getNodes]);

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
    if (editingDisabled) return;
    void deleteElements({ nodes: getNodes().filter(node => node.selected), edges: getEdges().filter(edge => edge.selected) });
  });

  const clearCanvas = useStableCallback(() => {
    if (editingDisabled) return;
    recordHistory();
    applyFlow({ nodes: [], edges: [] });
  });

  const selectAll = useStableCallback(() => {
    setNodes(current => current.map(node => (node.selected ? node : { ...node, selected: true })));
  });

  useCanvasShortcuts({ disabled: editingDisabled, undo, redo, copy: copySelection, paste: pasteSelection, selectAll });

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
    if (newNodes.length) {
      // Wait until React Flow has measured the new nodes: fitView skips unmeasured nodes (so they
      // could end up off-screen) and the layout needs their real sizes.
      view.whenMeasured(newNodes.map(node => node.id), () => {
        if (options.keepPositions) view.fit(options, 500);
        else autoLayout(options, false); // part of loading: one Undo takes both back
      });
    } else {
      void setViewport({ x: 0, y: 0, zoom: 1 });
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
      else alert(NOT_C_CODE);
    } catch (error) {
      console.error('Parsing failed:', error);
      alert(NOT_C_CODE);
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
    looseNodes: () => looseIn(getFlow()),
    markLooseNodes: () => setLooseMarked(true),
  }), [addNode, getFlow, importCode, importProject, loadCode, replaceFlow, view]);

  useEffect(() => {
    registerActions(actions);
    return () => registerActions(null);
  }, [actions, registerActions]);

  // ----- Marks on nodes -----
  // The same array as long as the same nodes are loose, so dragging a node redraws nothing here.
  const looseKey = useMemo(
    () => (looseMarked ? looseIn({ nodes, edges }).map(node => node.id).join('\n') : ''),
    [looseMarked, nodes, edges],
  );
  const looseIds = useMemo(() => (looseKey ? looseKey.split('\n') : []), [looseKey]);
  useEffect(() => { if (looseMarked && !looseKey) setLooseMarked(false); }, [looseMarked, looseKey]);

  const debugCode = debug?.code;
  const debugLine = debug?.line;
  // The canvas is locked while debugging, so its nodes can't change in between.
  const activeNodeId = useMemo(() => {
    if (debugCode === undefined || debugLine === undefined) return null;
    const flow = getFlow();
    return nodeAtLine(flow.nodes, flow.edges, debugCode, debugLine);
  }, [debugCode, debugLine, getFlow]);
  useEffect(() => { if (activeNodeId) view.reveal(activeNodeId); }, [activeNodeId, view]);

  const miniMapLabel = showMiniMap ? 'Hide minimap' : 'Show minimap';

  return (
    <div className="seec-flow-canvas relative h-full w-full">
      <NodeMark ids={looseIds} label="Not connected" color="rgb(249 115 22)" line="dashed" />
      <NodeMark ids={activeNodeId ? [activeNodeId] : []} label="Active" color="rgb(16 185 129)" line="solid" />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onSelectionDragStart={handleNodeDragStart}
        onSelectionDragStop={handleNodeDragStop}
        onConnect={handleConnect}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onDrop={handleDrop}
        onDragOver={allowDrop}
        isValidConnection={isValidConnection}
        nodeTypes={NODE_TYPES}
        defaultEdgeOptions={EDGE_OPTIONS}
        connectionLineType={ConnectionLineType.SmoothStep}
        connectionLineStyle={EDGE_STYLE}
        fitView
        fitViewOptions={FIRST_FIT}
        minZoom={0.2} // a long program still fits on the canvas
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

        <Panel position="top-right" className="flex flex-col items-end gap-2">
          <CanvasToolbar
            disabled={editingDisabled}
            onLayout={handleLayout}
            onUndo={undo}
            onRedo={redo}
            onCopy={copySelection}
            onPaste={pasteSelection}
            onDelete={deleteSelection}
            onClear={clearCanvas}
          />
          {/* On this side: the tutorial's guide card opens on the left. */}
          {debug?.frame && <DebugVariables frame={debug.frame} />}
        </Panel>
      </ReactFlow>
    </div>
  );
});
