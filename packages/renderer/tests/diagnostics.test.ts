import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript-api';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkTemplates, completeTemplate, findTemplates, type TemplateDiagnostic } from '../src/diagnostics';

const root = path.join(import.meta.dirname, 'fixtures/templates');
let program: ts.Program;

const check = (relative: string, options?: Parameters<typeof checkTemplates>[3]): TemplateDiagnostic[] =>
  checkTemplates(ts, program, program.getSourceFile(path.join(root, relative))!, options);

beforeAll(() => {
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  program = ts.createProgram(parsed.fileNames, parsed.options);
}, 60_000);

describe('template diagnostics', () => {
  it('passes the clean fixture', () => {
    expect(check('clean.ts')).toEqual([]);
    expect(check('components.ts')).toEqual([]);
  });

  it('leaves the props of component() to TypeScript, which rejects each wrong one', () => {
    const errors = program.getSemanticDiagnostics(program.getSourceFile(path.join(root, 'component-types.ts')));
    expect(errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))).toEqual([]);
    expect(check('component-types.ts')).toEqual([]);
  });

  it('names the class in the error for a component tag', () => {
    expect(check('defects/component-tag.ts')).toMatchObject([{ line: 6, column: 3,
      message: 'A binding cannot be a tag name. Write ${component(Card, { ... }, children)} instead of <${Card}>.' }]);
    const messages = checkText('__tags.ts', `import { html } from '@cossackframework/renderer';
import { Button, Counter } from './components';
export const a = html\`<p><\${Counter} label="x"><\${Button}>Save</\${Button}></p></\${Counter}>\`;
`).map(({ code, line, column, message }) => [code, line, column, message.match(/component\((\w+)/)![1]]);
    expect(messages).toEqual([
      ['COSSACK_TEMPLATE_COMPONENT_TAG', 3, 26, 'Counter'],
      ['COSSACK_TEMPLATE_COMPONENT_TAG', 3, 48, 'Button'],
      ['COSSACK_TEMPLATE_COMPONENT_TAG', 3, 79, 'Counter'],
    ]);
  });

  const defects = readdirSync(path.join(root, 'defects')).filter((file) => file.endsWith('.ts')).sort();

  it.each(defects)('fails defects/%s with file, line and column', (file) => {
    const source = readFileSync(path.join(root, 'defects', file), 'utf8');
    const code = source.match(/^\/\/ (COSSACK_TEMPLATE_[A-Z_]+):/)![1];
    const line = source.split('\n').findIndex((text) => text.includes('// defect')) + 1;
    const errors = check(`defects/${file}`).filter((diagnostic) => diagnostic.severity === 'error');
    expect(errors.map((error) => error.code)).toEqual([code]);
    const [error] = errors;
    expect(error.file).toBe(path.join(root, 'defects', file));
    expect(error.line).toBe(line);
    expect(error.column).toBeGreaterThan(1);
    const lineText = source.split('\n')[line - 1];
    expect(error.column).toBeLessThanOrEqual(lineText.length);
    expect(source.slice(error.start, error.start + error.length).length).toBe(error.length);
  });

  it('warns about an image without alt', () => {
    expect(check('image-alt.ts').map(({ code, severity, line }) => [code, severity, line])).toEqual([['COSSACK_TEMPLATE_IMAGE_ALT', 'warning', 4]]);
  });

  it('points at the exact source text', () => {
    const [unknown] = check('defects/unknown-attribute.ts');
    expect(unknown).toMatchObject({ line: 5, column: 11, length: 'colour'.length });
    const [handler] = check('defects/event-handler.ts');
    const source = readFileSync(path.join(root, 'defects/event-handler.ts'), 'utf8');
    expect(source.slice(handler.start, handler.start + handler.length)).toBe('onKey');
    expect(handler.message).toContain('KeyboardEvent');
  });

  it('suggests the event for a misspelled one, and accepts custom events', () => {
    expect(check('misspelled-event.ts').map(({ code, severity, line, message }) => ({ code, severity, line, message }))).toEqual([
      { code: 'COSSACK_TEMPLATE_UNKNOWN_EVENT', severity: 'warning', line: 5, message: '<button> has no @clik event. Did you mean @click?' },
      { code: 'COSSACK_TEMPLATE_UNKNOWN_EVENT', severity: 'warning', line: 6, message: '<input> has no @inptu event. Did you mean @input?' },
    ]);
  });

  it('runs structural rules without types', () => {
    expect(check('defects/self-closing-element.ts', { types: false }).map((diagnostic) => diagnostic.code))
      .toEqual(['COSSACK_TEMPLATE_SELF_CLOSING_ELEMENT']);
    expect(check('defects/unknown-attribute.ts', { types: false })).toEqual([]);
  });

  it('maps positions through escapes and CRLF line endings', () => {
    const text = 'const v = html`<p>\\u0041</p>\r\n<b colour="1">x</b>`;';
    const sourceFile = ts.createSourceFile('/virtual.ts', text, ts.ScriptTarget.Latest, true);
    const [template] = findTemplates(ts, sourceFile);
    const bold = template.parsed.nodes.find((node) => node.type === 'element' && node.tag === 'b');
    if (bold?.type !== 'element') throw new Error('expected <b>');
    const start = template.position(bold.attributes[0].nameRange.start);
    expect(text.slice(start, start + 'colour'.length)).toBe('colour');
  });
});

