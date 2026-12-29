/**
 * The bridge between the tutorial UI and SeeC's tutor backends. The parts are in ./tutor.
 *
 * Levels and theory are bundled with the app and need no server. Hints, chat and server-side step
 * checks go to the Python tutor server (rag/rag_server.py, `npm run tutor-server`) through the app
 * server (server/tutorProxy.ts); VITE_TUTOR_API_URL names another address. It retrieves from the RAG knowledge
 * base and asks an AI model. When it is not running:
 *   hints  -> the step's authored hint, or one built from the step
 *   chat   -> the app server's own AI routes (no retrieval)
 */
export * from './tutor/chat';
export * from './tutor/explain';
export * from './tutor/hints';
export { TutorApiError, isUnreachable } from './tutor/http';
export * from './tutor/levels';
export * from './tutor/status';
export * from './tutor/theory';
export * from './tutor/validate';
