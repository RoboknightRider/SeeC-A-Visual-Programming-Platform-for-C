/** What is wrong on the canvas, in words for the learner. Each function returns null when it finds nothing. */
import type { Node } from '@xyflow/react';
import { draggedTypeOf, requiredConnections, type StepConnection, type TutorialLevel, type TutorialStep } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { NODE_REGISTRY } from '../../Nodes';
import {
  countLinks, countTypes, fieldLabel, fieldValue, handleLabel, linksOf, listNames, nodeLabel, nodesOfType, quoteValue, sameLink, typeOf,
} from './canvasModel';
import {
  configureCandidates, configureCount, configureTypes, fieldsMatch, hasTargets, missingConnections, requiredFields, starterOf,
  type Baseline, type RequiredField,
} from './stepRules';

/** A step's regex in words: `^\s*x\s*>\s*3\s*$` → "x > 3". */
function describePattern(pattern: string): string {
  if (!pattern) return 'something new';
  if (pattern.startsWith('^(?!')) return 'your own text';
  if (/^\^\\s\*\$$/.test(pattern)) return 'empty';
  const text = pattern.replace(/^\^/, '').replace(/\$$/, '').replace(/^\\s\*/, '').replace(/\\s\*$/, '')
    .replace(/\\s[*+]/g, ' ').replace(/\\\\/g, '\u0000').replace(/\\(.)/g, '$1').replace(/\u0000/g, '\\')
    .replace(/ +/g, ' ').trim();
  return quoteValue(text);
}

/** One line per field without its value: "Format String is "Hi" but should be "Hello"". */
export const wrongFields = (node: Node, fields: RequiredField[], shouldBe = 'should be') =>
  fields.filter(f => !f.regex?.test(fieldValue(node, f.key))).map(f => {
    const now = fieldValue(node, f.key);
    return `${fieldLabel(typeOf(node), f.key)} is ${now.trim() ? quoteValue(now) : 'empty'} but ${shouldBe} ${describePattern(f.regex?.source ?? '')}`;
  });

export const describeRegex = (pattern: string) =>
  pattern === '^$' ? 'no output at all' : pattern.replace(/\\r\?\\n\??/g, ' / ').replace(/[\^$\\]/g, '').trim();

/** When the node a step works on isn't on the canvas at all (e.g. it was deleted), says what to add. */
export function missingNodeReason(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): string | null {
  let types: string[] = [];
  if (step.stepType === 'configure') {
    if (configureCandidates(step, level, flow, false).length) return null;
    types = configureTypes(step, level);
  } else if (step.stepType === 'connect') {
    types = [...new Set(requiredConnections(step).flatMap(c => [c.fromNodeType, c.toNodeType]))].filter(t => !nodesOfType(flow, t).length);
  }
  if (!types.length) return null;
  const names = types.map(t => `a ${nodeLabel(t)} node`);
  const what = step.stepType === 'configure' ? names.join(' or ') : names.join(' and ');
  return `There's no ${what.replace(/^a /, '')} on the canvas for this step. Drag ${what} from the palette (or press Back to redo the earlier step).`;
}

/** When a step would pass but its node isn't connected to the program, says so; otherwise null. */
export function disconnectedReason(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): string | null {
  const missingNode = missingNodeReason(step, level, flow);
  if (missingNode) return missingNode;
  if (step.stepType === 'configure') {
    const fields = requiredFields(step);
    if (!hasTargets(fields)) return null;
    const connected = configureCandidates(step, level, flow);
    if (connected.filter(n => fieldsMatch(n, fields)).length >= configureCount(step, level)) return null;
    // A node with the right values that isn't below Main (one that is connected already counts above).
    const floating = configureCandidates(step, level, flow, false).find(n => !connected.includes(n) && fieldsMatch(n, fields));
    return floating
      ? `Your ${nodeLabel(typeOf(floating) ?? 'node')} node has the right values, but it isn't connected to Main, so it isn't part of the program. Connect it into the chain below Main.`
      : null;
  }
  if (step.stepType === 'connect') {
    const missing = missingConnections(requiredConnections(step), flow);
    // Every missing link is drawn, just not below Main.
    const drawn = linksOf(flow);
    const looseOnly = missing.length > 0 && missing.every(c => countLinks(drawn, c) > 0);
    return looseOnly
      ? `That connection is there, but the ${nodeLabel(missing[0].fromNodeType)} node isn't connected to Main yet, so it isn't part of the program. Connect it below Main first.`
      : null;
  }
  return null;
}

