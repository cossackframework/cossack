/// <reference types="vite/client" />

import { createApp } from './router.js';
import { AppDurableObject } from './DurableObject.js';
import { App } from './App.js';
import './i18n-globals.js';
import './config-globals.js';

const app = createApp({ AppComponent: App });

// Cloudflare needs every Durable Object class exported from the Worker entry.
export { AppDurableObject };
export { SseDurableObject } from './SseDurableObject.js';
export { CacheDurableObject } from './cache.js';
export default {
  fetch: app.fetch,
};
