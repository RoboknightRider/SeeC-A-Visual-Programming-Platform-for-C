import React, { useCallback } from 'react';
import { Handle, Position, useReactFlow } from '@xyflow/react';
import { cn } from '../lib/utils';
import { isCString, toCString } from '../services/cText';
import { PORT_X, PORT_Y } from '../services/flowPorts';
import { 
  Terminal, Hash, Play, Variable, Calculator, ArrowRight, 
  GitBranch, Repeat, LogOut, Layers, Box, Globe, Brackets, Boxes, Package,
} from 'lucide-react';

import type { NodeData, NodeField } from './Nodes';

const FIELD_LABEL_CLASS = 'text-[9px] uppercase font-bold text-zinc-600';
const FIELD_CONTROL_CLASS = 'w-full h-8 bg-zinc-950 border border-zinc-800 rounded px-2 text-[11px] font-mono text-emerald-400 outline-none focus:border-emerald-500/50 nodrag';
const HEADER_ROW_CLASS = 'h-4 flex items-center gap-1 mb-1';
const FIELDS_ROW_CLASS = 'h-[52px] flex flex-nowrap items-end gap-1.5 overflow-x-auto overflow-y-hidden pb-0.5';
const FIELD_SLOT_CLASS = 'h-[52px] min-w-[104px] flex-none';
const FIELD_STACK_CLASS = 'h-full flex flex-col justify-between';

const NODE_THEME_STYLES: Record<string, { border: string; icon: string }> = {
  blue: { border: 'border-blue-500 shadow-blue-500/20', icon: 'text-blue-500' },
  emerald: { border: 'border-emerald-500 shadow-emerald-500/20', icon: 'text-emerald-500' },
  amber: { border: 'border-amber-500 shadow-amber-500/20', icon: 'text-amber-500' },
  purple: { border: 'border-purple-500 shadow-purple-500/20', icon: 'text-purple-500' },
  rose: { border: 'border-rose-500 shadow-rose-500/20', icon: 'text-rose-500' },
};

type IconComponent = React.ComponentType<{ className?: string }>;

export const icons: Record<string, IconComponent> = {
  include: Hash,
  define: Hash,
  main: Play,
  globals: Globe,
  variable: Variable,
  literal: Variable,
  array: Layers,
  printf: Terminal,
  scanf: Terminal,
  arithmetic: Calculator,
  assignment: ArrowRight,
  if: GitBranch,
  else: GitBranch,
  'else-if': GitBranch,
  while: Repeat,
  for: Repeat,
  'do-while': Repeat,
  switch: GitBranch,
  case: GitBranch,
  break: LogOut,
  continue: Repeat,
  'function-def': Box,
  'function-call': Box,
  return: LogOut,
  comment: Hash,
  'array-access': Brackets,
  struct: Boxes,
  'struct-var': Package,
};

/** The headers the Include node's dropdown offers. Any other name can still be typed ("Other header…"). */
export const STANDARD_HEADERS = ['stdio.h', 'stdlib.h', 'string.h', 'math.h', 'ctype.h', 'time.h', 'stdbool.h', 'limits.h'];
const OTHER_HEADER = '__other__';

const HandleLabel = ({ children, position, className }: { children: React.ReactNode; position: 'top' | 'bottom' | 'left' | 'right'; className?: string }) => (
  <span className={cn(
    "handle-label whitespace-nowrap",
    position === 'top' ? "bottom-full mb-2 left-1/2 -translate-x-1/2" : 
    position === 'bottom' ? "top-full mt-2 left-1/2 -translate-x-1/2" :
    position === 'left' ? "right-full mr-2 top-1/2 -translate-y-1/2" :
    "left-full ml-2 top-1/2 -translate-y-1/2",
    className
  )}>
    {children}
  </span>
);

interface NodeWrapperProps {
  id: string;
  data: NodeData;
  selected?: boolean;
  children?: React.ReactNode;
  className?: string;
  showDefaultHandles?: boolean;
  color?: string;
  hidePrevHandle?: boolean;
  hideNextHandle?: boolean;
  /** Right in the horizontal layout (flowLayout.ts). */
  sourcePosition?: Position;
  /** Top, or Left in the horizontal layout. The other way round for the first node of a body. */
  targetPosition?: Position;
}

