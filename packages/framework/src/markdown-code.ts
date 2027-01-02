import { generate, tokenize } from 'sugar-high';
import * as presets from 'sugar-high/presets';

type HighlightOptions = Parameters<typeof tokenize>[1];

const DIRECTIVE = /^\s*\/\/\s*highlight-(next-line|start|end)\s*$/;
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function numberedLines(meta: string): Set<number> {
  const lines = new Set<number>();
  for (const item of /\{([\d,\s-]+)\}/.exec(meta)?.[1].split(',') ?? []) {
    const range = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(item);
    if (range) for (let line = Number(range[1]); line <= Number(range[2] ?? range[1]); line++) lines.add(line);
  }
  return lines;
}

/**
 * Returns the HTML of a highlighted code block.
 * `info` is the text after the opening fence, such as `ts {1,3-5}`.
 */
export function highlightCode(code: string, info = ''): string {
  const language = /^[a-zA-Z\d-]*/.exec(info.trimStart())![0] || 'unknown';
  const highlighted = numberedLines(info);
  const output: string[] = [];
  let next = false;
  let range = false;
  for (const line of code.replace(/\n$/, '').split('\n')) {
    const directive = DIRECTIVE.exec(line)?.[1];
    if (directive === 'next-line') next = true;
    else if (directive) range = directive === 'start';
    else {
      output.push(line);
      if (next || range) highlighted.add(output.length);
      next = false;
    }
  }
  const options = (presets as Record<string, HighlightOptions>)[language];
  const lines = generate(tokenize(output.join('\n'), options), options).map((line, index) => {
    const tokens = line.children.map((token: any) =>
      `<span class="${token.properties.className}" style="color:${token.properties.style.color};">${escape(token.children[0].value)}</span>`);
    return `<span class="${line.properties.className}${highlighted.has(index + 1) ? ' sh__line--highlighted' : ''}">${tokens.join('')}<span class="sh__token--line">\n</span></span>`;
  });
  return `<pre class="sh-lang--${language}"><code class="sh-lang--${language}" data-sh-language="${language}">${lines.join('')}</code></pre>`;
}
