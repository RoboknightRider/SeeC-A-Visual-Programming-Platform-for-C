import React from 'react';
import { HardDrive, Send, Trash2, Wifi } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  sendChat, TUTOR_OFFLINE_TEXT, type ChatProgress, type ChatReply, type LearnerContext, type TutorialLevel, type TutorMessage,
} from '../../services/tutorApi';
import { Markdown } from '../Markdown';
import { CodeCheckNote, GeneratingIndicator, KnowledgeNote, MARKDOWN_CLASSES, NodeGuideSteps, NoNodeNote, UnsureNote } from './AnswerNotes';
import { TutorModeBadge, TutorModeSwitch, useTutorStatus } from './TutorMode';

type ChatEntry = TutorMessage & Pick<ChatReply, 'mode' | 'webLookup' | 'codeCheck' | 'codeNote' | 'unsure'>;

/**
 * Each level's tutor chat, kept while the app is open so switching to the Step or Theory tab and
 * back doesn't lose it. A level's chat is dropped when the level is completed, or with the
 * trash button in the Tutor tab.
 */
const chatHistory = new Map<string, ChatEntry[]>();
export const clearTutorChat = (levelId: string) => { chatHistory.delete(levelId); };
export const clearAllTutorChats = () => chatHistory.clear();

const PROGRESS_LABELS: Partial<Record<ChatProgress['stage'], string>> = { checking: 'Checking the code…', fixing: 'Fixing the code…' };

function Answer({ entry }: { entry: ChatEntry }) {
  return (
    <>
      <UnsureNote unsure={entry.unsure} check={entry.codeCheck} />
      <NoNodeNote guide={entry.nodeGuide} />
      <div className={MARKDOWN_CLASSES}><Markdown>{entry.content}</Markdown></div>
      {/* Closed in a level: its own steps come first. */}
      <NodeGuideSteps guide={entry.nodeGuide} className={MARKDOWN_CLASSES} />
      {entry.mode && (
        <p className="mt-1 flex items-center gap-1 text-[10px] text-zinc-500">
          {entry.mode === 'cloud' ? <Wifi size={10} /> : <HardDrive size={10} />}
          {entry.mode === 'cloud' ? 'Online mode' : 'Local Offline Mode'}
        </p>
      )}
      <CodeCheckNote check={entry.codeCheck} note={entry.codeNote} />
      <KnowledgeNote lookup={entry.webLookup} />
    </>
  );
}

/** Memoised: typing a question doesn't render every message again. */
const Message = React.memo(({ entry }: { entry: ChatEntry }) => (
  <div
    className={cn(
      'rounded-md px-2 py-1.5 text-xs',
      entry.role === 'user' ? 'ml-6 bg-emerald-500/20 text-zinc-100' : 'mr-6 border border-zinc-800 bg-zinc-950',
    )}
  >
    {entry.role === 'assistant' ? <Answer entry={entry} /> : entry.content}
  </div>
));

/** The level's chat with the tutor. Give it `key={level.id}`: every level has its own. */
export function TutorTab({ level, stepIndex, getContext }: {
  level: TutorialLevel;
  stepIndex: number;
  getContext: () => LearnerContext;
}) {
  const [messages, setMessagesState] = React.useState<ChatEntry[]>(() => chatHistory.get(level.id) ?? []);
  const setMessages = (next: ChatEntry[]) => {
    if (next.length) chatHistory.set(level.id, next); else chatHistory.delete(level.id);
    setMessagesState(next);
  };
  const [input, setInput] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<ChatProgress | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  // Shown when the tab opens, so problems show before the first question.
  const [status, refreshStatus] = useTutorStatus();

  // Follow new text, unless the learner has scrolled up to read.
  const listRef = React.useRef<HTMLDivElement>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  const followRef = React.useRef(true);
  React.useEffect(() => { if (followRef.current) endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, busy, progress]);
  const handleScroll = () => {
    const list = listRef.current;
    if (list) followRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    const next: ChatEntry[] = [...messages, { role: 'user', content: text }];
    followRef.current = true;
    setMessages(next);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const history: TutorMessage[] = next.map(({ role, content, nodeGuide }) => ({ role, content, nodeGuide }));
      const { reply, source, mode, webLookup, codeCheck, codeNote, nodeGuide, unsure } = await sendChat({
        level, stepIndex, messages: history, ...getContext(), onProgress: setProgress,
      });
      setMessages([...next, { role: 'assistant', content: reply, mode, webLookup, codeCheck, codeNote, nodeGuide, unsure }]);
      setNote(source === 'local-ai' ? `${TUTOR_OFFLINE_TEXT}, so the app's own AI answered without SeeC's guides.` : null);
      // A cloud request that fell back to the local model means the mode just changed.
      if (mode && status && mode !== status.mode) refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The tutor could not answer.');
      refreshStatus();
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <TutorModeSwitch onChange={() => setNote(null)} />
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => { setMessages([]); setError(null); setNote(null); }}
            disabled={busy}
            title="Delete this chat"
            aria-label="Delete this chat"
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-red-400 disabled:opacity-40"
          >
            <Trash2 size={12} />
            Clear chat
          </button>
        )}
      </div>
      {status && (
        <div role="status" className="space-y-1">
          <TutorModeBadge mode={status.mode} />
          <p className="text-[11px] leading-snug text-zinc-400">{status.summary}</p>
        </div>
      )}
      <div ref={listRef} onScroll={handleScroll} className="min-h-[120px] flex-1 space-y-2 overflow-y-auto pr-1">
        {messages.length === 0 && (
          <p className="text-xs text-zinc-400">Ask anything about {level.displayName} or this step, for example "Why do I need a semicolon?"</p>
        )}
        {messages.map((entry, i) => <Message key={i} entry={entry} />)}
        {busy && progress?.text && (
          <div className="mr-6 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs">
            <div className={MARKDOWN_CLASSES}><Markdown>{progress.text}</Markdown></div>
          </div>
        )}
        {busy && <GeneratingIndicator label={progress ? PROGRESS_LABELS[progress.stage] : undefined} />}
        <div ref={endRef} />
      </div>
      {note && <p className="text-[11px] text-zinc-500">{note}</p>}
      {error && <p role="alert" className="text-[11px] text-amber-400">{error}</p>}
      <form onSubmit={send} className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask the tutor…"
          aria-label="Message the tutor"
          maxLength={2000}
          className="h-8 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 text-xs text-zinc-100 outline-none focus:border-emerald-500/50"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-600 text-white transition-colors hover:bg-emerald-500 disabled:opacity-40"
          aria-label="Send"
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
