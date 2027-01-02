import { Cossack, Page, server$, html } from '@cossackframework/core';

@Page({ transport: 'http' })
export default class ProtectedDetailsPage extends Cossack {
  name = server$(() => this.user!.name || this.user!.email, { initial: '' });

  render() {
    return html`<main><h2>Account details</h2><p>Welcome, ${this.name}.</p></main>`;
  }
}
