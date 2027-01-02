import GithubSlugger from 'github-slugger';
import MarkdownIt, { type Env, type MarkdownIt as Markdown, type StateBlock, type StateCore, type StateInline, type Token } from 'markdown-it';
import { highlightCode } from './markdown-code.js';

const { escapeHtml, unescapeAll, lib } = new MarkdownIt().utils;
const fragment = (id: string) => escapeHtml(lib.mdurl.encode(id));

/** Finds the links that GitHub makes from plain text: http://, https://, www. and email addresses. */
const AUTOLINK = /(?<![a-z])https?:\/\/[^\s<]+|(?<![^\s*_~()[\]])www\.[^\s<]+|(?<![\w+./-])[\w+.-]+@[\w-]+(?:\.[\w-]+)+/gi;

function trimUrl(url: string): string {
  let unopened = url.split(')').length - url.split('(').length;
  for (;;) {
    const last = url.at(-1)!;
    if (last === ')' ? unopened-- <= 0 : !'?!.,:;*_~\'"'.includes(last)) return url;
    url = last === ';' ? url.replace(/(?:&[a-z\d]+)?;$/i, '') : url.slice(0, -1);
  }
}

function autolinks(text: string) {
  const links = [];
  for (const { 0: found, index } of text.matchAll(AUTOLINK)) {
    const email = !/^(?:https?:\/\/|www\.)/i.test(found);
    const value = email ? found : trimUrl(found);
    const host = /^(?:https?:\/\/)?((?:[._-]|[^\s\p{P}])*)/iu.exec(value)![1].split('.');
    if (email ? /[\d_-]$/.test(value) : !host[0] || host.slice(-2).join('').includes('_') || /^www$/i.test(host.join(''))) continue;
    const schema = email ? 'mailto:' : 'http:';
    links.push({ schema, index, lastIndex: index + value.length, raw: value, text: value,
      url: email ? `mailto:${value}` : /^www\./i.test(value) ? `http://${value}` : value });
  }
  return links;
}

const linkify = {
  test: (text: string) => autolinks(text).length > 0,
  match: autolinks,
  matchAtStart: (text: string) => autolinks(/^[^\s<]*/.exec(text)![0]).find(link => link.index === 0) ?? null,
};

const TILDE = 0x7E;
const SINGLE_TILDE = -TILDE;

function strikethrough(state: StateInline, silent: boolean): boolean {
  if (silent || state.src.charCodeAt(state.pos) !== TILDE) return false;
  const { length, can_open: open, can_close: close } = state.scanDelims(state.pos, true);
  state.push('text', '', 0).content = '~'.repeat(length);
  if (length < 3) state.delimiters.push({ marker: length === 1 ? SINGLE_TILDE : TILDE, length: 0, token: state.tokens.length - 1, end: -1, open, close });
  state.pos += length;
  return true;
}

function closeStrikethrough(state: StateInline): boolean {
  for (const delimiters of [state.delimiters, ...state.tokens_meta.map(meta => meta?.delimiters ?? [])]) {
    for (const start of delimiters) {
      if (Math.abs(start.marker) !== TILDE || start.end === -1) continue;
      for (const [position, nesting] of [[start.token, 1], [delimiters[start.end].token, -1]] as const) {
        Object.assign(state.tokens[position], { type: nesting === 1 ? 's_open' : 's_close', tag: 'del', nesting, content: '' });
      }
    }
  }
  return false;
}

const noteKey = (label: string) => label.toLowerCase();
const definedNotes = (env: Env) => (env.notes ??= new Set()) as Set<string>;

function footnoteDefinition(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const match = /^\[\^([^\s\]]+)\]:[ \t]*/.exec(state.src.slice(start, state.eMarks[startLine]));
  if (!match || state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (silent) return true;
  const key = noteKey(match[1]);
  definedNotes(state.env).add(key);
  const before = [state.bMarks[startLine], state.tShift[startLine], state.sCount[startLine], state.parentType] as const;
  state.push('note_open', '', 1).info = key;
  state.blkIndent += 4;
  state.bMarks[startLine] = start + match[0].length;
  state.tShift[startLine] = 0;
  state.sCount[startLine] = state.blkIndent;
  state.parentType = 'reference';
  state.md.block.tokenize(state, startLine, endLine);
  state.blkIndent -= 4;
  [state.bMarks[startLine], state.tShift[startLine], state.sCount[startLine], state.parentType] = before;
  state.push('note_close', '', -1);
  return true;
}

