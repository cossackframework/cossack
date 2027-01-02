import { CossackElement, component, html } from '@cossackframework/renderer';
import { Button, Card, Counter } from './components';

class Rows<Row> extends CossackElement<{ rows: Row[]; cell?: (row: Row) => unknown }> {}
class Untyped extends CossackElement {}

export const accepted = [
  component(Card),
  component(Card, {}, html`<p>Body</p>`),
  component(Card, { hoverable: true, padding: 'sm', id: 'card' }, component(Button, { variant: 'ghost', '?disabled': true }, 'Save')),
  component(Counter, { label: 'Count', onChange: (count) => count.toFixed() }),
  component(Button, { '@click': (event) => event.button }, 'Save'),
  component(Rows<{ id: number }>, { rows: [{ id: 1 }], cell: (row) => row.id.toFixed() }),
  component(Untyped, { anything: 1 }),
  component(Untyped),
];

export const rejected = [
  // @ts-expect-error `label` is required.
  component(Counter),
  // @ts-expect-error `label` is required.
  component(Counter, { count: 1 }),
  // @ts-expect-error Counter has no `colour`.
  component(Counter, { label: 'Count', colour: 'red' }),
  // @ts-expect-error `count` is a number.
  component(Counter, { label: 'Count', count: '3' }),
  // @ts-expect-error Card has no such padding.
  component(Card, { padding: 'huge' }),
  // @ts-expect-error A count has no `length`.
  component(Counter, { label: 'Count', onChange: (count) => count.length }),
  // @ts-expect-error A click is not a keyboard event.
  component(Button, { '@click': (event: KeyboardEvent) => event.key }),
  // @ts-expect-error A tag name is not a component.
  component('div', {}),
];
