/**
 * What the browser and server.ts say to each other over the WebSocket. Both sides import this file,
 * so a renamed action or status can't leave them out of step.
 */
export type StepMode = 'OVER' | 'INTO' | 'OUT';

export type ClientAction =
  | 'RUN_CODE'
  | 'DEBUG'
  | `DEBUG_STEP_${StepMode}`
  | 'SEND_INPUT'
  | 'STOP_EXECUTION';

export interface ClientMessage {
  action: ClientAction;
  data?: string;
}

export type ServerEvent = 'Outputs' | 'Error' | 'Status';

export interface ServerMessage {
  event: ServerEvent;
  text: string;
}

/** Sent as a Status once a run's program has started (compiling is over): the client starts
 *  watching for the program to sit silent, i.e. waiting for input, only from here. */
export const PROGRAM_STARTED_STATUS = 'Program started.';

/** A call that reads the keyboard. Group 1 is the function's name. */
export const INPUT_CALL_RE = /\b(scanf|getchar|fgets|gets|getc|fgetc|getline)\s*\(/;