/**
 * When a value an earlier step set has since been changed, says which and what it should be.
 * Example: in Switch, step 3 sets the Switch's Variable to day; typing 2 there instead of into the
 * Case must not pass "Set the Case's Value to 2". Fields a later step sets again (up to this one)
 * are left out, since that step decides their value.
 */
export function regressionReason(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): string | null {
  const index = level.tutorialSteps.indexOf(step);
  if (index < 0) return null;
  const lost = lostEarlierWork(index, level, flow);
  if (lost) return lost;
  for (let i = index - 1; i >= 0; i--) {
    const earlier = level.tutorialSteps[i];
    if (earlier.stepType !== 'configure') continue;
    const fields = requiredFields(earlier);
    if (!hasTargets(fields)) continue;
    // A later step setting the same field of the same node type replaces this value, unless a new
    // node of that type was dragged in between: then it sets the new node (case 2 after case 1).
    const types = configureTypes(earlier, level);
    const between = level.tutorialSteps.slice(i + 1, index + 1);
    const later = between.filter((s, j) => s.stepType === 'configure'
      && !between.slice(0, j).some(d => types.includes(draggedTypeOf(d) ?? '')));
    const kept = fields.filter(f => !later.some(s => configureTypes(s, level).some(t => types.includes(t))
      && requiredFields(s).some(g => g.key === f.key)));
    if (!kept.length) continue;
    const nodes = configureCandidates(earlier, level, flow, false);
    if (!nodes.length || nodes.some(n => fieldsMatch(n, kept))) continue;
    const node = configureCandidates(earlier, level, flow).at(-1) ?? nodes.at(-1)!;
    const type = typeOf(node);
    const lines = wrongFields(node, kept, 'should still be');
    return `The ${nodeLabel(type ?? 'node')} node changed since an earlier step: ${lines.join('; ')}. Change it back, then do this step.`;
  }
  return null;
}

const sameEnd = (a: StepConnection, b: StepConnection) =>
  (a.fromNodeType === b.fromNodeType && a.fromHandle === b.fromHandle) || (a.toNodeType === b.toNodeType && a.toHandle === b.toHandle);

/**
 * A value the level started with that has been changed, although no step asks for it: in Assign,
 * "x starts as 5 but becomes 20" stops being true when the Variable's 5 is edited to 8 (the
 * output still matches, so nothing else would notice). Fields some configure step of the level
 * sets on that node type are the learner's to change and are not checked.
 */
function changedStarterValue(level: TutorialLevel, flow: FlowSnapshot): string | null {
  const configured = new Set(level.tutorialSteps.filter(s => s.stepType === 'configure')
    .flatMap(s => configureTypes(s, level).flatMap(t => requiredFields(s).map(f => `${t}:${f.key}`))));
  const used = new Set<string>();
  for (const start of starterOf(level).flow.nodes) {
    const type = typeOf(start);
    if (!type || !NODE_REGISTRY[type]) continue;
    const keys = (NODE_REGISTRY[type].fields ?? []).map(f => f.key)
      .filter(key => !configured.has(`${type}:${key}`) && fieldValue(start, key).trim() !== '');
    if (!keys.length) continue;
    const same = (n: Node) => typeOf(n) === type && !used.has(n.id);
    const exact = flow.nodes.find(n => same(n) && keys.every(key => fieldValue(n, key).trim() === fieldValue(start, key).trim()));
    if (exact) { used.add(exact.id); continue; }
    // The node is still there (same type), with a value edited: say which one and what it was.
    const node = flow.nodes.find(n => same(n) && fieldValue(n, keys[0]).trim() === fieldValue(start, keys[0]).trim())
      ?? flow.nodes.filter(same).at(-1);
    if (!node) continue; // deleted nodes are reported above
    used.add(node.id);
    const changes = keys.filter(key => fieldValue(node, key).trim() !== fieldValue(start, key).trim())
      .map(key => `${fieldLabel(type, key)} is ${fieldValue(node, key).trim() ? quoteValue(fieldValue(node, key)) : 'empty'} but was ${quoteValue(fieldValue(start, key))}`);
    return `The ${nodeLabel(type)} node the level started with was changed: ${changes.join('; ')}. `
      + "This level's steps and expected output are written for the starting value, so change it back (or press ↺ Reset step).";
  }
  return null;
}

