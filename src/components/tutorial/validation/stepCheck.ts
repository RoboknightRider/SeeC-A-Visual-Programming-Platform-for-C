/** Whether a canvas step is done, and what is still missing when it isn't. */
import type { Node } from '@xyflow/react';
import { draggedTypeOf, requiredConnections, type TutorialLevel, type TutorialStep } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { fieldValue, handleLabel, linksOf, nodeLabel, typeOf } from './canvasModel';
import { disconnectedReason, regressionReason, wrongFields } from './stepProblems';
import {
  addedNodes, configureCandidates, configureCount, fieldsMatch, hasTargets, missingConnections, nodeStillToSet, requiredFields, unmetConnections,
  type Baseline,
} from './stepRules';

/** Whether the learner put a value of their own in a field since the step began. */
const isNewValue = (node: Node, key: string, baseline: Baseline) => {
  const value = fieldValue(node, key);
  const before = baseline.fieldValues.get(`${node.id}:${key}`);
  return value.trim() !== '' && before !== undefined && value !== before;
};

export function canvasStepPassed(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot, baseline: Baseline): boolean {
  // A value an earlier step set was changed (e.g. the Switch's day overwritten with 2): not done.
  if (step.stepType !== 'execute' && regressionReason(step, level, flow)) return false;
  switch (step.stepType) {
    case 'drag': {
      const type = draggedTypeOf(step);
      if (!type) return false;
      return addedNodes(flow, baseline).some(n => typeOf(n) === type);
    }
    case 'configure': {
      const fields = requiredFields(step);
      if (!fields.length) return false;
      const candidates = configureCandidates(step, level, flow);
      // Every required field must match, on the same node, and that node must be connected.
      if (hasTargets(fields)) return candidates.filter(n => fieldsMatch(n, fields)).length >= configureCount(step, level);
      // A single field with no target value: any edit to a non-empty value counts.
      return candidates.some(n => isNewValue(n, fields[0].key, baseline));
    }
    case 'connect':
      return requiredConnections(step).length > 0 && unmetConnections(step, level, flow).length === 0;
    case 'execute':
      return false; // decided by reportRunResult
  }
}

/**
 * What Check step reports when a canvas step isn't done: exactly what is still wrong, read from
 * the canvas ("Format String is "Hello World\n" but should be "Hello SeeC!\n""). The Hint button
 * is for how to do the step; this says where the learner's canvas differs from the goal.
 */
export function diagnoseStep(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot, baseline: Baseline): string | null {
  const structural = disconnectedReason(step, level, flow) ?? regressionReason(step, level, flow);
  if (structural) return structural;
  switch (step.stepType) {
    case 'drag': {
      const type = draggedTypeOf(step);
      return type ? `Not yet: there's no new ${nodeLabel(type)} node on the canvas. Drag one from the palette and drop it on the canvas.` : null;
    }
    case 'configure': {
      const fields = requiredFields(step);
      const candidates = configureCandidates(step, level, flow);
      const node = nodeStillToSet(step, level, candidates) ?? candidates.at(-1);
      if (!node) return null;
      // A field without a target value only has to be changed.
      const wrong = wrongFields(node, fields.filter(f => f.regex || !isNewValue(node, f.key, baseline)));
      return wrong.length ? `Not yet, in the ${nodeLabel(typeOf(node) ?? 'node')} node: ${wrong.join('; ')}.` : null;
    }
    case 'connect': {
      const missing = unmetConnections(step, level, flow);
      if (!missing.length) return null;
      // One of these links exists already (the first Else If's Body → Printf): the step wants a new one.
      const again = missingConnections(missing, flow).length < missing.length;
      const end = (type: string, handle: string) => `${again ? 'the new ' : ''}${nodeLabel(type)}'s ${handleLabel(type, handle)} handle`;
      return `Still missing: ${missing.map(c => `${end(c.fromNodeType, c.fromHandle)} → ${end(c.toNodeType, c.toHandle)}`).join(', and ')}.`;
    }
    default:
      return null;
  }
}

/** What /api/validate-step needs to check a non-execute step, read from the canvas. */
export function canvasPayload(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot, baseline: Baseline) {
  switch (step.stepType) {
    case 'configure': {
      const fields = requiredFields(step);
      const connected = fields.length ? configureCandidates(step, level, flow) : [];
      const all = fields.length ? configureCandidates(step, level, flow, false) : [];
      // Send the connected node that satisfies the step if there is one, else the best other node,
      // and say whether it's connected: the server fails a floating node even with the right values.
      const node = nodeStillToSet(step, level, connected) || connected.find(n => fieldsMatch(n, fields)) || connected.at(-1)
        || all.find(n => fieldsMatch(n, fields)) || all.at(-1);
      const fieldValues = Object.fromEntries(fields.map(f => [f.key, node ? fieldValue(node, f.key) : '']));
      return {
        fieldValue: fields.length ? fieldValues[fields[0].key] : '', fieldValues,
        nodeConnected: Boolean(node && connected.includes(node)),
      };
    }
    case 'connect':
      return {
        // Only links that are part of the program: one between two floating nodes doesn't count.
        edges: linksOf(flow).filter(l => l.inProgram).map(l => ({
          fromType: l.fromNodeType, fromHandle: l.fromHandle, toType: l.toNodeType, toHandle: l.toHandle,
        })),
      };
    case 'drag':
      return { addedNodeTypes: addedNodes(flow, baseline).map(typeOf).filter(t => t !== undefined) };
    default:
      return {};
  }
}