const NodeWrapper = React.memo(({ 
  data, 
  selected, 
  children, 
  className, 
  showDefaultHandles = true,
  color,
  hidePrevHandle = false,
  hideNextHandle = false,
  sourcePosition,
  targetPosition,
}: NodeWrapperProps) => {
  const Icon = icons[data.type] || Terminal;
  const horizontal = sourcePosition === Position.Right;
  const fromLeft = targetPosition === Position.Left;

  const theme = color ? NODE_THEME_STYLES[color] : undefined;
  const colorClass = theme?.border || 'border-zinc-800';
  const iconColorClass = theme?.icon || 'text-emerald-500';

  return (
    <div className={cn(
      "min-w-[150px] p-3 bg-zinc-900 border-2 rounded-xl text-zinc-100 shadow-2xl relative group",
      selected ? (color ? colorClass : "border-emerald-500 shadow-emerald-500/20") : "border-zinc-800",
      className
    )}>
      <div className={HEADER_ROW_CLASS}>
        <Icon className={cn("w-3 h-3", iconColorClass)} />
        <span className="text-[8px] font-bold uppercase tracking-normal opacity-60 leading-none">{(data as { label?: string }).label || data.type}</span>
      </div>
      
      <div>
        {children}
      </div>

      {showDefaultHandles && (
        <>
          {!hidePrevHandle && (
            <div className="absolute handle-wrapper" style={fromLeft ? { left: 0, top: PORT_Y } : { left: PORT_X, top: 0 }}>
              <Handle type="target" position={fromLeft ? Position.Left : Position.Top} id="prev" className="!bg-zinc-700 !border-zinc-900 !w-3 !h-3" />
              <HandleLabel position={fromLeft ? 'left' : 'top'}>Prev</HandleLabel>
            </div>
          )}
          {!hideNextHandle && (
            <div className="absolute handle-wrapper" style={horizontal ? { right: 0, top: PORT_Y } : { left: PORT_X, bottom: 0 }}>
              <Handle type="source" position={horizontal ? Position.Right : Position.Bottom} id="next" className={cn("!border-zinc-900 !w-3 !h-3", color === 'blue' ? "!bg-blue-500" : "!bg-emerald-500")} />
              <HandleLabel position={horizontal ? 'right' : 'bottom'}>{data.type === 'function-def' ? 'Body' : data.type === 'globals' ? 'Declarations' : 'Next'}</HandleLabel>
            </div>
          )}
        </>
      )}
    </div>
  );
});

interface DataInputProps {
  label?: string;
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** The field holds a C string: quotes the learner leaves out are added (see NodeField.quoted). */
  quoted?: boolean;
}

const DataInput = React.memo(({ label, value, onChange, placeholder, className, quoted }: DataInputProps) => {
  const [inputValue, setInputValue] = React.useState(value || '');
  /** While typing: the value this box last reported. Quotes added to it show once the learner leaves
   *  the box, because adding them at once would move the cursor. */
  const reportedRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (reportedRef.current !== null && reportedRef.current === (value || '')) return;
    reportedRef.current = null;
    setInputValue(value || '');
  }, [value]);

  const control = {
    value: inputValue,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const typed = e.target.value;
      // Something that isn't a string, such as a variable in imported code, is left as typed.
      const next = quoted && (!value || isCString(value)) ? toCString(typed) : typed;
      setInputValue(typed);
      reportedRef.current = next;
      onChange(next);
    },
    onBlur: () => {
      if (reportedRef.current !== null) setInputValue(reportedRef.current);
      reportedRef.current = null;
    },
    placeholder,
    className: cn(FIELD_CONTROL_CLASS, className),
  };

  return (
    <div className={FIELD_STACK_CLASS}>
      {label && <label className={FIELD_LABEL_CLASS}>{label}</label>}
      {/* Imported code can hold several lines (#if ... #endif); a one-line box would join them when edited. */}
      {inputValue.includes('\n')
        ? <textarea {...control} wrap="off" className={cn(control.className, 'resize-none py-1 nowheel')} />
        : <input type="text" {...control} />}
    </div>
  );
});

interface TypeSelectorProps {
  value?: string;
  onChange: (value: string) => void;
}

export const BASIC_TYPES = ['int', 'float', 'char', 'double', 'void', 'long'];

// Imported code can carry other types (`Point`, `static int`, `unsigned int`); list the current one
// too, otherwise the select silently displays `int` while the code uses something else.
const TypeSelector = React.memo(({ value, onChange }: TypeSelectorProps) => {
  const current = value || 'int';
  const options = BASIC_TYPES.includes(current) ? BASIC_TYPES : [current, ...BASIC_TYPES];
  return (
    <select
      value={current}
      onChange={(e) => onChange(e.target.value)}
      className={FIELD_CONTROL_CLASS}
    >
      {options.map(t => (
        <option key={t} value={t}>{t}</option>
      ))}
    </select>
  );
});