/**
 * A node or connection that the starter program or an earlier step put on the canvas and that has
 * since been deleted. Example: in Array, deleting the starter Printf while on the Run step: the
 * program still runs, but prints nothing, so say what's gone instead. Both are counted: in the
 * Switch level, deleting one of three Printfs or one of two Breaks' links is noticed too. A
 * connection a later step (up to this one) rewires (same start or end handle, but a different
 * link) no longer has to exist; a repeat of the same link (Case → Case again) adds to it.
 */
function lostEarlierWork(index: number, level: TutorialLevel, flow: FlowSnapshot): string | null {
  const earlier = level.tutorialSteps.slice(0, index);
  const starterCount = starterOf(level).counts;
  const draggedCount = countTypes(earlier.map(draggedTypeOf));
  const types = new Set([...starterCount.keys(), ...draggedCount.keys()]);
  const gone = [...types].filter(t => NODE_REGISTRY[t]
    && nodesOfType(flow, t).length < (starterCount.get(t) ?? 0) + (draggedCount.get(t) ?? 0));
  if (gone.length) {
    const list = listNames(gone.map(t => `${nodeLabel(t)} node`));
    // Nodes the level started with vs. nodes an earlier step added.
    const where = gone.every(t => starterCount.has(t) && !draggedCount.has(t)) ? 'that was on the canvas when the level started'
      : gone.every(t => draggedCount.has(t) && !starterCount.has(t)) ? 'from an earlier step' : 'from earlier';
    return `${gone.length > 1 ? 'The' : 'A'} ${list} ${where} ${gone.length > 1 ? 'are' : 'is'} missing, so the program can't work as planned. `
      + `Press ↺ (Reset step) to bring the canvas back, or add ${gone.length > 1 ? 'them' : 'it'} again and reconnect ${gone.length > 1 ? 'them' : 'it'}.`;
  }
  const later = level.tutorialSteps.slice(0, index + 1);
  const rewired = (c: StepConnection, steps: TutorialStep[]) =>
    steps.some(l => requiredConnections(l).some(d => sameEnd(c, d) && !sameLink(c, d)));
  const required = earlier.flatMap((s, i) => requiredConnections(s).filter(c => !rewired(c, later.slice(i + 1))));
  // The connections the level started with must stay too (deleting If's Body → Printf leaves a
  // program that runs but never prints), unless a step up to this one rewires that handle.
  const fromStart = starterOf(level).links.filter(c => !rewired(c, later));
  const describe = (list: StepConnection[]) => list
    .map(c => `${nodeLabel(c.fromNodeType)}'s ${handleLabel(c.fromNodeType, c.fromHandle)} → ${nodeLabel(c.toNodeType)}'s ${handleLabel(c.toNodeType, c.toHandle)}`)
    .join(', and ');
  const drawn = linksOf(flow);
  /** One entry per kind of link that has fewer than `list` asks for. */
  const short = (list: StepConnection[], anywhere: boolean) => {
    const made = drawn.filter(l => anywhere || l.inProgram);
    return list.filter((c, i) => list.findIndex(d => sameLink(c, d)) === i && countLinks(made, c) < countLinks(list, c));
  };
  // Only a deleted link counts here: steps may detach part of the starter chain for a while (While
  // unhooks Printf → x += 1 before putting it inside the loop), and the link itself stays.
  const missingStart = short(fromStart, true);
  if (missingStart.length) {
    return `A connection that was there when the level started is gone: ${describe(missingStart)}. Connect it again (or press ↺ Reset step).`;
  }
  // Earlier steps' links must hang below Main; the starter's links of the same kind count too.
  const missing = short([...required, ...fromStart.filter(c => required.some(d => sameLink(c, d)))], false);
  if (missing.length) return `A connection from an earlier step is gone: ${describe(missing)}. Connect it again (or press ↺ Reset step).`;
  return changedStarterValue(level, flow);
}

/** Node types this step works on that were on the canvas when it began but are gone now (deleted). */
export function lostSinceStart(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot, baseline: Baseline): boolean {
  const types = step.stepType === 'connect'
    ? requiredConnections(step).flatMap(c => [c.fromNodeType, c.toNodeType])
    : step.stepType === 'configure' ? configureTypes(step, level) : [];
  return types.some(t => (baseline.typeCounts.get(t) ?? 0) > 0 && !nodesOfType(flow, t).length);
}