const checkText = (name: string, text: string) => {
  const file = path.join(root, name);
  const host = ts.createCompilerHost(program.getCompilerOptions());
  const read = host.getSourceFile;
  host.getSourceFile = (fileName, ...rest) => fileName === file ? ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) : read.call(host, fileName, ...rest);
  const virtual = ts.createProgram([file], program.getCompilerOptions(), host, program);
  return checkTemplates(ts, virtual, virtual.getSourceFile(file)!);
};

describe('checks that need a program', () => {
  it('finds a function in every place that a template shows, and no function that is called', () => {
    const diagnostics = checkText('__functions.ts', `import { CossackElement, html, repeat, component } from '@cossackframework/renderer';
import { Button } from './components';
class Price extends CossackElement {
  items = [1]; open = true; maybe?: () => string; handlers = [() => 1]; unknownValue: any;
  get total() { return 1; }
  sum() { return 2; }
  row(item: number) { return html\`<i>\${item}</i>\`; }
  render() {
    return html\`<p @click=\${this.sum}>\${this.total} \${this.sum()} \${this.items.map(this.row)} \${repeat(this.items, this.row, this.row)} \${this.unknownValue}
      \${component(Button, {}, this.sum as any)} \${this.maybe?.()}</p>
      <p>\${this.sum}</p>
      <p>\${this.open ? this.sum : 'no'}</p>
      <p>\${this.maybe}</p>
      <p>\${this.handlers}</p>
      <p>\${this.items.map(() => this.sum)}</p>
      <p>\${() => 1}</p>
      <p>\${Button}</p>\`;
  }
}
void Price;`);
    expect(diagnostics.filter(({ severity }) => severity === 'error').map(({ code, line, message }) => `${line} ${code} ${message}`)).toEqual([
      '11 COSSACK_TEMPLATE_FUNCTION_TEXT this.sum is a function, not text. Call it: this.sum().',
      '12 COSSACK_TEMPLATE_FUNCTION_TEXT this.sum is a function, not text. Call it: this.sum().',
      '13 COSSACK_TEMPLATE_FUNCTION_TEXT this.maybe is a function, not text. Call it: this.maybe().',
      '14 COSSACK_TEMPLATE_FUNCTION_TEXT this.handlers is a list of functions, not text. Call them.',
      '15 COSSACK_TEMPLATE_FUNCTION_TEXT this.sum is a function, not text. Call it: this.sum().',
      '16 COSSACK_TEMPLATE_FUNCTION_TEXT This is a function, not text. Write its result in the template.',
      '17 COSSACK_TEMPLATE_FUNCTION_TEXT Button is a class, not text. Write component(Button, {}) for a component.',
    ]);
  });

  it('warns about non-global attributes on custom elements', () => {
    const diagnostics = checkText('__custom.ts', `import { html } from '@cossackframework/renderer';
export const v = html\`<my-widget size="2" title="ok"></my-widget>\`;
`);
    expect(diagnostics.map(({ code, severity }) => ({ code, severity }))).toEqual([
      { code: 'COSSACK_TEMPLATE_UNKNOWN_ELEMENT_ATTRIBUTE', severity: 'warning' },
    ]);
  }, 60_000);

  it('finds markup without html in the children of component()', () => {
    const diagnostics = checkText('__children.ts', `import { component, html } from '@cossackframework/renderer';
import { Button, Card } from './components';
export const a = component(Card, { hoverable: true }, html\`<p>x</p>\`);
export const b = component(Button, {}, \`<b>Save</b>\`);
`);
    expect(diagnostics.map(({ code, severity, line }) => ({ code, severity, line }))).toEqual([
      { code: 'COSSACK_TEMPLATE_UNTAGGED_MARKUP', severity: 'error', line: 4 },
    ]);
  }, 60_000);
});

