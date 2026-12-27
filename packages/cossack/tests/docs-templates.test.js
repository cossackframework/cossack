import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-api';
import { expect, it } from 'vitest';
import { checkTemplates } from '@cossackframework/renderer/diagnostics';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = path.join(root, 'packages/cossack/tests/__docs_templates__');
const options = {
  strict: true, noEmit: true, skipLibCheck: true, experimentalDecorators: true, target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [],
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
};

function markdownFiles(folder) {
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.md')).map(entry => path.join(entry.parentPath, entry.name)).sort();
}

function examplesIn(file) {
  const examples = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const fence = lines[index].match(/^(\s*)(`{3,})(?:ts|typescript)\b/);
    if (!fence) continue;
    const start = index + 1;
    while (++index < lines.length && !lines[index].trim().startsWith(fence[2]));
    const code = lines.slice(start, index).join('\n');
    if (/\b(?:html|svg)`/.test(code)) examples.push({ code, file: path.relative(root, file), line: start + 1 });
  }
  return examples;
}

const parses = code => !ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: options }).diagnostics
  .some(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);

// Imports and wrappers stay on the first line, so line numbers match the document.
function moduleOf(code) {
  const [, imported, members] = code.match(/^((?:import [^;]*;\s*)*)([^]*)$/);
  const body = [code, `${imported}class Example extends Cossack { ${members}\n}`, `const example = ${code}`].find(parses);
  if (body === undefined) return undefined;
  const missing = { html: 'renderer', svg: 'renderer', component: 'renderer', Cossack: 'core' };
  const imports = Object.entries(missing).filter(([name]) => new RegExp(`\\b${name}\\b`).test(body) &&
    !new RegExp(`import[^;]*\\b${name}\\b[^;]*from`).test(code));
  return imports.map(([name, pkg]) => `import { ${name} } from '@cossackframework/${pkg}'; `).join('') + body;
}

it('passes the template check for every example in docs and skills', () => {
  const examples = ['docs', 'skills'].flatMap(folder => markdownFiles(path.join(root, folder))).flatMap(examplesIn)
    .map((example, index) => ({ ...example, source: moduleOf(example.code), name: path.join(directory, `${index}.ts`) }));
  expect(examples.length).toBeGreaterThan(50);
  expect(examples.filter(example => example.source === undefined).map(({ file, line }) => `${file}:${line}`)).toEqual([]);

  const sources = new Map(examples.map(example => [example.name, example.source]));
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => sources.has(file) || fileExists.call(host, file);
  host.readFile = file => sources.get(file) ?? readFile.call(host, file);
  host.getSourceFile = (file, ...rest) => sources.has(file)
    ? ts.createSourceFile(file, sources.get(file), options.target, true) : getSourceFile.call(host, file, ...rest);
  const program = ts.createProgram([...sources.keys()], options, host);
  const problems = examples.flatMap(example => checkTemplates(ts, program, program.getSourceFile(example.name), { hints: false })
    .filter(diagnostic => diagnostic.severity === 'error')
    .map(diagnostic => `${example.file}:${example.line + diagnostic.line - 1} ${diagnostic.code}: ${diagnostic.message}`));
  expect(problems).toEqual([]);
}, 120_000);
