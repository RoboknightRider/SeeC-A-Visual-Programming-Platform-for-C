import type { Connection } from '@xyflow/react';
import { requiredConnections, type StepConnection, type TutorialStep } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import type { Feedback } from '../types';
import { nodeLabel, sameLink, typeOf } from './canvasModel';
import { missingConnections } from './stepRules';

/** A connection being made (not in `flow` yet), by node type. */
export function connectionLink(connection: Connection, flow: FlowSnapshot): StepConnection {
  const type = (id: string) => typeOf(flow.nodes.find(n => n.id === id)) ?? '?';
  return {
    fromNodeType: type(connection.source), fromHandle: connection.sourceHandle ?? 'next',
    toNodeType: type(connection.target), toHandle: connection.targetHandle ?? 'prev',
  };
}

const ends = (c: StepConnection) => `${nodeLabel(c.fromNodeType)} → ${nodeLabel(c.toNodeType)}`;

/** What to say when the learner connects two nodes during a connect step; null = nothing to add. */
export function connectionFeedback(connection: Connection, step: TutorialStep, flow: FlowSnapshot): Feedback {
  const needed = step.stepType === 'connect' ? requiredConnections(step) : [];
  if (!needed.length) return null;
  const made = connectionLink(connection, flow);
  if (needed.some(c => sameLink(c, made))) {
    // Several connections needed: say what's left (the step passes once all are made).
    // The one just made isn't left, also when it still hangs loose.
    const left = missingConnections(needed, { ...flow, edges: flow.edges.concat({ id: 'pending', ...connection }) }).filter(c => !sameLink(c, made));
    return left.length ? { tone: 'info', text: `Good! Now connect ${left.map(ends).join(' and ')}.` } : null;
  }
  const near = needed.find(c => c.fromNodeType === made.fromNodeType && c.toNodeType === made.toNodeType);
  if (near) {
    return {
      tone: 'warning',
      text: `Close! Use the ${near.fromHandle} handle of ${nodeLabel(near.fromNodeType)} and the ${near.toHandle} handle of ${nodeLabel(near.toNodeType)}.`,
    };
  }
  const want = missingConnections(needed, flow)[0] ?? needed[0];
  return { tone: 'info', text: `That's a valid connection, but this step needs ${ends(want)}.` };
}
