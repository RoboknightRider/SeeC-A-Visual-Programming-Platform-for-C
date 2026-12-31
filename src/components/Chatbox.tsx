import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, MessageSquare, Minimize2, Send, Trash2, X } from 'lucide-react';
import { useStableCallback } from '../hooks/useStableCallback';
import { clamp, trackDrag } from '../lib/drag';
import { cn } from '../lib/utils';
import { sendChat, TUTOR_OFFLINE_TEXT, type ChatProgress, type LearnerContext } from '../services/tutorApi';
import { ChatMessage, MessageMarkdown, type BuildOnCanvas } from './chat/ChatMessage';
import { GREETING, addMessage, loadMessages, saveMessages, toHistory, type Message } from './chat/messages';
import { ProviderSwitch } from './chat/ProviderSwitch';
import { useAIProvider } from './chat/useAIProvider';
import { GeneratingIndicator } from './tutorial/AnswerNotes';

interface ChatboxProps {
  showChat: boolean;
  setShowChat: (show: boolean) => void;
  /** A failed run to explain as soon as the chat is open. */
  initialError: string;
  /** The canvas, the code and the last failed run, read when a question is sent. */
  getContext: () => LearnerContext;
  clearInitialError: () => void;
  buildOnCanvas: BuildOnCanvas;
  /** A question already typed when the chat opens; '' = none. */
  starter: string;
  /** A question was sent. */
  onAsked: () => void;
}

const DEFAULT_SIZE = { width: 416, height: 448 };
const MIN_SIZE = { width: 340, height: 320 };
/** Kept free between the chat and the window's edges. */
const VIEWPORT_PADDING = 24;
const FULLSCREEN_INSET = 12;

const EXPLAIN_ERROR_PROMPT = 'My program has an error. What is wrong, and how do I fix it?';
const PROGRESS_LABELS: Record<ChatProgress['stage'], string> = {
  writing: 'Thinking...', checking: 'Checking the code…', fixing: 'Fixing the code…',
};

const headerButtonClass = 'p-1.5 hover:bg-zinc-800 rounded-lg text-zinc-400 hover:text-white transition-colors border border-zinc-800 bg-zinc-950';

