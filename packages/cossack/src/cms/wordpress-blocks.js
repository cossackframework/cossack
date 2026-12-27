import { parseFragment, serializeOuter } from 'parse5';

const EMBED = /^https:\/\/(?:(?:www\.|m\.|mobile\.)?(?:youtube\.com|youtu\.be|vimeo\.com|x\.com|twitter\.com|instagram\.com|tiktok\.com|codepen\.io|loom\.com|figma\.com|soundcloud\.com)|open\.spotify\.com|player\.vimeo\.com)\/\S+$/;
const BLOCK_COMMENT = /<!--\s+(\/)?wp:([a-z][a-z0-9_-]*\/)?([a-z][a-z0-9_-]*)\s+(\{(?:(?!\}\s+\/?-->)[\s\S])*\}\s+)?(\/)?-->/g;
const MARKS = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', cite: 'italic', u: 'underline', ins: 'underline', s: 'strike', strike: 'strike', del: 'strike', code: 'code', kbd: 'code', samp: 'code' };
const INLINE = new Set([...Object.keys(MARKS), 'a', 'abbr', 'acronym', 'bdi', 'bdo', 'big', 'br', 'dfn', 'font', 'img', 'label', 'mark', 'q', 'small', 'span', 'sub', 'sup', 'time', 'tt', 'var', 'wbr']);
/** Kept as they are, in a Custom HTML block. */
const RAW = new Set(['script', 'style', 'form', 'input', 'select', 'textarea', 'svg', 'math', 'object', 'embed', 'canvas', 'noscript', 'template', 'iframe', 'video', 'audio']);
const AUTOP_BLOCK = /^<\/?(?:address|article|aside|blockquote|center|dd|details|div|dl|dt|fieldset|figure|figcaption|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|tfoot|th|thead|tr|ul|video|audio|!--)\b/i;
const MAX_BLOCKS = 200;
const MAX_DEPTH = 6;

const attribute = (node, name) => node.attrs?.find(entry => entry.name === name)?.value;
const classes = node => (attribute(node, 'class') ?? '').split(/\s+/);
const isText = node => node.nodeName === '#text';
const cut = (text, max) => { const all = [...text.replace(/\s+/g, ' ').trim()]; return all.length > max ? `${all.slice(0, max - 1).join('')}…` : all.join(''); };
const plain = node => isText(node) ? node.value : (node.childNodes ?? []).map(plain).join('');

function find(node, test, found = []) {
  for (const child of node.childNodes ?? []) { if (test(child)) found.push(child); else find(child, test, found); }
  return found;
}

/** Reads the block comments of the WordPress editor. A part is HTML text or a block. */
export function parseBlocks(html) {
  const root = { name: null, attrs: {}, content: [] };
  const stack = [root];
  let at = 0;
  const text = end => { if (end > at) stack.at(-1).content.push(html.slice(at, end)); };
  for (const match of html.matchAll(BLOCK_COMMENT)) {
    text(match.index);
    at = match.index + match[0].length;
    const name = `${match[2] && match[2] !== 'core/' ? match[2] : ''}${match[3]}`;
    if (match[1]) {
      const open = stack.findLastIndex(block => block.name === name);
      if (open > 0) stack.length = open;
      continue;
    }
    let attrs = {};
    try { attrs = match[4] ? JSON.parse(match[4]) : {}; } catch { }
    const block = { name, attrs, content: [] };
    stack.at(-1).content.push(block);
    if (!match[5]) stack.push(block);
  }
  text(html.length);
  return root.content;
}

const innerBlocks = block => block.content.filter(part => typeof part !== 'string');
const htmlOf = block => block.content.map(part => typeof part === 'string' ? part : htmlOf(part)).join('');

