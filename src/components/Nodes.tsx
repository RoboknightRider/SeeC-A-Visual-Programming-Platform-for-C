import React from 'react';
import type { Edge, Node } from '@xyflow/react';
import { GenericNode, icons } from './NodeHelpers';

export type NodeType = string;

export interface NodeData {
  label: string;
  type: NodeType;
  value?: string;
  macroName?: string; // For #define
  varName?: string;
  varType?: 'int' | 'float' | 'char' | 'double' | 'void' | 'long';
  operator?: '+' | '-' | '*' | '/' | '%' | '==' | '!=' | '<' | '>' | '<=' | '>=' | '&&' | '||';
  condition?: string;
  init?: string;
  increment?: string;
  size?: string; // For arrays (and the index in Array Access)
  cols?: string; // 2D arrays: number of columns (Array) or the column index (Array Access); '' for 1D
  mode?: string; // Array Access: 'arr[i] = value' (write) or 'value = arr[i]' (read)
  structName?: string; // Struct Var: which struct it is
  params?: string; // For function definitions/calls
}

export const dataOf = (node: Node) => node.data as unknown as NodeData;
/** Undefined for no node, or one that isn't SeeC's (imported files can hold anything). */
export const nodeType = (node: Node | undefined): NodeType | undefined => (node?.data as { type?: string } | undefined)?.type;

export interface NodeContext {
  node: Node;
  nodes: Node[];
  edges: Edge[];
  visited: Set<string>;
  indentLevel: number;
  traverse: (currentId: string, indentLevel: number) => string;
  getFieldValue: (fieldKey: string) => string;
}

const getIndent = (level: number) => '    '.repeat(level);

// Generates the code chained from one of a node's source handles ('' when nothing is connected).
const traverseHandle = ({ node, edges, traverse }: NodeContext, handle: 'body' | 'next', indentLevel: number) => {
  const edge = edges.find(e => e.source === node.id && e.sourceHandle === handle);
  return edge ? traverse(edge.target, indentLevel) : '';
};

// Emits a single-line statement at the current indentation.
const statement = (indentLevel: number, text: string) => `${getIndent(indentLevel)}${text};
`;

// Emits a body block for if / else-if, keeping a following else on the same line as the closing brace.
const closeConditionalBlock = (ctx: NodeContext, header: string) => {
  const { node, nodes, edges, indentLevel } = ctx;
  const indent = getIndent(indentLevel);
  const code = `${header} {\n${traverseHandle(ctx, 'body', indentLevel + 1)}${indent}}`;
  const nextEdge = edges.find(e => e.source === node.id && e.sourceHandle === 'next');
  const nextType = nextEdge ? nodes.find(n => n.id === nextEdge.target)?.data.type : undefined;
  return code + (nextType === 'else' || nextType === 'else-if' ? ' ' : '\n');
};

export interface NodeField {
  key: string;
  label?: string;
  type: 'text' | 'select' | 'type-selector' | 'header-selector';
  placeholder?: string;
  options?: string[];
  className?: string;
  /** Always a C string: the double quotes are added when the learner types the text without them. */
  quoted?: boolean;
}

export interface NodeRegistryItem {
  type: string;
  component?: React.ComponentType<any>;
  icon: any;
  color?: string;
  label: string;
  category: string;
  layout?: 'vertical' | 'horizontal';
  defaultData: Partial<NodeData>;
  fields?: NodeField[];
  body?: boolean;
  strictPrev?: string[];
  hidePrevHandle?: boolean;
  hideNextHandle?: boolean;
  syntax?: string | string[];
  tailSyntax?: string;
  parserBodyHandle?: 'body' | 'next';
  /** Extra data for each entry of `syntax` (same order), set when the parser matches that entry:
   *  Array Access's two forms differ only in `mode`. */
  syntaxData?: Partial<NodeData>[];
  /** Rejects a parser match these fields don't make sense for (e.g. a name that isn't an identifier). */
  matchGuard?: (data: Record<string, string>) => boolean;
  toCode: (ctx: NodeContext) => string;
}

