// COSSACK_TEMPLATE_COMPONENT_TAG: a component written as a tag.
import { html } from '@cossackframework/renderer';
import { Card } from '../components';

export const view = () => html`<main>
  <${Card} padding="sm" class="a" class="b" .open=${true}><p>Body</p></${Card}></main>`; // defect