describe('template completions', { timeout: 60_000 }, () => {
  const complete = (body: string) => {
    const text = `import { html, svg } from '@cossackframework/renderer';\nimport { Card } from './components';\nexport const v = ${body.replace('|', '')};\n`;
    const position = text.indexOf(body.replace('|', '')) + body.indexOf('|');
    const file = path.join(root, '__complete.ts');
    const host = ts.createCompilerHost(program.getCompilerOptions());
    const read = host.getSourceFile;
    host.getSourceFile = (fileName, ...rest) => fileName === file ? ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) : read.call(host, fileName, ...rest);
    const virtual = ts.createProgram([file], program.getCompilerOptions(), host, program);
    const result = completeTemplate(ts, virtual, virtual.getSourceFile(file)!, position);
    return result && { names: result.entries.map((entry) => entry.name), entries: result.entries, typed: text.slice(result.replace.start, result.replace.start + result.replace.length) };
  };

  it('completes tag names, end tags and attributes', () => {
    expect(complete('html`<div><but|`')).toMatchObject({ typed: 'but', names: expect.arrayContaining(['button', 'div', 'input']) });
    expect(complete('svg`<pa|`')!.names).toEqual(expect.arrayContaining(['path', 'circle', 'linearGradient']));
    expect(complete('html`<ul><li>x</|`')!.names).toEqual(['li']);
    const attributes = complete('html`<button type="button" |`')!;
    expect(attributes.names).toEqual(expect.arrayContaining(['disabled', 'name', 'aria-label', 'ref', '...']));
    expect(attributes.names).not.toContain('type');
    expect(attributes.entries.find((entry) => entry.name === 'disabled')).toMatchObject({ kind: 'attribute' });
  });

  it('completes events, properties, boolean attributes and values', () => {
    expect(complete('html`<button @cl|`')).toMatchObject({ typed: '@cl', names: expect.arrayContaining(['@click', '@keydown']) });
    expect(complete('html`<input .va|`')!.names).toEqual(expect.arrayContaining(['.value', '.checked']));
    expect(complete('html`<input .va|`')!.names).not.toContain('.validity');
    expect(complete('html`<input ?dis|`')!.names).toEqual(expect.arrayContaining(['?disabled', '?required']));
    expect(complete('html`<button type="|"`')).toMatchObject({ typed: '', names: ['button', 'reset', 'submit'] });
  });

  it('leaves bindings to TypeScript, and completes nothing in a component tag', () => {
    expect(complete('html`<${Card} hoverable pad|`')).toBeUndefined();
    expect(complete('html`<p>${Car|}</p>`')).toBeUndefined();
  });
});
