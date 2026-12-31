import React from 'react';
import { Handle, Position, useReactFlow } from '@xyflow/react';
import { Terminal } from 'lucide-react';
import { cn } from '../lib/utils';
import { PORT_X, PORT_Y } from '../services/flowPorts';
import type { NodeData, NodeField, NodeRegistryItem } from './Nodes';

const FIELD_LABEL_CLASS = 'text-[9px] uppercase font-bold text-zinc-600';
const FIELD_CONTROL_CLASS = 'w-full h-8 bg-zinc-950 border border-zinc-800 rounded px-2 text-[11px] font-mono text-emerald-400 outline-none focus:border-emerald-500/50 nodrag';
const HEADER_ROW_CLASS = 'h-4 flex items-center gap-1 mb-1';
const FIELDS_ROW_CLASS = 'h-[52px] flex flex-nowrap items-end gap-1.5 overflow-x-auto overflow-y-hidden pb-0.5';
const FIELD_SLOT_CLASS = 'h-[52px] min-w-[104px] flex-none flex flex-col justify-between';

const NODE_THEME_STYLES: Record<string, { border: string; icon: string }> = {
  blue: { border: 'border-blue-500 shadow-blue-500/20', icon: 'text-blue-500' },
  emerald: { border: 'border-emerald-500 shadow-emerald-500/20', icon: 'text-emerald-500' },
  amber: { border: 'border-amber-500 shadow-amber-500/20', icon: 'text-amber-500' },
  purple: { border: 'border-purple-500 shadow-purple-500/20', icon: 'text-purple-500' },
  rose: { border: 'border-rose-500 shadow-rose-500/20', icon: 'text-rose-500' },
};

/** The headers the Include node's dropdown offers. Any other name can still be typed ("Other header…"). */
export const STANDARD_HEADERS = ['stdio.h', 'stdlib.h', 'string.h', 'math.h', 'ctype.h', 'time.h', 'stdbool.h', 'limits.h'];
const OTHER_HEADER = '__other__';

const LABEL_POSITION = {
  top: 'bottom-full mb-2 left-1/2 -translate-x-1/2',
  bottom: 'top-full mt-2 left-1/2 -translate-x-1/2',
  left: 'right-full mr-2 top-1/2 -translate-y-1/2',
  right: 'left-full ml-2 top-1/2 -translate-y-1/2',
};

/** A connection point on one side of the node, with its name on hover. */
const Port = ({ id, side, name, color }: { id: 'prev' | 'next' | 'body'; side: Position; name: string; color: string }) => {
  const upright = side === Position.Top || side === Position.Bottom;
  return (
    <div className="absolute handle-wrapper" style={{ [side]: 0, [upright ? 'left' : 'top']: upright ? PORT_X : PORT_Y }}>
      <Handle type={id === 'prev' ? 'target' : 'source'} position={side} id={id} className={cn('!border-zinc-900 !w-3 !h-3', color)} />
      <span className={cn('handle-label', LABEL_POSITION[side])}>{name}</span>
    </div>
  );
};

interface FieldControlProps {
  value?: string;
  onChange: (value: string) => void;
}

const TextField = ({ value = '', onChange, placeholder }: FieldControlProps & { placeholder?: string }) => {
  // What is typed shows at once; the node's own data follows.
  const [typed, setTyped] = React.useState(value);
  React.useEffect(() => setTyped(value), [value]);
  const control = {
    value: typed,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setTyped(event.target.value);
      onChange(event.target.value);
    },
    placeholder,
  };
  // Imported code can hold several lines (#if ... #endif); a one-line box would join them when edited.
  return typed.includes('\n')
    ? <textarea {...control} wrap="off" className={cn(FIELD_CONTROL_CLASS, 'resize-none py-1 nowheel')} />
    : <input type="text" {...control} className={FIELD_CONTROL_CLASS} />;
};

const Select = ({ value, onChange, options }: FieldControlProps & { options: string[] }) => (
  <select value={value} onChange={event => onChange(event.target.value)} className={FIELD_CONTROL_CLASS}>
    {options.map(option => <option key={option} value={option}>{option}</option>)}
  </select>
);

