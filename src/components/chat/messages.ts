import { readJson, writeJson } from '../../lib/storage';
import type { AIProvider } from '../../services/codingAgent';
import type { ChatReply, TutorMessage } from '../../services/tutorApi';

export interface Message {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  provider?: AIProvider;
  /** Where the answer came from and whether its code was checked. */
  details?: Pick<ChatReply, 'webLookup' | 'codeCheck' | 'codeNote' | 'nodeGuide' | 'unsure'>;
  /** A remark under the answer, e.g. that Online AI wasn't available. */
  note?: string;
  /** A problem or a notice, not something the AI said: never sent back as chat history. */
  notice?: boolean;
}

const STORAGE_KEY = 'seec-chat-messages';
/** Older messages are forgotten: the browser's storage is small. */
const MAX_MESSAGES = 100;
const GREETING_ID = '1';

export const GREETING: Message[] = [
  { id: GREETING_ID, sender: 'ai', text: 'Hello! I am your SeeC AI Assistant. How can I help you today?', provider: 'gemini' },
];

export function loadMessages(): Message[] {
  const saved = readJson(STORAGE_KEY);
  const messages: Message[] = Array.isArray(saved) ? saved.filter(message => typeof message?.text === 'string') : [];
  return messages.length ? messages : GREETING;
}

export const saveMessages = (messages: Message[]) => writeJson(STORAGE_KEY, messages);

export const addMessage = (messages: Message[], message: Message) => [...messages, message].slice(-MAX_MESSAGES);

/** The conversation as the AI gets it: the greeting and notices aren't part of it. */
export const toHistory = (messages: Message[]): TutorMessage[] => messages
  .filter(message => !message.notice && message.id !== GREETING_ID)
  .map(message => ({
    role: message.sender === 'user' ? 'user' : 'assistant',
    content: message.text,
    nodeGuide: message.details?.nodeGuide,
  }));

export interface MessageSegment {
  type: 'text' | 'code';
  content: string;
  language?: string;
}

/** Splits an answer into its text and its ``` code blocks, which get a Copy button. A block that was
 *  cut off (the answer got too long) runs to the end. */
export function parseSegments(text: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const addText = (content: string) => {
    if (content.trim()) segments.push({ type: 'text', content: content.trim() });
  };
  let end = 0;
  for (const block of text.matchAll(/```([\w-]*)\s*([\s\S]*?)(?:```|$)/g)) {
    addText(text.slice(end, block.index));
    if (block[2].trim()) segments.push({ type: 'code', content: block[2].trim(), language: block[1] || undefined });
    end = block.index + block[0].length;
  }
  addText(text.slice(end));
  return segments;
}
