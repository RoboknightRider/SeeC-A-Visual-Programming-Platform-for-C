/** Extra nodes: what a level never uses. A step can't pass while they're on the canvas. */
import type { Node } from '@xyflow/react';
import { draggedTypeOf, requiredConnections, type TutorialLevel } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { countTypes, describeNode, listNames, nodeLabel, nodesOfType, programNodeIds, typeOf } from './canvasModel';
import { configureTypes, starterOf } from './stepRules';

/**
 * How many nodes of each type a level can use: what its starter code places, one more per drag
 * step, and at least one of every type a step connects or configures ("Add a Printf node and
 * connect..."). Anything beyond that is an extra node (see extraNodes).
 */
export function levelNodeAllowance(level: TutorialLevel): Map<string, number> {
  const allowed = new Map(starterOf(level).counts);
  const add = (type: string) => allowed.set(type, (allowed.get(type) ?? 0) + 1);
  for (const step of level.tutorialSteps) { const type = draggedTypeOf(step); if (type) add(type); }
  const atLeastOne = (type: string) => { if (!allowed.has(type)) add(type); };
  for (const step of level.tutorialSteps) {
    for (const c of requiredConnections(step)) { atLeastOne(c.fromNodeType); atLeastOne(c.toNodeType); }
    const types = step.stepType === 'configure' ? configureTypes(step, level) : [];
    if (types.length === 1) atLeastOne(types[0]);
  }
  return allowed;
}

/**
 * Nodes on the canvas the level doesn't use: a type it never needs, or more nodes of a type than it
 * needs. Of a surplus, nodes outside the program count as extra first, then the newest ones;
 * for `draggingType` (the current drag step's node) the OLDER ones, since the new one is the step.
 */
export function extraNodes(flow: FlowSnapshot, allowed: Map<string, number>, draggingType: string | null = null): Node[] {
  const inProgram = programNodeIds(flow);
  const extras: Node[] = [];
  for (const [type, count] of countTypes(flow.nodes.map(typeOf))) {
    const keep = allowed.get(type) ?? 0;
    if (count <= keep) continue;
    const nodes = nodesOfType(flow, type);
    // Stable sort: connected nodes first (oldest first), so the surplus is the floating / newest ones.
    if (type === draggingType) nodes.reverse();
    const ranked = nodes.sort((a, b) => Number(inProgram.has(b.id)) - Number(inProgram.has(a.id)));
    extras.push(...ranked.slice(keep));
  }
  return extras;
}

export function extraNodesMessage(extras: Node[], allowed: Map<string, number> | null): string | null {
  if (!extras.length) return null;
  // Types the level never uses vs. one node too many of a type it does use.
  const unused = [...new Set(extras.filter(n => !allowed?.get(typeOf(n) ?? '')).map(describeNode))];
  const surplus = [...new Set(extras.filter(n => allowed?.get(typeOf(n) ?? '')).map(n => typeOf(n) ?? 'node'))];
  const reasons = [
    ...(unused.length ? [`doesn't use ${listNames(unused)}`] : []),
    ...surplus.map(type => {
      const count = allowed!.get(type);
      return `needs only ${count === 1 ? 'one' : count} ${nodeLabel(type)} node${count === 1 ? '' : 's'}`;
    }),
  ];
  const it = extras.length > 1 ? 'them' : 'it';
  return `This step ${listNames(reasons)}, so the extra node${extras.length > 1 ? 's are' : ' is'} marked Extra in amber. `
    + `Delete ${it} (select it and press Delete) to finish the step, or close the tutorial to build freely.`;
}
