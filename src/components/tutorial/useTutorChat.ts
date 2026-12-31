import React from 'react';
import { useStableCallback } from '../../hooks/useStableCallback';
import {
  sendChat, TUTOR_OFFLINE_TEXT, type ChatProgress, type ChatReply, type LearnerContext, type TutorialLevel, type TutorMessage,
} from '../../services/tutorApi';
import { useTutorStatus } from './TutorMode';

export type ChatEntry = TutorMessage & Pick<ChatReply, 'mode' | 'webLookup' | 'codeCheck' | 'codeNote' | 'unsure'>;
export type TutorChat = ReturnType<typeof useTutorChat>;

/** The level's chat with the tutor. It lives with the guide card, so it goes on while another tab is open. */
export function useTutorChat(level: TutorialLevel, stepIndex: number, getContext: () => LearnerContext) {
  const [messages, setMessages] = React.useState<ChatEntry[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<ChatProgress | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  // Shown when the tab opens, so problems show before the first question.
  const [status, refreshStatus] = useTutorStatus();

  /** The answer on its way. One that was stopped (the chat was cleared, the level left) changes nothing. */
  const answerRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => answerRef.current?.abort(), []);

  const clear = React.useCallback(() => {
    answerRef.current?.abort();
    setMessages([]);
    setBusy(false);
    setProgress(null);
    setError(null);
    setNote(null);
  }, []);
  const clearNote = React.useCallback(() => setNote(null), []);

  const send = useStableCallback(async (text: string) => {
    const controller = new AbortController();
    const { signal } = controller;
    answerRef.current = controller;
    const next: ChatEntry[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setBusy(true);
    setError(null);
    try {
      const { reply, source, mode, webLookup, codeCheck, codeNote, nodeGuide, unsure } = await sendChat({
        level, stepIndex, messages: next.map(({ role, content, nodeGuide }) => ({ role, content, nodeGuide })), ...getContext(),
        onProgress: value => { if (!signal.aborted) setProgress(value); }, signal,
      });
      if (signal.aborted) return;
      setMessages([...next, { role: 'assistant', content: reply, mode, webLookup, codeCheck, codeNote, nodeGuide, unsure }]);
      setNote(source === 'local-ai' ? `${TUTOR_OFFLINE_TEXT}, so the app's own AI answered without SeeC's guides.` : null);
      // A cloud request that fell back to the local model means the mode just changed.
      if (mode && status && mode !== status.mode) void refreshStatus();
    } catch (err) {
      if (signal.aborted) return;
      setError(err instanceof Error ? err.message : 'The tutor could not answer.');
      void refreshStatus();
    }
    setBusy(false);
    setProgress(null);
  });

  return { messages, busy, progress, error, note, status, send, clear, clearNote };
}