/** The classic editor saves blank lines, and WordPress makes paragraphs from them when it shows the post. */
function autop(html) {
  const kept = [];
  const text = html.replace(/<(pre|script|style|table|ul|ol|blockquote|figure|form|iframe|video|audio)\b[\s\S]*?<\/\1>/gi, part => `\n\n\u0000${kept.push(part) - 1}\u0000\n\n`);
  return text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(part => {
    if (/^\u0000\d+\u0000$/.test(part)) return kept[Number(part.slice(1, -1))];
    if (EMBED.test(part)) return `<iframe src="${part}"></iframe>`;
    return AUTOP_BLOCK.test(part) ? part : `<p>${part.replace(/(?<!<br\s*\/?>)\n/g, '<br>')}</p>`;
  }).join('\n');
}

function shortcodes(html, note) {
  const values = text => Object.fromEntries([...text.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))/g)].map(match => [match[1], match[2] ?? match[3] ?? match[4]]));
  const known = html
    .replace(/\[caption\b[^\]]*\]([\s\S]*?)\[\/caption\]/g, (_all, body) => {
      const image = /(?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?/i.exec(body);
      return image ? `\n\n<figure>${image[0]}<figcaption>${body.replace(image[0], '').trim()}</figcaption></figure>\n\n` : body;
    })
    .replace(/\[gallery\b([^\]]*)\]/g, (all, text) => {
      const { ids, columns } = values(text);
      if (!ids) { note('a gallery without a list of images'); return ''; }
      return `\n\n<figure class="wp-block-gallery columns-${Number(columns) || 3}">${ids.split(',').map(id => `<img class="wp-image-${Number(id)}">`).join('')}</figure>\n\n`;
    })
    .replace(/\[embed\b[^\]]*\]\s*([^\s[]+)\s*\[\/embed\]/g, (_all, url) => `\n\n<iframe src="${url}"></iframe>\n\n`)
    .replace(/\[(video|audio)\b([^\]]*)\](?:\s*\[\/\1\])?/g, (all, kind, text) => {
      const { src, mp4, webm, mp3, ogg, wav, m4a } = values(text);
      const file = src ?? mp4 ?? webm ?? mp3 ?? ogg ?? wav ?? m4a;
      return file ? `\n\n<${kind} src="${file}"></${kind}>\n\n` : all;
    });
  for (const [, name] of known.replace(/<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>/gi, '').matchAll(/\[([a-z][\w-]*)(?:\s+[\w-]+\s*=[^\]]*)\]|\[(?=([a-z][\w-]*)\b[^\]]*\][\s\S]*\[\/\2\])/gi)) if (name) note(`the shortcode [${name}] stays as text`);
  return known;
}

function embedUrl(source) {
  let url;
  try { url = new URL(source.startsWith('//') ? `https:${source}` : source); } catch { return null; }
  const video = /^\/embed\/([\w-]+)/.exec(url.pathname);
  if (video && /(?:^|\.)youtube(?:-nocookie)?\.com$/.test(url.hostname)) return `https://www.youtube.com/watch?v=${video[1]}`;
  if (url.protocol === 'http:') url.protocol = 'https:';
  return EMBED.test(url.href) ? url.href : null;
}

/** Collects blocks. Text that follows other text goes into one Rich text block. */
class Builder {
  constructor(options, ids) { this.options = options; this.ids = ids; this.blocks = []; this.run = []; }
  text(...nodes) { this.run.push(...nodes); }
  block(type, data, extra = {}) {
    this.flush();
    this.blocks.push({ _id: `w${++this.ids.last}`, type, data: Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined && value !== '')), ...extra });
  }
  flush() {
    if (!this.run.length) return;
    const content = this.run;
    this.run = [];
    this.block('core/richtext', { text: { type: 'doc', content } });
  }
  child() { return new Builder(this.options, this.ids); }
  done() { this.flush(); return this.blocks; }
}

