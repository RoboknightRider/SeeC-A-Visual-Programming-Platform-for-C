/** Which AI answers hints and chat right now, and which one the learner chose. */
import { getJson } from './http';

/** Who answers hints and chat right now. */
export type TutorMode = 'cloud' | 'local' | 'none' | 'server-offline';

export interface TutorStatus {
  backendOnline: boolean;
  llmOnline: boolean;
  /** 'cloud' = Online mode (fast), 'local' = the on-device GGUF model, 'none' = no AI, written hints only. */
  mode: TutorMode;
  /** Why the model can't answer, in the server's words (e.g. "not enough free memory ..."). */
  llmReason: string | null;
  /** Why Online mode isn't in use (no key, no internet, usage limit ...), when it isn't. */
  cloudReason: string | null;
  /** One sentence for the UI describing what works right now. */
  summary: string;
}

/** Shown wherever the tutor server is needed but not running. */
export const TUTOR_OFFLINE_TEXT = "The tutor server isn't running (start it with npm run tutor-server)";

let statusCache: { at: number; value: TutorStatus } | null = null;

/**
 * Which AI the learner wants in the Tutor tab: 'auto' = Online mode when it works (the local model
 * takes over if the connection drops), 'local' = always the model on this computer. Kept in
 * localStorage, sent with every hint and chat question.
 */
export type TutorPreference = 'auto' | 'local';
const PREFERENCE_KEY = 'seec_tutor_mode';
export function getTutorPreference(): TutorPreference {
  try { return localStorage.getItem(PREFERENCE_KEY) === 'local' ? 'local' : 'auto'; } catch { return 'auto'; }
}
export function setTutorPreference(preference: TutorPreference): Promise<TutorStatus> {
  try { localStorage.setItem(PREFERENCE_KEY, preference); } catch { /* private mode: this session only */ }
  return refreshTutorStatus();
}

async function fetchTutorStatus(): Promise<TutorStatus> {
  let value: TutorStatus;
  try {
    const health = await getJson<{
      llmOnline: boolean;
      llm?: {
        activeMode?: 'cloud' | 'local' | 'none'; reason?: string | null;
        cloud?: { reason?: string | null }; local?: { online?: boolean; reason?: string | null };
      };
    }>('/api/tutor/health', 4000);
    const chosenLocal = getTutorPreference() === 'local';
    const localOnline = health.llm?.local?.online ?? Boolean(health.llmOnline);
    const llmOnline = chosenLocal ? localOnline : Boolean(health.llmOnline);
    const llmReason = chosenLocal ? health.llm?.local?.reason ?? (localOnline ? null : 'the local model is not running')
      : health.llm?.reason ?? null;
    const cloudReason = chosenLocal ? 'you picked Local Offline Mode' : health.llm?.cloud?.reason ?? null;
    // Older tutor servers don't report a mode: an online model there is the local one.
    const mode: TutorMode = chosenLocal ? (localOnline ? 'local' : 'none')
      : health.llm?.activeMode ?? (llmOnline ? 'local' : 'none');
    value = {
      backendOnline: true,
      llmOnline,
      mode,
      llmReason,
      cloudReason,
      summary: mode === 'cloud'
        ? 'Online mode: answers come quickly over the internet. The local model takes over if the connection drops.'
        : mode === 'local'
          ? chosenLocal
            ? 'Local Offline Mode: the model on this computer answers, with no internet needed. It can be slow on a low-memory device.'
            : `Local Offline Mode: the model on this computer answers${cloudReason ? ` (Online mode unavailable: ${cloudReason})` : ''}. It can be slow on a low-memory device.`
          : `No AI available${llmReason ? `: ${llmReason}` : ''}. Hints use the written text.`,
    };
  } catch {
    value = {
      backendOnline: false, llmOnline: false, mode: 'server-offline', llmReason: null, cloudReason: null,
      summary: `${TUTOR_OFFLINE_TEXT}. Hints use the written text.`,
    };
  }
  statusCache = { at: Date.now(), value };
  return value;
}

/*
 * One shared status check for the whole app. Every panel that shows the tutor's status subscribes
 * here instead of polling on its own, so there is at most one /api/tutor/health request a minute,
 * and none while the browser tab is hidden. It also checks right away when the computer goes
 * online or offline (the usual reason Online mode switches to Local Offline Mode) and when the
 * tab comes back into view after the status got old. Chat and hint replies say which mode
 * answered, so a check after a reply is only needed when that differs from the shown status.
 */
const STATUS_POLL_MS = 60_000;
const statusListeners = new Set<(status: TutorStatus) => void>();
let statusRequest: Promise<TutorStatus> | null = null;
let statusTimer: number | null = null;

/** Ask the tutor server now (joins a request already on its way) and tell every subscriber. */
export function refreshTutorStatus(): Promise<TutorStatus> {
  statusRequest ??= fetchTutorStatus()
    .then(value => { statusListeners.forEach(listener => listener(value)); return value; })
    .finally(() => { statusRequest = null; });
  return statusRequest;
}

const statusIsOld = () => !statusCache || Date.now() - statusCache.at >= STATUS_POLL_MS;
const onStatusTick = () => { if (!document.hidden) void refreshTutorStatus(); };
const onVisible = () => { if (!document.hidden && statusIsOld()) void refreshTutorStatus(); };
const onNetworkChange = () => { void refreshTutorStatus(); };

/** Get the tutor status now and whenever it changes; returns the unsubscribe function. */
export function subscribeTutorStatus(listener: (status: TutorStatus) => void): () => void {
  statusListeners.add(listener);
  if (statusCache) listener(statusCache.value);
  if (statusListeners.size === 1) {
    statusTimer = window.setInterval(onStatusTick, STATUS_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onNetworkChange);
    window.addEventListener('offline', onNetworkChange);
  }
  if (statusIsOld()) void refreshTutorStatus();
  return () => {
    statusListeners.delete(listener);
    if (statusListeners.size > 0) return;
    if (statusTimer !== null) window.clearInterval(statusTimer);
    statusTimer = null;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onNetworkChange);
    window.removeEventListener('offline', onNetworkChange);
  };
}
