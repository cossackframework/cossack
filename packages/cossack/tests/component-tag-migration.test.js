import { describe, expect, it } from 'vitest';
import { parseTemplate } from '@cossackframework/renderer/template';
import { rewriteComponentTags } from '../src/component-tag-migration.js';

const IMPORT = "import { component, html } from '@cossackframework/renderer';\n";
function rewrite(code, imports = IMPORT) {
  const notes = [];
  const text = rewriteComponentTags('src/view.ts', imports + code, note => notes.push(note));
  return { text: text.startsWith(imports) ? text.slice(imports.length) : text, notes };
}
const rewritten = code => {
  const { text, notes } = rewrite(code);
  expect(notes).toEqual([]);
  return text;
};

describe('component tags become component()', () => {
  it('writes each form of an attribute as a prop', () => {
    expect(rewritten('html`<p><${Card} hoverable padding="sm" title="Tom &amp; \'Ann\'" data-id="1" count=${3} label=${label} .value=${text} ?disabled=${busy} @click=${() => this.save()} ...=${rest} /></p>`'))
      .toBe("html`<p>${component(Card, { hoverable: true, padding: 'sm', title: 'Tom & \\'Ann\\'', 'data-id': '1', count: 3, label, '.value': text, '?disabled': busy, '@click': () => this.save(), ...rest })}</p>`");
    expect(rewritten('html`<p><${Form} ...=${this.form.attributes}>${body}</${Form}></p>`')).toBe('html`<p>${component(Form, this.form.attributes, body)}</p>`');
  });

  it('writes joined text as a template literal, and asks to check a value that can be null', () => {
    expect(rewritten('html`<p><${Card} class="a ${open ? \'b\' : \'\'}" /></p>`')).toBe("html`<p>${component(Card, { class: `a ${open ? 'b' : ''}` })}</p>`");
    const { text, notes } = rewrite('html`<p><${Card} class="a ${size}" /></p>`');
    expect(text).toBe('html`<p>${component(Card, { class: `a ${size}` })}</p>`');
    expect(notes).toEqual([expect.stringMatching(/^src\/view\.ts:2: class is a template literal now/)]);
  });

  it('writes each form of content as children', () => {
    expect(rewritten('html`<p><${Card}></${Card}><${Card}>Save</${Card}><${Card}>${value}</${Card}><${Card}><b>x</b> ${value}</${Card}></p>`'))
      .toBe("html`<p>${component(Card)}${component(Card, {}, 'Save')}${component(Card, {}, value)}${component(Card, {}, html`<b>x</b> ${value}`)}</p>`");
    expect(rewritten('html`<p><${Card}>\n    It\'s\n    saved\n  </${Card}></p>`')).toBe("html`<p>${component(Card, {}, 'It\\'s saved')}</p>`");
  });

  it('follows nested tags and nested templates, and keeps the text around them', () => {
    const text = rewritten('html`\n  <${Card} footer=${html`<small><${Icon} entry=${Arrow} /></small>`}>\n    <${Row}>${items.map(item => html`<${Cell} id=${item.id}>${item.name}</${Cell}>`)}</${Row}>\n    <i>\\u0041</i>\n  </${Card}>\n  <hr>`');
    expect(text).toBe('html`\n  ${component(Card, { footer: html`<small>${component(Icon, { entry: Arrow })}</small>` }, html`\n    ${component(Row, {}, items.map(item => component(Cell, { id: item.id }, item.name)))}\n    <i>\\u0041</i>\n  `)}\n  <hr>`');
    expect(text).not.toMatch(/<\/?\$\{/);
  });

  it('keeps a generic class and an svg template', () => {
    expect(rewritten('html`<p><${DataTable<Row>} rows=${rows} /></p>`')).toBe('html`<p>${component(DataTable<Row>, { rows })}</p>`');
    expect(rewritten('svg`<${Dot} r="2" />`')).toBe("svg`${component(Dot, { r: '2' })}`");
  });

  it('adds the import next to html', () => {
    const tag = 'html`<p><${Card} /></p>`;\n';
    expect(rewrite(tag, "import { html } from '@cossackframework/core';\n").text).toBe("import { component, html } from '@cossackframework/core';\nhtml`<p>${component(Card)}</p>`;\n");
    expect(rewrite(tag, "import {\n  html,\n  nothing,\n} from '@cossackframework/renderer';\n").text).toContain('import {\n  component,\n  html,\n  nothing,\n}');
    expect(rewrite(tag, '').notes).toEqual(['src/view.ts: Import component from @cossackframework/renderer.']);
  });

  it('leaves a template with an error alone, and names it', () => {
    for (const template of ['html`<p><${Card}></p>`', 'html`<p></${Card}></p>`', 'html`<p><${Card} ${value} /></p>`', 'html`<p><${Card} ... /></p>`', 'html`<p><${Card}><b><${Row} ... /></b></${Card}></p>`', 'html`<div><${Card}><b></${Card}></div>`']) {
      const { text, notes } = rewrite(template);
      expect(text).toBe(template);
      expect(notes).toEqual([expect.stringContaining('src/view.ts:2: The template has an error')]);
    }
  });

  it('changes nothing without a component tag', () => {
    const code = 'html`<p>${component(Card)}</p><script>if (a <${b}) c();</script>`';
    expect(rewritten(code)).toBe(code);
    expect(parseTemplate(['<script>if (a <', ') c();</script>']).problems.map(problem => problem.severity)).not.toContain('error');
  });
});
