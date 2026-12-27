export const RAW_TEXT_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'textarea', 'title']);

export type BindingInfo =
  | { kind: 'node' }
  | AttributeBinding
  | { kind: 'raw-text'; tag: string; first: boolean }
  | { kind: 'comment' }
  | { kind: 'element' }
  | { kind: 'tag'; closing: boolean };

export interface AttributeBinding {
  kind: 'attribute';
  name: string;
  start: boolean;
  whole: boolean;
  quote: '"' | "'" | '';
  prefixStart: number;
  directValue: boolean;
  tagString: number;
  tagOffset: number;
  tagEndString: number;
  tagEndOffset: number;
}

export interface AttributeGroup {
  readonly indices: readonly number[];
  readonly prefix: string;
  readonly suffixLength: number;
}

export interface TemplateAnalysis {
  readonly strings: readonly string[];
  readonly bindings: readonly Readonly<BindingInfo>[];
  readonly attributeGroups: readonly (AttributeGroup | undefined)[];
}

export const templateAnalysisStats = { runs: 0 };

const analyses = new WeakMap<TemplateStringsArray, Map<string, TemplateAnalysis>>();

export const getTemplateAnalysis = (input: TemplateStringsArray, scopeId?: string): TemplateAnalysis => {
  let byScope = analyses.get(input);
  if (!byScope) {
    byScope = new Map();
    analyses.set(input, byScope);
  }
  const key = scopeId ?? '';
  let analysis = byScope.get(key);
  if (!analysis) {
    analysis = analyzeTemplate(input, scopeId);
    byScope.set(key, analysis);
  }
  return analysis;
};

export const enum State {
  Data,
  TagName,
  BeforeAttrName,
  AttrName,
  AfterAttrName,
  BeforeAttrValue,
  AttrValueQuoted,
  AttrValueUnquoted,
  EndTag,
  Comment,
  BogusComment,
  RawText,
}

export const isSpace = (ch: string | undefined) => ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '\f';
const isAsciiAlpha = (ch: string | undefined) => !!ch && ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'));

export interface Tokenizer {
  state: State;
  tagName: string;
  rawTextTag: string;
  quote: '"' | "'";
  /** `<!-->` and `<!--->` also close a comment. */
  commentTail: string;
}

export const createTokenizer = (): Tokenizer => ({ state: State.Data, tagName: '', rawTextTag: '', quote: '"', commentTail: '' });

const endStartTag = (t: Tokenizer): void => {
  if (RAW_TEXT_TAGS.has(t.tagName)) {
    t.state = State.RawText;
    t.rawTextTag = t.tagName;
  } else {
    t.state = State.Data;
  }
};

const runEnd = (str: string, j: number, stop: string): number => {
  const end = str.indexOf(stop, j);
  return end < 0 ? str.length : end;
};

const nameEnd = (str: string, j: number, stopAtEquals: boolean): number => {
  for (; j < str.length; j++) {
    const code = str.charCodeAt(j);
    if (code === 32 || code === 9 || code === 10 || code === 12 || code === 13 || code === 47 || code === 62 ||
      (code === 61 && stopAtEquals)) break;
  }
  return j;
};

