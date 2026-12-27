import { html } from '@cossackframework/renderer';

const run = () => {};
export const view = html`
  <button @clik=${run}>1</button>
  <input @inptu=${run}>
  <div @clicked=${run} @my-event=${run} @saved=${run} @click=${run}></div>`;
