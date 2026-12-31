/** Shared by the browser's AI client (services/codingAgent.ts) and the server (server/aiProviders.ts). */
export type AIProvider = 'gemini' | 'local';

export interface ChatMessage {
  sender?: 'user' | 'ai' | string;
  text?: string;
}

/** What the learner can tune in Settings, sent with every AI request. rag/rag_server.py has the same fields. */
export interface AISettings {
  answerLength: 'short' | 'normal' | 'detailed';
  /** Code in an offline answer with an average log-probability at or below this gets a warning.
   *  null = the server's own limit. */
  codeCheckLimit: number | 'off' | null;
  /** The offline model's temperature, 0 to 1. */
  temperature: number;
  /** Offline questions may be answered with a guide card instead of the model. */
  guideCards: boolean;
  /** Offline questions may be looked up online. */
  webLookup: boolean;
}

/** The limit from the Qwen2.5-Coder 1.5B benchmark; DEFAULT_MIN_LOGPROB in rag/llm.py is the same. */
export const BENCHMARK_CODE_LIMIT = -0.03;

export const DEFAULT_AI_SETTINGS: AISettings = {
  answerLength: 'normal', codeCheckLimit: null, temperature: 0.3, guideCards: true, webLookup: true,
};

/** Reads saved or received settings; anything missing or invalid gets its default. */
export function parseAISettings(value: unknown): AISettings {
  const { answerLength, codeCheckLimit, temperature, guideCards, webLookup } = (value ?? {}) as Record<string, unknown>;
  const number = (candidate: unknown, min: number, max: number) =>
    (typeof candidate === 'number' && candidate >= min && candidate <= max ? candidate : null);
  return {
    answerLength: answerLength === 'short' || answerLength === 'detailed' ? answerLength : 'normal',
    codeCheckLimit: codeCheckLimit === 'off' ? 'off' : number(codeCheckLimit, -10, -0.0001),
    temperature: number(temperature, 0, 1) ?? DEFAULT_AI_SETTINGS.temperature,
    guideCards: guideCards !== false,
    webLookup: webLookup !== false,
  };
}

/** Set on the app server's reply when the Python tutor server isn't running. */
export const TUTOR_OFFLINE_HEADER = 'X-SeeC-Tutor-Offline';

/** What the browser POSTs to /api/gemini and /api/local-ai. */
export interface AIRequest {
  prompt: string;
  messages: ChatMessage[];
  contextSummary?: string;
  settings?: AISettings;
}

const MAX_HISTORY_MESSAGES = 12;
export const recentMessages = (messages: ChatMessage[]) => messages.slice(-MAX_HISTORY_MESSAGES);
