export interface FailureError {
  /** The class of the error, or the type of another thrown value. */
  name: string;
  code?: string;
  /** The name of the missing variable or binding. */
  setting?: string;
  /** Lines that start with `at`, without the message and without query strings. */
  stack?: string;
}
export interface FailureDetails {
  error?: FailureError;
  causes?: FailureError[];
}

const MAX_CAUSES = 3;
const MAX_FRAMES = 10;
const MAX_FRAME_LENGTH = 1000;
const FRAME = /^at .*(?::\d+:\d+\)?|<anonymous>\)?|\(native\)|\(index \d+\))$/;

function read(value: unknown, key: string): unknown {
  try { return (value as Record<string, unknown>)[key]; } catch { return undefined; }
}

function className(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  const name = read(read(value, 'constructor'), 'name');
  return typeof name === 'string' && /^[A-Za-z_$][\w$]{0,79}$/.test(name) ? name : 'Error';
}

function framesText(stack: string, message: string): string | undefined {
  // A message can contain newlines and lines like frames, so find its end and not the first frame.
  const start = message ? stack.indexOf(message) : (/^[\w$.]*(?: \[\w+\])?(?:: ?)?(?=\r?\n)/.exec(stack)?.[0].length ?? -1);
  if (start < 0 || stack.slice(0, start).includes('\n')) return undefined;
  return /^\r?\n([^]*)$/.exec(stack.slice(start + message.length))?.[1];
}

function frames(value: unknown): string | undefined {
  const stack = read(value, 'stack');
  const message = read(value, 'message');
  if (typeof stack !== 'string' || typeof message !== 'string') return undefined;
  const result: string[] = [];
  for (const text of framesText(stack, message)?.split('\n') ?? []) {
    const line = text.trim();
    if (!line.startsWith('at ') || result.length === MAX_FRAMES) break;
    if (line.length > MAX_FRAME_LENGTH || !FRAME.test(line)) continue;
    result.push(line.replace(/\?.*?(?=(?::\d+:\d+)?\)?$)/, ''));
  }
  return result.length ? result.join('\n') : undefined;
}

function describe(value: unknown): FailureError {
  const object = value !== null && typeof value === 'object';
  const code = object ? read(value, 'code') : undefined;
  const setting = code === 'COSSACK_ENV_MISSING' ? read(value, 'variableName') : code === 'COSSACK_BINDING_MISSING' ? read(value, 'bindingName') : undefined;
  const stack = object ? frames(value) : undefined;
  return {
    name: className(value),
    ...(typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(code) ? { code } : {}),
    ...(typeof setting === 'string' && /^\w{1,128}$/.test(setting) ? { setting } : {}),
    ...(stack ? { stack } : {}),
  };
}

/** Facts of a thrown value that a log can hold. The message is not one of them, because it can hold private data. */
export function describeFailure(error: unknown): FailureDetails {
  if (error === undefined) return {};
  const seen = new Set<unknown>([error]);
  const causes: FailureError[] = [];
  let cause = error !== null && typeof error === 'object' ? read(error, 'cause') : undefined;
  while (cause !== undefined && cause !== null && !seen.has(cause) && causes.length < MAX_CAUSES) {
    seen.add(cause);
    causes.push(describe(cause));
    cause = typeof cause === 'object' ? read(cause, 'cause') : undefined;
  }
  return { error: describe(error), ...(causes.length ? { causes } : {}) };
}
