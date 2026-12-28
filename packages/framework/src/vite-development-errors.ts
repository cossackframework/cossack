import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isFileLoadingAllowed, type Plugin } from 'vite';
import { DEVELOPMENT_ERROR_FRAME, DEVELOPMENT_ERROR_SCRIPT } from './development-error.js';

const SCRIPT = `const frame = document.getElementById('cossack-frame');
const query = frame ? '?' + new URLSearchParams({ file: frame.dataset.file, line: frame.dataset.line }) : '';
const response = await fetch(new URL('error-frame' + query, import.meta.url));
const text = response.ok ? await response.text() : '';
if (frame && text) {
  for (const line of text.split('\\n')) {
    const row = document.createElement(line.startsWith('>') ? 'mark' : 'span');
    row.textContent = line + '\\n';
    frame.append(row);
  }
  frame.hidden = false;
}
// The file changed a moment ago, so the server can still have the old module.
if (response.headers.has('x-changed')) for (let attempt = 0; attempt < 8; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 300));
  const page = await fetch(location.href, { headers: { accept: 'text/html' } }).catch(() => null);
  if (page && page.status < 500) { location.reload(); break; }
}
`;

export function codeFrame(source: string, line: number): string {
  const lines = source.split(/\r?\n/);
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return '';
  const first = Math.max(1, line - 4), last = Math.min(lines.length, line + 4);
  const width = String(last).length;
  return lines.slice(first - 1, last)
    .map((text, index) => `${first + index === line ? '>' : ' '} ${String(first + index).padStart(width)} | ${text}`).join('\n');
}

/** Serves the code frame of the development error page, and reloads the page after a change. */
export function cossackDevelopmentErrors(): Plugin {
  return {
    name: 'cossack-development-errors',
    apply: 'serve',
    config(userConfig) {
      if (process.env.VITEST) return;
      return { define: { 'import.meta.env.COSSACK_ERROR_ROOT': JSON.stringify(resolve(userConfig.root ?? '.')) } };
    },
    configureServer(server) {
      const { root, base } = server.config;
      let shown = false;
      let changedAt = 0;
      let reload: ReturnType<typeof setTimeout> | undefined;
      server.watcher.on('all', () => {
        changedAt = Date.now();
        if (!shown) return;
        clearTimeout(reload);
        // Vite invalidates the changed server modules first.
        reload = setTimeout(() => { shown = false; server.ws.send({ type: 'full-reload', path: '*' }); }, 100);
      });
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname.slice(1);
        if (path === DEVELOPMENT_ERROR_SCRIPT) {
          response.setHeader('Content-Type', 'text/javascript');
          response.end(SCRIPT);
          return;
        }
        if (path !== DEVELOPMENT_ERROR_FRAME) return next();
        shown = true;
        if (Date.now() - changedAt < 3000) response.setHeader('X-Changed', '1');
        const file = resolve(root, url.searchParams.get('file') ?? '').replace(/\\/g, '/');
        const inside = file.startsWith(root.replace(/\/+$/, '') + '/') && !file.includes('/node_modules/');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        if (!inside || !/\.(?:[cm]?[jt]sx?|md)$/.test(file) || !isFileLoadingAllowed(server.config, file)) { response.end(''); return; }
        try { response.end(codeFrame(readFileSync(file, 'utf8'), Number(url.searchParams.get('line')))); }
        catch { response.end(''); }
      });
    },
  };
}