function linkOf(href, options) {
  if (!href) return null;
  let url = href.trim();
  const file = options.media.byUrl(url);
  if (file) return file.url;
  try {
    const parsed = new URL(url);
    if (options.origin && parsed.host.replace(/^www\./, '') === options.origin) url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch { }
  return url.length <= 2048 && !/[\s\\]/.test(url) && /^(?:https?:\/\/[^/]|mailto:|tel:|\/(?!\/)|#)/i.test(url) ? url : null;
}

/** The library file of an <img>, or its address when the library does not have it. */
function imageOf(node, options) {
  const id = classes(node).map(name => /^wp-image-(\d+)$/.exec(name)?.[1]).find(Boolean) ?? attribute(node, 'data-id');
  const source = attribute(node, 'src') ?? '';
  const file = (id && options.media.byId(id)) || options.media.byUrl(source);
  const alt = cut(attribute(node, 'alt') ?? '', 500);
  if (file) return { file, src: file.url, alt: alt || file.alt || '' };
  const url = source.startsWith('//') ? `https:${source}` : source.replace(/^http:\/\//i, 'https://');
  if (/^https:\/\/[^/]/i.test(url) && !/\s/.test(url) && url.length <= 2048) { options.note(`the image ${url} stays on its server`); return { file: null, src: url, alt }; }
  options.note(`an image without a usable address (${cut(source, 80) || 'empty'})`);
  return null;
}

const imageNode = image => ({ type: 'image', attrs: { src: image.src, ...(image.alt ? { alt: image.alt } : {}), ...(image.file ? { mediaId: image.file.id } : {}) } });

function addImage(builder, node, { link, caption, align } = {}) {
  const image = imageOf(node, builder.options);
  if (!image) return;
  if (!image.file || builder.options.compact) {
    builder.text(imageNode(image));
    if (caption) builder.text({ type: 'paragraph', content: [{ type: 'text', text: caption }] });
    return;
  }
  const target = link && linkOf(link, builder.options);
  builder.block('core/image', { image: image.file.id, caption: caption ? cut(caption, 300) : undefined,
    link: target && target !== image.file.url && /^(?:https?:\/\/|\/)/.test(target) ? target : undefined, align: align === 'wide' || align === 'full' ? align : undefined });
}

const alignOf = node => {
  const style = /text-align:\s*(left|center|right|justify)/.exec(attribute(node, 'style') ?? '')?.[1];
  const value = style ?? classes(node).map(name => /^(?:has-text-align-|align)(left|center|right|justify)$/.exec(name)?.[1]).find(Boolean) ?? attribute(node, 'align');
  return ['center', 'right', 'justify'].includes(value) ? { attrs: { textAlign: value } } : {};
};

/** Turns inline nodes into text with marks. `image` gets each image inside the text. */
function inline(nodes, options, image) {
  const out = [];
  const visit = (list, marks) => {
    for (const node of list) {
      if (isText(node)) {
        const text = node.value.replace(/[ \t\r\n\f]+/g, ' ');
        const last = out.at(-1);
        if (text && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text = `${last.text}${text}`.replace(/  +/g, ' ');
        else if (text) out.push({ type: 'text', text, ...(marks.length ? { marks } : {}) });
      } else if (node.tagName === 'br') out.push({ type: 'hardBreak' });
      else if (node.tagName === 'img') image?.(node);
      else if (RAW.has(node.tagName)) continue;
      else if (node.tagName === 'a') {
        const href = linkOf(attribute(node, 'href'), options);
        visit(node.childNodes, href && !marks.some(mark => mark.type === 'link') ? [...marks, { type: 'link', attrs: { href, ...(attribute(node, 'target') === '_blank' ? { target: '_blank' } : {}) } }] : marks);
      } else if (node.childNodes) {
        const mark = MARKS[node.tagName];
        visit(node.childNodes, mark && !marks.some(entry => entry.type === mark) ? [...marks, { type: mark }] : marks);
      }
    }
  };
  visit(nodes, []);
  return out;
}

function trimmed(nodes) {
  const list = nodes.map(node => ({ ...node }));
  while (list.length && (list[0].type === 'hardBreak' || !list[0].text.trimStart())) list.shift();
  while (list.length && (list.at(-1).type === 'hardBreak' || !list.at(-1).text.trimEnd())) list.pop();
  if (list.length) { list[0].text = list[0].text.trimStart(); list.at(-1).text = list.at(-1).text.trimEnd(); }
  return list;
}

const standsAlone = node => node.tagName === 'img' || RAW.has(node.tagName);

/** A paragraph or heading. An image or player inside it becomes a block between two parts of the text. */
function textBlock(builder, nodes, make) {
  let group = [];
  const flush = () => { const content = trimmed(inline(group, builder.options)); group = []; if (content.length) builder.text(make(content)); };
  for (const node of nodes) {
    if (isText(node) || (!standsAlone(node) && !find(node, standsAlone).length)) { group.push(node); continue; }
    flush();
    if (node.tagName === 'img') addImage(builder, node);
    else if (standsAlone(node)) flow([node], builder);
    else if (node.tagName === 'a') {
      for (const image of find(node, child => child.tagName === 'img')) addImage(builder, image, { link: attribute(node, 'href') });
      group = [node];
      flush();
    } else textBlock(builder, node.childNodes, make);
  }
  flush();
}

/** Text nodes for a place that takes no blocks, such as a list item or a table cell. */
function nested(nodes, options) {
  const out = [];
  let group = [];
  const flush = () => { const content = trimmed(inline(group, options, node => { const image = imageOf(node, options); if (image) out.push(imageNode(image)); })); group = []; if (content.length) out.push({ type: 'paragraph', content }); };
  for (const node of nodes) {
    if (isText(node) || INLINE.has(node.tagName)) { group.push(node); continue; }
    if (!node.tagName) continue;
    flush();
    if (node.tagName === 'p' || node.tagName === 'figcaption' || node.tagName === 'summary') { group = [...node.childNodes]; flush(); }
    else if (/^h[1-6]$/.test(node.tagName)) { const content = trimmed(inline(node.childNodes, options)); if (content.length) out.push({ type: 'heading', attrs: { level: Number(node.tagName[1]) }, content }); }
    else if (node.tagName === 'ul' || node.tagName === 'ol') out.push(...list(node, options));
    else if (node.tagName === 'blockquote') { const content = nested(node.childNodes, options); if (content.length) out.push({ type: 'blockquote', content }); }
    else if (node.tagName === 'pre') { const text = plain(node); if (text.trim()) out.push({ type: 'codeBlock', content: [{ type: 'text', text }] }); }
    else if (node.tagName === 'hr') out.push({ type: 'horizontalRule' });
    else if (node.tagName === 'table') out.push(...table(node, options));
    else out.push(...nested(node.childNodes ?? [], options));
  }
  flush();
  return out;
}

function list(node, options) {
  const items = [];
  for (const child of node.childNodes) {
    if (child.tagName === 'li') { const content = nested(child.childNodes, options); if (content.length) items.push({ type: 'listItem', content: content[0].type === 'paragraph' ? content : [{ type: 'paragraph' }, ...content] }); }
    else if ((child.tagName === 'ul' || child.tagName === 'ol') && items.length) items.at(-1).content.push(...list(child, options));
  }
  if (!items.length) return [];
  const start = Number(attribute(node, 'start'));
  return [{ type: node.tagName === 'ol' ? 'orderedList' : 'bulletList', ...(node.tagName === 'ol' && Number.isInteger(start) && start > 1 ? { attrs: { start } } : {}), content: items }];
}

function table(node, options) {
  const rows = find(node, child => child.tagName === 'tr').map(row => {
    const cells = row.childNodes.filter(child => child.tagName === 'td' || child.tagName === 'th').map(cell => {
      const attrs = Object.fromEntries(['colspan', 'rowspan'].map(name => [name, Number(attribute(cell, name))]).filter(([, value]) => Number.isInteger(value) && value > 1 && value <= 100));
      const content = nested(cell.childNodes, options);
      return { type: cell.tagName === 'th' ? 'tableHeader' : 'tableCell', ...(Object.keys(attrs).length ? { attrs } : {}), content: content.length ? content : [{ type: 'paragraph' }] };
    });
    return cells.length ? { type: 'tableRow', content: cells } : null;
  }).filter(Boolean);
  return rows.length ? [{ type: 'table', content: rows }] : [];
}

function player(node, builder, caption) {
  const source = attribute(node, 'src') ?? find(node, child => child.tagName === 'source').map(child => attribute(child, 'src')).find(Boolean) ?? '';
  const words = caption ? cut(caption, 300) : undefined;
  if (node.tagName === 'iframe') {
    const url = embedUrl(source);
    if (url && !builder.options.compact) return void builder.block('core/embed', { url, caption: words });
  } else {
    const file = builder.options.media.byUrl(source);
    const kind = node.tagName;
    if (file?.contentType?.startsWith(`${kind}/`)) return void builder.block(`core/${kind}`, { [kind]: file.id, caption: words });
    if (kind === 'video' && /^https:\/\/\S+$/.test(source) && source.length <= 2048) return void builder.block('core/video', { url: source, caption: words });
  }
  raw(node, builder);
}

const raw = (node, builder) => rawHtml(serializeOuter(node), builder);

function rawHtml(html, builder) {
  if (!html.trim()) return;
  if (html.length > 100_000) { builder.options.note('HTML of more than 100,000 characters is left out'); return; }
  builder.block('core/html', { html: html.trim() });
}

function gallery(node, builder, columns, caption) {
  const images = find(node, child => child.tagName === 'img').map(image => imageOf(image, builder.options)).filter(Boolean);
  const files = images.filter(image => image.file).map(image => image.file.id);
  for (const image of images) if (!image.file || builder.options.compact) builder.text(imageNode(image));
  if (files.length && !builder.options.compact) builder.block('core/gallery', { images: files.slice(0, 200), columns: Math.min(6, Math.max(1, columns)) });
  if (caption) builder.text({ type: 'paragraph', content: [{ type: 'text', text: caption }] });
}

function flow(nodes, builder) {
  let group = [];
  const paragraph = (list, node) => textBlock(builder, list, content => ({ type: 'paragraph', ...(node ? alignOf(node) : {}), content }));
  const flush = () => { if (group.length) paragraph(group); group = []; };
  for (const node of nodes) {
    if (isText(node) || INLINE.has(node.tagName)) { group.push(node); continue; }
    if (!node.tagName) continue;
    flush();
    const tag = node.tagName;
    if (tag === 'p') paragraph(node.childNodes, node);
    else if (/^h[1-6]$/.test(tag)) textBlock(builder, node.childNodes, content => ({ type: 'heading', attrs: { level: Number(tag[1]), ...(alignOf(node).attrs ?? {}) }, content }));
    else if (['ul', 'ol', 'blockquote', 'table'].includes(tag)) {
      if (find(node, child => RAW.has(child.tagName)).length) raw(node, builder);
      else builder.text(...nested([node], builder.options));
    } else if (tag === 'pre') {
      const code = plain(node).replace(/^\n/, '');
      const language = [node, ...node.childNodes].flatMap(classes).map(name => /^(?:language-|lang-)([a-z0-9+#-]{1,40})$/.exec(name)?.[1]).find(Boolean);
      if (!code.trim()) continue;
      if (code.length <= 20_000 && !builder.options.compact) builder.block('core/code', { code: code.trimEnd(), language });
      else builder.text({ type: 'codeBlock', content: [{ type: 'text', text: code.slice(0, 100_000) }] });
    } else if (tag === 'hr') { if (builder.options.compact) builder.text({ type: 'horizontalRule' }); else builder.block('core/divider', {}); }
    else if (tag === 'figure') figure(node, builder);
    else if (tag === 'details') {
      const summary = node.childNodes.find(child => child.tagName === 'summary');
      const inside = builder.child();
      flow(node.childNodes.filter(child => child !== summary), inside);
      accordion(builder, summary ? plain(summary) : '', inside.done());
    } else if (tag === 'iframe' || tag === 'video' || tag === 'audio') player(node, builder);
    else if (RAW.has(tag)) raw(node, builder);
    else if (tag === 'dt') textBlock(builder, node.childNodes, content => ({ type: 'paragraph', content: content.map(part => part.type === 'text' && !part.marks?.some(mark => mark.type === 'bold') ? { ...part, marks: [...(part.marks ?? []), { type: 'bold' }] } : part) }));
    else flow(node.childNodes ?? [], builder);
  }
  flush();
}

function accordion(builder, label, children) {
  builder.block('core/accordion', {}, { children: [{ _id: `w${++builder.ids.last}`, type: 'core/accordion-item', data: { label: cut(label, 200) || 'Details' }, children }] });
}

function figure(node, builder) {
  const captionNode = node.childNodes.find(child => child.tagName === 'figcaption') ?? find(node, child => child.tagName === 'figcaption').at(-1);
  const caption = captionNode ? plain(captionNode).trim() : '';
  const names = classes(node);
  if (names.some(name => name.includes('gallery'))) return gallery(node, builder, Number(names.map(name => /^columns-(\d)$/.exec(name)?.[1]).find(Boolean)) || 3, node.childNodes.includes(captionNode) ? caption : '');
  const [media] = find(node, child => child.tagName === 'img' || child.tagName === 'iframe' || child.tagName === 'video' || child.tagName === 'audio');
  if (!media || find(node, child => child.tagName === 'table').length) {
    flow(node.childNodes.filter(child => child !== captionNode), builder);
    if (caption) builder.text({ type: 'paragraph', content: [{ type: 'text', text: caption }] });
    return;
  }
  if (media.tagName !== 'img') return player(media, builder, caption);
  const link = find(node, child => child.tagName === 'a' && find(child, inner => inner === media).length)[0];
  addImage(builder, media, { caption, link: link && attribute(link, 'href'), align: names.includes('alignfull') ? 'full' : names.includes('alignwide') ? 'wide' : undefined });
}

const fragment = html => parseFragment(html).childNodes;

function convert(parts, builder, depth) {
  for (const part of parts) {
    if (typeof part === 'string') { if (part.trim()) flow(fragment(autop(shortcodes(part, builder.options.note))), builder); continue; }
    convertBlock(part, builder, depth);
  }
}

const SUMMARY = /<summary\b[\s\S]*?<\/summary>/g;
/** The blocks inside a block, and text or media that stands next to them. The rest of its HTML is only the box around them. */
const contentOf = block => block.content.map(part => typeof part === 'string' ? part.replace(SUMMARY, '') : part)
  .filter(part => typeof part !== 'string' || /<(?:img|iframe|video|audio|hr|table)\b/.test(part) || part.replace(/<[^>]+>/g, '').trim());
const withoutMedia = block => ({ ...block, content: block.content.map(part => typeof part === 'string' ? part.replace(/<(video)\b[\s\S]*?<\/\1>|<img\b[^>]*>/g, '') : part) });
const children = (block, builder, depth) => { const inside = builder.child(); convert(contentOf(block), inside, depth + 1); return inside.done(); };
const width = value => { const share = /^([\d.]+)%$/.exec(String(value ?? '')); return share ? Math.min(12, Math.max(1, Math.round(Number(share[1]) * 12 / 100))) : undefined; };

function convertBlock(block, builder, depth) {
  const { attrs } = block;
  const name = block.name.startsWith('core-embed/') ? 'embed' : block.name;
  const { options } = builder;
  const file = attrs.id !== undefined ? options.media.byId(String(attrs.id)) : undefined;
  const inner = innerBlocks(block);
  const flat = depth >= MAX_DEPTH || options.compact;
  switch (name) {
    case 'more': case 'nextpage': return;
    case 'html': return rawHtml(htmlOf(block), builder);
    case 'shortcode': case 'freeform': return convert([htmlOf(block)], builder, depth);
    case 'spacer': {
      const height = parseInt(attrs.height ?? '100', 10);
      if (!flat) builder.block('core/spacer', { size: height <= 24 ? 'small' : height <= 60 ? 'medium' : height <= 120 ? 'large' : 'huge' });
      return;
    }
    case 'embed': {
      const url = embedUrl(attrs.url ?? '');
      const caption = /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(htmlOf(block))?.[1].replace(/<[^>]+>/g, '');
      if (url && !flat) builder.block('core/embed', { url, caption: caption ? cut(caption, 300) : undefined });
      else if (attrs.url) flow(fragment(`<p><a href="${attrs.url.replace(/"/g, '&quot;')}">${attrs.url.replace(/</g, '&lt;')}</a></p>`), builder);
      return;
    }
    case 'file': {
      if (!file) return void flow(fragment(htmlOf(block).replace(/<object\b[\s\S]*?<\/object>/g, '')), builder);
      const [link] = find({ childNodes: fragment(htmlOf(block)) }, node => node.tagName === 'a');
      return void builder.block('core/file', { file: file.id, label: link ? cut(plain(link), 200) : undefined });
    }
    case 'buttons': case 'button': {
      const buttons = (name === 'button' ? [block] : inner.filter(entry => entry.name === 'button')).flatMap(entry => {
        const [link] = find({ childNodes: fragment(htmlOf(entry)) }, node => node.tagName === 'a');
        const url = link && linkOf(attribute(link, 'href'), options);
        const label = link ? cut(plain(link), 80) : '';
        if (!url || !label) { if (label) options.note(`the button "${label}" has no address`); return []; }
        return [{ label, url, style: /is-style-outline/.test(`${entry.attrs.className ?? ''} ${htmlOf(entry)}`) ? 'outline' : undefined }];
      });
      if (buttons.length > 1 && !flat) {
        const row = builder.child();
        for (const button of buttons) row.block('core/button', button);
        builder.block('core/group', { direction: 'row' }, { children: row.done() });
      } else for (const button of buttons) builder.block('core/button', button);
      return;
    }
    case 'columns': {
      const columns = inner.filter(entry => entry.name === 'column');
      if (flat || columns.length < 2 || columns.length > 6) return void convert(columns.flatMap(contentOf), builder, depth);
      return void builder.block('core/columns', { align: ['wide', 'full'].includes(attrs.align) ? attrs.align : undefined }, {
        children: columns.map(column => ({ _id: `w${++builder.ids.last}`, type: 'core/column', data: width(column.attrs.width) ? { span: width(column.attrs.width) } : {}, children: children(column, builder, depth + 1) })),
      });
    }
    case 'media-text': {
      const media = options.media.byId(String(attrs.mediaId ?? '')) ?? options.media.byUrl(/<(?:img|video)[^>]*\ssrc="([^"]+)"/.exec(htmlOf(block))?.[1] ?? '');
      if (!media || flat) return void convert(contentOf(block), builder, depth);
      const share = width(`${attrs.mediaWidth ?? 50}%`);
      const picture = builder.child();
      if (media.contentType?.startsWith('video/')) picture.block('core/video', { video: media.id }); else picture.block('core/image', { image: media.id });
      const sides = [
        { _id: `w${++builder.ids.last}`, type: 'core/column', data: { span: share, verticalAlign: 'center' }, children: picture.done() },
        { _id: `w${++builder.ids.last}`, type: 'core/column', data: { span: 12 - share || 1, verticalAlign: 'center' }, children: children(withoutMedia(block), builder, depth + 1) },
      ];
      return void builder.block('core/columns', { align: ['wide', 'full'].includes(attrs.align) ? attrs.align : undefined }, { children: attrs.mediaPosition === 'right' ? sides.reverse() : sides });
    }
    case 'cover': {
      const image = file ?? options.media.byUrl(attrs.url ?? '');
      if (!image?.contentType?.startsWith('image/') || flat) return void convert(contentOf(block), builder, depth);
      return void builder.block('core/group', { align: ['wide', 'full'].includes(attrs.align) ? attrs.align : undefined, height: 'medium', valign: 'center' },
        { style: { image: image.id, overlay: '#000000', overlayOpacity: Math.min(100, Math.max(0, Number(attrs.dimRatio ?? 50))), text: '#ffffff' }, children: children(withoutMedia(block), builder, depth) });
    }
    case 'group': case 'row': case 'stack': {
      const row = attrs.layout?.type === 'flex' && attrs.layout.orientation !== 'vertical';
      if (flat || (!row && !['wide', 'full'].includes(attrs.align))) return void convert(contentOf(block), builder, depth);
      return void builder.block('core/group', { align: ['wide', 'full'].includes(attrs.align) ? attrs.align : undefined, direction: row ? 'row' : undefined }, { children: children(block, builder, depth) });
    }
    case 'details': {
      const summary = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(htmlOf(block))?.[1] ?? '';
      const content = children(block, builder, depth + 1);
      if (flat) { flow(fragment(`<h3>${summary}</h3>`), builder); return void convert(contentOf(block), builder, depth); }
      return void accordion(builder, plain({ childNodes: fragment(summary) }), content);
    }
    case 'block': {
      const pattern = options.patterns.get(String(attrs.ref ?? ''));
      if (pattern === undefined || depth >= MAX_DEPTH) return void options.note(`the reusable block ${attrs.ref ?? ''} is not in the export`);
      return void convert(parseBlocks(pattern), builder, depth + 1);
    }
    case 'paragraph': case 'heading': case 'list': case 'quote': case 'pullquote': case 'verse': case 'preformatted': case 'code': case 'table': case 'separator': case 'image': case 'gallery': case 'video': case 'audio':
      return void flow(fragment(htmlOf(block)), builder);
    default: {
      if (inner.length) return void convert(contentOf(block), builder, depth);
      const html = htmlOf(block);
      if (html.trim()) return void flow(fragment(html), builder);
      options.note(`the block "${name}" has no content of its own`);
    }
  }
}

const count = blocks => blocks.reduce((total, block) => total + 1 + (block.children ? count(block.children) : 0), 0);
const NO_MEDIA = { byId: () => undefined, byUrl: () => undefined };

/** Turns the content of a WordPress post into blocks. `note` gets each part that did not fit. */
export function contentBlocks(html, { media = NO_MEDIA, origin = null, patterns = new Map(), note = () => {} } = {}) {
  if (!html.trim()) return [];
  const parts = parseBlocks(html);
  const run = (compact, report) => {
    const builder = new Builder({ media, origin, patterns, note: report, compact }, { last: 0 });
    convert(parts, builder, 0);
    return builder.done();
  };
  const notes = new Set();
  let blocks = run(false, text => notes.add(text));
  if (count(blocks) > MAX_BLOCKS) { blocks = run(true, () => {}); notes.add(`it has more than ${MAX_BLOCKS} blocks, so its images and code are inside the text`); }
  if (count(blocks) > MAX_BLOCKS) { blocks = [{ _id: 'html', type: 'core/html', data: { html: html.replace(BLOCK_COMMENT, '').trim().slice(0, 100_000) } }]; notes.add('it is one Custom HTML block'); }
  for (const text of notes) note(text);
  return blocks;
}
