import { describe, expect, it } from 'vitest';
import { component, html, render, renderToString, svg } from './cossack-html';
import { CossackElement } from './cossack-element';

class Card extends CossackElement<{ padding?: string }> {
  render() { return html`<section class=${this.props.padding ?? 'none'}>${this.children}</section>`; }
}

describe('a component tag', () => {
  const failure = (run: () => unknown) => {
    try { run(); } catch (error) { return error as Error & { code?: string }; }
    throw new Error('expected an error');
  };

  it('fails on the server and in the browser, and shows component()', () => {
    const views = [() => html`<main><${Card} padding="sm">Body</${Card}></main>`, () => html`<p></${Card}></p>`, () => svg`<${Card} />`, () => html`<${'h1'}>Title</${'h1'}>`];
    for (const view of views) {
      for (const run of [() => renderToString(view()), () => render(view(), document.createElement('div'))]) {
        const error = failure(run);
        expect(error.code).toBe('COSSACK_TEMPLATE_COMPONENT_TAG');
        expect(error.message).toContain('[COSSACK_TEMPLATE_COMPONENT_TAG] A binding cannot be a tag name. Write ${component(Card, { ... }, children)} instead of <${Card}>.');
      }
    }
    expect(failure(() => renderToString(views[0]())).message).toMatch(/The template is <main><\$\{…\} padding="sm">Body<\/\$\{…\}><\/main>$/);
  });

  it('is not a < in a script, an attribute or a comment', () => {
    expect(renderToString(html`<p title="a<${'b'}"></p><!-- <${'c'} -->`)).toContain('<p title="a<b"></p>');
    expect(renderToString(html`<script>if (1 <${2}) run();</script>`)).toContain('if (1 <2) run();');
  });
});

describe('component()', () => {
  it('replaces the instance when the class changes, and keeps it otherwise', async () => {
    const created: CossackElement[] = [];
    class Tracked extends CossackElement<{ label: string }> {
      connectedCallback() { created.push(this); super.connectedCallback(); }
      render() { return html`<i>${this.props.label}</i>`; }
    }
    class Other extends Tracked {}
    const container = document.createElement('div');
    const show = async (clazz: typeof Tracked, label: string) => {
      render(html`<p>${component(clazz, { label })}</p>`, container);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return container.textContent;
    };
    expect(await show(Tracked, 'one')).toBe('one');
    expect(await show(Tracked, 'two')).toBe('two');
    expect(created).toHaveLength(1);
    expect(await show(Other, 'three')).toBe('three');
    expect(created.map((instance) => instance.constructor)).toEqual([Tracked, Other]);
  });

  it('renders in an svg template', () => {
    class Dot extends CossackElement<{ r: number }> {
      render() { return svg`<circle r=${String(this.props.r)} />`; }
    }
    expect(renderToString(html`<svg>${svg`${component(Dot, { r: 2 })}`}</svg>`)).toBe('<svg><circle r="2" /></svg>');
  });
});