export const step = (t: Tokenizer, str: string, j: number): number => {
  const ch = str[j];
  switch (t.state) {
    case State.Data: {
      if (ch !== '<') return runEnd(str, j, '<');
      const next = str[j + 1];
      if (isAsciiAlpha(next)) {
        t.state = State.TagName;
        t.tagName = '';
      } else if (next === '/' && isAsciiAlpha(str[j + 2])) {
        t.state = State.EndTag;
      } else if (next === '!' && str[j + 2] === '-' && str[j + 3] === '-') {
        t.state = State.Comment;
        t.commentTail = '--';
        return j + 4;
      } else if (next === '!' || next === '?' || (next === '/' && str[j + 2] !== undefined)) {
        // The parser reads `<!doctype>`, `<?x>` and `</ >` as comments up to `>`.
        t.state = State.BogusComment;
      }
      return j + 1;
    }
    case State.TagName: {
      const end = nameEnd(str, j, false);
      if (end === j) {
        t.state = State.BeforeAttrName;
        return j;
      }
      t.tagName += str.slice(j, end).toLowerCase();
      return end;
    }
    case State.BeforeAttrName:
    case State.AfterAttrName:
      if (ch === '>') endStartTag(t);
      else if (ch === '/') t.state = State.BeforeAttrName;
      else if (ch === '=' && t.state === State.AfterAttrName) t.state = State.BeforeAttrValue;
      else if (!isSpace(ch)) t.state = State.AttrName;
      return j + 1;
    case State.AttrName:
      if (isSpace(ch)) {
        t.state = State.AfterAttrName;
      } else if (ch === '/' || ch === '>') {
        t.state = State.BeforeAttrName;
        return j;
      } else if (ch === '=') {
        t.state = State.BeforeAttrValue;
      } else {
        return nameEnd(str, j, true);
      }
      return j + 1;
    case State.BeforeAttrValue:
      if (ch === '"' || ch === "'") {
        t.quote = ch;
        t.state = State.AttrValueQuoted;
      } else if (ch === '>') {
        endStartTag(t);
      } else if (!isSpace(ch)) {
        t.state = State.AttrValueUnquoted;
      }
      return j + 1;
    case State.AttrValueQuoted:
      if (ch !== t.quote) return runEnd(str, j, t.quote);
      t.state = State.BeforeAttrName;
      return j + 1;
    case State.AttrValueUnquoted:
      if (isSpace(ch) || ch === '>' || (ch === '/' && j === 0 && str[1] === '>')) {
        t.state = State.BeforeAttrName;
        return j;
      }
      // An unquoted value can contain `/`.
      return ch === '/' ? j + 1 : nameEnd(str, j, false);
    case State.EndTag:
    case State.BogusComment:
      if (ch !== '>') return runEnd(str, j, '>');
      t.state = State.Data;
      return j + 1;
    case State.Comment: {
      if (ch === '>' && t.commentTail === '--') {
        t.state = State.Data;
        return j + 1;
      }
      const end = Math.max(runEnd(str, j, '>'), j + 1);
      t.commentTail = (t.commentTail + str.slice(Math.max(j, end - 2), end)).slice(-2);
      return end;
    }
    case State.RawText: {
      if (ch !== '<') return runEnd(str, j, '<');
      const tag = t.rawTextTag;
      if (str[j + 1] === '/' && str.slice(j + 2, j + 2 + tag.length).toLowerCase() === tag) {
        const after = str[j + 2 + tag.length];
        if (after === undefined || isSpace(after) || after === '/' || after === '>') t.state = State.EndTag;
      }
      return j + 1;
    }
  }
};

interface OpenAttribute {
  name: string;
  stringIndex: number;
  nameStart: number;
  spaceStart: number;
  indices: number[];
  prefix: string;
}

