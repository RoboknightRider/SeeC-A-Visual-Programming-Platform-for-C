/** What a step asks for, and which nodes on the canvas it is about. */
import type { Node } from '@xyflow/react';
import { parseCodeToNodes } from '../../../services/codeParser';
import { draggedTypeOf, requiredConnections, type StepConnection, type TutorialLevel, type TutorialStep } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { NODE_REGISTRY } from '../../Nodes';
import { countLinks, countTypes, fieldValue, hasField, linksOf, nodeLabel, nodesOfType, programNodeIds, typeOf } from './canvasModel';

/** The level's starter program: its nodes, how many of each type, and its connections (parsed once per level). */
interface Starter { flow: FlowSnapshot; counts: Map<string, number>; links: StepConnection[] }
const starterCache = new WeakMap<TutorialLevel, Starter>();
export function starterOf(level: TutorialLevel): Starter {
  let starter = starterCache.get(level);
  if (!starter) {
    const flow = parseCodeToNodes(level.starterCode ?? '');
    starter = { flow, counts: countTypes(flow.nodes.map(typeOf)), links: linksOf(flow) };
    starterCache.set(level, starter);
  }
  return starter;
}

export function safeRegex(pattern: string | undefined): RegExp | null {
  if (pattern === undefined) return null;
  try { return new RegExp(pattern); } catch { return null; }
}

/** The canvas when a step began. `nodeIds` is missing in sessions saved by older versions. */
export interface Baseline { typeCounts: Map<string, number>; fieldValues: Map<string, string>; nodeIds?: Set<string> }

export function takeBaseline(flow: FlowSnapshot): Baseline {
  const fieldValues = new Map<string, string>();
  for (const node of flow.nodes) {
    for (const field of NODE_REGISTRY[typeOf(node) ?? '']?.fields ?? []) fieldValues.set(`${node.id}:${field.key}`, fieldValue(node, field.key));
  }
  return { typeCounts: countTypes(flow.nodes.map(typeOf)), fieldValues, nodeIds: new Set(flow.nodes.map(n => n.id)) };
}

/**
 * Nodes placed since the step began. By id, so deleting an older stray node of the same type
 * doesn't undo a drag (with counts, 2 Printfs minus the stray one = the count the step began with).
 */
export function addedNodes(flow: FlowSnapshot, baseline: Baseline): Node[] {
  if (baseline.nodeIds) return flow.nodes.filter(n => !baseline.nodeIds!.has(n.id));
  const seen = new Map<string, number>();
  return flow.nodes.filter(n => {
    const type = typeOf(n) ?? '';
    seen.set(type, (seen.get(type) ?? 0) + 1);
    return seen.get(type)! > (baseline.typeCounts.get(type) ?? 0);
  });
}

/** A field a configure step sets; `regex` null = any new value. */
export interface RequiredField { key: string; regex: RegExp | null }

/**
 * The fields a configure step requires, each with its pattern (null = any new value).
 * `expectedFields` lists several fields that must ALL match on the same node (e.g. Printf's
 * Format String and Arguments); otherwise it's the single `fieldKey` + `expectedValue`.
 */
export function requiredFields(step: TutorialStep): RequiredField[] {
  if (step.expectedFields && Object.keys(step.expectedFields).length) {
    return Object.entries(step.expectedFields).map(([key, pattern]) => ({ key, regex: safeRegex(pattern) }));
  }
  return step.fieldKey ? [{ key: step.fieldKey, regex: safeRegex(step.expectedValue) }] : [];
}

export const fieldsMatch = (node: Node, fields: RequiredField[]) =>
  fields.every(f => f.regex !== null && f.regex.test(fieldValue(node, f.key)));

/** Whether every field has a target value, so any node can be told right from wrong. */
export const hasTargets = (fields: RequiredField[]) => fields.length > 0 && fields.every(f => f.regex !== null);

/** Whether the step needs the learner to press Continue instead of being detected. */
export function isManualStep(step: TutorialStep): boolean {
  if (step.stepType === 'drag') return !draggedTypeOf(step);
  if (step.stepType === 'configure') return !hasTargets(requiredFields(step));
  if (step.stepType === 'connect') return !requiredConnections(step).length;
  return false;
}