export const Chatbox = React.memo(({
  showChat, setShowChat, initialError, getContext, clearInitialError, buildOnCanvas, starter, onAsked,
}: ChatboxProps) => {
  const [messages, setMessages] = useState<Message[]>(loadMessages);
  const [chatInput, setChatInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  /** The answer being written, once some of it has arrived. */
  const [progress, setProgress] = useState<ChatProgress | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [size, setSize] = useState(DEFAULT_SIZE);
  const { provider, setProvider, onlineAvailable } = useAIProvider();

  /** Goes up when the chat is cleared: an answer still on its way then belongs to the deleted chat. */
  const chatIdRef = useRef(0);
  const answerRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  // Follow new text, unless the learner has scrolled up to read.
  const followRef = useRef(true);

  useEffect(() => saveMessages(messages), [messages]);
  useEffect(() => { if (showChat) followRef.current = true; }, [showChat]); // opens at the newest message

  useEffect(() => {
    if (followRef.current) chatEndRef.current?.scrollIntoView({ behavior: progress ? 'auto' : 'smooth' });
  }, [messages, isLoading, progress, showChat]);

  const clearChat = () => {
    chatIdRef.current++;
    answerRef.current?.abort();
    setMessages(GREETING);
    setChatInput('');
    setIsLoading(false);
    setProgress(null);
    clearInitialError();
  };

  const startResize = (event: React.PointerEvent) => {
    trackDrag(event, (dx, dy) => setSize({
      width: clamp(size.width - dx, MIN_SIZE.width, window.innerWidth - VIEWPORT_PADDING),
      height: clamp(size.height - dy, MIN_SIZE.height, window.innerHeight - VIEWPORT_PADDING),
    }));
  };

  /** `errorLog`: the failed run the question is about, instead of the latest one. */
  const sendMessage = useStableCallback(async (text: string, errorLog?: string) => {
    const chatId = chatIdRef.current;
    const isCurrent = () => chatId === chatIdRef.current;
    const asked = addMessage(messages, { id: Date.now().toString(), sender: 'user', text });
    followRef.current = true;
    setMessages(asked);
    setIsLoading(true);
    onAsked();

    const controller = new AbortController();
    answerRef.current = controller;
    let answer: Omit<Message, 'id' | 'sender'>;
    try {
      const context = getContext();
      const reply = await sendChat({
        ...context,
        compilerErrors: errorLog ?? context.compilerErrors,
        messages: toHistory(asked),
        mode: provider === 'local' ? 'local' : 'auto',
        onProgress: next => { if (isCurrent()) setProgress(next); },
        signal: controller.signal,
      });
      answer = {
        text: reply.reply,
        note: reply.source === 'local-ai' ? `${TUTOR_OFFLINE_TEXT}, so this was answered without SeeC's guides.`
          : provider === 'gemini' && reply.mode === 'local' && reply.source === 'ai' ? "Online AI wasn't available, so Offline AI answered."
          : undefined,
        provider: reply.mode === 'local' ? 'local' : 'gemini',
        details: { webLookup: reply.webLookup, codeCheck: reply.codeCheck, codeNote: reply.codeNote, nodeGuide: reply.nodeGuide, unsure: reply.unsure },
      };
    } catch (error) {
      answer = { text: error instanceof Error ? error.message : 'The AI could not answer.', provider, notice: true };
    }
    if (!isCurrent()) return;
    setMessages(addMessage(asked, { id: `${Date.now()}-ai`, sender: 'ai', ...answer }));
    setIsLoading(false);
    setProgress(null);
  });

  useEffect(() => {
    if (!showChat || !starter) return;
    setChatInput(text => text || starter);
    return () => setChatInput(text => (text === starter ? '' : text));
  }, [showChat, starter]);

  const submitInput = () => {
    const text = chatInput.trim();
    if (!text || isLoading) return;
    setChatInput('');
    void sendMessage(text);
  };

  useEffect(() => {
    if (!initialError.trim() || !showChat || isLoading) return;
    void sendMessage(EXPLAIN_ERROR_PROMPT, initialError);
    clearInitialError();
  }, [initialError, showChat, isLoading, sendMessage, clearInitialError]);

  const handleBuild = useStableCallback<Parameters<BuildOnCanvas>, boolean>((nodes, edges) => {
    const built = buildOnCanvas(nodes, edges);
    if (built) setIsFullscreen(false); // show the canvas
    return built;
  });

  if (!showChat) return null;

  const style: React.CSSProperties = isFullscreen ? { inset: FULLSCREEN_INSET } : {
    ...size,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    maxWidth: `calc(100vw - ${VIEWPORT_PADDING}px)`,
    maxHeight: `calc(100dvh - ${VIEWPORT_PADDING}px)`,
  };

  return (
    <div
      data-tour="chat-window"
      className={cn(
        "fixed bg-zinc-900 border border-zinc-800 shadow-2xl z-[96] flex flex-col overflow-hidden rounded-xl",
        !isFullscreen && "right-3 bottom-3"
      )}
      style={style}
    >
      <div className="p-3 border-b border-zinc-800 bg-zinc-900 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 shrink-0">
          <MessageSquare className="text-blue-500 w-4 h-4" />
          <h3 className="text-xs font-bold text-white hidden sm:block">SeeC AI</h3>
        </div>

        <ProviderSwitch provider={provider} onChange={setProvider} onlineAvailable={onlineAvailable} />

        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={clearChat} className={headerButtonClass} title="Clear chat history">
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen(current => !current)}
            className={headerButtonClass}
            title={isFullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button type="button" onClick={() => setShowChat(false)} className={headerButtonClass} title="Close chat">
            <X size={14} />
          </button>
        </div>
      </div>

      <div
        onScroll={(e) => { const l = e.currentTarget; followRef.current = l.scrollHeight - l.scrollTop - l.clientHeight < 60; }}
        className="flex-1 p-4 overflow-y-auto space-y-4 bg-black/10 font-sans text-xs flex flex-col"
      >
        {messages.map(message => <ChatMessage key={message.id} message={message} onBuild={handleBuild} />)}

        {isLoading && (
          <div className="max-w-[85%] space-y-2 self-start rounded-lg border border-zinc-700/20 bg-zinc-800/40 p-3 text-zinc-200">
            {progress?.text && <MessageMarkdown content={progress.text} />}
            <GeneratingIndicator label={PROGRESS_LABELS[progress?.stage ?? 'writing']} />
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      <div className="px-3 py-2 border-t border-zinc-800 bg-zinc-900/50 flex gap-2 items-center shrink-0">
        <input
          type="text"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submitInput(); }}
          disabled={isLoading}
          placeholder={isLoading ? 'Thinking...' : provider === 'local' ? 'Ask Offline AI...' : 'Ask Online AI...'}
          className="flex-1 bg-black/40 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={submitInput}
          disabled={!chatInput.trim() || isLoading}
          className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 transition-colors"
        >
          <Send size={14} />
        </button>
      </div>

      {!isFullscreen && (
        <div
          className="absolute left-0 top-0 z-10 h-4 w-4 cursor-nwse-resize touch-none"
          onPointerDown={startResize}
          title="Resize chat window"
        />
      )}
    </div>
  );
});