export const analyzeTemplate = (input: readonly string[], scopeId?: string): TemplateAnalysis => {
  templateAnalysisStats.runs++;
  const scopeAttr = scopeId ? ` data-cossack-scope="${scopeId}"` : '';
  const strings: string[] = [];
  const bindings: BindingInfo[] = [];
  const attributeGroups = Array.from<AttributeGroup | undefined>({ length: Math.max(input.length - 1, 0) });

  const t = createTokenizer();
  let rawTextEmpty = true;
  let valueEmpty = true;
  let attr: OpenAttribute | null = null;
  let spaceStart = -1;
  let tagBindings: AttributeBinding[] = [];
  let tagHasStaticValue = false;
  let tagString = 0;
  let tagOffset = 0;

  for (let i = 0; i < input.length; i++) {
    const str = input[i];
    let out = '';

    const closeAttribute = (endInThisString: number) => {
      if (attr && attr.indices.length === 0 && attr.name.toLowerCase() === 'value') tagHasStaticValue = true;
      if (attr && attr.indices.length > 0 && attr.stringIndex === attr.indices[0]) {
        const last = attr.indices[attr.indices.length - 1];
        const suffixLength = i === last + 1 ? endInThisString : 0;
        attributeGroups[attr.indices[0]] = Object.freeze({
          indices: Object.freeze(attr.indices),
          prefix: attr.prefix,
          suffixLength,
        });
        const first = bindings[attr.indices[0]] as AttributeBinding;
        if (attr.indices.length > 1 || suffixLength !== (first.quote ? 1 : 0)) first.whole = false;
      }
      attr = null;
    };
    const tagEnded = () => {
      closeAttribute(0);
      const directValue = t.tagName !== 'textarea' && t.tagName !== 'select' && !tagHasStaticValue;
      for (const binding of tagBindings) {
        binding.directValue = directValue;
        binding.tagEndString = i;
        binding.tagEndOffset = out.length;
      }
      tagBindings = [];
      if (t.state === State.RawText) rawTextEmpty = true;
    };

    for (let j = 0; j < str.length;) {
      const ch = str[j];
      const from = t.state;
      const next = step(t, str, j);
      const to = t.state;
      switch (from) {
        case State.Data:
          if (to === State.TagName) {
            tagBindings = [];
            tagHasStaticValue = false;
            tagString = i;
            tagOffset = out.length;
          }
          break;
        case State.TagName:
          if (to !== State.TagName) {
            out += scopeAttr;
            spaceStart = -1;
          }
          break;
        case State.BeforeAttrName:
        case State.AfterAttrName:
          if (to === State.AttrName) {
            closeAttribute(j);
            const start = out.length;
            attr = { name: ch, stringIndex: i, nameStart: start, spaceStart: spaceStart < 0 ? start : spaceStart, indices: [], prefix: '' };
            spaceStart = -1;
          } else if (isSpace(ch)) {
            if (spaceStart < 0) spaceStart = out.length;
          } else if (ch === '/') {
            spaceStart = -1;
          } else if (to !== State.BeforeAttrValue) {
            tagEnded();
          }
          break;
        case State.AttrName:
          if (to === State.AttrName) {
            if (attr) attr.name += str.slice(j, next);
          } else if (to === State.AfterAttrName) {
            spaceStart = out.length;
          } else if (to === State.BeforeAttrName) {
            closeAttribute(j);
            spaceStart = -1;
          }
          break;
        case State.BeforeAttrValue:
          if (to === State.AttrValueQuoted) {
            valueEmpty = true;
          } else if (to === State.Data || to === State.RawText) {
            closeAttribute(j);
            tagEnded();
          }
          break;
        case State.AttrValueQuoted:
          if (to === State.BeforeAttrName) {
            closeAttribute(j + 1);
            spaceStart = -1;
          } else {
            valueEmpty = false;
          }
          break;
        case State.AttrValueUnquoted:
          if (to === State.BeforeAttrName) {
            closeAttribute(j);
            spaceStart = -1;
          }
          break;
        case State.RawText:
          if (to === State.RawText) rawTextEmpty = false;
          break;
      }
      out += str.slice(j, next);
      j = next;
    }

    if (i < input.length - 1) {
      switch (t.state) {
        case State.Data:
          if (str.endsWith('</')) {
            bindings.push({ kind: 'tag', closing: true });
            t.state = State.EndTag;
          } else if (str.endsWith('<')) {
            bindings.push({ kind: 'tag', closing: false });
            t.state = State.BeforeAttrName;
            t.tagName = '';
            tagBindings = [];
            tagHasStaticValue = false;
            tagString = i;
            tagOffset = out.length - 1;
            spaceStart = -1;
          } else {
            bindings.push({ kind: 'node' });
          }
          break;
        case State.Comment:
        case State.BogusComment:
          bindings.push({ kind: 'comment' });
          break;
        case State.RawText:
          bindings.push({ kind: 'raw-text', tag: t.rawTextTag, first: rawTextEmpty });
          rawTextEmpty = false;
          break;
        case State.BeforeAttrValue:
        case State.AttrValueQuoted:
        case State.AttrValueUnquoted: {
          if (!attr) {
            bindings.push({ kind: 'element' });
            break;
          }
          const open: OpenAttribute = attr;
          const quoted = t.state === State.AttrValueQuoted;
          const start = (t.state === State.BeforeAttrValue || (quoted && valueEmpty)) && open.stringIndex === i;
          if (open.indices.length === 0 && open.stringIndex === i) {
            open.prefix = out.slice(open.spaceStart);
          }
          open.indices.push(i);
          const binding: AttributeBinding = {
            kind: 'attribute',
            name: open.name,
            start,
            whole: start,
            quote: quoted ? t.quote : '',
            prefixStart: start ? open.nameStart : -1,
            directValue: false,
            tagString,
            tagOffset,
            tagEndString: -1,
            tagEndOffset: -1,
          };
          bindings.push(binding);
          tagBindings.push(binding);
          if (t.state === State.BeforeAttrValue) t.state = State.AttrValueUnquoted;
          valueEmpty = false;
          break;
        }
        default:
          bindings.push({ kind: 'element' });
          if (t.state === State.AttrName || t.state === State.AfterAttrName) {
            closeAttribute(0);
          }
          break;
      }
    }
    strings.push(out);
  }

  for (const binding of bindings) Object.freeze(binding);
  return Object.freeze({
    strings: Object.freeze(strings),
    bindings: Object.freeze(bindings),
    attributeGroups: Object.freeze(attributeGroups),
  });
};

