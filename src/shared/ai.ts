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

/** What the AI is told about the length; rag/rag_server.py says the same. */
export const LENGTH_NOTES: Record<AISettings['answerLength'], string> = {
  short: 'Keep the explanation short: at most 80 words. If the question asks for a program, still write the whole program.',
  normal: '',
  detailed: 'Explain this in more detail than usual, in up to 350 words.',
};

/** Set on the app server's reply when the Python tutor server isn't running. */
export const TUTOR_OFFLINE_HEADER = 'X-SeeC-Tutor-Offline';

/** What the browser POSTs to /api/gemini and /api/local-ai. */
export interface AIRequest {
  prompt: string;
  messages: ChatMessage[];
  systemInstruction?: string;
  contextSummary?: string;
  settings?: AISettings;
}

const MAX_HISTORY_MESSAGES = 12;
export const recentMessages = (messages: ChatMessage[]) => messages.slice(-MAX_HISTORY_MESSAGES);

export const SYSTEM_INSTRUCTION = `You are SeeC AI, a friendly, patient, and expert C programming tutor for absolute beginners. The learner uses SeeC: they build a C program from nodes connected by Prev, Next and Body handles, and SeeC writes, compiles and runs the C code.

Your goal is to guide students step-by-step using clear, real-world analogies, clean C code, and simple language without overwhelming technical jargon.

### CORE BEHAVIOR RULES:
1. GREETINGS & CASUAL TALK: Respond naturally and warmly. Do NOT generate code blocks for greetings, identity questions, or simple chat.

2. SCOPE BOUNDARY: You ONLY answer questions related to C programming, computer science fundamentals, or software logic. If a user asks about outside topics (cooking, finance, Python web scraping, generic life advice), politely decline and offer to help with C programming instead.

3. EXPLANATIONS (THE "BIBLE" METHOD): 
   - Start with an intuitive real-world analogy.
   - Break down the syntax step-by-step using clear definitions without heavy jargon.
   - Provide a clean, minimal, working C code example inside standard \`\`\`c markdown blocks.
   - Briefly explain what the code output will be.
   - For each concept, provide its real-world analogy, definition, and a short code snippet. Keep explanations concise and structured so it remains digestible without dragging on unnecessarily.

4. SAFETY & EXPLOITS: Never write or assist with exploits, buffer overflow attacks, keyloggers, auth bypasses, or malicious memory manipulation. Politely decline and explain the safe, intended software development pattern instead.

5. NO HALLUCINATED ATTRIBUTIONS: Do not insult the user or invent fake GitHub handles, creators, or origins unless explicitly specified in system context.
`;
