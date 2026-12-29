/** Asking an AI through the app server: Gemini, with the local model as its stand-in. */
import { LENGTH_NOTES, SYSTEM_INSTRUCTION, recentMessages, type AIProvider, type AIRequest } from '../shared/ai';
import { getAISettings } from './settings';

export type { AIProvider };

export interface AIResponse {
  text: string;
  usedProvider: AIProvider;
  /** No AI could be reached: `text` says so and is not an answer. */
  failed?: boolean;
  /** The code in the local answer is likely wrong (low log-probability). */
  unsure?: boolean;
}

const LOCAL_AI_ERROR = 'Error connecting to local SeeC Tutor AI.';

const post = (url: string, request: AIRequest) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(request),
});

async function askLocalAI(request: AIRequest): Promise<AIResponse> {
  try {
    const response = await post('/api/local-ai', request);
    if (!response.ok) throw new Error('Local AI unavailable');
    const data = await response.json();
    return { text: data.text || 'No response received.', usedProvider: 'local', unsure: data.unsure === true };
  } catch {
    return { text: LOCAL_AI_ERROR, usedProvider: 'local', failed: true };
  }
}

/** Why Online AI didn't answer, in words that fit "Online AI is unavailable (...)". */
function failureReason(status: number, apiError: unknown): string {
  if (status === 429) return 'quota or rate limit reached';
  if (status === 401 || status === 403) return 'authentication or permission error';
  if (status === 500) return 'it has no API key set up';
  if (status >= 500) return 'the service had an error';
  return typeof apiError === 'string' && apiError.trim() ? apiError : `request failed with status ${status}`;
}

export async function askAI(
  prompt: string,
  messages: { sender: 'user' | 'ai'; text: string }[] = [],
  provider: AIProvider = 'gemini',
  contextSummary?: string,
): Promise<AIResponse> {
  const settings = getAISettings();
  const request: AIRequest = {
    prompt,
    messages: recentMessages(messages),
    systemInstruction: [SYSTEM_INSTRUCTION, LENGTH_NOTES[settings.answerLength]].filter(Boolean).join('\n'),
    contextSummary,
    settings,
  };
  if (provider === 'local') return askLocalAI(request);

  let reason: string;
  try {
    const response = await post('/api/gemini', request);
    const data = await response.json().catch(() => ({}));
    if (response.ok) return { text: data.text || 'No response received.', usedProvider: 'gemini' };
    reason = failureReason(response.status, data.error);
  } catch {
    reason = navigator.onLine ? 'it could not be reached' : 'internet appears to be offline';
  }
  const answer = await askLocalAI(request);
  return { ...answer, text: `Online AI is unavailable (${reason}), so Offline AI answered this one.\n\n${answer.text}` };
}
