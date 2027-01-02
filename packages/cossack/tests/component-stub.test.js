import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-api';
import { expect, it } from 'vitest';
import { checkTemplates } from '@cossackframework/renderer/diagnostics';
import { componentTemplate } from '../src/templates/core.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = path.join(root, 'packages/cossack/tests');
const options = {
  strict: true, noEmit: true, skipLibCheck: true, experimentalDecorators: true, target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [],
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
};

function problems(page) {
  const sources = new Map([
    [path.join(directory, '__Widget.ts'), componentTemplate({ className: 'Widget', propsName: 'WidgetProps' })],
    [path.join(directory, '__page.ts'), `import { component, html } from '@cossackframework/renderer';\nimport { Widget } from './__Widget';\n${page}`],
  ]);
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => sources.has(file) || fileExists.call(host, file);
  host.readFile = file => sources.get(file) ?? readFile.call(host, file);
  host.getSourceFile = (file, ...rest) => sources.has(file)
    ? ts.createSourceFile(file, sources.get(file), ts.ScriptTarget.ES2022, true) : getSourceFile.call(host, file, ...rest);
  const program = ts.createProgram([...sources.keys()], options, host);
  return [...sources.keys()].flatMap(file => {
    const source = program.getSourceFile(file);
    return [...program.getSemanticDiagnostics(source), ...program.getSyntacticDiagnostics(source), ...checkTemplates(ts, program, source)
      .filter(({ severity }) => severity === 'error')]
      .map(({ code, messageText, message }) => `${code} ${message ?? ts.flattenDiagnosticMessageText(messageText, '\n')}`);
  });
}

it('accepts the attributes of the element of a generated component', () => {
  expect(problems(`html\`<\${Widget} id="a" title="b" data-kind="c" @click=\${() => {}}></\${Widget}>\`;
component(Widget, { id: 'a', class: 'b' });`)).toEqual([]);
});

it('refuses a prop that a generated component does not have', () => {
  expect(problems("component(Widget, { titel: 'a' });")).toEqual([expect.stringContaining('titel')]);
  expect(problems('html`<${Widget} titel="a"></${Widget}>`;')).toEqual([expect.stringContaining('titel')]);
});

it('generates no props type that accepts every name', () => {
  const snippets = fs.readFileSync(path.join(root, 'packages/scaffold/template/.vscode/cossack.code-snippets'), 'utf8');
  for (const text of [componentTemplate({ className: 'Widget', propsName: 'WidgetProps' }), snippets]) expect(text).not.toMatch(/\[\s*\w+\s*:\s*string\s*\]\s*:\s*any/);
});
