/**
 * An outline and a small tag on some of the canvas's nodes. A style rule on React Flow's own node
 * wrappers, so it follows pans and zooms with no per-frame work. When a node has several marks, the
 * one rendered last shows.
 */
export function NodeMark({ ids, label, color, line }: {
  ids: string[];
  label: string;
  /** CSS colour of the outline and the tag. */
  color: string;
  line: 'dashed' | 'solid';
}) {
  if (!ids.length) return null;
  const sel = (suffix = '') => ids.map(id => `.react-flow__node[data-id="${CSS.escape(id)}"]${suffix}`).join(',\n');
  return (
    <style>{`
${sel()} { outline: 2px ${line} ${color}; outline-offset: 4px; border-radius: 10px; }
${sel('::after')} {
  content: '${label}'; position: absolute; top: -14px; left: 34px; padding: 1px 6px; border-radius: 9999px;
  background: ${color}; color: rgb(24 24 27); font: 700 10px/16px system-ui, sans-serif; pointer-events: none;
}`}</style>
  );
}
