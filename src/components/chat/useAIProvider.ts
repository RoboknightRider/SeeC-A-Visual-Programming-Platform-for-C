import { useEffect, useState } from 'react';
import { readText, writeText } from '../../lib/storage';
import type { AIProvider } from '../../services/codingAgent';

const STORAGE_KEY = 'seec-ai-provider';
const session = () => sessionStorage;

/** The AI the learner picked, kept for this browser tab. Without an API key only the offline one works. */
export function useAIProvider() {
  const [provider, setProvider] = useState<AIProvider>(() => (readText(STORAGE_KEY, session) === 'local' ? 'local' : 'gemini'));
  const [onlineAvailable, setOnlineAvailable] = useState(true);

  useEffect(() => writeText(STORAGE_KEY, provider, session), [provider]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/ai-status')
      .then(response => (response.ok ? response.json() : null))
      .then((status: { geminiConfigured?: boolean } | null) => {
        if (!mounted || !status || status.geminiConfigured) return;
        setOnlineAvailable(false);
        setProvider('local');
      })
      .catch(() => { /* the server can't say: keep the learner's choice */ });
    return () => { mounted = false; };
  }, []);

  return { provider, setProvider, onlineAvailable };
}