export interface HtmlAttribute {
  readonly name: string;
  readonly nameStart: number;
  readonly nameEnd: number;
  /** -1 when there is no `=`. */
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly quote: '"' | "'" | '';
}

export type HtmlToken =
  | { readonly type: 'text'; readonly start: number; readonly end: number }
  | { readonly type: 'raw-text'; readonly start: number; readonly end: number; readonly tag: string }
  | {
    readonly type: 'start-tag'; readonly start: number; readonly end: number;
    readonly name: string;
    readonly nameEnd: number;
    readonly attributes: readonly HtmlAttribute[];
    readonly selfClosing: boolean;
    readonly closed: boolean;
  }
  | { readonly type: 'end-tag'; readonly start: number; readonly end: number; readonly name: string; readonly nameEnd: number }
  | { readonly type: 'comment'; readonly start: number; readonly end: number }
  | { readonly type: 'other'; readonly start: number; readonly end: number };

interface MutableAttribute {
  name: string;
  nameStart: number;
  nameEnd: number;
  valueStart: number;
  valueEnd: number;
  quote: '"' | "'" | '';
}

const isNameEnd = (code: number): boolean => code === 32 || code === 62 || code === 47 || (code <= 13 && code >= 9 && code !== 11);
const isSpaceCode = (code: number): boolean => code === 32 || (code <= 13 && code >= 9 && code !== 11);
export const isAlphaCode = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 65 && code <= 90);

const enum Code { Exclamation = 33, Quote = 34, Apostrophe = 39, Dash = 45, Slash = 47, Equals = 61, Greater = 62, Question = 63 }

const readStartTag = (source: string, start: number): HtmlToken => {
  const { length } = source;
  let j = start + 1;
  while (j < length && !isNameEnd(source.charCodeAt(j))) j++;
  const nameEnd = j;
  const attributes: MutableAttribute[] = [];
  let attr: MutableAttribute | undefined;
  let slash = false;
  let closed = false;
  while (j < length) {
    const code = source.charCodeAt(j);
    if (code === Code.Greater) {
      j++;
      closed = true;
      break;
    }
    if (code === Code.Slash || isSpaceCode(code)) {
      slash = code === Code.Slash;
      if (slash) attr = undefined;
      j++;
      continue;
    }
    slash = false;
    if (code !== Code.Equals || !attr) {
      const nameStart = j++;
      while (j < length && source.charCodeAt(j) !== Code.Equals && !isNameEnd(source.charCodeAt(j))) j++;
      attr = { name: source.slice(nameStart, j), nameStart, nameEnd: j, valueStart: -1, valueEnd: -1, quote: '' };
      attributes.push(attr);
      continue;
    }
    j++;
    while (j < length && isSpaceCode(source.charCodeAt(j))) j++;
    if (j < length) {
      const first = source.charCodeAt(j);
      if (first === Code.Quote || first === Code.Apostrophe) {
        attr.quote = first === Code.Quote ? '"' : "'";
        attr.valueStart = j + 1;
        const end = source.indexOf(attr.quote, j + 1);
        attr.valueEnd = end < 0 ? length : end;
        j = end < 0 ? length : end + 1;
      } else {
        attr.valueStart = j;
        while (j < length && source.charCodeAt(j) !== Code.Greater && !isSpaceCode(source.charCodeAt(j))) j++;
        attr.valueEnd = j;
      }
    }
    attr = undefined;
  }
  return { type: 'start-tag', start, end: j, name: source.slice(start + 1, nameEnd).toLowerCase(), nameEnd, attributes, selfClosing: closed && slash, closed };
};

