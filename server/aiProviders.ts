/** Asking an AI model from the server: Gemini, or the local model through llama-server. */
import http from 'http';
import { parseAISettings, recentMessages, type AIRequest } from '../src/shared/ai.ts';
import { instructionFor } from './aiInstruction.ts';
import { config } from './config.ts';

/** SEEC_CLOUD_MODEL sets it for the tutor server too (rag/llm.py). */
export const GEMINI_MODEL = process.env.SEEC_CLOUD_MODEL?.trim() || 'gemini-3.5-flash-lite';
const LOCAL_RESPONSE_TOKENS = { short: 512, normal: 512, detailed: 800 };
const MAX_SUMMARY_TOKENS = 512;

/** Checks a request body. Malformed history entries are dropped instead of failing later on. */
export function parseAIRequest(body: unknown): AIRequest | { error: string } {
  const { prompt, messages, contextSummary, settings } = (body ?? {}) as Record<string, unknown>;
  if (!prompt || typeof prompt !== 'string') return { error: 'A prompt is required.' };
  const optionalText = (value: unknown) => (typeof value === 'string' ? value : undefined);
  return {
    prompt,
    messages: Array.isArray(messages) ? messages.filter((message) => typeof message?.text === 'string') : [],
    contextSummary: optionalText(contextSummary),
    settings: parseAISettings(settings),
  };
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------
/** Empty when no key is set. Quotes around the key in .env are dropped. */
export const geminiKey = () => process.env.GEMINI_API_KEY?.trim().replace(/^['"]|['"]$/g, '') ?? '';

/** Google's refusal keeps its HTTP status. */
export class GeminiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function askGemini(apiKey: string, request: AIRequest): Promise<string> {
  const summary = request.contextSummary?.trim();
  const history = request.messages
    .map((message) => `${message.sender === 'user' ? 'User' : 'Assistant'}: ${message.text}`)
    .join('\n');
  const contents = [
    summary && `Conversation summary:\n${summary}`,
    history,
    `User: ${request.prompt}`,
  ].filter(Boolean).join('\n\n');

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructionFor(parseAISettings(request.settings).answerLength) }] },
      contents: [{ role: 'user', parts: [{ text: contents }] }],
    }),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new GeminiError(answer?.error?.message ?? `Gemini answered with status ${response.status}.`, response.status);
  const parts: { text?: string; thought?: boolean }[] = answer?.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((part) => !part.thought).map((part) => part.text ?? '').join('') || 'No response received.';
}

// ---------------------------------------------------------------------------
// Local model
// ---------------------------------------------------------------------------
type LocalMessage = { role: 'system' | 'user' | 'assistant'; content: string };

// About 3 characters per token, plus a few tokens around each message.
const CHARS_PER_TOKEN = 3;
const MESSAGE_OVERHEAD_TOKENS = 4;
const estimateTokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN) + MESSAGE_OVERHEAD_TOKENS;
const cutToTokens = (text: string, tokens: number) => text.slice(0, Math.max(0, tokens * CHARS_PER_TOKEN));

/** Fits the request into the model's context: the instruction and the question first, then as much
 *  recent history as there is room for, then the summary. */
function buildLocalMessages(request: AIRequest, contextSize: number, responseTokens: number): LocalMessage[] {
  const budget = Math.max(128, contextSize - responseTokens);
  const instruction = instructionFor(parseAISettings(request.settings).answerLength).trim();
  const system: LocalMessage[] = [{ role: 'system', content: instruction }];
  let used = estimateTokens(instruction);

  const question = cutToTokens(request.prompt, Math.max(1, budget - used - MESSAGE_OVERHEAD_TOKENS));
  used += estimateTokens(question);

  const history: LocalMessage[] = [];
  for (const message of recentMessages(request.messages).reverse()) {
    if (!message.sender) continue;
    const content = message.text ?? '';
    if (used + estimateTokens(content) > budget) break;
    history.unshift({ role: message.sender === 'user' ? 'user' : 'assistant', content });
    used += estimateTokens(content);
  }

  const summary = request.contextSummary?.trim();
  const room = Math.min(MAX_SUMMARY_TOKENS, budget - used - MESSAGE_OVERHEAD_TOKENS);
  if (summary && room > 0) system.push({ role: 'system', content: cutToTokens(`Conversation summary:\n${summary}`, room) });

  return [...system, ...history, { role: 'user', content: question }];
}

/**
 * POSTs JSON with no time limit. The local model may take minutes on a low-RAM laptop, and
 * Node's fetch would give up after 300 s without response headers. Only a refused or broken
 * connection fails, or `signal`.
 */
function postJsonWithoutTimeout(url: string, body: unknown, signal: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const request = http.request(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.end(data);
  });
}

/** Whether the code in the answer is likely wrong: the average log-probability of the tokens inside its
 *  ``` blocks is at or below the limit. Same as is_unsure() in rag/llm.py. */
function isUnsure(tokens: { token: string; logprob: number }[], limit: number | null): boolean {
  if (limit === null) return false;
  const inBlock = (text: string) => text.split('```').length % 2 === 0;
  let text = '';
  const inside: number[] = [];
  for (const { token, logprob } of tokens) {
    const wasOpen = inBlock(text);
    text += token;
    if (wasOpen && inBlock(text)) inside.push(logprob);
  }
  return inside.length > 0 && inside.reduce((sum, value) => sum + value, 0) / inside.length <= limit;
}

/** `signal`: the learner left, so the model can stop. */
export async function askLocalModel(request: AIRequest, signal: AbortSignal): Promise<{ text: string; unsure: boolean }> {
  const { answerLength, codeCheckLimit, temperature } = parseAISettings(request.settings);
  const responseTokens = LOCAL_RESPONSE_TOKENS[answerLength];
  const limit = codeCheckLimit === 'off' ? null : codeCheckLimit ?? config.localAiMinLogprob;
  const { status, text } = await postJsonWithoutTimeout(`http://127.0.0.1:${config.localAiPort}/v1/chat/completions`, {
    messages: buildLocalMessages(request, config.localAiContextSize, responseTokens),
    max_tokens: responseTokens,
    temperature,
    logprobs: true,
  }, signal);
  if (status < 200 || status >= 300) throw new Error(`Local AI request failed with status ${status}`);
  const choice = JSON.parse(text).choices?.[0];
  return { text: choice?.message?.content || 'No local response generated.', unsure: isUnsure(choice?.logprobs?.content ?? [], limit) };
}
