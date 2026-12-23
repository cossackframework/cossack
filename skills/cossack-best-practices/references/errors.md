# Error and 404 pages

Do not wrap `render()` in try/catch. Add these files:

- `src/pages/404/index.ts` for unknown URLs
- `src/pages/error/index.ts` for errors during SSR or in middleware (status 500)

Cossack uses the nearest file above the failing route, so `dashboard/error/index.ts` covers all pages of the dashboard. The App and the root layout wrap both pages.

```typescript
import { Cossack, Page, type HeadContext, type HeadValue } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class ErrorPage extends Cossack {
    head(context: HeadContext): HeadValue {
        return { title: 'Server Error' };
    }

    render() {
        const failure = this.boundary;
        return html`
            <h1>${failure?.status === 403 ? 'No access' : 'Something went wrong'}</h1>
            ${failure?.requestId ? html`<p>Reference: <code>${failure.requestId}</code></p>` : ''}
            <a href="/">Back to Home</a>
        `;
    }
}
```

`this.boundary` is `{ type: '404' | 'error', status, requestId? }`, and `undefined` on other pages. It does not contain the error. To log errors, pass `onServerFailure(failure, error, c)` to `createApp`.
