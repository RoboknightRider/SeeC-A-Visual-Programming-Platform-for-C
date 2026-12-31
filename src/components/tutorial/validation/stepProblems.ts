/** What is wrong on the canvas, in words for the learner. Each function returns null when it finds nothing. */
import type { Node } from '@xyflow/react';
import { draggedTypeOf, requiredConnections, type StepConnection, type TutorialLevel, type TutorialStep } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { NODE_REGISTRY } from '../../Nodes';
import {
  countLinks, countTypes, fieldLabel, fieldValue, handleLabel, hasField, linksOf, listNames, nodeLabel, nodesOfType, programNodeIds, quoteValue,
  sameLink, typeOf,
} from './canvasModel';
import {
  configureCandidates, configureCount, configureTypes, fieldsMatch, hasTargets, missingConnections, replacedLink, requiredFields, starterOf,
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

/** What is wrong with how a C text is written, or null: its quotes, or a missing \n at its end. */
function textProblem(typed: string, regex: RegExp | null): string | null {
  const text = typed.trim();
  const words = text.replace(/^['"]|['"]$/g, '');
  if (!regex || !words) return null;
  const quoted = /^".*"$/.test(text);
  if (!quoted && /^\^(\\s\*)?"/.test(regex.source)) {
    return text.startsWith("'") ? 'needs double quotes " " (single quotes are for one letter)' : 'needs double quotes " " around the text';
  }
  return quoted && regex.test(`"${words}\\n"`) ? 'needs \\n (new line) before the last quote' : null;
}

/** One line per field without its value: "Format String is "Hi" but should be "Hello"". */
export const wrongFields = (node: Node, fields: RequiredField[], shouldBe = 'should be') =>
  fields.filter(f => !f.regex?.test(fieldValue(node, f.key))).map(f => {
    const now = fieldValue(node, f.key);
    const problem = textProblem(now, f.regex);
    if (problem) return `${fieldLabel(typeOf(node), f.key)} ${problem}: ${describePattern(f.regex?.source ?? '')}`;
    return `${fieldLabel(typeOf(node), f.key)} is ${now.trim() ? quoteValue(now) : 'empty'} but ${shouldBe} ${describePattern(f.regex?.source ?? '')}`;
  });

export const describeRegex = (pattern: string) =>
  pattern === '^$' ? 'no output at all' : pattern.replace(/\\r\?\\n\??/g, ' / ').replace(/[\^$\\]/g, '').trim();

/** When the node a step works on isn't on the canvas at all (e.g. it was deleted), says what to add. */
export function missingNodeReason(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): string | null {
  let types: string[] = [];
  if (step.stepType === 'configure') {
    if (configureCandidates(step, flow, false).length) return null;
    types = configureTypes(step);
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
    const connected = configureCandidates(step, flow);
    if (connected.filter(n => fieldsMatch(n, fields)).length >= configureCount(step, level)) return null;
    // A node with the right values that isn't below Main (one that is connected already counts above).
    const floating = configureCandidates(step, flow, false).find(n => !connected.includes(n) && fieldsMatch(n, fields));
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

/** When something the level started with or an earlier step did has since been undone, says what; otherwise null. */
export function regressionReason(step: TutorialStep, level: TutorialLevel, flow: FlowSnapshot): string | null {
  const index = level.tutorialSteps.indexOf(step);
  return index < 0 ? null : lostEarlierWork(index, level, flow) ?? changedEarlierValue(index, level, flow);
}

/** How many nodes of these types the steps before step `index` ask to drag in. */
const draggedBefore = (level: TutorialLevel, index: number, types: string[]) =>
  level.tutorialSteps.slice(0, index).filter(s => types.includes(draggedTypeOf(s) ?? '')).length;

/** Values that must be on one node: set by a configure step, or left as they were on a node a step dragged in. */
interface NodeValues { types: string[]; round: number; fields: RequiredField[] }

/**
 * The values that must still be there at step `index`, oldest first. A later step setting the same
 * field of the same node type replaces a value, unless a new node of that type was dragged in
 * between: then it sets the new node (case 2 after case 1), which `round` tells apart.
 */
function earlierValues(index: number, level: TutorialLevel): NodeValues[] {
  const all = level.tutorialSteps.map((s, i) => {
    const types = s.stepType === 'configure' ? configureTypes(s) : [];
    return { types, round: draggedBefore(level, i, types), fields: types.length ? requiredFields(s) : [] };
  });
  return level.tutorialSteps.slice(0, index).flatMap((s, i) => {
    const { types, round, fields } = all[i];
    if (hasTargets(fields)) {
      const later = all.slice(i + 1, index + 1).filter(v => v.round === round && v.types.some(t => types.includes(t)));
      const kept = fields.filter(f => !later.some(v => v.fields.some(g => g.key === f.key)));
      return kept.length ? [{ types, round, fields: kept }] : [];
    }
    // The last node of a type, when no step sets it although others of its type are set: it must stay
    // as it was dragged in (the Switch level's default is a Case whose Value is left empty).
    const type = draggedTypeOf(s);
    if (!type || all.slice(i + 1).some(v => v.types.includes(type)) || draggedBefore(level, level.tutorialSteps.length, [type]) > draggedBefore(level, i + 1, [type])) return [];
    const keys = [...new Set(all.filter(v => v.types.includes(type)).flatMap(v => v.fields.map(f => f.key)))];
    const defaults = NODE_REGISTRY[type]?.defaultData as Record<string, unknown> | undefined;
    return keys.length ? [{
      types: [type], round: draggedBefore(level, i + 1, [type]),
      fields: keys.map(key => {
        const value = String(defaults?.[key] ?? '').trim();
        return { key, regex: value ? new RegExp(`^\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) : /^\s*$/ };
      }),
    }] : [];
  });
}

/**
 * When a value an earlier step set has since been changed, says which and what it should be.
 * Example: in Switch, step 3 sets the Switch's Variable to day; typing 2 there instead of into the
 * Case must not pass "Set the Case's Value to 2". Every round needs a node of its own: with two
 * Call Funcs set to greet, one that still says greet doesn't stand in for the other.
 */
function changedEarlierValue(index: number, level: TutorialLevel, flow: FlowSnapshot): string | null {
  const poolOf = ({ types, fields }: NodeValues) => flow.nodes.filter(n => types.includes(typeOf(n) ?? '') && fields.every(f => hasField(typeOf(n), f.key)));
  const values = earlierValues(index, level).filter(v => poolOf(v).length); // a deleted node is reported by lostEarlierWork()

  /** The node that holds each of these values, or null when they can't all have one. */
  const place = (list: NodeValues[], owner = new Map<string, number>()): Map<string, number> | null => {
    if (!list.length) return owner;
    const [first, ...rest] = list;
    for (const node of poolOf(first)) {
      if ((owner.get(node.id) ?? first.round) !== first.round || !fieldsMatch(node, first.fields)) continue;
      const placed = place(rest, new Map(owner).set(node.id, first.round));
      if (placed) return placed;
    }
    return null;
  };
  let held: NodeValues[] = [];
  let changed: NodeValues | undefined;
  for (const value of values) {
    if (place([...held, value])) held = [...held, value];
    else changed = value;
  }
  if (!changed) return null;
  const owner = place(held)!;
  const inProgram = programNodeIds(flow);
  // The changed node is one that holds none of the other values; one in the program first.
  const pool = poolOf(changed), round = changed.round;
  const free = pool.filter(n => !owner.has(n.id)), sameRound = pool.filter(n => owner.get(n.id) === round);
  const suspects = sameRound.length ? sameRound : free.length ? free : pool;
  const node = suspects.filter(n => inProgram.has(n.id)).at(-1) ?? suspects.at(-1)!;
  return `The ${nodeLabel(typeOf(node) ?? 'node')} node changed since an earlier step: ${wrongFields(node, changed.fields, 'should still be').join('; ')}. Change it back, then do this step.`;
}

/**
 * A value the level started with that has been changed, although no step asks for it: in Assign,
 * "x starts as 5 but becomes 20" stops being true when the Variable's 5 is edited to 8 (the
 * output still matches, so nothing else would notice). Fields a configure step sets on that node
 * type before a new one is dragged in are the learner's to change and are not checked.
 */
function changedStarterValue(level: TutorialLevel, flow: FlowSnapshot): string | null {
  const configured = new Set(level.tutorialSteps.flatMap((s, i) => (s.stepType === 'configure' ? configureTypes(s) : [])
    .filter(t => !draggedBefore(level, i, [t])).flatMap(t => requiredFields(s).map(f => `${t}:${f.key}`))));
  const used = new Set<string>();
  const changed: { start: Node; type: string; keys: string[] }[] = [];
  for (const start of starterOf(level).flow.nodes) {
    const type = typeOf(start);
    if (!type || !NODE_REGISTRY[type]) continue;
    const keys = (NODE_REGISTRY[type].fields ?? []).map(f => f.key)
      .filter(key => !configured.has(`${type}:${key}`) && fieldValue(start, key).trim() !== '');
    if (!keys.length) continue;
    const exact = flow.nodes.find(n => typeOf(n) === type && !used.has(n.id)
      && keys.every(key => fieldValue(n, key).trim() === fieldValue(start, key).trim()));
    if (exact) used.add(exact.id);
    else changed.push({ start, type, keys });
  }
  for (const { start, type, keys } of changed) {
    // The node is still there (same type), with a value edited: say which one and what it was.
    // The level's own nodes come before the ones dragged in.
    const same = flow.nodes.filter(n => typeOf(n) === type && !used.has(n.id));
    const node = same.find(n => fieldValue(n, keys[0]).trim() === fieldValue(start, keys[0]).trim()) ?? same[0];
    if (!node) continue; // deleted nodes are reported by lostEarlierWork()
    const changes = keys.filter(key => fieldValue(node, key).trim() !== fieldValue(start, key).trim())
      .map(key => `${fieldLabel(type, key)} is ${fieldValue(node, key).trim() ? quoteValue(fieldValue(node, key)) : 'empty'} but was ${quoteValue(fieldValue(start, key))}`);
    return `The ${nodeLabel(type)} node the level started with was changed: ${changes.join('; ')}. `
      + "This level's steps and expected output are written for the starting value, so change it back (or press ↺ Reset step).";
  }
  return null;
}

/** Whether two links use the same handle of the same node type: as their start or as their end. */
const sameStart = (a: StepConnection, b: StepConnection) => a.fromNodeType === b.fromNodeType && a.fromHandle === b.fromHandle;
const sameEnd = (a: StepConnection, b: StepConnection) => a.toNodeType === b.toNodeType && a.toHandle === b.toHandle;

/**
 * The connections that must still be there at step `index`: the starter program's and those of the
 * earlier steps, without the ones a step up to this one replaces. A handle holds one connection, so a
 * link is only replaced when the new one needs its handle: while there are more Printfs than links
 * into a Printf, a new Else Body → Printf leaves If's Body → Printf alone.
 */
function earlierLinks(index: number, level: TutorialLevel): { fromStart: StepConnection[]; required: StepConnection[] } {
  const starter = starterOf(level);
  const nodes = new Map(starter.counts);
  let links = starter.links.map(link => ({ link, start: true }));
  level.tutorialSteps.slice(0, index + 1).forEach((step, i) => {
    const dragged = draggedTypeOf(step);
    if (dragged) nodes.set(dragged, (nodes.get(dragged) ?? 0) + 1);
    const removeOne = (link: StepConnection) => {
      const at = links.findIndex(l => sameLink(l.link, link));
      if (at >= 0) links.splice(at, 1);
    };
    const opened = replacedLink(step);
    if (opened) removeOne(opened);
    for (const added of requiredConnections(step)) {
      for (const [shares, type] of [[sameStart, added.fromNodeType], [sameEnd, added.toNodeType]] as const) {
        const rivals = links.filter(l => shares(l.link, added)).map(l => l.link);
        if (rivals.length < (nodes.get(type) ?? 0)) continue; // a node of this type is free
        if (rivals.every(r => sameLink(r, rivals[0]))) { if (rivals.length) removeOne(rivals[0]); }
        else links = links.filter(l => !shares(l.link, added) || sameLink(l.link, added)); // can't tell which one: ask for none
      }
      if (i < index) links.push({ link: added, start: false });
    }
  });
  return { fromStart: links.filter(l => l.start).map(l => l.link), required: links.filter(l => !l.start).map(l => l.link) };
}

/**
 * A node or connection that the starter program or an earlier step put on the canvas and that has
 * since been deleted. Example: in Array, deleting the starter Printf while on the Run step: the
 * program still runs, but prints nothing, so say what's gone instead. Both are counted: in the
 * Switch level, deleting one of three Printfs or one of two Breaks' links is noticed too.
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
  const { fromStart, required } = earlierLinks(index, level);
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
    : step.stepType === 'configure' ? configureTypes(step) : [];
  return types.some(t => (baseline.typeCounts.get(t) ?? 0) > 0 && !nodesOfType(flow, t).length);
}
