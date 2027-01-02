import { Cossack, Page, component, html } from '@cossackframework/core';
import { Card, Typography } from '@cossackframework/ui';

@Page({ transport: 'http' })
export default class ContactLayout extends Cossack {
  render() {
    return html`
      ${component(Card, { padding: 'default', class: 'contact-layout' }, html`
        <div class="mb-4">${component(Typography, { variant: 'h2' }, 'Contact section')}</div>
        ${this.children}
      `)}
    `;
  }
}
