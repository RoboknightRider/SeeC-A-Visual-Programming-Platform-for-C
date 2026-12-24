import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const PLUGINS = [remarkGfm];
// Wide tables scroll inside their own box instead of stretching the card.
const COMPONENTS = {
  table: ({ node: _node, ...props }: any) => <div className="markdown-table"><table {...props} /></div>,
};

/** Markdown with tables (react-markdown alone shows them as raw `| a | b |` text). */
export const Markdown = React.memo(({ children }: { children: string }) => (
  <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>{children}</ReactMarkdown>
));
