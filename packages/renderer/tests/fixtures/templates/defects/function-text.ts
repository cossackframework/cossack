// COSSACK_TEMPLATE_FUNCTION_TEXT: a function without parentheses.
import { html } from '@cossackframework/renderer';

const label = () => 'Save';
export const view = () => html`
  <b>${label}</b>`; // defect
