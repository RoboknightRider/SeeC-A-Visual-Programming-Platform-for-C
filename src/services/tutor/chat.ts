import { askAI } from '../codingAgent';
import { getAISettings } from '../settings';
import { buildNodeGuide, withoutWiring, type NodeGuide } from '../nodeGuide';
import { trimContext, type LearnerContext } from './hints';
import { TutorApiError, isNdjson, isUnreachable, ndjsonEvents, postForEvents } from './http';
import type { TutorialLevel } from './levels';
import { TUTOR_OFFLINE_TEXT, getTutorPreference, type TutorPreference } from './status';

export interface TutorMessage {
  role: 'user' | 'assistant';
  content: string;
  /** The node steps SeeC showed under this answer. */
  nodeGuide?: NodeGuide | null;
}

export interface ChatReply {
  reply: string;
  /** 'guide' = a ready-made guide card, no model involved. */
  source: 'ai' | 'local-ai' | 'guide';
  /** 'cloud' = Online mode, 'local' = on-device model (set by the tutor server). */
  mode?: 'cloud' | 'local';
  references?: { nodeId: string; section: string }[];
  /** Pages from trusted C sites the answer drew on, when the lessons didn't cover the question.
   *  `cached` = read from pages saved earlier (works offline). */
  webSources?: WebSource[];
  /** Where the answer's knowledge came from (local mode only): 'guide' = a guide card,
   *  'compiler' = the compiler's own message explained, 'live' / 'cached' = a web page
   *  fetched now / saved earlier, 'offline' = no internet so SeeC's lessons only, 'none' = nothing
   *  relevant online, 'not-needed' = the lessons covered it, 'skipped' = Online mode or turned off. */
  webLookup?: WebLookup;
  /** The C code in a local answer: 'ok' = it compiles, 'fixed' = it does after one correction,
   *  'failed' = it doesn't (`codeNote` says why). Missing or null = nothing to check. */
  codeCheck?: CodeCheck | null;
  codeNote?: string;
  /** The code in the local answer is likely wrong: the model gave it a low log-probability. */
  unsure?: boolean;
  /** How to build the answer's program with SeeC's nodes, or what SeeC has no node for (see nodeGuide.ts). */
  nodeGuide?: NodeGuide | null;
}

export type WebLookup = 'guide' | 'compiler' | 'live' | 'cached' | 'offline' | 'none' | 'not-needed' | 'skipped';

export interface WebSource {
  title: string;
  url: string;
  site: string;
  cached?: boolean;
}

export type CodeCheck = 'ok' | 'fixed' | 'failed';

/** An answer still being written: its text so far, and what the tutor is doing with it. */
export interface ChatProgress {
  text: string;
  stage: 'writing' | 'checking' | 'fixing';
}

type ChatEvent =
  | { event: 'text'; text: string }
  | { event: 'stage'; stage: 'checking' | 'fixing' }
  | { event: 'error'; status?: number; message?: string }
  | ({ event: 'result' } & ChatReply);

/** Asks the tutor server and reports the answer as the local model writes it. */
async function streamChat(body: object, onProgress: (progress: ChatProgress) => void, signal?: AbortSignal): Promise<ChatReply> {
  const response = await postForEvents('/api/tutor/chat', body, signal);
  if (!isNdjson(response)) return await response.json() as ChatReply; // an older tutor server
  const progress: ChatProgress = { text: '', stage: 'writing' };
  try {
    for await (const event of ndjsonEvents<ChatEvent>(response)) {
      if (event.event === 'result') return event;
      if (event.event === 'error') throw new TutorApiError(event.message ?? 'The tutor could not answer.', event.status ?? 500);
      if (event.event === 'text') progress.text += event.text;
      else progress.stage = event.stage;
      onProgress({ ...progress });
    }
  } catch (error) {
    if (error instanceof TutorApiError) throw error;
  }
  // Status 0: the server was reached, so the app's own AI shouldn't start over.
  throw new TutorApiError('The connection to the tutor server dropped.', 0);
}