export const BASIC_TYPES = ['int', 'float', 'char', 'double', 'void', 'long'];

// Imported code can carry other types (`Point`, `static int`, `unsigned int`); list the current one
// too, otherwise the select silently displays `int` while the code uses something else.
const TypeSelector = ({ value, onChange }: FieldControlProps) => {
  const current = value || 'int';
  return <Select value={current} onChange={onChange} options={BASIC_TYPES.includes(current) ? BASIC_TYPES : [current, ...BASIC_TYPES]} />;
};

// A dropdown of the standard headers. "Other header…" swaps it for a text box, so a custom or less
// common header (my_utils.h, assert.h) can still be typed; imported code opens in that mode too.
const HeaderSelector = ({ value, onChange }: FieldControlProps) => {
  const current = value ?? 'stdio.h';
  const [typing, setTyping] = React.useState(false);
  if (typing || !STANDARD_HEADERS.includes(current)) {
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
};

interface GenericNodeProps {
  id: string;
  data: NodeData;
  selected?: boolean;
  /** Right in the horizontal layout (flowLayout.ts). */
  sourcePosition?: Position;
  /** Top, or Left in the horizontal layout. The other way round for the first node of a body. */
  targetPosition?: Position;
  registryItem: NodeRegistryItem | undefined;
}

const nextPortName = (type: string) => (type === 'function-def' ? 'Body' : type === 'globals' ? 'Declarations' : 'Next');

/** A node as the registry describes it: its title, fields and ports. */
export const GenericNode = React.memo(({ id, data, selected, sourcePosition, targetPosition, registryItem }: GenericNodeProps) => {
  const { updateNodeData } = useReactFlow();
  const { fields = [], color = '', hidePrevHandle, hideNextHandle, body, icon: Icon = Terminal } = registryItem ?? {};
  const horizontal = sourcePosition === Position.Right;
  const theme = NODE_THEME_STYLES[color];

  const control = (field: NodeField) => {
    const props = {
      value: data[field.key as keyof NodeData] as string | undefined,
      onChange: (value: string) => updateNodeData(id, { [field.key]: value }),
    };
    switch (field.type) {
      case 'type-selector': return <TypeSelector {...props} />;
      case 'header-selector': return <HeaderSelector {...props} />;
      case 'select': return <Select {...props} options={field.options ?? []} />;
      default: return <TextField {...props} placeholder={field.placeholder} />;
    }
  };

  return (
    <div className={cn(
      'min-w-[150px] p-3 bg-zinc-900 border-2 rounded-xl text-zinc-100 shadow-2xl relative group',
      !selected ? 'border-zinc-800' : theme?.border ?? 'border-zinc-800',
    )}>
      <div className={HEADER_ROW_CLASS}>
        <Icon className={cn('w-3 h-3', theme?.icon ?? 'text-emerald-500')} />
        <span className="text-[8px] font-bold uppercase tracking-normal opacity-60 leading-none">{data.label || data.type}</span>
      </div>

      <div className={fields.length ? FIELDS_ROW_CLASS : 'h-0'}>
        {fields.map(field => (
          <div key={field.key} className={FIELD_SLOT_CLASS} data-field={field.key}>
            {field.label && <label className={FIELD_LABEL_CLASS}>{field.label}</label>}
            {control(field)}
          </div>
        ))}
      </div>

      {!hidePrevHandle && <Port id="prev" side={targetPosition === Position.Left ? Position.Left : Position.Top} name="Prev" color="!bg-zinc-700" />}
      {!hideNextHandle && (
        <Port id="next" side={horizontal ? Position.Right : Position.Bottom} name={nextPortName(data.type)} color={color === 'blue' ? '!bg-blue-500' : '!bg-emerald-500'} />
      )}
      {body && <Port id="body" side={horizontal ? Position.Bottom : Position.Right} name="Body" color="!bg-amber-500" />}
    </div>
  );
});
