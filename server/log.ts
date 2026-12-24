export function log(message: string) {
  console.log(`[server] [${new Date().toISOString()}] ${message}`);
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Cuts folders out of compiler and debugger messages: `C:\...\program.c:3:5` becomes `program.c:3:5`. */
export function sanitizeDiagnosticText(text: string) {
  return text
    .replace(/\b[A-Za-z]:[\\/][^:\r\n]*[\\/]([^\\/:\r\n]+\.(?:c|h|cpp|cc|cxx|exe))(?=:\d|:\s|$)/g, '$1')
    .replace(/(^|\s)\/[^:\r\n]*\/([^\/:\r\n]+\.(?:c|h|cpp|cc|cxx|exe))(?=:\d|:\s|$)/g, '$1$2');
}
