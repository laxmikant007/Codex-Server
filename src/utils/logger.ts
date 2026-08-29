export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  message: string;
  request_id?: string;
  conversation_id?: string;
  duration_ms?: number;
  [key: string]: unknown;
}

export function log(entry: LogEntry): void {
  const output = JSON.stringify({ ts: new Date().toISOString(), ...entry });
  if (entry.level === 'error') {
    console.error(output);
  } else if (entry.level === 'warn') {
    console.warn(output);
  } else {
    console.log(output);
  }
}