const isIdentifier = (value: string | undefined) => /^[A-Za-z_]\w*$/.test((value ?? '').trim());
/** Something that can be assigned to: x, s.score, list[2], p->x. */
const isAssignable = (value: string | undefined) => /^[A-Za-z_][\w.]*(\[[^\]]+\]|->\w+|\.\w+)*$/.test((value ?? '').trim());

/** Array Access's two forms, shown as they read in C. */
export const ARRAY_WRITE = 'arr[i] = value';
export const ARRAY_READ = 'value = arr[i]';

// Fallback BaseNode for backward compatibility or generic use
export const BaseNode = React.memo((props: any) => {
  const registryItem = NODE_REGISTRY[props.data.type as keyof typeof NODE_REGISTRY];
  if (registryItem) {
    const Component = registryItem.component || GenericNode;
    return <Component {...props} registryItem={registryItem} />;
  }
  return <GenericNode {...props} />;
});

// --- Node Registry ---

export const NODE_CATEGORY_ORDER = ['Structure', 'Data', 'Control', 'I/O', 'Memory'] as const;

export const NODE_REGISTRY: Record<string, NodeRegistryItem> = {
  include: {
    type: 'include',
    icon: icons.include,
    color: 'blue',
    label: 'Include',
    category: 'Structure',
    hidePrevHandle: true,
    hideNextHandle: true,
    defaultData: { value: 'stdio.h' },
    fields: [
      { key: 'value', label: 'Library', type: 'header-selector', placeholder: 'stdio.h' }
    ],
    // Headers a library node needs are added by the generator; an Include node writes one yourself.
    syntax: '#include <{{value}}>',
    toCode: ({ node }) => {
      const data = dataOf(node);
      return `#include <${data.value || 'stdio.h'}>\n`;
    },
  },
  define: {
    type: 'define',
    icon: icons.define,
    color: 'blue',
    label: 'Define',
    category: 'Structure',
    hidePrevHandle: true,
    hideNextHandle: true,
    defaultData: { macroName: 'MAX', value: '10' },
    fields: [
      { key: 'macroName', label: 'Name', type: 'text', placeholder: 'PI or MAX_SCORE' },
      { key: 'value', label: 'Value', type: 'text', placeholder: '10' }
    ],
    // Parsed directly from `#define` lines in codeParser; emitted after includes by the generator.
    toCode: ({ node }) => {
      const data = dataOf(node);
      return `#define ${data.macroName || 'SIZE'} ${data.value || ''}`.trimEnd() + '\n';
    },
  },
  main: {
    type: 'main',
    icon: icons.main,
    color: 'emerald',
    label: 'Main',
    category: 'Structure',
    hidePrevHandle: true,
    defaultData: {},
    syntax: [
      'int main({{params}}) {',
      'void main({{params}}) {',
      'int main() {',
      'void main() {'
    ],
    parserBodyHandle: 'next',
    toCode: () => '',
  },
  globals: {
    type: 'globals',
    icon: icons.globals,
    color: 'blue',
    label: 'Global Scope',
    category: 'Structure',
    hidePrevHandle: true,
    defaultData: {},
    // Starts a chain of file-scope declarations; the generator emits them before all functions.
    toCode: () => '',
  },
  if: {
    type: 'if',
    icon: icons.if,
    color: 'blue',
    label: 'If',
    category: 'Control',
    defaultData: { condition: 'x > 0' },
    fields: [
      { key: 'condition', label: 'Condition', type: 'text', placeholder: 'x > 0' }
    ],
    syntax: 'if ({{condition}}) {',
    body: true,
    toCode: (ctx) =>
      closeConditionalBlock(ctx, `${getIndent(ctx.indentLevel)}if (${ctx.getFieldValue('condition') || '1'})`)
  },
  'else-if': {
    type: 'else-if',
    icon: icons['else-if'],
    color: 'blue',
    label: 'Else If',
    category: 'Control',
    defaultData: { condition: 'x < 0' },
    fields: [
      { key: 'condition', label: 'Condition', type: 'text', placeholder: 'x < 0' }
    ],
    syntax: 'else if ({{condition}}) {',
    strictPrev: ['if', 'else-if'],
    body: true,
    toCode: (ctx) => closeConditionalBlock(ctx, `else if (${ctx.getFieldValue('condition') || '1'})`)
  },
  else: {
    type: 'else',
    icon: icons.else,
    color: 'blue',
    label: 'Else',
    category: 'Control',
    defaultData: {},
    syntax: 'else {',
    strictPrev: ['if', 'else-if'],
    body: true,
    toCode: (ctx) => `else {\n${traverseHandle(ctx, 'body', ctx.indentLevel + 1)}${getIndent(ctx.indentLevel)}}\n`
  },
  while: {
    type: 'while',
    icon: icons.while,
    color: 'amber',
    label: 'While',
    category: 'Control',
    defaultData: { condition: 'x < 10' },
    fields: [
      { key: 'condition', label: 'Condition', type: 'text', placeholder: 'x < 10' }
    ],
    syntax: 'while ({{condition}}) {',
    body: true,
    toCode: (ctx) => {
      const indent = getIndent(ctx.indentLevel);
      const body = traverseHandle(ctx, 'body', ctx.indentLevel + 1);
      return `${indent}while (${ctx.getFieldValue('condition') || '1'}) {\n${body}${indent}}\n`;
    }
  },
  'do-while': {
    type: 'do-while',
    icon: icons['do-while'],
    color: 'amber',
    label: 'Do-While',
    category: 'Control',
    defaultData: { condition: 'x < 10' },
    fields: [
      { key: 'condition', label: 'Condition', type: 'text', placeholder: 'x < 10' }
    ],
    syntax: 'do {',
    tailSyntax: 'while ({{condition}});',
    body: true,
    toCode: (ctx) => {
      const indent = getIndent(ctx.indentLevel);
      const body = traverseHandle(ctx, 'body', ctx.indentLevel + 1);
      return `${indent}do {\n${body}${indent}} while (${ctx.getFieldValue('condition') || '1'});\n`;
    }
  },
  for: {
    type: 'for',
    icon: icons.for,
    color: 'amber',
    label: 'For',
    category: 'Control',
    layout: 'horizontal',
    defaultData: { init: 'int i = 0', condition: 'i < 10', increment: 'i++' },
    fields: [
      { key: 'init', label: 'Init', type: 'text', placeholder: 'int i = 0' },
      { key: 'condition', label: 'Condition', type: 'text', placeholder: 'i < 10' },
      { key: 'increment', label: 'Increment', type: 'text', placeholder: 'i++' }
    ],
    syntax: 'for ({{init}}; {{condition}}; {{increment}}) {',
    body: true,
    toCode: (ctx) => {
      const data = dataOf(ctx.node);
      const indent = getIndent(ctx.indentLevel);
      const body = traverseHandle(ctx, 'body', ctx.indentLevel + 1);
      return `${indent}for (${data.init || ''}; ${data.condition || '1'}; ${data.increment || ''}) {\n${body}${indent}}\n`;
    }
  },
  switch: {
    type: 'switch',
    icon: icons.switch,
    color: 'purple',
    label: 'Switch',
    category: 'Control',
    defaultData: { condition: 'x' },
    fields: [
      { key: 'condition', label: 'Variable', type: 'text', placeholder: 'x' }
    ],
    syntax: 'switch ({{condition}}) {',
    body: true,
    toCode: (ctx) => {
      const data = dataOf(ctx.node);
      const indent = getIndent(ctx.indentLevel);
      // No indent increment here so cases align with switch
      const body = traverseHandle(ctx, 'body', ctx.indentLevel);
      return `${indent}switch (${data.condition || 'x'}) {\n${body}${indent}}\n`;
    }
  },
  case: {
    type: 'case',
    icon: icons.case,
    color: 'purple',
    label: 'Case',
    category: 'Control',
    defaultData: { condition: '' },
    fields: [
      { key: 'condition', label: 'Value', type: 'text', placeholder: '1' }
    ],
    syntax: [
      'case {{condition}}:',
      'default:'
    ],
    strictPrev: ['switch', 'case'],
    body: true,
    toCode: (ctx) => {
      const data = dataOf(ctx.node);
      const indent = getIndent(ctx.indentLevel);
      const caseCondition = (data.condition || '').trim();
      const label = caseCondition ? `${indent}case ${caseCondition}:\n` : `${indent}default:\n`;
      // Case body is indented; the next case continues at the same level
      return label + traverseHandle(ctx, 'body', ctx.indentLevel + 1) + traverseHandle(ctx, 'next', ctx.indentLevel);
    }
  },
  break: {
    type: 'break',
    icon: icons.break,
    color: 'rose',
    label: 'Break',
    category: 'Control',
    defaultData: {},
    syntax: 'break;',
    toCode: ({ indentLevel }) => `${getIndent(indentLevel)}break;\n`
  },
  continue: {
    type: 'continue',
    icon: icons.continue,
    color: 'amber',
    label: 'Continue',
    category: 'Control',
    defaultData: {},
    syntax: 'continue;',
    toCode: ({ indentLevel }) => `${getIndent(indentLevel)}continue;\n`
  },
  printf: {
    type: 'printf',
    icon: icons.printf,
    color: 'blue',
    label: 'Printf',
    category: 'I/O',
    layout: 'horizontal',
    defaultData: { value: '"Hello World\\n"', params: '' },
    fields: [
      { key: 'value', label: 'Format String', type: 'text', placeholder: '"%d"', quoted: true },
      { key: 'params', label: 'Arguments', type: 'text', placeholder: 'x, y' }
    ],
    syntax: [
      'printf({{value}}, {{params}});',
      'printf({{value}});'
    ],
    toCode: ({ indentLevel, getFieldValue }) => {
      const indent = getIndent(indentLevel);
      const format = getFieldValue('value') || '"\\n"';
      const params = getFieldValue('params');
      if (params) {
        return `${indent}printf(${format}, ${params});\n`;
      }
      return `${indent}printf(${format});\n`;
    }
  },
  scanf: {
    type: 'scanf',
    icon: icons.scanf,
    color: 'blue',
    label: 'Scanf',
    category: 'I/O',
    layout: 'horizontal',
    defaultData: { value: '"%d"', params: '&x' },
    fields: [
      { key: 'value', label: 'Format String', type: 'text', placeholder: '"%d"', quoted: true },
      { key: 'params', label: 'Arguments', type: 'text', placeholder: '&x, &y' }
    ],
    syntax: 'scanf({{value}}, {{params}});',
    toCode: ({ indentLevel, getFieldValue }) => {
      const indent = getIndent(indentLevel);
      const format = getFieldValue('value') || '"%d"';
      const params = getFieldValue('params');
      return `${indent}scanf(${format}, ${params});\n`;
    }
  },
  'function-def': {
    type: 'function-def',
    icon: icons['function-def'],
    color: 'purple',
    label: 'Define Func',
    category: 'Structure',
    layout: 'horizontal',
    hidePrevHandle: true,
    defaultData: { varName: 'myFunc', varType: 'void', params: 'int a' },
    fields: [
      { key: 'varType', label: 'Return Type', type: 'type-selector' },
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'myFunc' },
      { key: 'params', label: 'Parameters', type: 'text', placeholder: 'int a, int b' }
    ],
    syntax: [
      '{{varType}} {{varName}}({{params}}) {',
      '{{varType}} {{varName}}() {'
    ],
    parserBodyHandle: 'next',
    toCode: ({ node, edges, traverse }) => {
      const data = dataOf(node);
      let code = `${data.varType || 'void'} ${data.varName || 'myFunc'}(${data.params || ''}) {\n`;
      const bodyEdge = edges.find(e => e.source === node.id && (e.sourceHandle === 'next' || !e.sourceHandle));
      if (bodyEdge) {
        code += traverse(bodyEdge.target, 1);
      }
      code += '}\n\n';
      return code;
    },
  },
  'function-call': {
    type: 'function-call',
    icon: icons['function-call'],
    color: 'purple',
    label: 'Call Func',
    category: 'I/O',
    layout: 'horizontal',
    defaultData: { varName: 'myFunc', params: '' },
    fields: [
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'myFunc' },
      { key: 'params', label: 'Arguments', type: 'text', placeholder: '5, x' }
    ],
    syntax: [
      '{{varName}}({{params}});',
      '{{varName}}();'
    ],
    matchGuard: (d) => isIdentifier(d.varName) && !/^(if|for|while|switch|return|sizeof)$/.test(d.varName),
    toCode: ({ node, indentLevel, getFieldValue }) =>
      statement(indentLevel, `${(dataOf(node)).varName || 'func'}(${getFieldValue('params') || ''})`)
  },
  malloc: {
    type: 'malloc',
    icon: icons.variable,
    color: 'emerald',
    label: 'Malloc',
    category: 'Memory',
    layout: 'horizontal',
    defaultData: { varName: 'items', varType: 'int', size: '10' },
    fields: [
      { key: 'varName', label: 'Pointer', type: 'text', placeholder: 'items' },
      { key: 'varType', label: 'Element Type', type: 'type-selector' },
      { key: 'size', label: 'Count', type: 'text', placeholder: '10' }
    ],
    syntax: '{{varType}} *{{varName}} = malloc(({{size}}) * sizeof({{varType}}));',
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const varName = data.varName || 'items';
      const varType = data.varType || 'int';
      const size = getFieldValue('size') || '10';
      return `${getIndent(indentLevel)}${varType} *${varName} = malloc((${size}) * sizeof(${varType}));\n`;
    }
  },
  realloc: {
    type: 'realloc',
    icon: icons.array,
    color: 'emerald',
    label: 'Realloc',
    category: 'Memory',
    layout: 'horizontal',
    defaultData: { varName: 'items', varType: 'int', size: '20' },
    fields: [
      { key: 'varName', label: 'Pointer', type: 'text', placeholder: 'items' },
      { key: 'varType', label: 'Element Type', type: 'type-selector' },
      { key: 'size', label: 'New Count', type: 'text', placeholder: '20' }
    ],
    syntax: '{{varName}} = realloc({{varName}}, ({{size}}) * sizeof({{varType}}));',
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const varName = data.varName || 'items';
      const varType = data.varType || 'int';
      const size = getFieldValue('size') || '20';
      return `${getIndent(indentLevel)}${varName} = realloc(${varName}, (${size}) * sizeof(${varType}));\n`;
    }
  },
  free: {
    type: 'free',
    icon: icons.return,
    color: 'rose',
    label: 'Free',
    category: 'Memory',
    layout: 'horizontal',
    defaultData: { varName: 'items' },
    fields: [
      { key: 'varName', label: 'Pointer', type: 'text', placeholder: 'items' }
    ],
    syntax: 'free({{varName}});',
    toCode: ({ node, indentLevel, getFieldValue }) =>
      statement(indentLevel, `free(${getFieldValue('varName') || (dataOf(node)).varName || 'items'})`)
  },
  return: {
    type: 'return',
    icon: icons.return,
    color: 'rose',
    label: 'Return',
    category: 'I/O',
    layout: 'horizontal',
    defaultData: { value: '0' },
    fields: [
      { key: 'value', label: 'Value', type: 'text', placeholder: '0' }
    ],
    syntax: 'return {{value}};',
    toCode: ({ indentLevel, getFieldValue }) => {
      const value = getFieldValue('value');
      return `${getIndent(indentLevel)}return ${value || '0'};\n`;
    }
  },
  variable: {
    type: 'variable',
    icon: icons.variable,
    color: 'emerald',
    label: 'Variable',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { varName: 'x', varType: 'int', value: '' },
    fields: [
      { key: 'varType', label: 'Type', type: 'type-selector' },
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'x' },
      { key: 'value', label: 'Value', type: 'text', placeholder: '' }
    ],
    syntax: [
      '{{varType}} {{varName}} = {{value}};',
      '{{varType}} {{varName}};'
    ],
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const value = getFieldValue('value');
      const indent = getIndent(indentLevel);
      const varType = data.varType || 'int';
      const varName = data.varName || 'x';

      // Check if value is defined and non-empty (ignoring whitespace)
      const hasValue = value !== undefined && value !== null && String(value).trim() !== '';

      if (hasValue) {
        return `${indent}${varType} ${varName} = ${value};\n`;
      } else {
        return `${indent}${varType} ${varName};\n`;
      }
    }
  },
  array: {
    type: 'array',
    icon: icons.array,
    color: 'emerald',
    label: 'Array',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { varName: 'arr', varType: 'int', size: '10', cols: '', value: '' },
    fields: [
      { key: 'varType', label: 'Type', type: 'type-selector' },
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'arr' },
      { key: 'size', label: 'Size', type: 'text', placeholder: '10' },
      { key: 'cols', label: 'Columns', type: 'text', placeholder: '2D only' },
      { key: 'value', label: 'Initial Values', type: 'text', placeholder: '' }
    ],
    // With Columns filled in it's a 2D array: int grid[2][3] = {{1, 2, 3}, {4, 5, 6}}; (Size = rows).
    syntax: [
      '{{varType}} {{varName}}[{{size}}][{{cols}}] = { {{value}} };',
      '{{varType}} {{varName}}[{{size}}][{{cols}}];',
      '{{varType}} {{varName}}[{{size}}] = { {{value}} };',
      '{{varType}} {{varName}}[{{size}}] = {{value}};',
      '{{varType}} {{varName}}[{{size}}];'
    ],
    // The fourth form is a string: char name[20] = "Ada";
    matchGuard: (d) => !/^\{\s*\}$/.test(d.value ?? ''),
    toCode: ({ node, indentLevel }) => {
      const data = dataOf(node);
      const indent = getIndent(indentLevel);
      const varType = data.varType || 'int';
      const varName = data.varName || 'arr';
      const cols = (data.cols ?? '').trim();
      const size = `${data.size || '10'}${cols ? `][${cols}` : ''}`;

      // Check if value exists and is not just whitespace
      const hasValue = data.value !== undefined && data.value !== null && String(data.value).trim() !== '';

      if (hasValue) {
        const value = String(data.value).trim();
        // A string literal fills a char array as is: char name[20] = "Ada";
        if (value.startsWith('"')) return `${indent}${varType} ${varName}[${size}] = ${value};\n`;
        return `${indent}${varType} ${varName}[${size}] = {${data.value}};\n`;
      }

      return `${indent}${varType} ${varName}[${size}];\n`;
    }
  },
  'array-access': {
    type: 'array-access',
    icon: icons['array-access'],
    color: 'emerald',
    label: 'Array Access',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { mode: ARRAY_WRITE, varName: 'arr', size: '0', cols: '', value: '10' },
    fields: [
      { key: 'mode', label: 'Action', type: 'select', options: [ARRAY_WRITE, ARRAY_READ] },
      { key: 'varName', label: 'Array', type: 'text', placeholder: 'arr' },
      { key: 'size', label: 'Index', type: 'text', placeholder: '0' },
      { key: 'cols', label: 'Column', type: 'text', placeholder: '2D only' },
      { key: 'value', label: 'Value', type: 'text', placeholder: '10' }
    ],
    // Write `arr[i] = value;` or read `value = arr[i];` (more specific than Assign's `x = y;`).
    // With Column filled in it reaches into a 2D array: grid[1][2] (Index = row).
    syntax: [
      '{{varName}}[{{size}}][{{cols}}] = {{value}};',
      '{{value}} = {{varName}}[{{size}}][{{cols}}];',
      '{{varName}}[{{size}}] = {{value}};',
      '{{value}} = {{varName}}[{{size}}];'
    ],
    syntaxData: [{ mode: ARRAY_WRITE }, { mode: ARRAY_READ }, { mode: ARRAY_WRITE }, { mode: ARRAY_READ }],
    matchGuard: (d) => /^[A-Za-z_][\w.]*$/.test((d.varName ?? '').trim())
      && (d.mode !== ARRAY_READ || isAssignable(d.value)),
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const column = getFieldValue('cols').trim();
      const element = `${data.varName || 'arr'}[${getFieldValue('size').trim() || '0'}]${column ? `[${column}]` : ''}`;
      const value = getFieldValue('value').trim() || '0';
      return statement(indentLevel, data.mode === ARRAY_READ ? `${value} = ${element}` : `${element} = ${value}`);
    }
  },
  struct: {
    type: 'struct',
    icon: icons.struct,
    color: 'purple',
    label: 'Struct',
    category: 'Structure',
    hidePrevHandle: true,
    hideNextHandle: true,
    body: true,
    defaultData: { varName: 'Point' },
    fields: [
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'Point' }
    ],
    // `struct Point { int x; int y; };` The members are the Variable (or Array) nodes chained from
    // its Body handle; the generator writes struct definitions above every function.
    syntax: 'struct {{varName}} {',
    tailSyntax: ';',
    matchGuard: (d) => isIdentifier(d.varName),
    toCode: (ctx) =>
      `struct ${(dataOf(ctx.node)).varName || 'Point'} {\n${traverseHandle(ctx, 'body', 1)}};\n\n`
  },
  'struct-var': {
    type: 'struct-var',
    icon: icons['struct-var'],
    color: 'emerald',
    label: 'Struct Var',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { structName: 'Point', varName: 'p', value: '' },
    fields: [
      { key: 'structName', label: 'Struct', type: 'text', placeholder: 'Point' },
      { key: 'varName', label: 'Name', type: 'text', placeholder: 'p' },
      { key: 'value', label: 'Values', type: 'text', placeholder: '1, 2' }
    ],
    syntax: [
      'struct {{structName}} {{varName}} = { {{value}} };',
      'struct {{structName}} {{varName}};'
    ],
    matchGuard: (d) => isIdentifier(d.structName) && isIdentifier(d.varName),
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const value = getFieldValue('value').trim();
      return statement(indentLevel, `struct ${data.structName || 'Point'} ${data.varName || 'p'}${value ? ` = {${value}}` : ''}`);
    }
  },
  assignment: {
    type: 'assignment',
    icon: icons.assignment,
    color: 'emerald',
    label: 'Assign',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { varName: 'x', value: '10' },
    fields: [
      { key: 'varName', label: 'Variable', type: 'text', placeholder: 'x' },
      { key: 'value', label: 'Value', type: 'text', placeholder: '10' }
    ],
    syntax: '{{varName}} = {{value}};',
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      const value = getFieldValue('value');
      return `${getIndent(indentLevel)}${data.varName || 'x'} = ${value || '0'};\n`;
    }
  },
  arithmetic: {
    type: 'arithmetic',
    icon: icons.arithmetic,
    color: 'emerald',
    label: 'Math',
    category: 'Data',
    layout: 'horizontal',
    defaultData: { varName: 'x', operator: '+', value: '1' },
    fields: [
      { key: 'varName', label: 'Variable', type: 'text', placeholder: 'x' },
      { key: 'operator', label: 'Op', type: 'select', options: ['+', '-', '*', '/', '%'] },
      { key: 'value', label: 'Value', type: 'text', placeholder: '1' }
    ],
    syntax: [
      '{{varName}} {{operator}}= {{value}};',
      '{{varName}}{{operator}}={{value}};'
    ],
    toCode: ({ node, indentLevel, getFieldValue }) => {
      const data = dataOf(node);
      return statement(indentLevel, `${data.varName || 'x'} ${data.operator || '+'}= ${getFieldValue('value') || '0'}`);
    }
  },
  comment: {
    type: 'comment',
    icon: icons.comment,
    color: 'zinc',
    label: 'Comment',
    category: 'Structure',
    defaultData: { value: 'This is a comment' },
    fields: [
      { key: 'value', label: 'Text', type: 'text', placeholder: 'Comment...' }
    ],
    toCode: ({ node, indentLevel }) => {
      const data = dataOf(node);
      return `${getIndent(indentLevel)}// ${data.value || ''}\n`;
    }
  },
  literal: {
    type: 'literal',
    icon: icons.variable,
    color: 'emerald',
    label: 'Literal',
    category: 'Data',
    defaultData: { value: '0' },
    fields: [
      { key: 'value', label: 'Value', type: 'text', placeholder: '0' }
    ],
    syntax: '{{value}};',
    // Whole blocks (for (;;) { ... }) and #if ... #endif are also kept here by the parser: no `;` after those.
    toCode: ({ indentLevel, getFieldValue }) => {
      const value = getFieldValue('value').trim();
      const isBlock = /^#/.test(value) || /^[\w\s*]+\([^{]*\)\s*\{[\s\S]*\}$/.test(value);
      return isBlock ? `${getIndent(indentLevel)}${value}\n` : statement(indentLevel, value);
    }
  },
};