function footnoteReference(state: StateInline, silent: boolean): boolean {
  const match = /^\[\^([^\s\]]+)\]/.exec(state.src.slice(state.pos, state.posMax));
  if (!match || !definedNotes(state.env).has(noteKey(match[1]))) return false;
  if (!silent) state.push('note_reference', '', 0).info = noteKey(match[1]);
  state.pos += match[0].length;
  return true;
}

function raw(state: StateCore, type: 'html_inline' | 'html_block', content: string): Token {
  return Object.assign(new state.Token(type, '', 0), { content });
}

/** Moves the definitions that the text uses to a section at the end. */
function footnotes(state: StateCore): void {
  if (!definedNotes(state.env).size) return;
  const notes = new Map<string, Token[]>();
  const body: Token[] = [];
  const open = [body];
  for (const token of state.tokens) {
    if (token.type === 'note_open') {
      const content: Token[] = [];
      if (!notes.has(token.info)) notes.set(token.info, content);
      open.push(content);
    } else if (token.type === 'note_close') open.pop();
    else open.at(-1)!.push(token);
  }
  const used = new Map<string, number>();
  const number = (tokens: Token[]) => {
    for (const { children } of tokens) for (const [index, token] of children?.entries() ?? []) {
      if (token.type !== 'note_reference') continue;
      const key = token.info;
      const count = (used.get(key) ?? 0) + 1;
      used.set(key, count);
      const id = fragment(key);
      children![index] = raw(state, 'html_inline', `<sup><a href="#user-content-fn-${id}" id="user-content-fnref-${id}${count > 1 ? `-${count}` : ''}" data-footnote-ref="" aria-describedby="footnote-label">${[...used.keys()].indexOf(key) + 1}</a></sup>`);
      children![index].info = 'note';
    }
  };
  number(body);
  for (const key of used.keys()) number(notes.get(key)!);
  state.tokens = body;
  if (!used.size) return;
  body.push(raw(state, 'html_block', '<section data-footnotes="" class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2>\n<ol>\n'));
  for (const [position, [key, count]] of [...used].entries()) {
    const id = fragment(key);
    const back = Array.from({ length: count }, (_, index) => {
      const suffix = index ? `-${index + 1}` : '';
      return `<a href="#user-content-fnref-${id}${suffix}" data-footnote-backref="" aria-label="Back to reference ${position + 1}${suffix}" class="data-footnote-backref">↩${index ? `<sup>${index + 1}</sup>` : ''}</a>`;
    }).join(' ');
    const content = notes.get(key)!;
    const last = content.at(-1)?.type === 'paragraph_close' ? content.at(-2)!.children : null;
    last?.push(raw(state, 'html_inline', ` ${back}`));
    body.push(raw(state, 'html_block', `<li id="user-content-fn-${id}">\n`), ...content, raw(state, 'html_block', `${last ? '' : `${back}\n`}</li>\n`));
  }
  body.push(raw(state, 'html_block', '</ol>\n</section>\n'));
}

function taskLists(state: StateCore): void {
  const lists: Token[] = [];
  for (const [index, token] of state.tokens.entries()) {
    if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') lists.push(token);
    else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') lists.pop();
    if (token.type !== 'list_item_open' || state.tokens[index + 1].type !== 'paragraph_open') continue;
    const { children, content } = state.tokens[index + 2];
    const mark = /^\[([ \txX])\][ \t]+\S/.exec(content)?.[1];
    const text = children?.[0];
    if (!mark || text?.type !== 'text' || !/^\[.\]/.test(text.content)) continue;
    text.content = text.content.slice(3);
    children!.unshift(raw(state, 'html_inline', `<input type="checkbox"${mark.trim() ? ' checked' : ''} disabled>`));
    token.attrSet('class', 'task-list-item');
    lists.at(-1)!.attrSet('class', 'contains-task-list');
  }
}