// A dropdown of the standard headers. "Other header…" swaps it for a text box, so a custom or less
// common header (my_utils.h, assert.h) can still be typed; imported code opens in that mode too.
const HeaderSelector = React.memo(({ value, onChange }: TypeSelectorProps) => {
  const current = value ?? 'stdio.h';
  const [typing, setTyping] = React.useState(!STANDARD_HEADERS.includes(current));
  if (typing) {
    return (
      <div className="flex gap-1">
        <input
          value={current}
          autoFocus={!value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="my_header.h"
          aria-label="Header name"
          className={FIELD_CONTROL_CLASS}
        />
        <button
          type="button"
          title="Pick a standard header instead"
          aria-label="Pick a standard header instead"
          onClick={() => { setTyping(false); if (!STANDARD_HEADERS.includes(current)) onChange('stdio.h'); }}
          className="h-8 px-2 shrink-0 rounded border border-zinc-800 bg-zinc-950 text-[11px] text-zinc-400 hover:text-emerald-400 nodrag"
        >
          ▾
        </button>
      </div>
    );
  }
  return (
    <select
      value={current}
      onChange={(e) => (e.target.value === OTHER_HEADER ? setTyping(true) : onChange(e.target.value))}
      className={FIELD_CONTROL_CLASS}
    >
      {STANDARD_HEADERS.map(h => <option key={h} value={h}>{h}</option>)}
      <option value={OTHER_HEADER}>Other header…</option>
    </select>
  );
});

export const GenericNode = React.memo((props: any) => {
  const { data, registryItem, id } = props;
  const horizontal = props.sourcePosition === Position.Right;
  const { setNodes } = useReactFlow();
  const fields: NodeField[] = registryItem?.fields || [];
  const hasFields = fields.length > 0;

  const triggerDataChange = useCallback(() => {
    window.dispatchEvent(new CustomEvent('seec-data-change'));
  }, []);

  const updateData = useCallback((key: string, val: string) => {
    window.dispatchEvent(new CustomEvent('seec-before-data-change'));
    setNodes((nds) =>
      nds.map((node) => {
        if (node.id === id) {
          return { ...node, data: { ...node.data, [key]: val } };
        }
        return node;
      })
    );
    // Fire after React applies the node update so listeners read fresh state.
    setTimeout(triggerDataChange, 0);
  }, [id, setNodes, triggerDataChange]);
  
  return (
    <NodeWrapper 
      {...props} 
      color={registryItem?.color}
      hidePrevHandle={registryItem?.hidePrevHandle}
      hideNextHandle={registryItem?.hideNextHandle}
    >
      <div className={hasFields ? FIELDS_ROW_CLASS : 'h-0'}>
        {fields.map((field: NodeField) => {
          return (
            <div key={field.key} className={FIELD_SLOT_CLASS} data-field={field.key}>
            {field.type === 'type-selector' ? (
              <div className={FIELD_STACK_CLASS}>
                {field.label && <label className={FIELD_LABEL_CLASS}>{field.label}</label>}
                <TypeSelector 
                  value={data[field.key]} 
                  onChange={(val: string) => updateData(field.key, val)} 
                />
              </div>
            ) : field.type === 'header-selector' ? (
              <div className={FIELD_STACK_CLASS}>
                {field.label && <label className={FIELD_LABEL_CLASS}>{field.label}</label>}
                <HeaderSelector
                  value={data[field.key]}
                  onChange={(val: string) => updateData(field.key, val)}
                />
              </div>
            ) : field.type === 'select' ? (
               <div className={FIELD_STACK_CLASS}>
                {field.label && <label className={FIELD_LABEL_CLASS}>{field.label}</label>}
                <select 
                  value={data[field.key]} 
                  onChange={(e) => updateData(field.key, e.target.value)}
                  className={FIELD_CONTROL_CLASS}
                >
                  {field.options?.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                </select>
              </div>
            ) : (
              <DataInput 
                label={field.label}
                value={data[field.key]}
                onChange={(val: string) => updateData(field.key, val)}
                placeholder={field.placeholder}
                className={field.className}
                quoted={field.quoted}
              />
            )}
          </div>
        );
        })}
      </div>

      {registryItem?.body && (
        <div
          className="absolute handle-wrapper"
          style={horizontal ? { left: PORT_X, bottom: 0 } : { right: 0, top: PORT_Y }}
        >
          <Handle
            type="source"
            position={horizontal ? Position.Bottom : Position.Right}
            id="body"
            className="!border-zinc-900 !w-3 !h-3 !bg-amber-500"
          />
          <HandleLabel position={horizontal ? 'bottom' : 'right'}>Body</HandleLabel>
        </div>
      )}
    </NodeWrapper>
  );
});
