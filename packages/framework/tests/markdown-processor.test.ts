import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { highlightCode, processMarkdown } from '../src/markdown-processor';
import { cossackPages } from '../src/vite-plugin';

function markdownProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'cossack-markdown-'));
  mkdirSync(join(root, 'src/pages'), { recursive: true });
  writeFileSync(join(root, 'src/pages/index.ts'), 'export default class Page {}');
  writeFileSync(join(root, 'src/pages/guide.md'), '# Guide');
  writeFileSync(join(root, 'src/pages/notes.mdx'), '# Notes');
  return root;
}

describe('Markdown processor', () => {
  it('omits Markdown routes and warns once when no processor is configured', async () => {
    const plugin = cossackPages({ templateDiagnostics: false });
    const load = plugin.load as Function;
    const root = markdownProject();
    (plugin.configResolved as Function).call({}, { root, publicDir: false, base: '/' });
    const virtual = load.call(
      { environment: { name: 'client' } },
      '\0virtual:cossack-pages',
    );
    expect(virtual).toContain('"/src/pages/index.ts": () => import("/src/pages/index.ts")');
    expect(virtual).not.toContain('guide.md');
    expect(virtual).not.toContain('notes.mdx');

    const warn = vi.fn();
    const buildStart = plugin.buildStart as Function;
    await buildStart.call({ warn });
    await buildStart.call({ warn });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('cossack add markdown'));
  });

  it('includes Markdown route globs only when a processor is configured', () => {
    const plugin = cossackPages({ markdownProcessor: processMarkdown });
    (plugin.configResolved as Function).call({}, { root: markdownProject(), publicDir: false, base: '/' });
    const source = (plugin.load as Function).call(
      { environment: { name: 'ssr' } },
      '\0virtual:cossack-pages',
    ) as string;
    expect(source).toMatch(/import \* as (\w+) from "\/src\/pages\/guide\.md";[\s\S]*"\/src\/pages\/guide\.md": \1,/);
    expect(source).toMatch(/import \* as \w+ from "\/src\/pages\/notes\.mdx";/);
    expect(source).not.toContain('() => import(');
  });

  it('extracts frontmatter and renders CommonMark, GFM, raw HTML, and slugs', async () => {
    const result = await processMarkdown(`---
title: Guide
description: Read it
image: /guide.png
---
# Hello World

~~removed~~ https://example.com

<aside data-test="raw"><b>trusted</b></aside>
`);

    expect(result.frontmatter).toEqual({
      title: 'Guide', description: 'Read it', image: '/guide.png',
    });
    expect(result.html).not.toContain('title: Guide');
    expect(result.html).toContain('<h1 id="hello-world">Hello World</h1>');
    expect(result.html).toContain('<del>removed</del>');
    expect(result.html).toContain('<a href="https://example.com">https://example.com</a>');
    expect(result.html).toContain('<aside data-test="raw"><b>trusted</b></aside>');
  });

  it('renders author and date frontmatter as a byline after the first heading', async () => {
    const plugin = cossackPages({ markdownProcessor: processMarkdown });
    const transform = plugin.transform as Function;
    const result = await transform.call(
      { environment: { mode: 'build', name: 'ssr' } },
      `---
title: A post
author: Ada Lovelace
date: 2026-07-26
---
# A post

Post body.
`,
      '/src/pages/blog/a-post.md',
    );

    expect(result.code).toContain('const markdownContent =');
    expect(result.code).toContain('class=\\"mdx-byline');
    expect(result.code).toContain('<time datetime=\\"2026-07-26\\">2026-07-26</time>');
    expect(result.code).toContain('By Ada Lovelace');
    expect(result.code.match(/unsafeHTML\(/g)).toHaveLength(1);
  });

  it('keeps a processor-owned wrapper intact when inserting a byline', async () => {
    const plugin = cossackPages({
      markdownProcessor: async () => ({
        html: '<article><h1>Title</h1><p>Body</p></article>',
        frontmatter: { author: 'Ada & Grace', date: '2026-08-10' },
      }),
    });
    const result = await (plugin.transform as Function).call(
      { environment: { mode: 'build', name: 'ssr' } },
      '# ignored',
      '/src/pages/blog/wrapped.md',
    );

    expect(result.code).toContain(
      '<article><h1>Title</h1><p class=\\"mdx-byline',
    );
    expect(result.code).toContain('By Ada &amp; Grace');
    expect(result.code).toContain('</p><p>Body</p></article>');
    expect(result.code.match(/unsafeHTML\(/g)).toHaveLength(1);
  });

  it('keeps the whitespace of a table inside the table', async () => {
    const { html } = await processMarkdown('before\n\n| a |\n| - |\n| b |\n', 'table.md');
    expect(html).toContain('<p>before</p>\n<table>\n<thead>');
    expect(html).toContain('<td>b</td>\n</tr>');
  });

  it('generates a table of contents whose links match heading ids', async () => {
    const { html } = await processMarkdown(`# Guide

## Contents

## First Step

### Details Here
`);

    expect(html).toContain('<h2 id="contents">Contents</h2>');
    expect(html).toContain('href="#first-step"');
    expect(html).toContain('href="#details-here"');
    expect(html).toContain('<h2 id="first-step">First Step</h2>');
    expect(html).toContain('<h3 id="details-here">Details Here</h3>');
  });

  it('highlights code and merges numeric metadata with directives', async () => {
    const { html } = await processMarkdown(`\`\`\`ts {1,5}
const one = 1;
  //   highlight-next-line  
const two = "<tag>";
// highlight-start
const three = true;
const four = false;
// highlight-end
const five = 5;
\`\`\``);

    expect(html).toContain('class="sh-lang--ts"');
    expect(html).toContain('data-sh-language="ts"');
    const renderedLines = html.split('<span class="sh__line').slice(1);
    const highlighted = (text: string) => renderedLines.some(
      line => line.startsWith(' sh__line--highlighted"') && line.includes(`>${text}<`),
    );

    expect(highlighted('one')).toBe(true);
    expect(highlighted('two')).toBe(true);
    expect(highlighted('three')).toBe(true);
    expect(highlighted('four')).toBe(true);
    expect(highlighted('five')).toBe(true);
    expect(renderedLines.filter(line => line.startsWith(' sh__line--highlighted"'))).toHaveLength(5);
    expect(html).toContain('sh__token--keyword');
    expect(html).toContain('&lt;tag&gt;');
    expect(html).not.toContain('highlight-next-line');
    expect(html).not.toContain('highlight-start');
    expect(html).not.toContain('highlight-end');
  });

  it('keeps GitHub tables, task lists, strikethrough and links', async () => {
    const { html } = await processMarkdown(`| a | b |
| :-: | - |
| ~x~ ~~y~~ | www.example.com/a_b. |

- [ ] open
- [x] **done**

https://example.com/a(b)?c=d). me@example.com, foo.md and example.com ~200 ms to ~300 ms
`);
    expect(html).toContain('<th align="center">a</th>\n<th>b</th>');
    expect(html).toContain('<td align="center"><del>x</del> <del>y</del></td>');
    expect(html).toContain('<td><a href="http://www.example.com/a_b">www.example.com/a_b</a>.</td>');
    expect(html).toContain('<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" disabled> open</li>\n' +
      '<li class="task-list-item"><input type="checkbox" checked disabled> <strong>done</strong></li>\n</ul>');
    expect(html).toContain('<p><a href="https://example.com/a(b)?c=d">https://example.com/a(b)?c=d</a>). ' +
      '<a href="mailto:me@example.com">me@example.com</a>, foo.md and example.com ~200 ms to ~300 ms</p>');
  });

  it('puts the footnotes that the text uses at the end', async () => {
    const { html } = await processMarkdown(`## One[^b]

Two[^A] and one again[^b], [^none].

[^a]: First *note*.
[^b]: Second

    \`\`\`js
    x
    \`\`\`
[^unused]: Nothing
`);
    const reference = (id: string, number: number, suffix = '') =>
      `<sup><a href="#user-content-fn-${id}" id="user-content-fnref-${id}${suffix}" data-footnote-ref="" aria-describedby="footnote-label">${number}</a></sup>`;
    const back = (id: string, number: string, suffix = '', mark = '↩') =>
      `<a href="#user-content-fnref-${id}${suffix}" data-footnote-backref="" aria-label="Back to reference ${number}" class="data-footnote-backref">${mark}</a>`;
    expect(html).toContain(`<h2 id="one">One${reference('b', 1)}</h2>`);
    expect(html).toContain(`<p>Two${reference('a', 2)} and one again${reference('b', 1, '-2')}, [^none].</p>\n<section data-footnotes="" class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2>\n<ol>\n<li id="user-content-fn-b">\n<p>Second</p>`);
    expect(html).toContain(`</code></pre>\n${back('b', '1')} ${back('b', '1-2', '-2', '↩<sup>2</sup>')}\n</li>`);
    expect(html).toContain(`<li id="user-content-fn-a">\n<p>First <em>note</em>. ${back('a', '2')}</p>\n</li>\n</ol>\n</section>`);
    expect(html).not.toContain('Nothing');
  });

  it('gives each heading its own id, HTML headings too', async () => {
    const { html } = await processMarkdown('# A `b()` & c\n\n## Same\n\n<h2 class="x">Same</h2>\n\n<h2 id="own">Same</h2>\n\n> ### Same\n\n## Été 中文\n');
    expect([...html.matchAll(/ id="([^"]*)"/g)].map(match => match[1])).toEqual(['a-b--c', 'same', 'same-1', 'own', 'same-2', 'été-中文']);
  });

  it('replaces the text below the contents heading and nests its links', async () => {
    const { html } = await processMarkdown('# Guide\n\n## Table of contents\n\nOld text\n\n## One [link](/x)\n\n#### Deep\n\n### Mid\n\n## One link\n');
    expect(html).toContain(`<h2 id="table-of-contents">Table of contents</h2>
<ul>
<li><a href="#one-link">One link</a>
<ul>
<li>
<ul>
<li><a href="#deep">Deep</a></li>
</ul>
</li>
<li><a href="#mid">Mid</a></li>
</ul>
</li>
<li><a href="#one-link-1">One link</a></li>
</ul>
<h2 id="one-link">`);
    expect(html).not.toContain('Old text');
    expect((await processMarkdown('## Contents\n\nStays')).html).toContain('<p>Stays</p>');
  });

  it('reads the metadata after a byte order mark and with any line ending', async () => {
    for (const source of ['\uFEFF---\ntitle: T\n---\n# A', '---\r\ntitle: T\r\n---\r\n# A', '--- \ntitle: T\n--- \n# A']) {
      expect(await processMarkdown(source)).toEqual({ html: '<h1 id="a">A</h1>\n', frontmatter: { title: 'T' } });
    }
    await expect(processMarkdown('---\ntitle: [\n---\n', 'bad.md')).rejects.toThrow('bad.md:1:1: frontmatter <metadata> must be valid YAML metadata');
  });

  it('highlights code for another processor', () => {
    expect(highlightCode('a\nb\n', 'ts {2}')).toMatch(/^<pre class="sh-lang--ts"><code class="sh-lang--ts" data-sh-language="ts"><span class="sh__line">.*\n<\/span><\/span><span class="sh__line sh__line--highlighted">/);
    expect(highlightCode('')).toMatch(/^<pre class="sh-lang--unknown"><code /);
  });

  it('handles malformed directives and unknown languages', async () => {
    const { html } = await processMarkdown(`\`\`\`not-a-real-language
// highlight-end
plain
// highlight-next-line
// highlight-start
rest
continues
\`\`\``);

    expect(html).toContain('sh-lang--not-a-real-language');
    expect(html.match(/sh__line--highlighted/g)).toHaveLength(2);
    expect(html).not.toContain('highlight-');
    expect(html).toContain('plain');
    expect(html).toContain('continues');
  });
});
