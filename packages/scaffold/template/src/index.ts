/// <reference types="vite/client" />

import { createApp } from '@cossackframework/framework/router';
import { AppDurableObject } from '@cossackframework/framework/DurableObject';
import { SseDurableObject } from '@cossackframework/framework/SseDurableObject';
import { App } from './App';
import { template } from './root';

const app = createApp({
  AppComponent: App,
  htmlTemplate: template,
  // To use the browser's language, add: i18n: { autoDetectBrowser: true }
});

export { AppDurableObject };
// Cloudflare needs every Durable Object class exported from this file.
export { SseDurableObject };
export default {
  fetch: app.fetch,
};
