// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { component, html } from '@cossackframework/renderer';
import { Cossack } from '../src/shared/cossack';
import { createInstance } from '../src/shared/container';
import { Inject, Service } from '../src/shared/decorators';
import { ServiceScope, createRootServiceScope } from '../src/shared/service-scope';

it('gives a component() child its props, children, parent and service scope', async () => {
  @Service()
  class Greeting { text = 'hello'; }

  const seen: Record<string, unknown>[] = [];
  class Child extends Cossack<{ name: string }> {
    @Inject(Greeting) private greeting!: Greeting;
    onMount() { seen.push({ name: this.props.name, children: this.children, parent: this.__parent, greeting: this.greeting }); }
    render() { return html`<p>${this.greeting.text} ${this.props.name}</p>`; }
  }
  class Parent extends Cossack {
    render() { return html`<main>${component(Child, { name: 'Ada' }, 'projected')}</main>`; }
  }

  const scope = new ServiceScope(createRootServiceScope(), [Greeting]);
  const parent = createInstance(Parent, { serviceScope: scope });
  const container = document.createElement('div');
  parent.mount(container);
  await expect.poll(() => seen.length).toBe(1);
  expect(container.textContent).toBe('hello Ada');
  expect(seen[0]).toMatchObject({ name: 'Ada', children: 'projected' });
  expect(seen[0].parent).toBe(parent);
  expect(seen[0].greeting).toBe(scope.resolve(Greeting));
});
