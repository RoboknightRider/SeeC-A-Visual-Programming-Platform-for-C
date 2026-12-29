import React, { useMemo, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { Check, Copy, Cpu, Globe, Workflow } from 'lucide-react';
import { useCopy } from '../../hooks/useCopy';
import { cn } from '../../lib/utils';
import { canvasFor } from '../../services/nodeGuide';
import { Markdown } from '../Markdown';
import { CodeCheckNote, KnowledgeNote, NodeGuideSteps, NoNodeNote, UnsureNote } from '../tutorial/AnswerNotes';
import { useTutorial } from '../tutorial/TutorialContext';
import { parseSegments, type Message } from './messages';

/** Replaces the canvas with these nodes; false while a program is running. */
export type BuildOnCanvas = (nodes: Node[], edges: Edge[]) => boolean;

const MARKDOWN_CLASSES = cn(
  'chat-markdown prose prose-invert max-w-none text-xs space-y-1.5',
  '[&_strong]:font-bold [&_strong]:text-white',
  '[&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4',
  '[&_code]:bg-zinc-950 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono [&_code]:text-[11px]',
  '[&_pre]:bg-zinc-950 [&_pre]:p-2 [&_pre]:rounded-md [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0'
);

export const MessageMarkdown = ({ content }: { content: string }) => (
  <div className={MARKDOWN_CLASSES}>
    <Markdown>{content}</Markdown>
  </div>
);

function CodeBlock({ content, language }: { content: string; language?: string }) {
  const [copied, copy] = useCopy();
  return (
    <div className="overflow-hidden rounded-md border border-zinc-700 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-2 py-1">
        <span className="text-[10px] uppercase tracking-wide text-zinc-500">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => copy(content)}
          className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:text-white"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-2">
        <code className="whitespace-pre-wrap text-[11px] font-mono text-zinc-200">{content}</code>
      </pre>
    </div>
  );
}

/**
 * Under an answer with a whole program: puts it on the canvas as nodes, made by SeeC's own parser.
 * Hidden during a tutorial level, where building it is the exercise.
 */
function BuildOnCanvasButton({ answer, onBuild }: { answer: string; onBuild: BuildOnCanvas }) {
  const flow = useMemo(() => canvasFor(answer), [answer]);
  const { activeLevel } = useTutorial();
  const [result, setResult] = useState<'built' | 'locked' | null>(null);
  if (!flow || activeLevel) return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setResult(onBuild(flow.nodes, flow.edges) ? 'built' : 'locked')}
        title="Replace the canvas with this program as nodes"
        className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
      >
        <Workflow size={12} /> Build on canvas
      </button>
      <p role="status" className="mt-1 text-[10px] opacity-75">
        {result === 'built' ? 'Built. To get your old canvas back, use Undo on the canvas.'
          : result === 'locked' ? 'Your program is still running. Stop it first, then try again.'
          : 'This replaces what is on your canvas.'}
      </p>
    </div>
  );
}

const bubbleClass = 'p-3 rounded-lg max-w-[85%] break-words border transition-colors';

function AIMessage({ message, onBuild }: { message: Message; onBuild: BuildOnCanvas }) {
  const { text, details, note, notice } = message;
  const isLocal = message.provider === 'local';
  const segments = useMemo(() => parseSegments(text), [text]);
  return (
    <div className={cn(
      bubbleClass, 'self-start',
      isLocal ? 'bg-amber-950 border-amber-700 text-amber-100' : 'bg-emerald-950 border-emerald-700 text-emerald-100'
    )}>
      <div className={cn(
        'flex items-center gap-1.5 mb-1.5 text-[10px] font-semibold tracking-wide uppercase opacity-75',
        isLocal ? 'text-amber-400' : 'text-emerald-400'
      )}>
        {isLocal ? <Cpu size={11} /> : <Globe size={11} />}
        <span>{isLocal ? 'Offline AI' : 'Online AI'}</span>
      </div>

      <UnsureNote unsure={details?.unsure} check={details?.codeCheck} />
      <NoNodeNote guide={details?.nodeGuide} />
      <div className="space-y-2">
        {segments.map((segment, index) => (segment.type === 'code'
          ? <CodeBlock key={index} content={segment.content} language={segment.language} />
          : <MessageMarkdown key={index} content={segment.content} />))}
      </div>
      <NodeGuideSteps guide={details?.nodeGuide} open className={MARKDOWN_CLASSES} />
      {!notice && details?.codeCheck !== 'failed' && <BuildOnCanvasButton answer={text} onBuild={onBuild} />}
      {note && <p className="mt-1 text-[10px] opacity-75">{note}</p>}
      {details && (
        <>
          <CodeCheckNote check={details.codeCheck} note={details.codeNote} />
          <KnowledgeNote lookup={details.webLookup} />
        </>
      )}
    </div>
  );
}

/** Memoised: formatting a long conversation again on every keystroke made typing slow. */
export const ChatMessage = React.memo(({ message, onBuild }: { message: Message; onBuild: BuildOnCanvas }) => (
  message.sender === 'ai' ? <AIMessage message={message} onBuild={onBuild} /> : (
    <div className={cn(bubbleClass, 'bg-blue-700 border-blue-600 text-white self-end')}>
      <MessageMarkdown content={message.text} />
    </div>
  )
));
