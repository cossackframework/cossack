import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseSync } from 'vite';
import { findRemovedImports } from './removed-exports.js';
import { folderOfFlatPage } from './route-codegen.js';
import { cossackSecurityPlugin, findComponentMistakes, findTemplateEndpoint, findUncheckedServerMethods, findUndecoratedHandlers, type ComponentMistake } from './vite-security-plugin.js';

export { importsFromCore } from './removed-exports.js';

export interface BrowserCodeProblem {
  code: ComponentMistake['code'] | 'COSSACK_EXPORT_REMOVED' | 'COSSACK_PAGE_FILE_FLAT' | 'COSSACK_PAGE_NOT_A_CLASS' | 'COSSACK_ENDPOINT_FORM' | 'COSSACK_METHOD_REMOVED' | 'COSSACK_HANDLER_UNDECORATED' | 'COSSACK_SERVER_INPUT_MISSING' | 'COSSACK_SERVER_RESOURCE_INVALID' | 'COSSACK_BROWSER_CODE_UNSAFE';
  severity: 'error' | 'warning';
  message: string;
  file: string;
  line?: number;
}

const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /\.(?:test|spec|d)\.[cm]?[jt]sx?$/;
const EXTENSIONS = ['', '.ts', '.mts', '.tsx', '.js', '/index.ts', '/index.mts', '/index.tsx', '/index.js'];

function scriptsIn(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? scriptsIn(file) : SCRIPT.test(entry.name) && !TEST.test(entry.name) ? [file] : [];
  });
}

function resolveImport(root: string, importer: string, source: string): string | undefined {
  const base = source.startsWith('@/') ? join(root, 'src', source.slice(2))
    : source.startsWith('/src/') ? join(root, source)
      : source.startsWith('.') ? resolve(dirname(importer), source) : undefined;
  if (!base) return;
  const written = base.replace(/\.js$/, '.ts');
  return [base, written].flatMap(name => EXTENSIONS.map(extension => name + extension)).find(file => SCRIPT.test(file) && existsSync(file) && statSync(file).isFile());
}

/** The build drops an import whose names are not used. */
function importedModules(code: string): string[] {
  const { program } = parseSync('module.ts', code, { lang: 'ts' }) as unknown as { program: { body: any[] } };
  const sources = program.body.flatMap(statement => {
    if (!statement.source || statement.importKind === 'type' || statement.exportKind === 'type') return [];
    if (statement.type === 'ImportDeclaration' && statement.specifiers.length) {
      const used = statement.specifiers.some((item: any) => item.importKind !== 'type'
        && code.match(new RegExp(`(?<![\\w$])${item.local.name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'))!.length > 1);
      if (!used) return [];
    }
    return [String(statement.source.value)];
  });
  return [...sources, ...[...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1])];
}

/** Compiles the pages, and the project files they import, as the browser build does, and lists what stops that build, and server methods that do not check their arguments. */
export async function findBrowserCodeProblems(root: string): Promise<{ files: number; diagnostics: BrowserCodeProblem[] }> {
  root = resolve(root);
  const plugin = cossackSecurityPlugin({ devWarning: false }) as unknown as Record<string, (this: unknown, ...args: unknown[]) => unknown>;
  plugin.configResolved.call({}, { root, command: 'build', logger: { info() {} }, resolve: { alias: [{ find: '@', replacement: join(root, 'src') }] } });
  const diagnostics: BrowserCodeProblem[] = [];
  const outdated = new Set<string>();
  for (const file of scriptsIn(join(root, 'src'))) {
    const source = readFileSync(file, 'utf8');
    const path = relative(root, file).replace(/\\/g, '/');
    const folder = folderOfFlatPage(path, source);
    if (folder) diagnostics.push({ code: 'COSSACK_PAGE_FILE_FLAT', severity: 'error', message: `A page is the index.ts of a folder. Move this file to ${folder}, and add one ../ to its relative imports.`, file: path });
    for (const { message, offset } of findRemovedImports(source)) {
      outdated.add(file);
      diagnostics.push({ code: 'COSSACK_EXPORT_REMOVED', severity: 'error', message, file: path, line: source.slice(0, offset).split('\n').length });
    }
  }
  const queue = [...scriptsIn(join(root, 'src/pages')), ...scriptsIn(join(root, 'src/client')), join(root, 'src/App.ts')].filter(file => existsSync(file));
  const seen = new Set(queue);

  for (let file = queue.shift(); file; file = queue.shift()) {
    const name = relative(root, file).replace(/\\/g, '/');
    const add = (message: string, severity: BrowserCodeProblem['severity']) => {
      const line = Number(new RegExp(`${file!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(message)?.[1]);
      diagnostics.push({
        code: message.startsWith('[Cossack server$]') ? 'COSSACK_SERVER_RESOURCE_INVALID'
          : (/COSSACK_(?:ENDPOINT_FORM|METHOD_REMOVED)/.exec(message)?.[0] as BrowserCodeProblem['code'] | undefined) ?? 'COSSACK_BROWSER_CODE_UNSAFE', severity,
        message: message.replace(/^\[Cossack[^\]]*\]\s*/, '').replace(/COSSACK_(?:ENDPOINT_FORM|METHOD_REMOVED): /, '').replace(/^\S+:\d+ /, '').replaceAll(`${file}:`, '').replaceAll(file!, name).trim(), file: name, ...(line ? { line } : {}),
      });
    };
    const context = { environment: { name: 'client' }, warn: (message: string) => add(message, 'warning') };
    const source = readFileSync(file, 'utf8');
    try {
      const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
      const template = name.startsWith('src/pages/') ? findTemplateEndpoint(source) : null;
      if (template !== null) {
        diagnostics.push({ code: 'COSSACK_PAGE_NOT_A_CLASS', severity: 'error', file: name, line: lineOf(template),
          message: 'The function returns a template, but a page is a class. Export a class that extends Cossack, with the template in render().' });
        continue;
      }
      const stub = await plugin.load.call(context, file);
      if (stub) continue;
      const handlers = findUndecoratedHandlers(source, file, { file, root });
      for (const handler of handlers) {
        diagnostics.push({ code: 'COSSACK_HANDLER_UNDECORATED', severity: 'error', file: name, line: lineOf(handler.offset),
          message: `${handler.className}.${handler.method} is an event handler without a decorator. Add @Client() to run it in the browser, or @Server() to run it on the server, where every visitor can call it.` });
      }
      for (const { className, method, offset } of findUncheckedServerMethods(source, file, { file, root })) {
        diagnostics.push({ code: 'COSSACK_SERVER_INPUT_MISSING', severity: 'error', file: name, line: lineOf(offset),
          message: `${className}.${method} takes arguments without a schema, so it receives whatever a visitor sends. Write @Server({ input: input.object({ ... }) }), or type each argument as unknown and check it in the method.` });
      }
      for (const { code, severity = 'warning', message, offset } of findComponentMistakes(source, file, { file, root })) {
        diagnostics.push({ code, severity, file: name, line: lineOf(offset), message });
      }
      if (handlers.length || outdated.has(file)) continue;
      const result = await plugin.transform.call(context, source, file) as { code: string } | undefined;
      for (const target of importedModules(result?.code ?? source)) {
        const next = resolveImport(root, file, target);
        if (next && !seen.has(next)) { seen.add(next); queue.push(next); }
      }
    } catch (error) {
      add(error instanceof Error ? error.message : String(error), 'error');
    }
  }
  return { files: seen.size, diagnostics };
}