/**
 * How many nodes this configure step's values must be on: 1, plus one for every earlier configure
 * step asking for the same values on the same node type. "Set the new Call Func's Name to greet
 * too" is the second such step, so two Call Funcs named greet are needed (the first one alone
 * doesn't pass it).
 */
export function configureCount(step: TutorialStep, level: TutorialLevel): number {
  const signature = (s: TutorialStep) => `${configureTypes(s, level).slice().sort().join(',')}|`
    + requiredFields(s).map(f => `${f.key}=${f.regex?.source ?? '*'}`).sort().join('&');
  const own = signature(step);
  const index = level.tutorialSteps.indexOf(step);
  return level.tutorialSteps.slice(0, index + 1).filter(s => s.stepType === 'configure' && signature(s) === own).length || 1;
}

/** Of the configure candidates, the newest node that doesn't have the values yet, when too few do. */
export function nodeStillToSet(step: TutorialStep, level: TutorialLevel, candidates: Node[]): Node | undefined {
  const fields = requiredFields(step);
  if (!hasTargets(fields)) return undefined;
  if (candidates.filter(n => fieldsMatch(n, fields)).length >= configureCount(step, level)) return undefined;
  return [...candidates].reverse().find(n => !fieldsMatch(n, fields));
}

/** Nodes that have every field a configure step is about, the level's own node type first. */
export function configureCandidates(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot, connectedOnly = true): Node[] {
  const keys = requiredFields(step).map(f => f.key);
  const inProgram = connectedOnly ? programNodeIds(flow) : null;
  const hasAll = (n: Node) => keys.length > 0 && keys.every(key => hasField(typeOf(n), key));
  // The step names its node: "Set the Case's Value" is about Case nodes only, never the Switch,
  // although both keep that value in `condition`.
  if (step.nodeType) {
    const pool = keys.length ? flow.nodes.filter(n => typeOf(n) === step.nodeType && hasAll(n)) : [];
    return inProgram ? pool.filter(n => inProgram.has(n.id)) : pool;
  }
  // Older data without nodeType: pick the node type first (the level's own type whenever one is on the canvas), THEN require it
  // to be connected. Filtering by connection first would let a floating Printf fall through to
  // another connected node that happens to have a `value` field, like Include.
  // When the level's own node has these fields, the step is about THAT node and nothing else: with
  // none on the canvas there is no candidate (no Return or Include just because it has a `value`).
  // Only steps about another node (Printf's fields in the Variable or For level) look at other types.
  const pool = keys.length && keys.every(key => hasField(level.seecNodeType, key))
    ? flow.nodes.filter(n => typeOf(n) === level.seecNodeType)
    : flow.nodes.filter(hasAll);
  return inProgram ? pool.filter(n => inProgram.has(n.id)) : pool; // a floating node isn't in the program
}

