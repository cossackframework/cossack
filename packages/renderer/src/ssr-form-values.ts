import { opensRawText, readHtmlToken, type HtmlAttribute, type HtmlToken } from './template-analysis';

type StartTag = Extract<HtmlToken, { type: 'start-tag' }>;
interface Edit { start: number; end: number; text: string }
interface OpenOption { tag: StartTag; text: string }
interface OpenSelect { value: string; selected: boolean; option?: OpenOption }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (text: string): string => text.includes('&')
  ? text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (match, hex, decimal, name) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  })
  : text;
const escapeText = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const attribute = (tag: StartTag, name: string): HtmlAttribute | undefined => tag.attributes.find(attr => attr.name.toLowerCase() === name);
const attributeEnd = (attr: HtmlAttribute): number => attr.valueStart < 0 ? attr.nameEnd : attr.valueEnd + (attr.quote ? 1 : 0);
const FOREIGN = new Set(['svg', 'math']);
const HTML_IN_FOREIGN = new Set(['foreignobject', 'desc', 'title', 'annotation-xml']);

/** Turns the `.value` that the scanner leaves on form elements into markup that works before hydration. */
export const serializeFormValues = (source: string): string => {
  const last = source.lastIndexOf(' .value=');
  if (last < 0) return source;
  const edits: Edit[] = [];
  const remove = (attr: HtmlAttribute) => edits.push({ start: attr.nameStart, end: attributeEnd(attr), text: '' });
  const read = (attr: HtmlAttribute) => attr.valueStart < 0 ? '' : decode(source.slice(attr.valueStart, attr.valueEnd));
  const namespaces: string[] = [];
  let select: OpenSelect | undefined;

  const closeOption = () => {
    const option = select?.option;
    if (!select || !option) return;
    select.option = undefined;
    const own = option.tag.attributes.find(attr => attr.name === '.value') ?? attribute(option.tag, 'value');
    const value = own ? read(own) : decode(option.text).replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
    const matches = !select.selected && value === select.value;
    select.selected ||= matches;
    const selected = attribute(option.tag, 'selected');
    if (selected) remove(selected);
    if (matches) edits.push({ start: option.tag.end - 1, end: option.tag.end - 1, text: ' selected' });
  };

  let rawTextTag = '';
  for (let start = 0; start < source.length && (start <= last || select);) {
    const token = readHtmlToken(source, start, rawTextTag);
    rawTextTag = opensRawText(token);
    start = token.end;
    if (token.type === 'text' || token.type === 'raw-text') {
      if (select?.option && !(token.type === 'raw-text' && token.tag === 'script')) select.option.text += source.slice(token.start, token.end);
      continue;
    }
    if (token.type === 'end-tag') {
      if (token.name === 'select') { closeOption(); select = undefined; }
      else if (token.name === 'option' || token.name === 'optgroup') closeOption();
      const open = namespaces.lastIndexOf(token.name);
      if (open >= 0) namespaces.length = open;
      continue;
    }
    if (token.type !== 'start-tag') continue;
    const { name } = token;
    const namespace = namespaces[namespaces.length - 1];
    const native = !namespace || !FOREIGN.has(namespace);
    if (!token.selfClosing && (FOREIGN.has(name) || (!native && HTML_IN_FOREIGN.has(name)))) namespaces.push(name);
    if (native && (name === 'option' || name === 'optgroup')) {
      closeOption();
      if (select && name === 'option' && token.closed) select.option = { tag: token, text: '' };
    } else if (native && name === 'select') {
      closeOption();
      select = undefined;
    }
    const prop = token.attributes.find(attr => attr.name === '.value');
    if (!prop) continue;
    if (native && name === 'textarea' && token.closed) {
      remove(prop);
      const text = escapeText(read(prop));
      const content = readHtmlToken(source, start, rawTextTag);
      // The parser drops the first newline in `<textarea>`.
      edits.push({ start, end: content.type === 'raw-text' ? content.end : start, text: (text.startsWith('\n') ? '\n' : '') + text });
    } else if (native && name === 'select') {
      remove(prop);
      select = { value: read(prop), selected: false };
    } else {
      const defaultValue = attribute(token, 'value');
      if (defaultValue) remove(defaultValue);
      edits.push({ start: prop.nameStart, end: prop.nameEnd, text: 'value' });
    }
  }
  closeOption();

  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let output = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start > cursor) output += source.slice(cursor, edit.start);
    output += edit.text;
    cursor = Math.max(cursor, edit.end);
  }
  return output + source.slice(cursor);
};
