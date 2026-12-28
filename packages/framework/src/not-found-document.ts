import { escapeHtml } from '@cossackframework/renderer';

/** The answer for an unknown address when the project has no `404` page. */
export function notFoundDocument(lang: string, nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found</title>
<style${nonce ? ` nonce="${escapeHtml(nonce)}"` : ''}>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;gap:.5rem;padding:1rem;text-align:center;font-family:system-ui,sans-serif}h1{margin:0;font-size:1.5rem}p{margin:0}</style>
</head>
<body>
<main>
<h1>Page not found</h1>
<p>404. There is no page at this address.</p>
<p><a href="/">Go to the home page</a></p>
</main>
</body>
</html>`;
}