/** Node types a configure step can be about (for the "add one first" message). */
export function configureTypes(step: TutorialStep, level: TutorialLevel): string[] {
  const keys = requiredFields(step).map(f => f.key);
  if (!keys.length) return [];
  if (step.nodeType) return [step.nodeType];
  if (keys.every(key => hasField(level.seecNodeType, key))) return [level.seecNodeType];
  const types = Object.keys(NODE_REGISTRY).filter(type => keys.every(key => hasField(type, key)));
  // Several node types share these fields (Printf and Scanf both have Format String + Arguments):
  // name only the one the instruction talks about, when it names one.
  const named = types.filter(type => new RegExp(`\\b${nodeLabel(type).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(step.instructionText));
  return named.length ? named : types;
}

// ---------------------------------------------------------------------------
// Connect steps
// ---------------------------------------------------------------------------
/** The required connections that aren't on the canvas yet. A link between two floating nodes doesn't count. */
export function missingConnections(needed: StepConnection[], flow: FlowSnapshot): StepConnection[] {
  const made = linksOf(flow).filter(l => l.inProgram);
  return needed.filter(c => !countLinks(made, c));
}

/**
 * The connections of a connect step that aren't made yet, counting repeats: when the starter code
 * or an earlier step already has one Else If's Body → Printf, a second such step needs a second
 * link, not the old one. Needed = links of that kind in the starter + steps up to this one.
 */
export function unmetConnections(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): StepConnection[] {
  const index = level.tutorialSteps.indexOf(step);
  const upTo = index < 0 ? [step] : level.tutorialSteps.slice(0, index + 1);
  const added = [...starterOf(level).links, ...upTo.flatMap(requiredConnections)];
  const replaced = upTo.map(replacedLink).filter(link => link !== null);
  const made = linksOf(flow).filter(l => l.inProgram);
  return requiredConnections(step).filter(c =>
    countLinks(made, c) < Math.max(1, countLinks(added, c) - countLinks(replaced, c)));
}

/**
 * The link an insertion step breaks open: connecting P → X and X → Q puts X between P and Q, so the
 * P → Q link is gone (Array Access → Array Access → Printf replaces the first one's link to Printf).
 */
export function replacedLink(step: TutorialStep): StepConnection | null {
  const links = requiredConnections(step);
  if (links.length !== 2 || links[0].toNodeType !== links[1].fromNodeType) return null;
  return { fromNodeType: links[0].fromNodeType, fromHandle: links[0].fromHandle, toNodeType: links[1].toNodeType, toHandle: links[1].toHandle };
}

// ---------------------------------------------------------------------------
// The spotlight's target
// ---------------------------------------------------------------------------
/** The node a {{nodeId}} selector should point at. */
export function pickTargetNode(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): Node | undefined {
  const newest = (type: string) => nodesOfType(flow, type).at(-1);
  if (step.connection) {
    return step.targetSelector.includes('data-handleid="prev"') ? newest(step.connection.toNodeType) : newest(step.connection.fromNodeType);
  }
  if (requiredFields(step).length) {
    // Highlight the connected node the step is about; a floating one only if nothing is connected yet.
    return configureCandidates(step, level, flow).at(-1) ?? configureCandidates(step, level, flow, false).at(-1);
  }
  return newest(level.seecNodeType);
}

/** Both ends of the connection to draw next: the nodes, and selectors for their handles. */
export interface Wire { fromId: string; toId: string; from: string; to: string }

const handleSelector = (nodeId: string, handle: string) =>
  `.react-flow__node[data-id="${CSS.escape(nodeId)}"] .react-flow__handle[data-handleid="${handle}"]`;

/**
 * The first connection a connect step still needs, as two nodes on the canvas; null when there is
 * none or a node is missing. With several nodes of a type: it goes from one that is already in the
 * program, to one that nothing leads to yet.
 */
export function nextWire(step: TutorialStep | null, level: TutorialLevel | null, flow: FlowSnapshot): Wire | null {
  if (!step || !level || step.stepType !== 'connect') return null;
  const link = unmetConnections(step, level, flow)[0];
  if (!link) return null;
  const inProgram = programNodeIds(flow);
  const best = (type: string, score: (node: Node) => number) =>
    nodesOfType(flow, type).reduce<Node | undefined>((top, node) => (top && score(top) > score(node) ? top : node), undefined);

  const to = best(link.toNodeType, node =>
    (flow.edges.some(e => e.target === node.id && (e.targetHandle ?? 'prev') === link.toHandle) ? 0 : 2) + (inProgram.has(node.id) ? 0 : 1));
  // Putting a node between two others: the first one is where the old connection still leaves.
  const between = replacedLink(step);
  const from = best(link.fromNodeType, node => {
    if (node.id === to?.id) return -1;
    const out = flow.edges.filter(e => e.source === node.id && (e.sourceHandle ?? 'next') === link.fromHandle);
    const breaksOld = between?.fromNodeType === link.fromNodeType
      && out.some(e => typeOf(flow.nodes.find(n => n.id === e.target)) === between.toNodeType);
    return (inProgram.has(node.id) ? 4 : 0) + (breaksOld ? 2 : 0) + (out.length ? 0 : 1);
  });
  if (!from || !to || from.id === to.id) return null;
  return {
    fromId: from.id, toId: to.id,
    from: handleSelector(from.id, link.fromHandle), to: handleSelector(to.id, link.toHandle),
  };
}

export function resolveSelector(step: TutorialStep | null, level: TutorialLevel | null, flow: FlowSnapshot): string | null {
  if (!step || !level) return null;
  if (!step.targetSelector.includes('{{nodeId}}')) return step.targetSelector;
  const node = pickTargetNode(step, level, flow);
  if (!node) return null;
  return step.targetSelector.replaceAll('{{nodeId}}', CSS.escape(node.id));
}
