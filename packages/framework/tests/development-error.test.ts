import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { renderDevelopmentError, sourceLocation } from '../src/development-error';
import { codeFrame, cossackDevelopmentErrors } from '../src/vite-development-errors';

const options = { root: '/app', base: '/', code: 'COSSACK_SSR_INTERNAL', requestId: 'r', route: '/x' };
const failure = (message: string, stack: string, extra = {}) => Object.assign(new Error(message), { stack: `Error: ${message}\n${stack}`, ...extra });

describe('development error page', () => {
  it('points at the first project file, not at a package', () => {
    const error = failure('no', '    at run (/app/node_modules/x/a.js:1:2)\n    at Try.render (/app/src/pages/index.ts:7:48)');
    expect(sourceLocation(error, '/app')).toEqual({ file: 'src/pages/index.ts', line: 7, column: 48 });
    expect(sourceLocation(failure('no', '    at async init (file:///app/src/a%20b.ts:3:1)'), '/app')?.file).toBe('src/a b.ts');
    expect(sourceLocation(failure('no', '    at x (/other/src/a.ts:3:1)'), '/app')).toBeUndefined();
  });

  it('reads the place of a syntax error from its code frame or its location', () => {
    expect(sourceLocation(failure('Transform failed\n   \u001b[38;5;246m╭\u001b[0m\u001b[38;5;246m─\u001b[0m\u001b[38;5;246m[\u001b[0m src/pages/index.ts:5:31 \u001b[38;5;246m]\u001b[0m', ''), '/app')).toEqual({ file: 'src/pages/index.ts', line: 5, column: 31 });
    expect(sourceLocation(failure('x', '', { loc: { file: '/app/src/a.ts', line: 2, column: 0 } }), '/app')).toEqual({ file: 'src/a.ts', line: 2, column: 0 });
  });

  it('removes terminal colors', () => {
    expect(renderDevelopmentError(new Error('\u001b[31mbad\u001b[0m'), options)).toContain('Error: bad</h1>');
  });

  it('escapes everything that comes from the request or the error', () => {
    const evil = '"><script>alert(1)</script>';
    const html = renderDevelopmentError(failure(evil, `    at ${evil} (/app/src/${evil}.ts:1:1)`, { cause: new Error(evil), name: evil }),
      { ...options, route: evil, requestId: evil, code: evil, nonce: evil, errorPageUrl: evil });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('"><script');
  });

  it('says how to create a missing table', () => {
    expect(renderDevelopmentError(new Error('Failed', { cause: new Error('no such table: users') }), options)).toContain('pnpm migrate');
  });

  it('marks the line in the code frame', () => {
    expect(codeFrame('a\nb\nc', 2)).toBe('  1 | a\n> 2 | b\n  3 | c');
    expect(codeFrame('a', 9)).toBe('');
  });

  it('serves code frames of project scripts only', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cossack-frame-'));
    mkdirSync(join(root, 'src')); mkdirSync(join(root, 'node_modules/x'), { recursive: true });
    for (const file of ['src/a.ts', '.env', '.env.ts', 'node_modules/x/a.ts']) writeFileSync(join(root, file), 'SOURCE');
    const server = await createServer({ root, configFile: false, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' }, plugins: [cossackDevelopmentErrors()] });
    try {
      await server.listen();
      const { port } = server.httpServer!.address() as { port: number };
      const frame = (file: string) => fetch(`http://127.0.0.1:${port}/__cossack/error-frame?line=1&file=${encodeURIComponent(file)}`).then(response => response.text());
      expect(await frame('src/a.ts')).toContain('SOURCE');
      for (const file of ['.env', '.env.ts', 'node_modules/x/a.ts', '../../etc/passwd', '/etc/passwd', 'src/../../a.ts']) expect(await frame(file)).toBe('');
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('is not part of a production build', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'cossack-prod-'));
    const root = fileURLToPath(new URL('..', import.meta.url));
    try {
      await build({ root, configFile: false, logLevel: 'silent', mode: 'production', plugins: [cossackDevelopmentErrors()],
        build: { ssr: true, outDir, emptyOutDir: true, minify: true, rollupOptions: { input: join(root, 'src/router.ts'), external: id => !id.startsWith('.') && !id.startsWith('/') && !id.includes('development-error') } } });
      const code = readdirSync(outDir, { recursive: true }).map(String).filter(file => /\.m?js$/.test(file)).map(file => readFileSync(join(outDir, file), 'utf8')).join('');
      expect(code).toContain('Internal Server Error');
      expect(code).not.toContain('Only the development server shows this page');
      expect(code).not.toContain('cossack-error-page');
    } finally { rmSync(outDir, { recursive: true, force: true }); }
  });
});