/** Longest message the tutor server reads; only pasted text ever gets near it. */
const MAX_MESSAGE_CHARS = 12_000;

type ChatArgs = LearnerContext & {
  level?: TutorialLevel | null;
  stepIndex?: number | null;
  messages: TutorMessage[];
  /** Which AI to use; the Tutor tab's own choice when left out. */
  mode?: TutorPreference;
  onProgress?: (progress: ChatProgress) => void;
  /** Stops the answer; the offline model is then free for the next question. */
  signal?: AbortSignal;
};

/** Asks the tutor: for the Tutor tab (with the level and step) and the main Chat (without). */
export async function sendChat(args: ChatArgs): Promise<ChatReply> {
  const { onProgress } = args;
  // Only the offline model streams, and its wiring sentences are the ones not to trust.
  const reply = await askTutor({
    ...args, onProgress: onProgress && (p => onProgress({ ...p, text: withoutWiring(p.text) })),
  });
  // A guide card has its own node steps, and faulty code shouldn't be built.
  if (reply.source === 'guide' || reply.codeCheck === 'failed') return reply;
  const question = args.messages.at(-1)?.content ?? '';
  const nodeGuide = buildNodeGuide(question, reply.reply, args.code);
  const text = nodeGuide?.steps.length && reply.mode === 'local' ? withoutWiring(reply.reply) : reply.reply;
  return { ...reply, reply: text, nodeGuide };
}

async function askTutor(args: ChatArgs): Promise<ChatReply> {
  const { level, stepIndex, mode = getTutorPreference(), onProgress, signal } = args;
  const { code, canvas, compilerErrors } = trimContext(args);
  const messages = args.messages.slice(-12).map(m => ({
    role: m.role,
    content: [m.content, ...(m.nodeGuide?.steps.length ? ['Node steps SeeC showed for it:', ...m.nodeGuide.steps] : [])].join('\n').slice(0, MAX_MESSAGE_CHARS),
  }));
  try {
    return await streamChat({
      levelId: level?.id ?? null, stepIndex: stepIndex ?? null, messages, code, canvas, compilerErrors, tutorMode: mode, settings: getAISettings(),
    }, onProgress ?? (() => {}), signal);
  } catch (error) {
    // The tutor server answered with an error (e.g. 503 "model unavailable: not enough memory"): show it.
    if (signal?.aborted || !isUnreachable(error)) throw error;
    return askAppAI(messages, { level, stepIndex, code, canvas, compilerErrors, mode });
  }
}

/** When the Python tutor server isn't running: the app server's AI, without lessons or guide cards. */
async function askAppAI(
  messages: { role: TutorMessage['role']; content: string }[],
  { level, stepIndex, code, canvas, compilerErrors, mode }: Omit<ChatArgs, 'messages' | 'onProgress' | 'signal'>,
): Promise<ChatReply> {
  const step = level && stepIndex != null ? level.tutorialSteps[stepIndex] : undefined;
  const context = [
    level ? `The learner is playing the "${level.displayName}" level: ${level.description}` : '',
    step ? `Current step: ${step.instructionText}` : '',
    compilerErrors.trim() ? `Their last run failed with:\n${compilerErrors.slice(0, 1200)}` : '',
    code.trim() ? `Current code:\n${code.slice(0, 4000)}` : '',
    canvas.trim() ? `Their canvas:\n${canvas}` : '',
  ].filter(Boolean).join('\n\n');
  const answer = await askAI(
    messages.at(-1)?.content ?? '',
    messages.slice(0, -1).map(m => ({ sender: m.role === 'user' ? 'user' : 'ai', text: m.content })),
    mode === 'local' ? 'local' : 'gemini', context);
  if (answer.failed) throw new TutorApiError(`${TUTOR_OFFLINE_TEXT}, and the app's own AI didn't answer either.`);
  return { reply: answer.text, source: 'local-ai', mode: answer.usedProvider === 'local' ? 'local' : 'cloud', unsure: answer.unsure };
}