const readEndTag = (source: string, start: number): HtmlToken => {
  const close = source.indexOf('>', start);
  if (close < 0) return { type: 'other', start, end: source.length };
  let nameEnd = start + 2;
  while (!isNameEnd(source.charCodeAt(nameEnd))) nameEnd++;
  return { type: 'end-tag', start, end: close + 1, name: source.slice(start + 2, nameEnd).toLowerCase(), nameEnd };
};

const readComment = (source: string, start: number): HtmlToken => {
  // `<!-->` and `<!--->` also close a comment.
  let close = source.indexOf('>', start + 4);
  while (close >= 0 && (source.charCodeAt(close - 1) !== Code.Dash || source.charCodeAt(close - 2) !== Code.Dash)) {
    close = source.indexOf('>', close + 1);
  }
  return close < 0 ? { type: 'other', start, end: source.length } : { type: 'comment', start, end: close + 1 };
};

const rawTextEnd = (source: string, start: number, tag: string): number => {
  for (let j = source.indexOf('</', start); j >= 0; j = source.indexOf('</', j + 2)) {
    const after = j + 2 + tag.length;
    if (source.slice(j + 2, after).toLowerCase() === tag && (after >= source.length || isNameEnd(source.charCodeAt(after)))) return j;
  }
  return source.length;
};

/** Reads the same syntax as `step`, but a whole token at a time. `rawTextTag` is the open `<script>`, `<style>`, `<textarea>` or `<title>`. */
export const readHtmlToken = (source: string, start: number, rawTextTag: string): HtmlToken => {
  if (rawTextTag) {
    const end = rawTextEnd(source, start, rawTextTag);
    return end > start ? { type: 'raw-text', start, end, tag: rawTextTag } : readEndTag(source, start);
  }
  for (let open = source.indexOf('<', start); open >= 0; open = source.indexOf('<', open + 1)) {
    const next = source.charCodeAt(open + 1);
    const closing = next === Code.Slash;
    // The parser reads `<!doctype>`, `<?x>` and `</ >` as comments up to `>`.
    const bogus = next === Code.Exclamation || next === Code.Question || (closing && open + 2 < source.length);
    if (!bogus && !isAlphaCode(next)) continue;
    if (open > start) return { type: 'text', start, end: open };
    if (!bogus) return readStartTag(source, start);
    if (closing && isAlphaCode(source.charCodeAt(start + 2))) return readEndTag(source, start);
    if (source.startsWith('<!--', start)) return readComment(source, start);
    const close = source.indexOf('>', start);
    return { type: 'other', start, end: close < 0 ? source.length : close + 1 };
  }
  return { type: 'text', start, end: source.length };
};

/** The raw-text element that `token` opens, or an empty string. */
export const opensRawText = (token: HtmlToken): string =>
  token.type === 'start-tag' && token.closed && RAW_TEXT_TAGS.has(token.name) ? token.name : '';

export const tokenizeHtml = (source: string): HtmlToken[] => {
  const tokens: HtmlToken[] = [];
  let rawTextTag = '';
  for (let start = 0; start < source.length;) {
    const token = readHtmlToken(source, start, rawTextTag);
    tokens.push(token);
    rawTextTag = opensRawText(token);
    start = token.end;
  }
  return tokens;
};
