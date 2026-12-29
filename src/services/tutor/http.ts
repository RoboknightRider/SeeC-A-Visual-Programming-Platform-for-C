import { TUTOR_OFFLINE_HEADER } from '../../shared/ai';

/** Requests to the Python tutor server. The app server passes them on, so the page needs only its own address. */
const TUTOR_API_URL = String(import.meta.env.VITE_TUTOR_API_URL ?? '').replace(/\/+$/, '');

export class TutorApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'TutorApiError';
  }
}

/** AI requests wait for the answer however long the local model takes; the UI shows progress. */
export const NO_TIMEOUT = 0;

/** True when the request never reached a server (refused, DNS, timeout, CORS). */
export const isUnreachable = (error: unknown) => !(error instanceof TutorApiError) || error.status === undefined;

/** The server's own words for a failed request, else its status. */
async function failure(response: Response): Promise<TutorApiError> {
  const body = await response.json().catch(() => null);
  const detail = [body?.detail, body?.error].find(text => typeof text === 'string' && text);
  return new TutorApiError(detail || response.statusText || `Request failed (${response.status})`, response.status);
}

/** Resolves with a successful response; throws a TutorApiError otherwise. */
async function tutorFetch(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${TUTOR_API_URL}${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new TutorApiError(init.signal?.aborted ? 'The tutor took too long to answer.' : 'The tutor server is not reachable.');
  }
  if (response.headers.has(TUTOR_OFFLINE_HEADER)) throw new TutorApiError('The tutor server is not reachable.');
  if (!response.ok) throw await failure(response);
  return response;
}

const postInit = (body: object): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

async function requestJson<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const response = await tutorFetch(path, { ...init, signal: controller.signal });
    return await response.json().catch(() => ({})) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** `timeoutMs` NO_TIMEOUT = wait as long as the server needs. */
export const getJson = <T>(path: string, timeoutMs: number) => requestJson<T>(path, {}, timeoutMs);
export const postJson = <T>(path: string, body: object, timeoutMs: number) => requestJson<T>(path, postInit(body), timeoutMs);

/** Asks for the answer as NDJSON events (read them with ndjsonEvents). An older tutor server sends
 *  plain JSON instead: check with isNdjson. */
export const postForEvents = (path: string, body: object, signal?: AbortSignal) =>
  tutorFetch(path, { ...postInit({ ...body, stream: true }), signal });

/** The events of an NDJSON response, one JSON object per line, as they arrive. */
export async function* ndjsonEvents<T>(response: Response): AsyncGenerator<T> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) yield JSON.parse(line) as T;
    }
  }
}

export const isNdjson = (response: Response) =>
  !!response.body && (response.headers.get('content-type') ?? '').includes('ndjson');
