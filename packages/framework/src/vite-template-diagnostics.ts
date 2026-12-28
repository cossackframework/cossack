import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import type { ViteDevServer } from 'vite';
import { codeFrame } from './vite-development-errors.js';

export interface TemplateDiagnosticRecord {
  code: string;
  severity: 'error' | 'warning' | 'hint';
  message: string;
  file: string;
  line: number;
  column: number;
  source: string;
}

const MISSING = '[cossack] Template diagnostics need the cossack CLI. Install it as a project dependency to check html templates.';

const resolveCli = (root: string, module: string): string | undefined => {
  try {
    return createRequire(join(root, 'package.json')).resolve(`cossack/src/${module}`);
  } catch {
    return undefined;
  }
};

export const formatTemplateDiagnostic = (diagnostic: TemplateDiagnosticRecord): string =>
  `${diagnostic.source} - ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`;

export type BuildTemplateResult = { errors: TemplateDiagnosticRecord[]; warnings: TemplateDiagnosticRecord[] } | { unavailable: string };

export interface BuildTemplateCheck {
  /** Rejects if the check itself fails. */
  result(): Promise<BuildTemplateResult>;
  /** The process can exit before the check ends. */
  abandon(): void;
}

function startBuildTemplateCheck(root: string): BuildTemplateCheck {
  const script = resolveCli(root, 'template-check-worker.js');
  if (!script) return { result: async () => ({ unavailable: MISSING }), abandon() {} };
  const worker = new Worker(script, { workerData: { root }, execArgv: workerExecArgv() });
  const finished = new Promise<BuildTemplateResult>((done, fail) => {
    worker.once('message', (message: { diagnostics?: TemplateDiagnosticRecord[]; error?: string }) => {
      void worker.terminate();
      if (message.error !== undefined || !message.diagnostics) return fail(new Error(`[cossack] Template diagnostics failed: ${message.error}`));
      done({
        errors: message.diagnostics.filter(diagnostic => diagnostic.severity === 'error'),
        warnings: message.diagnostics.filter(diagnostic => diagnostic.severity === 'warning'),
      });
    });
    worker.once('error', fail);
    worker.once('exit', () => fail(new Error('[cossack] Template diagnostics stopped before they finished.')));
  });
  finished.catch(() => {});
  worker.postMessage({ id: 0 });
  return {
    result() { worker.ref(); return finished; },
    abandon() { worker.unref(); },
  };
}

const buildChecks = new Map<string, { environments: Set<string>; check: BuildTemplateCheck }>();

/** Vite makes new plugins for each environment. All environments of one build share one check. */
export function buildTemplateCheck(root: string, environment: string): BuildTemplateCheck & { first: boolean } {
  const running = buildChecks.get(root);
  if (running && !running.environments.has(environment)) {
    running.environments.add(environment);
    return { ...running.check, first: false };
  }
  const check = startBuildTemplateCheck(root);
  buildChecks.set(root, { environments: new Set([environment]), check });
  return { ...check, first: true };
}

export interface DevelopmentTemplateChecks {
  changed(files: readonly string[]): void;
  close(): void;
}

/** A worker refuses `--input-type`, so drop the options of an inline script. */
export function workerExecArgv(execArgv: readonly string[] = process.execArgv): string[] {
  const kept: string[] = [];
  for (let index = 0; index < execArgv.length; index++) {
    const option = execArgv[index]!;
    if (option.startsWith('--input-type')) continue;
    if (['-e', '--eval', '-p', '--print'].includes(option)) { index++; continue; }
    if (/^--(?:eval|print)=/.test(option)) continue;
    kept.push(option);
  }
  return kept;
}

export function startDevelopmentTemplateChecks(root: string, report: (file: string, diagnostics: TemplateDiagnosticRecord[]) => void,
  warn: (message: string) => void): DevelopmentTemplateChecks | undefined {
  const script = resolveCli(root, 'template-check-worker.js');
  if (!script) {
    warn(MISSING);
    return undefined;
  }
  const worker = new Worker(script, { workerData: { root }, execArgv: workerExecArgv() });
  worker.unref();
  let reported = new Map<string, string>();
  let pending: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let next = 0;
  worker.on('message', (message: { id: number; diagnostics?: TemplateDiagnosticRecord[]; error?: string }) => {
    running = false;
    if (message.error) warn(`[cossack] Template diagnostics failed: ${message.error}`);
    else {
      const byFile = new Map<string, TemplateDiagnosticRecord[]>();
      for (const diagnostic of message.diagnostics ?? []) {
        if (diagnostic.severity === 'hint') continue;
        const list = byFile.get(diagnostic.file) ?? [];
        list.push(diagnostic);
        byFile.set(diagnostic.file, list);
      }
      const current = new Map([...byFile].map(([file, list]) => [file, list.map(formatTemplateDiagnostic).join('\n')]));
      for (const [file, text] of current) if (reported.get(file) !== text) report(file, byFile.get(file)!);
      for (const file of reported.keys()) if (!current.has(file)) report(file, []);
      reported = current;
    }
    if (pending.length) flush();
  });
  worker.on('error', (error) => warn(`[cossack] Template diagnostics stopped: ${error.message}`));
  const flush = () => {
    if (running) return;
    running = true;
    const files = pending;
    pending = [];
    worker.postMessage({ id: next++, files });
  };
  flush();
  return {
    changed(files) {
      pending.push(...files);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        flush();
      }, 100);
      timer.unref?.();
    },
    close() {
      if (timer) clearTimeout(timer);
      void worker.terminate();
    },
  };
}

/** Shows the first template error in the browser, also after a reload, until it is fixed. */
export function templateErrorOverlay(server: ViteDevServer): (file: string, diagnostics: TemplateDiagnosticRecord[]) => void {
  const errors = new Map<string, TemplateDiagnosticRecord>();
  const send = (target: { send(payload: import('vite').HotPayload): void }) => {
    const [error] = errors.values();
    if (!error) return;
    let frame = '';
    try { frame = codeFrame(readFileSync(join(server.config.root, error.file), 'utf8'), error.line); } catch { }
    target.send({ type: 'error', err: { message: `${error.code}: ${error.message}`, stack: '', frame,
      id: error.file, loc: { file: error.file, line: error.line, column: error.column }, plugin: 'cossack templates' } });
  };
  server.ws.on('connection', socket => send({ send: payload => socket.send(JSON.stringify(payload)) }));
  return (file, diagnostics) => {
    const error = diagnostics.find(diagnostic => diagnostic.severity === 'error');
    const shown = errors.size;
    if (error) errors.set(file, error); else errors.delete(file);
    if (errors.size) send(server.ws);
    // An empty update closes the overlay.
    else if (shown) server.ws.send({ type: 'update', updates: [] });
  };
}
