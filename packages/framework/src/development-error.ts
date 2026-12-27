import { missingTableHint } from '@cossackframework/core/internal';

export const DEVELOPMENT_ERROR_SCRIPT = '__cossack/error.js';
export const DEVELOPMENT_ERROR_FRAME = '__cossack/error-frame';
/** With this query parameter the application's own error page answers. */
export const APPLICATION_ERROR_QUERY = 'cossack-error-page';

export interface DevelopmentErrorOptions {
  root: string;
  base: string;
  code: string;
  requestId: string;
  route: string;
  /** Address that shows the application's own error page, when there is one. */
  errorPageUrl?: string;
  nonce?: string;
}

export interface SourceLocation { file: string; line: number; column: number }

/** Build errors contain terminal colors. */
const plain = (value: unknown) => String(value ?? '').replace(/\u001b\[[0-9;]*m/g, '');

const escape = (value: unknown) => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

function relativeFile(file: string, root: string): string | undefined {
  let path = file.replace(/^file:\/\/(?:\/(?=[A-Za-z]:))?/, '').replace(/\\/g, '/').replace(/[?#].*$/, '');
  try { path = decodeURIComponent(path); } catch { }
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  if (path.startsWith(base)) path = path.slice(base.length);
  else if (/^\/?src\//.test(path)) path = path.replace(/^\//, '');
  else return undefined;
  return path.split('/').some(part => part === 'node_modules' || part === '..') ? undefined : path;
}

/** The first place in the project: from the location of a build error, its code frame, or the stack. */
export function sourceLocation(error: unknown, root: string): SourceLocation | undefined {
  for (let depth = 0; depth < 8 && error && typeof error === 'object'; depth++) {
    const { loc, id, message, stack, cause } = error as {
      loc?: { file?: string; line?: number; column?: number }; id?: string; message?: string; stack?: string; cause?: unknown;
    };
    const found: Array<[string | undefined, unknown, unknown]> = [[loc?.file ?? id, loc?.line, loc?.column]];
    const frame = /╭─\[\s*(.+?):(\d+):(\d+)\s*\]/.exec(plain(message));
    if (frame) found.push([`/${frame[1]!.replace(/^\//, '')}`, frame[2], frame[3]], [frame[1], frame[2], frame[3]]);
    for (const match of String(stack ?? '').matchAll(/(?:\(|\bat (?:async )?)((?:file:\/\/|\/|[A-Za-z]:[\\/])[^()\n]*?):(\d+):(\d+)\)?/g)) {
      found.push([match[1], match[2], match[3]]);
    }
    for (const [file, line, column] of found) {
      const path = file && Number(line) > 0 ? relativeFile(file, root) : undefined;
      if (path) return { file: path, line: Number(line), column: Number(column) || 0 };
    }
    error = cause;
  }
  return undefined;
}

function describe(error: unknown): { title: string; stack: string } {
  if (!(error instanceof Error) && !(error && typeof error === 'object' && 'message' in error)) return { title: plain(error), stack: '' };
  const { name, message } = error as Error;
  const stack = plain((error as Error).stack);
  const at = stack.search(/^\s+at /m);
  return { title: `${name || 'Error'}: ${plain(message)}`, stack: at < 0 ? '' : stack.slice(at).trimEnd() };
}

/** The page that `vite dev` shows for a failed request. It must never reach a production build. */
export function renderDevelopmentError(error: unknown, options: DevelopmentErrorOptions): string {
  const { title, stack } = describe(error);
  const location = sourceLocation(error, options.root);
  const hint = missingTableHint(error);
  const causes: string[] = [];
  for (let cause = (error as { cause?: unknown } | undefined)?.cause; cause && causes.length < 8; cause = (cause as { cause?: unknown }).cause) causes.push(describe(cause).title);
  const root = options.root.replace(/\/+$/, '') + '/';
  const frames = stack.split('\n').map(line => {
    const own = line.includes(root) && !line.includes('/node_modules/');
    return `<span${own ? ' class="own"' : ''}>${escape(line.replaceAll(root, '').trim())}</span>`;
  }).join('\n');
  const nonce = options.nonce ? ` nonce="${escape(options.nonce)}"` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title.split('\n')[0])}</title>
<style${nonce}>
body{margin:0;padding:2rem;background:#16181d;color:#e6e8ee;font:15px/1.5 system-ui,sans-serif}
main{max-width:960px;margin:auto}h1{color:#ff8080;font:600 1.15rem/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
pre{padding:1rem;overflow:auto;border-radius:6px;background:#0d0f12;color:#9aa1ae;font:13px/1.6 ui-monospace,monospace}
a{color:#8ab4ff}.hint{padding:.75rem 1rem;border-left:3px solid #ffd479;background:#2a2618}.own,mark{color:#fff;background:none}.meta{color:#9aa1ae;font-size:13px}
</style>
<script type="module"${nonce} src="${escape(options.base)}@vite/client"></script>
<script type="module"${nonce} src="${escape(options.base + DEVELOPMENT_ERROR_SCRIPT)}"></script>
</head>
<body><main>
<h1>${escape(title)}</h1>
${hint ? `<p class="hint">${escape(hint)}</p>\n` : ''}${causes.map(cause => `<p>Caused by: <code>${escape(cause)}</code></p>\n`).join('')}${location ? `<p><code>${escape(`${location.file}:${location.line}:${location.column}`)}</code></p>
<pre id="cossack-frame" data-file="${escape(location.file)}" data-line="${location.line}" hidden></pre>\n` : ''}${stack ? `<pre>${frames}</pre>\n` : ''}<p class="meta">${escape(options.code)} · Route ${escape(options.route)} · Request ${escape(options.requestId)}</p>
<p class="meta">Only the development server shows this page. It reloads when you change a file.${options.errorPageUrl ? ` <a href="${escape(options.errorPageUrl)}">Show your error page</a>` : ''}</p>
</main></body>
</html>`;
}
