// COSSACK_TEMPLATE_COMPONENT_TAG: a tag name from a binding.
import { html } from '@cossackframework/renderer';

const tag = 'div';
export const view = () => html`
  <${tag}>Body</${tag}>`; // defect