const textOf = (tokens: readonly Token[] | null): string => (tokens ?? []).map(token =>
  token.type === 'text' || token.type === 'code_inline' ? token.content : token.type.endsWith('break') ? '\n' : '').join('');

/** Adds the ids. An HTML heading gets one when its tags are in one block. */
function headingIds(state: StateCore): void {
  const slugger = new GithubSlugger();
  for (const [index, token] of state.tokens.entries()) {
    if (token.type === 'heading_open') token.attrSet('id', slugger.slug(textOf(state.tokens[index + 1].children)));
    else if (token.type === 'html_block') {
      token.content = token.content.replace(/<(h[1-6])(\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi, (source, tag: string, attributes = '', content: string) =>
        /\sid\s*=/i.test(attributes) ? source
          : `<${tag}${attributes} id="${escapeHtml(slugger.slug(unescapeAll(content.replace(/<[^>]*>/g, ''))))}">${content}</${tag}>`);
    }
  }
}

interface ContentsEntry { link: string; children: ContentsEntry[] }

/** Replaces the section below a "Contents" heading with links to the headings after it. */
function tableOfContents(state: StateCore): void {
  const { tokens } = state;
  const headings = tokens.flatMap((token, index) => token.type === 'heading_open' && token.level === 0
    ? [{ index, depth: Number(token.tag[1]), id: token.attrGet('id'), children: tokens[index + 1].children ?? [] }] : []);
  const opening = headings.findIndex(heading => /^(?:(?:table[ -]of[ -])?contents?|toc)$/i.test(textOf(heading.children)));
  if (opening === -1) return;
  const first = headings.findIndex((heading, index) => index > opening && heading.depth <= headings[opening].depth);
  if (first === -1) return;
  const listed = headings.slice(first);
  const top = Math.min(...listed.map(heading => heading.depth));
  const root: ContentsEntry[] = [];
  for (const heading of listed) {
    let list = root;
    for (let depth = top; depth < heading.depth; depth++) {
      if (!list.length) list.push({ link: '', children: [] });
      list = list.at(-1)!.children;
    }
    const content = heading.children.filter(token => !token.type.startsWith('link_') && token.info !== 'note');
    list.push({ link: `<a href="#${fragment(String(heading.id))}">${state.md.renderer.renderInline(content, state.md.options, state.env)}</a>`, children: [] });
  }
  const render = (list: ContentsEntry[]): string =>
    `<ul>\n${list.map(({ link, children }) => `<li>${link}${children.length ? `\n${render(children)}\n` : ''}</li>\n`).join('')}</ul>`;
  const start = headings[opening].index + 3;
  tokens.splice(start, headings[first].index - start, raw(state, 'html_block', `${render(root)}\n`));
}

function tableAlignment(state: StateCore): void {
  for (const token of state.tokens) {
    const align = token.type === 'th_open' || token.type === 'td_open' ? /^text-align:(\w+)$/.exec(String(token.attrGet('style'))) : null;
    if (align) token.attrs = [['align', align[1]]];
  }
}

function github(markdown: Markdown): void {
  markdown.linkify = linkify as unknown as Markdown['linkify'];
  // Raw HTML passes too, so a filter for links would protect nothing.
  markdown.validateLink = () => true;
  markdown.normalizeLinkText = text => text;
  markdown.inline.ruler.at('strikethrough', strikethrough);
  markdown.inline.ruler2.at('strikethrough', closeStrikethrough);
  markdown.inline.ruler.after('image', 'note_reference', footnoteReference);
  markdown.block.ruler.before('reference', 'note_definition', footnoteDefinition, { alt: ['paragraph'] });
  for (const rule of [footnotes, taskLists, headingIds, tableOfContents, tableAlignment]) markdown.core.ruler.push(rule.name, rule);
  markdown.renderer.rules.fence = markdown.renderer.rules.code_block = (tokens, index) =>
    `${highlightCode(tokens[index].content, unescapeAll(tokens[index].info))}\n`;
}

const markdown = new MarkdownIt({ html: true, linkify: true }).use(github);

export function renderMarkdownHtml(content: string): string {
  return markdown.render(content, {});
}
