import { serializeFormValues } from './ssr-form-values';
import { getTemplateAnalysis, RAW_TEXT_TAGS, tokenizeHtml, type AttributeBinding, type TemplateAnalysis } from './template-analysis';
import { recordStyleScope, stylesForScope, type FinalizedStyles } from './style-runtime';
import { acquireStyle, flushStyleAcquisitions, isManagedStyle, releaseStyle, updateStyleRoot, type StyleUse } from './style-registry';
import { ComponentResult, isComponentResult } from './component';
import { compileComponentTags, mayContainComponentTags, type ComponentPlan, type TemplatePlan, type TemplateSlot } from './component-tags';
import { CossackElement, pushCurrentInstance, popCurrentInstance, getComponentRange, setComponentRange, type ComponentRange } from './cossack-element';
import { LiveResult, RepeatResult, KeyResult, BindResult, PreventDefaultResult, IfDefinedResult, GuardResult, CacheResult, LiveSlot, resolveField, setField } from './directives';

export type TemplateResultType = 1 | 2;

export class TemplateResult<T extends TemplateResultType = TemplateResultType> {
  public readonly _cossack_template_result = true;
  public readonly '_$litType$': T;
  constructor(
    public readonly strings: TemplateStringsArray,
    public readonly values: unknown[],
    litType: T = 1 as T,
  ) {
    this['_$litType$'] = litType;
  }

  public __cossackOwner?: CossackElement;
  public __cossackScope?: string;
}

export type SVGTemplateResult = TemplateResult<2>;

export type { TemplateTypeMap } from './attributes';

const ownedTemplate = <T extends TemplateResultType>(strings: TemplateStringsArray, values: unknown[], type: T): TemplateResult<T> => {
  const result = new TemplateResult(strings, values, type);
  const owner = CossackElement.currentRenderingInstance;
  if (owner) {
    result.__cossackOwner = owner;
    result.__cossackScope = owner._getStyleScopeId();
  }
  return result;
};

const componentTagPlans = new WeakMap<TemplateStringsArray, TemplatePlan | null>();

const componentTagPlan = (strings: TemplateStringsArray, svg: boolean): TemplatePlan | null => {
  let plan = componentTagPlans.get(strings);
  if (plan === undefined) {
    plan = mayContainComponentTags(strings) ? compileComponentTags(strings, { svg }) : null;
    componentTagPlans.set(strings, plan);
  }
  return plan;
};

const describeValue = (value: unknown): string =>
  value === null ? 'null' : typeof value === 'function' ? `function ${value.name || '(anonymous)'}` : typeof value;

const componentFromTag = <T extends TemplateResultType>(plan: ComponentPlan, values: readonly unknown[], type: T): TemplateResult<1> => {
  const clazz = values[plan.binding];
  if (typeof clazz !== 'function') {
    throw new TypeError(`[cossack/renderer] A component tag <\${...}> must bind a component class, not ${describeValue(clazz)}.`);
  }
  if (plan.closeBinding !== null && values[plan.closeBinding] !== clazz) {
    throw new Error(`[cossack/renderer] The closing tag of <\${${clazz.name || 'Component'}}> binds ${describeValue(values[plan.closeBinding])}. Close a component tag with the same class.`);
  }
  const props: Record<string, unknown> = {};
  for (const prop of plan.props) {
    if (prop.kind === 'static') props[prop.name] = prop.value;
    else if (prop.kind === 'value') props[prop.name] = values[prop.binding];
    else if (prop.kind === 'spread') {
      const spread = values[prop.binding];
      if (typeof spread === 'object' && spread !== null) Object.assign(props, spread);
    } else if (hasNothing(prop.bindings, values)) {
      delete props[prop.name];
    } else {
      let text = prop.segments[0];
      for (let i = 0; i < prop.bindings.length; i++) text += attributeValueText(values[prop.bindings[i]]) + prop.segments[i + 1];
      props[prop.name] = text;
    }
  }
  const children = plan.children;
  return component(clazz as new () => CossackElement, props,
    children.kind === 'none' ? undefined
      : children.kind === 'text' ? children.text
        : children.kind === 'slot' ? slotValue(children.slot, values, type)
          : templateFromPlan(children.plan, values, type));
};

const slotValue = <T extends TemplateResultType>(slot: TemplateSlot, values: readonly unknown[], type: T): unknown =>
  typeof slot === 'number' ? values[slot] : componentFromTag(slot, values, type);

const templateFromPlan = <T extends TemplateResultType>(plan: TemplatePlan, values: readonly unknown[], type: T): TemplateResult<T> =>
  ownedTemplate(plan.strings, plan.slots.map((slot) => slotValue(slot, values, type)), type);

export const html = (strings: TemplateStringsArray, ...values: unknown[]): TemplateResult<1> => {
  const plan = componentTagPlan(strings, false);
  return plan ? templateFromPlan(plan, values, 1) : ownedTemplate(strings, values, 1);
};

export const svg = (strings: TemplateStringsArray, ...values: unknown[]): SVGTemplateResult => {
  const plan = componentTagPlan(strings, true);
  return plan ? templateFromPlan(plan, values, 2) : ownedTemplate(strings, values, 2);
};

/** Renders nothing, and removes an attribute. */
export const nothing: unique symbol = Symbol.for('cossack-nothing');

// A separate overload, so that TypeScript can type callbacks in the props.
export function component<T extends CossackElement>(
  clazz: new () => T,
  props: T['props'],
  children?: unknown,
): TemplateResult<1>;
export function component<T extends CossackElement>(
  clazz: new () => T,
  props?: T['props'],
  children?: unknown,
): TemplateResult<1>;
export function component<T extends CossackElement>(
  clazz: new () => T,
  props?: T['props'],
  children?: unknown,
): TemplateResult<1> {
  const raw: ComponentResult = {
    _type: 'COMPONENT',
    clazz,
    props: props ?? {},
    children,
    parent: CossackElement.currentRenderingInstance,
  };
  return html`${raw}`;
}

export const isTemplateResult = (value: unknown): value is TemplateResult => {
  return typeof value === 'object' && value !== null && (value as any)._cossack_template_result === true;
};

const UNSAFE_HTML_BRAND = Symbol.for('@cossackframework/renderer/unsafe-html');

export class UnsafeHTMLResult {
  readonly [UNSAFE_HTML_BRAND] = true;
  constructor(public readonly value: string) {}
}

export const unsafeHTML = (value: string) => new UnsafeHTMLResult(value);

export const isUnsafeHTML = (value: unknown): value is UnsafeHTMLResult => {
  return typeof value === 'object' && value !== null &&
    (value as Record<PropertyKey, unknown>)[UNSAFE_HTML_BRAND] === true;
};

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
const NEEDS_ESCAPE = /[&<>"']/;
const ESCAPED_CHARS = /[&<>"']/g;

export const escapeHtml = (unsafe: unknown): string => {
  const str = String(unsafe);
  return NEEDS_ESCAPE.test(str) ? str.replace(ESCAPED_CHARS, (ch) => HTML_ESCAPES[ch]) : str;
};

let functionTextReported = false;

/** The source of a function must not reach the page. */
const functionText = (value: Function): string => {
  const name = value.name || 'a function';
  const isComponent = typeof value.prototype?.render === 'function';
  const message = `[cossack/renderer] COSSACK_TEMPLATE_FUNCTION_TEXT: a template shows ${name}, which is a ${isComponent ? 'component class' : 'function'}, not text. ` +
    `Write ${isComponent ? `\${component(${name}, {})}` : `\${${value.name || 'name'}()}, with the parentheses`}.`;
  if (import.meta.env?.DEV) throw Object.assign(new Error(message), { code: 'COSSACK_TEMPLATE_FUNCTION_TEXT' });
  if (!functionTextReported) {
    functionTextReported = true;
    console.error(message);
  }
  return '';
};

const nodeValueText = (value: unknown): string => typeof value === 'function' ? functionText(value) : String(value);

const unwrapNodeValue = (value: unknown): unknown => {
  for (;;) {
    if (value instanceof LiveResult || value instanceof IfDefinedResult) value = value.value;
    else if (value instanceof LiveSlot) value = value.value;
    else if (value instanceof BindResult) value = resolveField(value.component, value.fieldName);
    else return value;
  }
};

const attributeValueText = (value: unknown): string => {
  value = unwrapNodeValue(value);
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return '';
  return String(value);
};

const interpolatesText = (binding: AttributeBinding): boolean =>
  !binding.whole && !/^[.?@]/.test(binding.name) && binding.name !== 'ref' && binding.name !== '...';

const isPartDirective = (value: unknown): boolean =>
  isComponentResult(value) || Array.isArray(value) || value instanceof RepeatResult ||
  value instanceof KeyResult || value instanceof GuardResult || value instanceof CacheResult;

/** A live sibling can hold the next id, so skip the ids in use. */
const assignChildId = (instance: CossackElement): void => {
  const parent = instance.__parent;
  if (!parent) return;
  let id: string;
  do {
    id = `${parent._id}:${parent._childCounter++}`;
  } while (parent._liveChildIds.has(id));
  instance._id = id;
  parent._liveChildIds.set(id, instance);
  recordChildSlot(parent);
};

const advanceChildCounter = (instance: CossackElement): void => {
  if (!instance.__parent) return;
  instance.__parent._childCounter++;
  recordChildSlot(instance.__parent);
};

type ChildSlots = Map<CossackElement, number>;
let recording: { slots: ChildSlots | null } | null = null;
const recordChildSlot = (parent: CossackElement, count = 1): void => {
  if (!recording) return;
  const slots = recording.slots ??= new Map();
  slots.set(parent, (slots.get(parent) ?? 0) + count);
};

const recordChildSlots = (update: () => void): ChildSlots | null => {
  const outer = recording;
  const frame: { slots: ChildSlots | null } = { slots: null };
  recording = frame;
  try { update(); }
  finally {
    recording = outer;
    if (frame.slots) for (const [parent, count] of frame.slots) recordChildSlot(parent, count);
  }
  return frame.slots;
};

/** Components that did not update still take their ids, as in SSR. */
const replayChildSlots = (slots: ChildSlots | null): void => {
  if (!slots) return;
  for (const [parent, count] of slots) {
    parent._childCounter += count;
    recordChildSlot(parent, count);
  }
};

const releaseChildId = (instance: CossackElement): void => {
  const live = instance.__parent?._liveChildIds;
  if (live?.get(instance._id) === instance) live.delete(instance._id);
};

const renderComponentSSR = (instance: CossackElement, opts: { hydrate?: boolean }): string => {
  (instance as any).willUpdate(new Map());
  const wrappedRender = (instance as CossackElement & { _getWrappedTemplate?: () => unknown })._getWrappedTemplate;
  const template = typeof wrappedRender === 'function'
    ? wrappedRender.call(instance)
    : instance._finalizeRenderOutput(instance.render());
  if (!template) return '';
  return renderToString(isTemplateResult(template) ? template : html`${template}`, opts);
};

const valueToString = (value: unknown, opts: { hydrate?: boolean } = {}): string => {
  if (value === nothing || value === '' || value === null || value === undefined || value === false) {
    return '';
  }
  if (Array.isArray(value)) {
    if (opts.hydrate) {
      return value.map((v) => `<!--CSA-S-->${valueToString(v, opts)}<!--CSA-E-->`).join('');
    }
    return value.map((v) => valueToString(v, opts)).join('');
  }
  if (isTemplateResult(value)) {
    return renderToString(value, opts);
  }
  if (value instanceof LiveResult || value instanceof IfDefinedResult) {
    return valueToString(value.value, opts);
  }
  if (value instanceof RepeatResult) {
    if (opts.hydrate) {
      return value.items
        .map((item, i) => `<!--CSA-S-->${valueToString(value.templateFn(item, i), opts)}<!--CSA-E-->`)
        .join('');
    }
    return value.items.map((item, i) => valueToString(value.templateFn(item, i), opts)).join('');
  }
  if (value instanceof KeyResult) {
    return valueToString(value.template, opts);
  }
  if (value instanceof GuardResult) {
    return valueToString(value.factory(), opts);
  }
  if (value instanceof CacheResult) {
    return valueToString(value.value, opts);
  }
  if (value instanceof BindResult) {
    const current = resolveField(value.component, value.fieldName);
    return valueToString(current, opts);
  }
  if (isComponentResult(value)) {
    const instance = new value.clazz();
    assignProps(instance, value.props);
    instance.children = value.children;
    instance.__parent = value.parent || CossackElement.currentRenderingInstance;
    if (value.serviceScope && typeof (instance as any)._setServiceScope === 'function') {
      (instance as any)._setServiceScope(value.serviceScope);
    }

    if (instance.__parent) {
      instance._id = `${instance.__parent._id}:${(instance.__parent as any)._childCounter++}`;
    }

    instance.connectedCallback();

    pushCurrentInstance(instance);
    try {
      return renderComponentSSR(instance, opts);
    } finally {
      popCurrentInstance();
      // Controllers must release their timers and subscriptions after each request.
      try {
        instance.disconnectedCallback();
      } catch (error) {
        console.error('[cossack] SSR component disconnection failed:', error);
      }
    }
  }
  if (isUnsafeHTML(value)) {
    return value.value;
  }
  return escapeHtml(nodeValueText(value));
};

/** Props stay in `props`. A field gets a value only if `static properties` declares it. */
const assignProps = (instance: CossackElement, props: Record<string, unknown>): void => {
  instance.props = props;
  for (const name of Object.keys((instance.constructor as typeof CossackElement).properties ?? {})) {
    if (Object.hasOwn(props, name)) (instance as unknown as Record<string, unknown>)[name] = props[name];
  }
};

const BOOLEAN_ATTRS = new Set([
  'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
  'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert', 'ismap',
  'itemscope', 'loop', 'multiple', 'muted', 'nomodule', 'novalidate', 'open',
  'playsinline', 'readonly', 'required', 'reversed', 'selected',
]);

const serializeBooleanAttribute = (name: string, value: boolean): string | null => {
  if (BOOLEAN_ATTRS.has(name.toLowerCase())) return value ? '' : null;
  return String(value);
};

const spreadClassText = (value: unknown): string => {
  if (value instanceof IfDefinedResult) value = value.value === undefined ? undefined : String(value.value);
  if (value === nothing || value === null || value === undefined || value === false || typeof value === 'function') return '';
  return String(value);
};

const classTokens = (text: string): string[] => text.split(/[ \t\n\f\r]+/).filter(Boolean);

interface MergedSpreads {
  entries: Map<string, unknown>;
  classes: string[];
  events: Map<string, { key: string; value: unknown }>;
}

/** This does not filter user input: `onclick` and `.innerHTML` still run scripts. */
const SPREAD_KEY = /^[?.@]?(?![?.@])[^\s"'<>/=\u0000-\u001f\u007f-\u009f]+$/u;

const mergeSpreads = (values: readonly unknown[]): MergedSpreads => {
  const merged: MergedSpreads = { entries: new Map(), classes: [], events: new Map() };
  for (let spread = 0; spread < values.length; spread++) {
    const value = values[spread];
    if (typeof value !== 'object' || value === null) continue;
    for (const [key, val] of Object.entries(value)) {
      if (!SPREAD_KEY.test(key)) continue;
      if (key === 'class' || key === 'className') {
        merged.classes.push(...classTokens(spreadClassText(val)));
      } else if (key.startsWith('@')) {
        merged.events.set(`${spread}:${key}`, { key, value: val });
      } else {
        merged.entries.delete(key);
        merged.entries.set(key, val);
      }
    }
  }
  return merged;
};

const propertyBindingSSR = (prop: string, value: unknown, directValue: boolean): string => {
  if (value instanceof BindResult) value = resolveField(value.component, value.fieldName);
  if (value instanceof LiveResult) value = value.value;
  if (value === nothing) return '';
  if (prop === 'value') return ` ${directValue ? 'value' : '.value'}="${escapeHtml(String(value ?? ''))}"`;
  const attr = prop.toLowerCase();
  if (BOOLEAN_ATTRS.has(attr)) return value ? ` ${attr}` : '';
  return '';
};

const spreadAttributeSSR = (name: string, value: unknown): string | null => {
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return null;
  if (value instanceof IfDefinedResult) return value.value === undefined ? null : ` ${name}="${escapeHtml(String(value.value))}"`;
  if (typeof value === 'boolean') {
    const serialized = serializeBooleanAttribute(name, value);
    return serialized === null ? null : serialized === '' ? ` ${name}` : ` ${name}="${serialized}"`;
  }
  return ` ${name}="${escapeHtml(value)}"`;
};

const spreadAttributesSSR = (entries: Map<string, unknown>, directValue: boolean): Map<string, string | null> => {
  const attributes = new Map<string, string | null>();
  const put = (name: string, markup: string | null) => {
    const key = name.toLowerCase();
    attributes.delete(key);
    attributes.set(key, markup);
  };
  for (const [key, value] of entries) {
    if (key.startsWith('?')) {
      put(key.slice(1), value !== nothing && value ? ` ${key.slice(1)}` : null);
    } else if (key.startsWith('.')) {
      const prop = key.slice(1);
      const name = prop === 'value' ? (directValue ? 'value' : '.value') : BOOLEAN_ATTRS.has(prop.toLowerCase()) ? prop : undefined;
      if (name) put(name, propertyBindingSSR(prop, value, directValue) || null);
    } else {
      put(key, spreadAttributeSSR(key, value));
    }
  }
  return attributes;
};

const mergeSpreadClasses = (result: string, tagStart: number, tokens: readonly string[]): string => {
  const tag = tokenizeHtml(result.slice(tagStart))[0];
  if (tag?.type !== 'start-tag') return result;
  const attr = tag.attributes.find((a) => a.name.toLowerCase() === 'class');
  const existing = attr && attr.valueStart >= 0 ? classTokens(result.slice(tagStart + attr.valueStart, tagStart + attr.valueEnd)) : [];
  const merged = [...new Set([...existing, ...tokens.map((token) => escapeHtml(token))])].join(' ');
  if (!attr) {
    const at = tagStart + (tag.closed ? tag.end - (tag.selfClosing ? 2 : 1) : tag.end);
    return `${result.slice(0, at)} class="${merged}"${result.slice(at)}`;
  }
  const start = tagStart + (attr.valueStart >= 0 ? attr.valueStart : attr.nameStart);
  const end = tagStart + (attr.valueStart >= 0 ? attr.valueEnd : attr.nameEnd);
  if (attr.valueStart >= 0 && attr.quote) return result.slice(0, start) + merged + result.slice(end);
  const value = `"${merged.replace(/"/g, '&quot;')}"`;
  return result.slice(0, start) + (attr.valueStart >= 0 ? value : `class=${value}`) + result.slice(end);
};

interface PendingSpreads {
  tagStart: number;
  insertAt: number;
  values: unknown[];
  directValue: boolean;
  endString: number;
  endOffset: number;
}

const removeSpreadOverrides = (result: string, tagStart: number, ownStart: number, ownEnd: number, names: Map<string, unknown>): string => {
  const rest = (result.slice(tagStart, ownStart) + result.slice(ownEnd)).toLowerCase();
  let shared = false;
  for (const name of names.keys()) {
    if (rest.includes(name)) {
      shared = true;
      break;
    }
  }
  if (!shared) return result;
  const tag = tokenizeHtml(result.slice(tagStart))[0];
  if (tag?.type !== 'start-tag') return result;
  for (let i = tag.attributes.length - 1; i >= 0; i--) {
    const attr = tag.attributes[i];
    const start = tagStart + attr.nameStart;
    if ((start >= ownStart && start < ownEnd) || !names.has(attr.name.toLowerCase())) continue;
    const end = tagStart + (attr.valueStart >= 0 ? attr.valueEnd + (attr.quote ? 1 : 0) : attr.nameEnd);
    let from = start;
    while (from > tagStart && /[ \t\n\f\r]/.test(result[from - 1])) from--;
    result = result.slice(0, from) + result.slice(end);
  }
  return result;
};

const finishSpreads = (result: string, pending: PendingSpreads): string => {
  const { entries, classes } = mergeSpreads(pending.values);
  const attributes = spreadAttributesSSR(entries, pending.directValue);
  let markup = '';
  for (const attribute of attributes.values()) if (attribute) markup += attribute;
  const { tagStart, insertAt } = pending;
  result = result.slice(0, insertAt) + markup + result.slice(insertAt);
  if (attributes.size > 0) result = removeSpreadOverrides(result, tagStart, insertAt, insertAt + markup.length, attributes);
  return classes.length > 0 ? mergeSpreadClasses(result, tagStart, classes) : result;
};

const analysisFor = (result: TemplateResult): TemplateAnalysis =>
  getTemplateAnalysis(result.strings, result.__cossackScope);

// `some()` is slow on frozen arrays.
const hasNothing = (indices: readonly number[], values: readonly unknown[]): boolean => {
  for (let i = 0; i < indices.length; i++) if (values[indices[i]] === nothing) return true;
  return false;
};

const rawTextString = (value: unknown): string => {
  value = unwrapNodeValue(value);
  if (value === nothing || value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(rawTextString).join('');
  if (isUnsafeHTML(value)) return value.value;
  return nodeValueText(value);
};

/** These texts end the element or change how a script is parsed. */
const rawTextContent = (tag: string, value: unknown): string => {
  const text = rawTextString(value);
  if (tag === 'script') return text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '\\u003c!--');
  if (tag === 'style') return text.replace(/<\/(style)/gi, '<\\/$1');
  return text;
};

const rawTextSSR = (tag: string, value: unknown, first: boolean): string => {
  const text = rawTextContent(tag, value);
  // Browsers do not decode entities here.
  if (tag === 'script' || tag === 'style') return text;
  const escaped = escapeHtml(text);
  // The parser drops the first newline in `<textarea>`.
  return tag === 'textarea' && first && escaped.startsWith('\n') ? `\n${escaped}` : escaped;
};

class SSRScanner {
  private result: string = '';
  private stringIdx = 0;
  private charIdxForNext = 0;
  private analysis: TemplateAnalysis;
  private stringStarts: number[] = [];
  private pendingSpreads: PendingSpreads | null = null;
  private hasFormValue = false;

  constructor(private resultObj: TemplateResult, private opts: { hydrate?: boolean } = {}) {
    this.analysis = analysisFor(resultObj);
    if (resultObj.__cossackScope !== undefined) recordStyleScope(resultObj.__cossackScope);
  }

  scan(): string {
    const { values } = this.resultObj;
    const { strings, bindings, attributeGroups } = this.analysis;

    while (this.stringIdx < strings.length) {
      const str = strings[this.stringIdx];
      const pending = this.pendingSpreads;
      if (pending && pending.endString === this.stringIdx) {
        const tagEnd = pending.endOffset + 1;
        this.result += str.substring(this.charIdxForNext, tagEnd);
        this.result = finishSpreads(this.result, pending);
        this.pendingSpreads = null;
        this.stringStarts[this.stringIdx] = this.result.length - tagEnd;
        this.result += str.substring(tagEnd);
      } else {
        this.stringStarts[this.stringIdx] = this.result.length - this.charIdxForNext;
        this.result += str.substring(this.charIdxForNext);
      }
      this.charIdxForNext = 0;

      if (this.stringIdx < strings.length - 1) {
        const binding = bindings[this.stringIdx];
        let val = values[this.stringIdx];
        if (binding.kind === 'attribute' && val instanceof LiveResult) val = val.value;
        const group = attributeGroups[this.stringIdx];
        if (group && !(binding.kind === 'attribute' && binding.name === '...') && hasNothing(group.indices, values)) {
          if (this.result.endsWith(group.prefix)) {
            this.result = this.result.slice(0, -group.prefix.length);
          }
          this.stringIdx = group.indices[group.indices.length - 1];
          this.charIdxForNext = group.suffixLength;
          this.stringIdx++;
          continue;
        }
        if (binding.kind === 'attribute' && binding.start && !interpolatesText(binding)) {
          const fullMatch = str.slice(binding.prefixStart);
          const name = binding.name;

          this.result = this.result.substring(0, this.result.length - fullMatch.length);

          const quote = binding.quote;

          let replaced = true;

          if (name === '...' || name === '.value') this.hasFormValue ||= !binding.directValue;
          if (name === '...') {
            this.result = this.result.trimEnd();
            const tagStart = this.stringStarts[binding.tagString] + binding.tagOffset;
            const spreads = this.pendingSpreads;
            if (spreads?.tagStart === tagStart) {
              spreads.values.push(val);
              spreads.insertAt = this.result.length;
            } else {
              this.pendingSpreads = {
                tagStart,
                insertAt: this.result.length,
                values: [val],
                directValue: binding.directValue,
                endString: binding.tagEndString,
                endOffset: binding.tagEndOffset,
              };
            }
          } else if (name === 'ref') {
            this.result = this.result.trimEnd();
          } else if (name.startsWith('@')) {
            this.result = this.result.trimEnd();
          } else if (name.startsWith('?')) {
            if (val) {
              this.result = this.result.trimEnd();
              this.result += ` ${name.slice(1)}`;
            } else {
              this.result = this.result.trimEnd();
            }
          } else if (name.startsWith('.')) {
            this.result = this.result.trimEnd();
            this.result += propertyBindingSSR(name.slice(1), val, binding.directValue);
          } else if (val instanceof IfDefinedResult) {
            if (val.value === undefined) {
              this.result = this.result.trimEnd();
            } else {
              this.result = this.result.trimEnd();
              this.result += ` ${name}="${escapeHtml(String(val.value))}"`;
            }
          } else if (val === null || val === undefined || val === nothing) {
            this.result = this.result.trimEnd();
          } else if (typeof val === 'boolean') {
            this.result = this.result.trimEnd();
            const serialized = serializeBooleanAttribute(name, val);
            if (serialized === '') this.result += ` ${name}`;
            else if (serialized !== null) this.result += ` ${name}="${serialized}"`;
          } else {
            this.result += fullMatch;
            const strVal = escapeHtml(attributeValueText(val));
            if (quote) {
              this.result += strVal;
              replaced = false;
            } else {
              this.result += `"${strVal}"`;
            }
          }

          if (quote && replaced) {
            const nextStr = strings[this.stringIdx + 1];
            if (nextStr && nextStr.startsWith(quote)) {
              this.charIdxForNext = 1;
            }
          }
        } else if (binding.kind === 'raw-text') {
          this.result += rawTextSSR(binding.tag, val, binding.first);
        } else if (binding.kind === 'attribute') {
          this.result += escapeHtml(attributeValueText(val));
        } else if (binding.kind === 'comment' || binding.kind === 'element') {
        } else if (binding.kind === 'node' && this.opts.hydrate) {
          this.result += `<!--CRP_${this.stringIdx}-->`;
          this.result += valueToString(val, this.opts);
          this.result += `<!--/CRP-->`;
        } else {
          this.result += valueToString(val, this.opts);
        }
      }
      this.stringIdx++;
    }
    if (this.pendingSpreads) this.result = finishSpreads(this.result, this.pendingSpreads);
    return this.hasFormValue ? serializeFormValues(this.result) : this.result;
  }
}

export const renderToString = (result: TemplateResult, opts: { hydrate?: boolean } = {}): string =>
  new SSRScanner(result, opts).scan();

export interface HydrationDiagnosticMetadata {
  component?: string;
  source?: { file: string; line?: number; column?: number };
  statePath?: string;
  fields?: Record<number, string>;
  /** Do not warn about differences here. */
  expectedClientOnly?: boolean;
}
const HYDRATION_DEV = !!(import.meta as any).env?.DEV;
const RENDERER_DEV = HYDRATION_DEV;

const nthIndex = (keys: readonly unknown[], key: unknown, occurrence: number): number => {
  for (let i = 0, seen = 0; i < keys.length; i++) {
    if (Object.is(keys[i], key) && seen++ === occurrence) return i;
  }
  return -1;
};
const hydrationMetadata = HYDRATION_DEV ? new WeakMap<object, HydrationDiagnosticMetadata & { boundary?: 'root' | 'component' }>() : undefined;
const bindHydrationMetadata = (parts: Part[], metadata?: HydrationDiagnosticMetadata) => {
  if (!HYDRATION_DEV || !metadata) return;
  for (let i = 0; i < parts.length; i++) if (parts[i]) hydrationMetadata!.set(parts[i], {
    ...metadata, fields: undefined, statePath: metadata.fields?.[i] ?? metadata.statePath,
  });
};

interface Part {
  update(value: unknown): void;
}

type DraftTree = { identity: object; parts: (PartDraft | undefined)[] };
type PartDraft = {
  component?: { instance: CossackElement; clazz: Function; parent: CossackElement | null | undefined; scope: unknown; token?: object; fork?: (token: object) => object | undefined };
  template?: DraftTree;
  cached: Map<object, DraftTree>;
  children: (PartDraft | undefined)[];
  keys: unknown[];
  keySet: boolean;
  key: unknown;
};
type DraftContext = { active: boolean; current: () => boolean; owners: Map<CossackElement, CossackElement> };
type DraftBranch = { tree: DraftTree; context: DraftContext };
const forkDraftTree = (tree: DraftTree, context: DraftContext): DraftTree => ({
  identity: tree.identity,
  parts: tree.parts.map(snapshot => {
    if (!snapshot) return undefined;
    let component = snapshot.component;
    if (component) {
      const token = component.token ? component.fork?.(component.token) : undefined;
      if (component.token && !token) return undefined;
      component = { ...component, token,
        instance: context.owners.get(component.instance) ?? component.instance,
        parent: component.parent ? context.owners.get(component.parent) ?? component.parent : component.parent };
    }
    return { ...snapshot, component,
      template: snapshot.template ? forkDraftTree(snapshot.template, context) : undefined,
      cached: new Map([...snapshot.cached].map(([identity, cached]) => [identity, forkDraftTree(cached, context)])),
      children: forkDraftTree({ identity: tree.identity, parts: snapshot.children }, context).parts,
      keys: [...snapshot.keys] };
  }),
});
const pendingDrafts = new WeakMap<Node, DraftBranch>();
const captureParts = (parts: Part[]): (PartDraft | undefined)[] => parts.map(part => part instanceof NodePart ? part.captureDraft() : undefined);
const applyDrafts = (parts: Part[], branch: DraftBranch | undefined, identity: object) => {
  if (!branch || branch.tree.identity !== identity || !branch.context.active || !branch.context.current()) return;
  parts.forEach((part, index) => {
    if (part instanceof NodePart) part.restoreDraft(branch.tree.parts[index], branch.context);
  });
};

export const captureRenderDrafts = (container: Node) => {
  const cached = containerCache.get(container);
  let tree = cached ? { identity: cached.identity, parts: captureParts(cached.parts) } : undefined;
  let context: DraftContext | undefined;
  return {
    restore(current: () => boolean, owners: Iterable<readonly [CossackElement, CossackElement]> = []) {
      if (!tree || context) return;
      context = { active: true, current, owners: new Map(owners) };
      pendingDrafts.set(container, { tree, context });
      tree = undefined;
    },
    discard() {
      tree = undefined;
      if (!context) return;
      context.active = false;
      context.owners.clear();
      if (pendingDrafts.get(container)?.context === context) pendingDrafts.delete(container);
    },
  };
};

const disposeFailedParts = (parts: Part[]) => {
  for (const part of parts) {
    try { (part as any)?.dispose?.(); }
    catch (error) { console.error('[cossack] Failed render cleanup:', error); }
  }
};

const templateIdentities = new WeakMap<TemplateStringsArray, Map<string, object>>();
const templateIdentity = (result: TemplateResult): object => {
  let byType = templateIdentities.get(result.strings);
  if (!byType) {
    byType = new Map();
    templateIdentities.set(result.strings, byType);
  }
  const key = `${result['_$litType$']}:${result.__cossackScope ?? ''}`;
  let identity = byType.get(key);
  if (!identity) {
    identity = {};
    byType.set(key, identity);
  }
  return identity;
};

class NodePart implements Part {
  private _draft?: { snapshot: PartDraft; context: DraftContext };
  private _componentDraft?: DraftBranch;
  private _cacheDrafts = new Map<object, DraftBranch>();

  captureDraft(): PartDraft {
    const instance = this.componentInstance as any;
    const cached = new Map<object, DraftTree>();
    for (const [identity, branch] of this._cacheDrafts) {
      if (branch.context.active && branch.context.current()) cached.set(identity, forkDraftTree(branch.tree, branch.context));
    }
    for (const [identity, entry] of this._cacheMap) {
      if (identity !== this._cachedTemplateIdentity) cached.set(identity, { identity, parts: captureParts(entry.parts) });
    }
    return {
      component: instance ? { instance, clazz: instance.constructor, parent: instance.__parent, scope: instance._getServiceScope?.(), token: instance._frameworkCaptureClientDraft?.(), fork: instance.constructor._frameworkForkClientDraft?.bind(instance.constructor) } : undefined,
      template: this._cachedParts && this._cachedTemplateIdentity ? { identity: this._cachedTemplateIdentity, parts: captureParts(this._cachedParts) } : undefined,
      cached,
      children: this._childParts.map(part => part.captureDraft()), keys: [...this._partKeys],
      keySet: this._keySet, key: this._key,
    };
  }

  restoreDraft(snapshot: PartDraft | undefined, context: DraftContext) {
    this._draft = snapshot && context.active && context.current() ? { snapshot, context } : undefined;
  }

  private restoreComponentDraft(instance: CossackElement) {
    const draft = this._draft;
    this._componentDraft = undefined;
    if (!draft || !draft.context.active || !draft.context.current()) return;
    const previous = draft.snapshot.component;
    if (!previous || previous.clazz !== instance.constructor) return;
    const parent = previous.parent && (draft.context.owners.get(previous.parent) ?? previous.parent);
    if (parent !== instance.__parent || previous.scope !== (instance as any)._getServiceScope?.()) return;
    if (instance !== previous.instance && previous.token && !(instance as any)._frameworkRestoreClientDraft?.(previous.token)) return;
    draft.context.owners.set(previous.instance, instance);
    if (draft.snapshot.template) this._componentDraft = { tree: draft.snapshot.template, context: draft.context };
  }

  private updateComponentTemplate(template: unknown) {
    const branch = this._componentDraft;
    this._componentDraft = undefined;
    this.updateNode(template, branch ?? null);
  }
  private componentInstance: CossackElement | null = null;
  private readonly range: ComponentRange = (() => {
    const part = this;
    return {
      get start() { return part.startNode; },
      get end() { return part.endNode; },
    };
  })();
  private renderListener: ((t: TemplateResult | unknown | null) => void) | null = null;
  private _childParts: NodePart[] = [];
  private _partKeys: unknown[] = [];
  private _cachedTemplateIdentity: object | null = null;
  private _cachedParts: Part[] | null = null;
  private _unsafeHTML: string | undefined = undefined;
  private _committed: TemplateResult | undefined = undefined;
  private _committedSlots: ChildSlots | null = null;
  private _key: unknown = undefined;
  private _keySet = false;
  private _guardDeps: unknown[] | null = null;
  private _guardHasDeps = false;
  private _guardValue: unknown = undefined;
  private _cacheMap = new Map<object, { nodes: Node[]; parts: Part[] }>();
  private _cacheCurrent: object | null = null;
  private _hydrating = false;

  constructor(
    public startNode: Comment,
    public endNode: Comment,
  ) {}

  _beginHydration(): void {
    this._hydrating = true;
  }

  private _slot: LiveSlot | null = null;

  private _joinSlot(slot: LiveSlot | null) {
    if (this._slot === slot) return;
    this._slot?.parts.delete(this);
    slot?.parts.add(this);
    this._slot = slot;
  }

  update(value: unknown) {
    this._joinSlot(value instanceof LiveSlot ? value : null);
    value = unwrapNodeValue(value);
    const committed = this._committed;
    this._committed = undefined;
    try {
      if (!(value instanceof CacheResult) && !(value instanceof GuardResult)) this._cacheDrafts.clear();
      if (this._hydrating) {
        this._hydrating = false;
        if (isTemplateResult(value)) {
          const template = value;
          this._committedSlots = recordChildSlots(() => this._hydrateValue(template));
          this._committed = template;
        } else this._hydrateValue(value);
        return;
      }
      if (value instanceof GuardResult) {
        value = this._resolveGuard(value);
        if (!(value instanceof CacheResult)) this._cacheDrafts.clear();
      } else if (this._guardHasDeps) {
        this._guardHasDeps = false;
        this._guardDeps = null;
        this._guardValue = undefined;
      }
      if (!isUnsafeHTML(value)) this._unsafeHTML = undefined;
      let fromCache = false;
      if (value instanceof CacheResult) {
        this.prepareCacheDrafts();
        const inner = value.value;
        if (isTemplateResult(inner)) {
          if (this.componentInstance) this.disposeComponent();
          if (this._childParts.length > 0) this.clearChildParts();
          this.updateCache(inner);
          return;
        }
        value = inner;
        fromCache = true;
      } else if (this._cacheMap.size > 0 || this._cacheCurrent) {
        for (const entry of this._cacheMap.values()) {
          for (const part of entry.parts) {
            if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
          }
        }
        this._cacheMap.clear();
        this._cacheCurrent = null;
      }
      if (fromCache && this._cacheCurrent) {
        this._stashCurrent();
        if (this._draft) {
          for (const entry of this._cacheMap.values()) disposeFailedParts(entry.parts);
          this._cacheMap.clear();
        }
        this._cacheCurrent = null;
      }
      if (this.componentInstance && (!isComponentResult(value) || value.clazz !== this.componentInstance.constructor)) {
        this.disposeComponent();
      }
      if (!(value instanceof RepeatResult) && !Array.isArray(value) && this._childParts.length > 0) {
        this.clearChildParts();
      }
      if (!(value instanceof KeyResult) && this._draft?.snapshot.keySet) this._draft = undefined;
      if (isComponentResult(value)) {
        this.updateComponent(value);
      } else if (value instanceof RepeatResult) {
        this.updateRepeat(value);
      } else if (value instanceof KeyResult) {
        this.updateKey(value);
      } else if (Array.isArray(value)) {
        this.updateArray(value);
      } else if (isTemplateResult(value)) {
        if (value === committed && !fromCache && this._draft === undefined && this._cachedParts
          && this._cachedTemplateIdentity === templateIdentity(value) && this.startNode.parentNode) {
          this._committed = value;
          replayChildSlots(this._committedSlots);
          return;
        }
        const template = value;
        this._committedSlots = recordChildSlots(() => this.updateNode(template));
        this._committed = template;
      } else {
        this.updateNode(value);
      }
    } finally { this._draft = undefined; }
  }

  private _resolveGuard(result: GuardResult): unknown {
    // Copy it, because the caller can change the same array.
    const newDeps = Array.isArray(result.deps) ? [...result.deps] : [result.deps];
    if (this._guardHasDeps && this._depsEqual(this._guardDeps, newDeps)) {
      return this._guardValue;
    }
    this._guardDeps = newDeps;
    this._guardHasDeps = true;
    this._guardValue = result.factory();
    return this._guardValue;
  }

  private _depsEqual(a: unknown[] | null, b: unknown[]): boolean {
    if (a === null || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  private _hydrateValue(value: unknown) {
    value = unwrapNodeValue(value);
    if (isComponentResult(value)) {
      this._adoptComponent(value);
      return;
    }
    if (isTemplateResult(value)) {
      this._adoptTemplate(value);
      return;
    }
    if (value instanceof RepeatResult) {
      this._adoptSequence(
        value.items.map((item, i) => value.templateFn(item, i)),
        value.items.map((item, i) => value.keyFn(item, i)),
      );
      return;
    }
    if (Array.isArray(value)) {
      this._adoptSequence(value);
      return;
    }
    if (value instanceof KeyResult) {
      if (isTemplateResult(value.template)) {
        this._keySet = true;
        this._key = value.value;
        this._adoptTemplate(value.template);
        return;
      }
      this.clear();
      this._clearTemplateCache();
      this.updateNode(value.template);
      return;
    }
    if (value instanceof GuardResult) {
      const resolved = this._resolveGuard(value);
      this._hydrateValue(resolved);
      return;
    }
    if (value instanceof CacheResult) {
      const inner = value.value;
      if (isTemplateResult(inner)) {
        const identity = templateIdentity(inner);
        if (!this._cacheMap.has(identity)) {
          this._adoptTemplate(inner);
          this._cacheCurrent = identity;
        } else {
          this.updateCache(inner);
        }
      } else {
        this._hydrateValue(inner);
      }
      return;
    }
    if (value === nothing || value === '' || value === null || value === undefined || value === false) {
      this.clear();
      return;
    }
    if (value instanceof Node) {
      return;
    }
    if (isUnsafeHTML(value)) {
      if (this.startNode.nextSibling !== this.endNode) {
        this._unsafeHTML = value.value;
        return;
      }
      this.clear();
      this._clearTemplateCache();
      this.updateNode(value);
      return;
    }
    const text = nodeValueText(value);
    if (text === '') {
      this.clear();
      return;
    }
    const node = this.startNode.nextSibling;
    if (node && node.nodeType === Node.TEXT_NODE && node.nextSibling === this.endNode) {
      if (node.nodeValue !== text) {
        if (HYDRATION_DEV) reportHydrationMismatch(new HydrateMismatch('text-content', domHydrationPath(node), 'text', 'text'), hydrationMetadata!.get(this)?.boundary ?? 'root', undefined, hydrationMetadata!.get(this), 'text-reconcile');
        node.nodeValue = text;
      }
    } else {
      this.clear();
      this.startNode.parentNode!.insertBefore(document.createTextNode(text), this.endNode);
    }
  }

  private _adoptComponent(result: ComponentResult) {
    const desiredParent = result.parent || CossackElement.currentRenderingInstance;
    if (
      this.componentInstance
      && (
        this.componentInstance.constructor !== result.clazz
        || this.componentInstance.__parent !== desiredParent
      )
    ) {
      this.disposeComponent();
    }
    if (!this.componentInstance) {
      this.componentInstance = new result.clazz();
      this.componentInstance.__parent = desiredParent;
      if (result.serviceScope && typeof (this.componentInstance as any)._setServiceScope === 'function') {
        (this.componentInstance as any)._setServiceScope(result.serviceScope);
      }
      assignChildId(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
      if (HYDRATION_DEV) {
        const ownMetadata = (this.componentInstance as CossackElement & { hydrationMetadata?: HydrationDiagnosticMetadata }).hydrationMetadata;
        const inherited = hydrationMetadata!.get(this);
        hydrationMetadata!.set(this, { ...inherited, ...ownMetadata,
          component: ownMetadata?.component ?? result.clazz.name ?? inherited?.component,
          statePath: ownMetadata?.statePath, fields: ownMetadata?.fields, boundary: 'component' });
      }
      let firstRender = true;
      this.renderListener = (template) => {
        if (firstRender) {
          firstRender = false;
          if (isTemplateResult(template)) {
            try {
              this._adoptTemplate(template);
            } catch (e) {
              if (e instanceof HydrateMismatch) {
                if (HYDRATION_DEV) reportHydrationMismatch(e, 'component', result.clazz.name || 'anonymous', hydrationMetadata!.get(this));
                this.clear();
                this._clearTemplateCache();
                this.updateComponentTemplate(template);
              } else {
                throw e;
              }
            }
          } else if (template === null || template === undefined) {
            this.clear();
          } else {
            this.updateComponentTemplate(template);
          }
        } else {
          this.updateComponentTemplate(template);
        }
      };
      this.componentInstance.addRenderListener(this.renderListener);
      assignProps(this.componentInstance, result.props);
      this.componentInstance.children = result.children;
      try {
        (this.componentInstance as any)._frameworkHydrating?.();
        (this.componentInstance as any)._frameworkRendererAttached?.();
        this.restoreComponentDraft(this.componentInstance);
        this.componentInstance.connectedCallback();
      } catch (error) {
        this.disposeComponent();
        throw error;
      }
    } else {
      // A kept child still takes its place in the id order.
      advanceChildCounter(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
    }
    const instance = this.componentInstance;
    if (this._draft?.snapshot.component?.instance === instance) this.restoreComponentDraft(instance);
    assignProps(instance, result.props);
    instance.children = result.children;
    instance.requestUpdate();
  }

  private _adoptSequence(items: unknown[], keys?: unknown[]) {
    const nodes = this._nodesBetween();
    const pairs = findSequencePairs(nodes);
    if (pairs.length !== items.length) {
      throw new HydrateMismatch('sequence-length', 'sequence', `${items.length} client items`, `${pairs.length} SSR items`);
    }
    this._childParts = [];
    this._partKeys = keys ? [] : this._partKeys;
    for (let i = 0; i < items.length; i++) {
      const [start, end] = pairs[i];
      const part = new NodePart(start, end);
      if (HYDRATION_DEV) { const metadata = hydrationMetadata!.get(this); if (metadata) hydrationMetadata!.set(part, metadata); }
      part._beginHydration();
      this._childParts.push(part);
      if (keys) this._partKeys.push(keys[i]);
      part.update(items[i]);
    }
  }

  private _adoptTemplate(value: TemplateResult) {
    const { fragment: blueprint, parts } = compileTemplate(value);
    try {
      const existing = this._nodesBetween();
      const map = new Map<Node, Node>();
      reconcileNodeLists(blueprint.childNodes, existing, map, 'root', HYDRATION_DEV ? hydrationMetadata!.get(this) : undefined);
      rebindParts(parts, map);
      bindHydrationMetadata(parts, HYDRATION_DEV ? hydrationMetadata!.get(this) : undefined);
      adoptValues(parts, value.values);
      this._cachedTemplateIdentity = templateIdentity(value);
      this._cachedParts = parts;
      if (this.startNode.isConnected) flushStyleAcquisitions();
    } catch (error) {
      disposeFailedParts(parts);
      throw error;
    }
  }

  private _nodesBetween(): Node[] {
    const out: Node[] = [];
    let n: Node | null = this.startNode.nextSibling;
    while (n && n !== this.endNode) {
      out.push(n);
      n = n.nextSibling;
    }
    return out;
  }

  private teardownComponent(instance: any) {
    if (this.renderListener) {
      instance.removeRenderListener(this.renderListener);
      this.renderListener = null;
    }
    try {
      instance.disconnectedCallback();
    } catch (error) {
      console.error('[cossack] Component disconnection failed:', error);
    } finally {
      try {
        if (typeof instance.destroy === 'function') instance.destroy();
      } catch {
      } finally {
        if (getComponentRange(instance) === this.range) setComponentRange(instance, undefined);
        releaseChildId(instance);
        instance._frameworkRendererDetached?.();
      }
    }
  }

  private disposeComponent() {
    if (this.componentInstance) {
      this.teardownComponent(this.componentInstance);
      this.componentInstance = null;
      this._clearTemplateCache();
    }
  }

  private updateComponent(result: ComponentResult) {
    const desiredParent = result.parent || CossackElement.currentRenderingInstance;
    if (this.componentInstance && this.componentInstance.__parent !== desiredParent) {
      this.disposeComponent();
    }
    if (!this.componentInstance) {
      this.componentInstance = new result.clazz();
      this.componentInstance.__parent = desiredParent;
      if (result.serviceScope && typeof (this.componentInstance as any)._setServiceScope === 'function') {
        (this.componentInstance as any)._setServiceScope(result.serviceScope);
      }
      assignChildId(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
      this.renderListener = (template) => {
        this.updateComponentTemplate(template);
      };
      this.componentInstance.addRenderListener(this.renderListener);
      assignProps(this.componentInstance, result.props);
      this.componentInstance.children = result.children;
      try {
        (this.componentInstance as any)._frameworkRendererAttached?.();
        this.restoreComponentDraft(this.componentInstance);
        this.componentInstance.connectedCallback();
      } catch (error) {
        this.disposeComponent();
        throw error;
      }
    } else {
      advanceChildCounter(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
    }
    const instance = this.componentInstance;
    if (this._draft?.snapshot.component?.instance === instance) this.restoreComponentDraft(instance);
    assignProps(instance, result.props);
    instance.children = result.children;
    instance.requestUpdate();
  }

  private updateRepeat(result: RepeatResult) {
    const { items, keyFn, templateFn } = result;
    const oldPartsMap = new Map<unknown, NodePart[]>();
    const unkeyed: NodePart[] = [];
    this._childParts.forEach((part, i) => {
      if (i >= this._partKeys.length) {
        unkeyed.push(part);
        return;
      }
      const key = this._partKeys[i];
      const queue = oldPartsMap.get(key);
      if (queue) queue.push(part);
      else oldPartsMap.set(key, [part]);
    });
    const newParts: NodePart[] = [];
    const newKeys = items.map((item, index) => keyFn(item, index));
    // Remove old rows first, because a move drops focus and reloads iframes.
    const wanted = new Map<unknown, number>();
    for (const key of newKeys) wanted.set(key, (wanted.get(key) ?? 0) + 1);
    const removed = [...unkeyed];
    oldPartsMap.forEach((queue, key) => removed.push(...queue.splice(wanted.get(key) ?? 0)));
    if (removed.length) {
      const gone = new Set(removed);
      this._childParts = this._childParts.filter(part => !gone.has(part));
      this._partKeys = [];
      removed.forEach(part => part.dispose());
    }
    const occurrences = new Map<unknown, number>();
    let duplicateKey = false;
    let insertAfterNode: Node = this.startNode;
    try {
      items.forEach((item, index) => {
        const key = newKeys[index];
        const occurrence = occurrences.get(key) ?? 0;
        occurrences.set(key, occurrence + 1);
        if (occurrence > 0) duplicateKey = true;
        let part = oldPartsMap.get(key)?.shift();
        if (part) {
          if (part.startNode.previousSibling !== insertAfterNode) this.movePart(part, insertAfterNode);
        } else {
          part = this.createChildPart(insertAfterNode);
        }
        // The update can throw, so record the part first.
        newParts.push(part);
        if (this._draft) {
          const draftIndex = nthIndex(this._draft.snapshot.keys, key, occurrence);
          if (draftIndex !== -1) part.restoreDraft(this._draft.snapshot.children[draftIndex], this._draft.context);
        }
        part.update(templateFn(item, index));
        insertAfterNode = part.endNode;
      });
      if (duplicateKey && RENDERER_DEV) {
        console.warn('[cossack/renderer] repeat() received a duplicate key. Keys must be unique; duplicates are matched by position and lose identity when the list reorders.');
      }
      this._childParts = newParts;
      this._partKeys = newKeys;
    } catch (error) {
      disposeFailedParts([...new Set([...this._childParts, ...newParts])]);
      this._childParts = [];
      this._partKeys = [];
      throw error;
    }
  }

  private updateKey(result: KeyResult) {
    if (this._draft && (!this._draft.snapshot.keySet || !Object.is(this._draft.snapshot.key, result.value))) this._draft = undefined;
    const changed = !this._keySet || !Object.is(this._key, result.value);
    this._keySet = true;
    this._key = result.value;
    if (changed) {
      if (this.componentInstance) {
        this.disposeComponent();
      }
      this._clearTemplateCache();
      this.clear();
    }
    this.updateNode(result.template);
  }

  private prepareCacheDrafts() {
    for (const [key, branch] of this._cacheDrafts) {
      if (!branch.context.active || !branch.context.current()) this._cacheDrafts.delete(key);
    }
    if (this._draft && this._draft.context.active && this._draft.context.current()) {
      const { snapshot, context } = this._draft;
      for (const [key, entry] of this._cacheMap) {
        if (key === this._cachedTemplateIdentity) continue;
        disposeFailedParts(entry.parts);
        this._cacheMap.delete(key);
      }
      for (const [key, tree] of snapshot.cached) {
        this._cacheDrafts.set(key, { tree, context });
      }
      if (snapshot.template) this._cacheDrafts.set(snapshot.template.identity, { tree: snapshot.template, context });
    }
  }

  private updateCache(result: TemplateResult) {
    const identity = templateIdentity(result);
    const recovery = this._cacheDrafts.get(identity);
    this._cacheDrafts.delete(identity);
    if (this._cacheCurrent === identity && this._cachedParts) {
      applyDrafts(this._cachedParts, recovery, identity);
      this._cachedParts.forEach((part, i) => {
        part.update(result.values[i]);
      });
      return;
    }

    if (this._cacheCurrent || this._cachedParts) {
      this._stashCurrent();
      if (this._draft) {
        for (const [key, entry] of this._cacheMap) {
          if (key === identity) continue;
          disposeFailedParts(entry.parts);
          this._cacheMap.delete(key);
        }
      }
    }

    const entry = this._cacheMap.get(identity);
    if (entry) {
      this.clear();
      const parent = this.startNode.parentNode;
      if (!parent) return;
      for (const node of entry.nodes) {
        parent.insertBefore(node, this.endNode);
      }
      this._cachedTemplateIdentity = identity;
      this._cachedParts = entry.parts;
      applyDrafts(entry.parts, recovery, identity);
      for (let i = 0; i < result.values.length; i++) {
        if (entry.parts[i]) entry.parts[i]!.update(result.values[i]);
      }
    } else {
      this.clear();
      this.updateNode(result, recovery ?? null);
    }
    this._cacheCurrent = identity;
  }

  private _stashCurrent() {
    if (!this._cachedParts) return;
    const identity = this._cacheCurrent ?? this._cachedTemplateIdentity;
    if (!identity) {
      this._clearTemplateCache();
      this.clear();
      return;
    }
    const nodes = this._nodesBetween();
    const frag = document.createDocumentFragment();
    for (const node of nodes) frag.appendChild(node);
    this._cacheMap.set(identity, { nodes, parts: this._cachedParts });
    // The saved entry owns the parts now, so do not dispose them.
    this._cachedTemplateIdentity = null;
    this._cachedParts = null;
  }

  private updateArray(values: unknown[]) {
    this._partKeys = [];
    const minLength = Math.min(values.length, this._childParts.length);
    for (let i = 0; i < minLength; i++) {
      if (this._draft && this._draft.snapshot.keys.length === 0) this._childParts[i].restoreDraft(this._draft.snapshot.children[i], this._draft.context);
      this._childParts[i].update(values[i]);
    }
    if (values.length > this._childParts.length) {
      let lastNode =
        this._childParts.length > 0 ? this._childParts[this._childParts.length - 1].endNode : this.startNode;
      for (let i = minLength; i < values.length; i++) {
        const part = this.createChildPart(lastNode);
        this._childParts.push(part);
        if (this._draft && this._draft.snapshot.keys.length === 0) part.restoreDraft(this._draft.snapshot.children[i], this._draft.context);
        part.update(values[i]);
        lastNode = part.endNode;
      }
    }
    if (values.length < this._childParts.length) {
      for (let i = this._childParts.length - 1; i >= values.length; i--) {
        const part = this._childParts[i];
        part.dispose();
        this._childParts.pop();
      }
    }
  }

  private createChildPart(insertAfter: Node): NodePart {
    const start = document.createComment('CRP-Item');
    const end = document.createComment('/CRP-Item');
    const next = insertAfter.nextSibling;
    insertAfter.parentNode!.insertBefore(start, next);
    insertAfter.parentNode!.insertBefore(end, next);
    return new NodePart(start, end);
  }

  private movePart(part: NodePart, insertAfter: Node) {
    const parent = insertAfter.parentNode!;
    const nodes: Node[] = [];
    let current: Node | null = part.startNode;
    while (current && current !== part.endNode) {
      nodes.push(current);
      current = current.nextSibling;
    }
    nodes.push(part.endNode);
    const ref = insertAfter.nextSibling;
    nodes.forEach((node) => parent.insertBefore(node, ref));
  }

  private clearChildParts() {
    this._childParts.forEach((part) => part.dispose());
    this._childParts = [];
    this._partKeys = [];
  }

  dispose() {
    this._joinSlot(null);
    this._draft = undefined;
    this._componentDraft = undefined;
    this._cacheDrafts.clear();
    this.clear();
    this._clearTemplateCache();
    if (this._cacheMap.size > 0) {
      for (const entry of this._cacheMap.values()) {
        for (const part of entry.parts) {
          if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
        }
      }
      this._cacheMap.clear();
    }
    this._cacheCurrent = null;
    this.clearChildParts();
    if (this.startNode.parentNode) this.startNode.parentNode.removeChild(this.startNode);
    if (this.endNode.parentNode) this.endNode.parentNode.removeChild(this.endNode);
    if (this.componentInstance) {
      this.teardownComponent(this.componentInstance);
      this.componentInstance = null;
    }
  }

  private updateNode(value: unknown, recovery?: DraftBranch | null) {
    const branch = recovery === undefined
      ? (this._draft?.snapshot.template ? { tree: this._draft.snapshot.template, context: this._draft.context } : undefined)
      : recovery ?? undefined;
    if (!this.startNode.parentNode) return;
    value = unwrapNodeValue(value);
    if (!isUnsafeHTML(value)) this._unsafeHTML = undefined;
    if (isTemplateResult(value)) {
      if (this._cachedTemplateIdentity === templateIdentity(value) && this._cachedParts) {
        applyDrafts(this._cachedParts, branch, templateIdentity(value));
        this._cachedParts.forEach((part, i) => {
          part.update(value.values[i]);
        });
      } else {
        this._clearTemplateCache();
        this.clear();
        const container = document.createDocumentFragment();
        if (branch) pendingDrafts.set(container, branch);
        render(value, container);
        this.startNode.parentNode!.insertBefore(container, this.endNode);
        if (this.startNode.isConnected) flushStyleAcquisitions();
        const cached = containerCache.get(container.firstChild?.childNodes[0] || container);
        if (cached) {
          this._cachedTemplateIdentity = cached.identity;
          this._cachedParts = cached.parts;
        }
      }
    } else if (isUnsafeHTML(value)) {
      if (this._unsafeHTML === value.value && this.startNode.nextSibling !== this.endNode) return;
      this._clearTemplateCache();
      this.clear();
      this._unsafeHTML = value.value;
      const parent = this.startNode.parentNode!;
      const owner = this.startNode.ownerDocument!;
      if (parent instanceof Element && parent.namespaceURI === 'http://www.w3.org/2000/svg'
        && !['foreignObject', 'desc', 'title'].includes(parent.localName)) {
        const context = owner.createElementNS(parent.namespaceURI, parent.localName);
        context.innerHTML = value.value;
        const fragment = owner.createDocumentFragment();
        while (context.firstChild) fragment.appendChild(context.firstChild);
        parent.insertBefore(fragment, this.endNode);
      } else {
        const temp = owner.createElement('template');
        temp.innerHTML = value.value;
        parent.insertBefore(temp.content, this.endNode);
      }
    } else if (isPartDirective(value)) {
      // Only these values go back through `update()`. Others would loop forever.
      this._clearTemplateCache();
      this.clear();
      const container = document.createDocumentFragment();
      render(html`${value}`, container);
      this.startNode.parentNode!.insertBefore(container, this.endNode);
      if (this.startNode.isConnected) flushStyleAcquisitions();
    } else if (value instanceof Node) {
      this._clearTemplateCache();
      this.clear();
      this.startNode.parentNode!.insertBefore(value, this.endNode);
    } else if (value === nothing || value === '' || value === null || value === undefined || value === false) {
      this._clearTemplateCache();
      this.clear();
    } else {
      const text = nodeValueText(value);
      const node = this.startNode.nextSibling;
      if (node && node.nodeType === Node.TEXT_NODE && node.nextSibling === this.endNode) {
        if (node.nodeValue !== text) {
          node.nodeValue = text;
        }
        this._clearTemplateCache();
      } else {
        this._clearTemplateCache();
        this.clear();
        const textNode = document.createTextNode(text);
        this.startNode.parentNode!.insertBefore(textNode, this.endNode);
      }
    }
  }

  private _clearTemplateCache() {
    if (this._cachedParts) {
      for (const part of this._cachedParts) {
        if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
      }
    }
    this._cachedTemplateIdentity = null;
    this._cachedParts = null;
    // Keep `_cacheMap`, because each template switch calls this method.
  }

  clear() {
    let node = this.startNode.nextSibling;
    while (node && node !== this.endNode) {
      const next = node.nextSibling;
      node.parentNode!.removeChild(node);
      node = next;
    }
  }
}

class StylePart implements Part {
  readonly use: StyleUse;
  constructor(anchor: Node, styles: FinalizedStyles) {
    this.use = acquireStyle(styles, anchor);
  }
  update(): void {
    updateStyleRoot(this.use);
  }
  dispose(): void {
    releaseStyle(this.use);
  }
}

const elementSpreads = new WeakMap<Element, Set<SpreadGroup>>();

const reapplySpreadClasses = (element: Element): void => {
  const spreads = elementSpreads.get(element);
  if (spreads) for (const spread of spreads) spread.reapplyClasses();
};

let adopting = false;

const adoptValues = (parts: Part[], values: readonly unknown[]): void => {
  const outer = adopting;
  adopting = true;
  try {
    for (let i = 0; i < values.length; i++) parts[i]?.update(values[i]);
  } finally { adopting = outer; }
};

const untouchedOption = (select: HTMLSelectElement): number => {
  const options = Array.from(select.options);
  const marked = options.findLastIndex((option) => option.hasAttribute('selected'));
  return marked >= 0 ? marked : options.findIndex((option) => !option.disabled);
};

/** Keeps what the user entered before hydration, and sends the events that no listener heard. */
const keepsUserInput = (element: Element, propName: string): boolean => {
  if (!adopting) return false;
  const isSelect = element instanceof HTMLSelectElement;
  const toggles = propName === 'checked';
  if (isSelect) {
    if (propName !== 'value' || element.multiple || element.size > 1 || !element.options.length || element.selectedIndex === untouchedOption(element)) return false;
  } else if (element instanceof HTMLInputElement && toggles) {
    if (element.checked === element.defaultChecked) return false;
  } else if (propName === 'value' && (element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !/^(?:checkbox|radio|hidden|file)$/.test(element.type)))) {
    if (element.value === element.defaultValue) return false;
  } else return false;
  queueMicrotask(() => {
    if (!element.isConnected || (element instanceof HTMLInputElement && element.type === 'radio' && !element.checked)) return;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    if (isSelect || toggles || element !== element.ownerDocument.activeElement) element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return true;
};

class SpreadPart implements Part {
  constructor(readonly group: SpreadGroup, readonly spread: number) {}
  update(value: unknown) {
    this.group.update(this.spread, value);
  }
}

class SpreadGroup {
  private values: unknown[] = [];
  private selectCommit = new SelectValueCommit();
  private previousEntries = new Map<string, unknown>();
  private bindStates = new Map<string, {
    listener: EventListener;
    lastKind: 'value' | 'checked' | null;
    lastValue: unknown;
    boundComponent: unknown;
    boundField: string;
  }>();
  private spreadClasses: string[] = [];
  private eventHandlers = new Map<string, { eventName: string; listener: EventListener; handler: EventListener | undefined }>();
  private templateAttributes = new Map<string, string | null>();

  constructor(public element: Element) {
    for (const attr of Array.from(element.attributes)) {
      this.templateAttributes.set(attr.name.toLowerCase(), attr.value.includes('__CRP_') ? null : attr.value);
    }
  }

  add(): number {
    return this.values.push(undefined) - 1;
  }

  update(spread: number, value: unknown) {
    this.values[spread] = value;
    if (spread === this.values.length - 1) this.commit();
  }

  reapplyClasses() {
    for (const cls of this.spreadClasses) this.element.classList.add(cls);
  }

  private commit() {
    const { entries, classes, events } = mergeSpreads(this.values);
    const selectPending = this.selectCommit.cancel();

    for (const [key, entry] of this.eventHandlers) {
      if (events.has(key)) continue;
      this.element.removeEventListener(entry.eventName, entry.listener);
      this.eventHandlers.delete(key);
    }
    for (const key of this.previousEntries.keys()) {
      if (entries.has(key)) continue;
      if (key.startsWith('.')) {
        const state = this.bindStates.get(key);
        if (state) {
          this.element.removeEventListener((state.listener as any).__eventName, state.listener);
          this.bindStates.delete(key);
        }
        (this.element as any)[key.slice(1)] = undefined;
      } else {
        this.resetAttribute(key.startsWith('?') ? key.slice(1) : key);
      }
    }

    for (const [key, { key: eventKey, value }] of events) this.applyEvent(key, eventKey.slice(1), value);

    for (const [key, val] of entries) {
      if (key.startsWith('.')) {
        const propName = key.slice(1);
        const priorBind = this.bindStates.get(key);
        if (priorBind && !(val instanceof BindResult)) {
          this.element.removeEventListener((priorBind.listener as any).__eventName, priorBind.listener);
          this.bindStates.delete(key);
        }
        const kept = !this.previousEntries.has(key) && val !== nothing && keepsUserInput(this.element, propName);
        if (val === nothing) {
          (this.element as any)[propName] = undefined;
        } else if (kept && !(val instanceof BindResult)) {
          continue;
        } else if (val instanceof BindResult && (propName === 'value' || propName === 'checked')) {
          this.applySpreadBind(key, propName, val);
        } else if (propName === 'value' && (this.element instanceof HTMLSelectElement ||
          this.element instanceof HTMLTextAreaElement || this.element instanceof HTMLInputElement)) {
          const isLive = val instanceof LiveResult;
          const current = isLive ? val.value : val;
          const strValue = current == null ? '' : String(current);
          const previous = this.previousEntries.get(key);
          const previousValue = previous instanceof LiveResult ? previous.value : previous;
          const changed = !this.previousEntries.has(key) || previous instanceof BindResult ||
            previous === nothing || String(previousValue ?? '') !== strValue;
          if (isLive ? this.element.value !== strValue : changed) this.element.value = strValue;
          if (this.element instanceof HTMLSelectElement && (isLive || changed || selectPending)) {
            this.selectCommit.schedule(this.element, strValue);
          }
        } else if (propName === 'checked' && this.element instanceof HTMLInputElement && !(val instanceof LiveResult) && !(val instanceof BindResult)) {
          const previous = this.previousEntries.get(key);
          if (!this.previousEntries.has(key) || typeof previous === 'object' || Boolean(previous) !== Boolean(val)) this.element.checked = Boolean(val);
        } else if (val instanceof LiveResult && (propName === 'value' || propName === 'checked')) {
          const el = this.element as any;
          if (propName === 'checked') {
            const boolValue = Boolean(val.value);
            if (el.checked !== boolValue) el.checked = boolValue;
          } else {
            const strValue = val.value == null ? '' : String(val.value);
            if (el.value !== strValue) el.value = strValue;
          }
        } else if (val instanceof BindResult) {
          (this.element as any)[propName] = resolveField(val.component, val.fieldName);
        } else if (val instanceof LiveResult) {
          (this.element as any)[propName] = val.value;
        } else {
          (this.element as any)[propName] = val;
        }
      } else if (key.startsWith('?')) {
        this.writeAttribute(key.slice(1), val !== nothing && val ? '' : null);
      } else if (val === nothing || val === null || val === undefined || typeof val === 'function') {
        this.writeAttribute(key, null);
      } else if (val instanceof IfDefinedResult) {
        this.writeAttribute(key, val.value === undefined ? null : String(val.value));
      } else if (typeof val === 'boolean') {
        this.writeAttribute(key, serializeBooleanAttribute(key, val));
      } else {
        this.writeAttribute(key, String(val));
      }
    }
    this.applySpreadClass(classes);
    this.previousEntries = entries;
  }

  /** An equal `setAttribute` still restyles the element. */
  private writeAttribute(name: string, next: string | null) {
    if (this.element.getAttribute(name) === next) return;
    if (next === null) this.element.removeAttribute(name);
    else this.element.setAttribute(name, next);
  }

  private resetAttribute(name: string) {
    const value = this.templateAttributes.get(name.toLowerCase());
    if (typeof value === 'string') this.element.setAttribute(name, value);
    else this.element.removeAttribute(name);
  }

  private applyEvent(key: string, eventName: string, val: unknown) {
    let entry = this.eventHandlers.get(key);
    if (val === nothing || (typeof val !== 'function' && !(val instanceof PreventDefaultResult))) {
      if (entry) entry.handler = undefined;
      return;
    }
    let handler: EventListener;
    if (val instanceof PreventDefaultResult) {
      const inner = val.handler;
      const formEl = this.element instanceof HTMLFormElement
        ? this.element
        : (this.element as Element).closest('form');
      if (formEl instanceof HTMLFormElement) {
        if (val.novalidate) {
          formEl.setAttribute('novalidate', '');
        } else {
          formEl.removeAttribute('novalidate');
        }
      }
      handler = (e: Event) => {
        e.preventDefault();
        inner.call(e.currentTarget, e);
      };
    } else {
      handler = val as EventListener;
    }
    if (!entry) {
      const created: { eventName: string; listener: EventListener; handler: EventListener | undefined } = {
        eventName,
        handler: undefined,
        listener: (e: Event) => created.handler?.call(e.currentTarget, e),
      };
      entry = created;
      this.eventHandlers.set(key, entry);
      this.element.addEventListener(eventName, entry.listener);
    }
    entry.handler = handler;
  }

  private applySpreadClass(tokens: string[]) {
    if (tokens.length === this.spreadClasses.length && tokens.every((cls, index) => cls === this.spreadClasses[index])) return;
    for (const cls of this.spreadClasses) {
      this.element.classList.remove(cls);
    }
    for (const cls of tokens) {
      this.element.classList.add(cls);
    }
    if (tokens.length === 0 && !this.templateAttributes.has('class') && this.element.getAttribute('class') === '') {
      this.element.removeAttribute('class');
    }
    this.spreadClasses = tokens;
    if (tokens.length > 0) {
      let spreads = elementSpreads.get(this.element);
      if (!spreads) elementSpreads.set(this.element, spreads = new Set());
      spreads.add(this);
    }
  }

  private applySpreadBind(key: string, propName: 'value' | 'checked', bind: BindResult) {
    const el = this.element as any;
    const component = bind.component;

    const current = resolveField(component, bind.fieldName);
    let state = this.bindStates.get(key);
    if (propName === 'checked') {
      const boolValue = Boolean(current);
      if (!state || state.lastKind !== 'checked' || state.lastValue !== boolValue) {
        el.checked = boolValue;
      }
    } else {
      const strValue = current == null ? '' : String(current);
      if (
        !state ||
        state.lastKind !== 'value' ||
        String(state.lastValue) !== strValue ||
        (this.element instanceof HTMLSelectElement && el.value !== strValue)
      ) {
        el.value = strValue;
      }
    }

    const eventName = bindEventFor(this.element, propName);
    const stale = !!state && (
      state.boundComponent !== component ||
      state.boundField !== bind.fieldName ||
      (state.listener as any).__eventName !== eventName
    );
    if (state && stale) {
      this.element.removeEventListener((state.listener as any).__eventName, state.listener);
      this.bindStates.delete(key);
      state = undefined;
    }
    if (!state) {
      const listener = (e: Event) => {
        const source = e.currentTarget as Element & Record<string, any>;
        const next = propName === 'checked' ? !!source[propName] : source[propName];
        if (component) setField(component, bind.fieldName, next);
      };
      (listener as any).__eventName = eventName;
      this.element.addEventListener(eventName, listener);
      state = {
        listener,
        lastKind: propName,
        lastValue: propName === 'checked' ? Boolean(current) : (current == null ? '' : String(current)),
        boundComponent: component,
        boundField: bind.fieldName,
      };
      this.bindStates.set(key, state);

      if (propName === 'value') {
        reapplySelectValueAfterChildren(
          this.element,
          () => this.bindStates.get(key) === state,
          () => resolveField(state!.boundComponent, state!.boundField),
        );
      }
    } else {
      state.lastKind = propName;
      state.lastValue = propName === 'checked' ? Boolean(current) : (current == null ? '' : String(current));
    }
  }
}

class AttributeInterpolation {
  private values: unknown[];
  private written: string | null | undefined = undefined;

  constructor(public element: Element, private name: string, private domName: string, private segments: string[]) {
    this.values = Array.from({ length: segments.length - 1 });
  }

  update(position: number, value: unknown) {
    this.values[position] = value;
    if (position === this.values.length - 1) this.commit();
  }

  private commit() {
    let next: string | null = null;
    if (!this.values.includes(nothing)) {
      next = this.segments[0];
      for (let i = 0; i < this.values.length; i++) next += attributeValueText(this.values[i]) + this.segments[i + 1];
    }
    const current = this.written === undefined ? this.element.getAttribute(this.domName) : this.written;
    this.written = next;
    if (next === current) return;
    if (next === null) this.element.removeAttribute(this.domName);
    else this.element.setAttribute(this.name, next);
    if (this.name === 'class') reapplySpreadClasses(this.element);
  }
}

class InterpolatedAttributePart implements Part {
  constructor(readonly attribute: AttributeInterpolation, readonly position: number) {}
  update(value: unknown) {
    this.attribute.update(this.position, value);
  }
}

class AttributePart implements Part {
  private selectCommit = new SelectValueCommit();
  private lastFormValue: unknown = undefined;
  private lastFormKind: 'value' | 'checked' | null = null;
  private writtenAttribute: string | null | undefined = undefined;
  private bindListener: ((e: Event) => void) | null = null;
  private eventHandler: EventListener | undefined = undefined;
  private eventListener: EventListener | null = null;
  private eventListenerTarget: Element | null = null;
  private boundPropName: string | null = null;
  private boundComponent: unknown = null;
  private boundFieldName: string | null = null;

  private _detachBindListener() {
    if (!this.bindListener) return;
    const prev = this.bindListener as any;
    this.element.removeEventListener(prev.__eventName, prev);
    this.bindListener = null;
    this.boundPropName = null;
    this.boundComponent = null;
    this.boundFieldName = null;
  }

  constructor(
    public element: Element,
    public name: string,
    private domName: string = name,
  ) {}
  update(value: unknown) {
    this.commit(value);
  }
  /** The user or other code can change the attribute, so write only a new value. */
  private writeAttribute(name: string, domName: string, next: string | null) {
    if (next === this.writtenAttribute) return;
    this.writtenAttribute = next;
    if (next === null) {
      // SVG attribute names keep their case.
      this.element.removeAttribute(name);
      if (domName !== name && this.element.hasAttribute(domName)) this.element.removeAttribute(domName);
    } else this.element.setAttribute(name, next);
    if (this.name === 'class') reapplySpreadClasses(this.element);
  }
  private commit(value: unknown) {
    const selectPending = this.selectCommit.cancel();
    if (value === nothing) {
      if (this.bindListener) this._detachBindListener();
      if (this.name.startsWith('@')) {
        this.eventHandler = undefined;
        this.element.removeAttribute(this.domName);
      } else if (this.name.startsWith('.')) {
        const propName = this.name.slice(1);
        (this.element as any)[propName] = undefined;
        this.lastFormKind = null;
        this.lastFormValue = undefined;
        this.element.removeAttribute(this.domName);
      } else if (this.name.startsWith('?')) {
        this.writeAttribute(this.name.slice(1), this.name.slice(1), null);
        if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
      } else {
        this.writeAttribute(this.name, this.domName, null);
      }
      return;
    }
    let isLive = false;
    if (value instanceof LiveResult) {
      isLive = true;
      value = value.value;
    }
    let isIfDefined = false;
    if (value instanceof IfDefinedResult) {
      isIfDefined = true;
      value = value.value;
    }
    if (value instanceof BindResult) {
      this.updateBind(value);
      return;
    }
    if (this.bindListener) {
      this._detachBindListener();
    }
    if (this.name === 'ref') {
      if (typeof value === 'function') {
        (value as (...args: any[]) => void)(this.element);
      } else if (value && typeof value === 'object' && 'value' in value) {
        (value as { value: unknown }).value = this.element;
      }
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
      return;
    }

    if (this.name.startsWith('@')) {
      const eventName = this.name.slice(1);
      if (!this.eventListener || this.eventListenerTarget !== this.element) {
        const listener = (e: Event) => {
          const current = this.eventHandler;
          if (typeof current === 'function') current.call(e.currentTarget, e);
        };
        this.eventListener = listener;
        this.eventListenerTarget = this.element;
        this.element.addEventListener(eventName, listener);
      }
      let resolved = value;
      if (resolved instanceof PreventDefaultResult) {
        const inner = resolved.handler;
        const formEl = this.element instanceof HTMLFormElement
          ? this.element
          : (this.element as Element).closest('form');
        if (formEl instanceof HTMLFormElement) {
          if (resolved.novalidate) {
            formEl.setAttribute('novalidate', '');
          } else {
            formEl.removeAttribute('novalidate');
          }
        }
        resolved = (e: Event) => {
          e.preventDefault();
          inner.call(e.currentTarget, e);
        };
      }
      this.eventHandler = typeof resolved === 'function' ? resolved as EventListener : undefined;
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
    } else if (this.name.startsWith('.')) {
      const propName = this.name.slice(1);
      const isFormProp =
        propName === 'value' || propName === 'checked'
          ? this.element instanceof HTMLInputElement ||
            this.element instanceof HTMLTextAreaElement ||
            this.element instanceof HTMLSelectElement
          : false;
      if (isFormProp) {
        if (this.lastFormKind === null && keepsUserInput(this.element, propName)) {
          this.lastFormKind = propName as 'value' | 'checked';
          this.lastFormValue = propName === 'checked' ? Boolean(value) : value == null ? '' : String(value);
        } else if (propName === 'checked') {
          const boolValue = Boolean(value);
          const shouldWrite = isLive
            ? (this.element as any).checked !== boolValue
            : this.lastFormKind !== 'checked' || this.lastFormValue !== boolValue;
          if (shouldWrite) {
            (this.element as any).checked = boolValue;
            this.lastFormValue = boolValue;
            this.lastFormKind = 'checked';
          }
        } else {
          const strValue = value == null ? '' : String(value);
          const shouldWrite = isLive
            ? (this.element as any).value !== strValue
            : this.lastFormKind !== 'value' || String(this.lastFormValue) !== strValue;
          if (shouldWrite) {
            (this.element as any).value = strValue;
            this.lastFormValue = strValue;
            this.lastFormKind = 'value';
          }
          if (this.element instanceof HTMLSelectElement && (isLive || shouldWrite || selectPending)) {
            this.selectCommit.schedule(this.element, strValue);
          }
        }
      } else {
        (this.element as any)[propName] = value;
      }
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
    } else if (this.name.startsWith('?')) {
      const attrName = this.name.slice(1);
      this.writeAttribute(attrName, attrName, value ? '' : null);
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
    } else if (isIfDefined) {
      this.writeAttribute(this.name, this.domName, value === undefined ? null : String(value));
    } else if (value === null || value === undefined) {
      this.writeAttribute(this.name, this.domName, null);
    } else if (typeof value === 'boolean') {
      this.writeAttribute(this.name, this.domName, serializeBooleanAttribute(this.name, value));
    } else {
      this.writeAttribute(this.name, this.domName, attributeValueText(value));
    }
  }

  private updateBind(bind: BindResult) {
    const propName = this.name.startsWith('.') ? this.name.slice(1) : this.name;
    if (propName !== 'value' && propName !== 'checked') {
      (this.element as any)[propName] = resolveField(bind.component, bind.fieldName);
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
      if (this.bindListener) {
        this._detachBindListener();
      }
      return;
    }

    const el = this.element as any;
    const component = bind.component as any;

    const current = resolveField(component, bind.fieldName);
    if (this.lastFormKind === null && keepsUserInput(this.element, propName)) {
      this.lastFormKind = propName;
      this.lastFormValue = propName === 'checked' ? Boolean(current) : current == null ? '' : String(current);
    } else if (propName === 'checked') {
      const boolValue = Boolean(current);
      if (this.lastFormKind !== 'checked' || this.lastFormValue !== boolValue) {
        el.checked = boolValue;
        this.lastFormValue = boolValue;
        this.lastFormKind = 'checked';
      }
    } else {
      const strValue = current == null ? '' : String(current);
      if (
        this.lastFormKind !== 'value' ||
        String(this.lastFormValue) !== strValue ||
        (this.element instanceof HTMLSelectElement && el.value !== strValue)
      ) {
        el.value = strValue;
        this.lastFormValue = strValue;
        this.lastFormKind = 'value';
      }
    }

    const eventName = bindEventFor(this.element, propName);
    if (
      this.bindListener &&
      (this.boundPropName !== propName ||
        this.boundComponent !== component ||
        this.boundFieldName !== bind.fieldName ||
        (this.bindListener as any).__eventName !== eventName)
    ) {
      this._detachBindListener();
    }
    if (!this.bindListener) {
      const listener = (e: Event) => {
        // `target` can be a child element.
        const source = e.currentTarget as Element & Record<string, any>;
        const next = propName === 'checked' ? !!source[propName] : source[propName];
        if (component) setField(component, bind.fieldName, next);
      };
      (listener as any).__eventName = eventName;
      this.bindListener = listener;
      this.boundPropName = propName;
      this.boundComponent = component;
      this.boundFieldName = bind.fieldName;
      this.element.addEventListener(eventName, listener);

      if (propName === 'value') {
        const activeListener = listener;
        reapplySelectValueAfterChildren(
          this.element,
          () => this.bindListener === activeListener,
          () => resolveField(this.boundComponent, this.boundFieldName!),
        );
      }
    }

    if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
  }
}

interface RawTextState {
  tag: string;
  segments: string[];
  values: unknown[];
}

class RawTextPart implements Part {
  constructor(public element: Element, private state: RawTextState, private position: number) {}

  update(value: unknown) {
    const { tag, segments, values } = this.state;
    values[this.position] = value;
    let text = segments[0];
    for (let i = 0; i < values.length; i++) text += rawTextContent(tag, values[i]) + segments[i + 1];
    if (this.element.textContent !== text) this.element.textContent = text;
  }
}

class SelectValueCommit {
  private pending: object | null = null;

  cancel(): boolean {
    const hadPending = this.pending !== null;
    this.pending = null;
    return hadPending;
  }

  schedule(element: HTMLSelectElement, value: string): void {
    const token = {};
    this.pending = token;
    queueMicrotask(() => {
      if (this.pending !== token) return;
      this.pending = null;
      if (element.value !== value) element.value = value;
    });
  }
}

/** The options render later, and a select ignores a value that has no option. */
const reapplySelectValueAfterChildren = (
  element: Element,
  isActive: () => boolean,
  readValue: () => unknown,
): void => {
  if (!(element instanceof HTMLSelectElement)) return;
  queueMicrotask(() => {
    if (!isActive()) return;
    const current = readValue();
    const value = current == null ? '' : String(current);
    if (element.value !== value) element.value = value;
  });
};

const bindEventFor = (element: Element, propName: string): string => {
  if (element instanceof HTMLSelectElement) return 'change';
  if (element instanceof HTMLTextAreaElement) return 'input';
  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase();
    if (propName === 'checked' || type === 'checkbox' || type === 'radio' || type === 'range') {
      return 'change';
    }
    return 'input';
  }
  return 'input';
};

const containerCache = new WeakMap<Node, { identity: object; parts: Part[] }>();

const templateElements = new WeakMap<object, HTMLTemplateElement>();
const getTemplateElement = (result: TemplateResult, { strings, bindings }: TemplateAnalysis): HTMLTemplateElement => {
  const identity = templateIdentity(result);
  const cached = templateElements.get(identity);
  if (cached && cached.ownerDocument === document) return cached;

  let htmlString = '';
  for (let i = 0; i < strings.length - 1; i++) {
    const binding = bindings[i];
    if (binding.kind === 'attribute' && binding.start && binding.name === '...') {
      // The parser keeps only the first of two attributes with the same name.
      const str = strings[i];
      htmlString += `${str.slice(0, binding.prefixStart)}crp-spread-${i}${str.slice(binding.prefixStart + 3)}`;
    } else {
      htmlString += strings[i];
    }
    const kind = binding.kind;
    if (kind === 'node') htmlString += `<!--CRP_${i}-->`;
    else if (kind === 'attribute' || kind === 'raw-text') htmlString += `__CRP_${i}__`;
  }
  htmlString += strings[strings.length - 1];

  const template = document.createElement('template');
  if (result['_$litType$'] === 2) {
    // Keep it in the inert document. In the page, `<use>` would load the placeholder URL.
    template.innerHTML = `<svg>${htmlString}</svg>`;
    const svgRoot = template.content.firstElementChild as SVGSVGElement | null;
    template.content.replaceChildren(...(svgRoot ? Array.from(svgRoot.childNodes) : []));
  } else {
    template.innerHTML = htmlString;
  }
  templateElements.set(identity, template);
  return template;
};

const compileTemplate = (result: TemplateResult): { fragment: Node; parts: Part[] } => {
  const parts: Part[] = [];
  const analysis = analysisFor(result);
  const { bindings } = analysis;

  // The HTML parser changes attribute names to lowercase.
  const authoredName = (index: number, domName: string): string => {
    const binding = bindings[index];
    return binding?.kind === 'attribute' && /^[.@?]/.test(binding.name) ? binding.name : domName;
  };
  const isSpread = (index: number): boolean => {
    const binding = bindings[index];
    return binding?.kind === 'attribute' && binding.name === '...';
  };
  const spreadGroups = new Map<Element, SpreadGroup>();

  const template = getTemplateElement(result, analysis);
  const instance = template.content.cloneNode(true);

  const walker = document.createTreeWalker(instance, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  let currentNode: Node | null;

  const nodes: Node[] = [];
  while ((currentNode = walker.nextNode())) {
    nodes.push(currentNode);
  }

  nodes.forEach((node) => {
    if (node.nodeType === Node.COMMENT_NODE) {
      const match = node.nodeValue?.match(/^CRP_(\d+)$/);
      if (match) {
        const index = parseInt(match[1]);
        const endNode = document.createComment('/CRP');
        node.parentNode!.insertBefore(endNode, node.nextSibling);
        const part = new NodePart(node as Comment, endNode);
        parts[index] = part;
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;

      if (RAW_TEXT_TAGS.has(el.localName)) {
        const text = el.textContent ?? '';
        const matches = [...text.matchAll(/__CRP_(\d+)__/g)].filter((m) => bindings[Number(m[1])]?.kind === 'raw-text');
        if (matches.length > 0) {
          const segments: string[] = [];
          let lastEnd = 0;
          for (const m of matches) {
            segments.push(text.slice(lastEnd, m.index));
            lastEnd = m.index! + m[0].length;
          }
          segments.push(text.slice(lastEnd));
          const shared = { tag: el.localName, segments, values: new Array<unknown>(matches.length).fill(undefined) };
          matches.forEach((m, position) => {
            parts[Number(m[1])] = new RawTextPart(el, shared, position);
          });
          el.textContent = segments.join('');
        }
      }

      Array.from(el.attributes).forEach((attr) => {
        const allMatches = [...attr.value.matchAll(/__CRP_(\d+)__/g)];
        if (allMatches.length === 0) return;
        const indices = allMatches.map((m) => parseInt(m[1]));
        if (indices.some((index) => parts[index])) return;
        const first = bindings[indices[0]];

        if (isSpread(indices[0])) {
          if (indices.length === 1) {
            let group = spreadGroups.get(el);
            if (!group) spreadGroups.set(el, group = new SpreadGroup(el));
            parts[indices[0]] = new SpreadPart(group, group.add());
          }
          el.removeAttribute(attr.name);
          return;
        }

        if (indices.length === 1 && !(first?.kind === 'attribute' && interpolatesText(first))) {
          parts[indices[0]] = new AttributePart(el, authoredName(indices[0], attr.name), attr.name);
          return;
        }

        const segments: string[] = [];
        let lastEnd = 0;
        for (const m of allMatches) {
          segments.push(attr.value.slice(lastEnd, m.index));
          lastEnd = m.index! + m[0].length;
        }
        segments.push(attr.value.slice(lastEnd));
        const attribute = new AttributeInterpolation(el, authoredName(indices[0], attr.name), attr.name, segments);
        indices.forEach((index, position) => {
          parts[index] = new InterpolatedAttributePart(attribute, position);
        });
      });
    }
  });

  const styles = result.__cossackScope === undefined ? undefined : stylesForScope(result.__cossackScope);
  if (styles) {
    let anchor = instance.firstChild;
    while (anchor && isFiller(anchor)) anchor = anchor.nextSibling;
    if (anchor) parts[result.strings.length - 1] = new StylePart(anchor, styles);
  }

  return { fragment: instance, parts };
};

export const render = (result: TemplateResult, container: Node) => {
  const draft = pendingDrafts.get(container);
  pendingDrafts.delete(container);
  const existing = containerCache.get(container);
  const identity = templateIdentity(result);
  if (existing && existing.identity === identity) {
    applyDrafts(existing.parts, draft, identity);
    existing.parts.forEach((part, i) => {
      part.update(result.values[i]);
    });
    return;
  }
  if (existing) {
    containerCache.delete(container);
    for (const part of existing.parts) {
      if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
    }
  }

  const { fragment, parts } = compileTemplate(result);
  applyDrafts(parts, draft, identity);
  const values = result.values;

  try {
    for (let i = 0; i < values.length; i++) {
      if (parts[i]) {
        parts[i].update(values[i]);
      }
    }

    if (typeof ShadowRoot !== 'undefined' && container instanceof ShadowRoot) {
      for (let child = container.firstChild; child;) {
        const next = child.nextSibling;
        if (!isManagedStyle(child)) container.removeChild(child);
        child = next;
      }
    } else if (typeof HTMLElement !== 'undefined' && container instanceof HTMLElement) {
      container.innerHTML = '';
    } else {
      while (container.firstChild) {
        container.removeChild(container.firstChild);
      }
    }
    container.appendChild(fragment);

    containerCache.set(container, { identity, parts });
  } catch (error) {
    disposeFailedParts(parts);
    throw error;
  }
  if (container.isConnected) flushStyleAcquisitions();
};

type HydrateMismatchCategory = 'text-content' | 'sequence-length' | 'missing-node' | 'element-tag' | 'element-namespace' | 'node-type'
  | 'unexpected-node' | 'missing-part-anchor' | 'missing-part-element';

class HydrateMismatch extends Error {
  constructor(
    readonly category: HydrateMismatchCategory,
    readonly path: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`${category} at ${path}: expected ${expected}; found ${actual}`);
  }
}

const describeNode = (n: Node | undefined): string => {
  if (!n) return '<none>';
  if (n.nodeType === Node.ELEMENT_NODE) return `<${(n as Element).nodeName.toLowerCase()}>`;
  if (n.nodeType === Node.COMMENT_NODE) return 'comment';
  if (n.nodeType === Node.TEXT_NODE) return 'text';
  return `nodeType:${n.nodeType}`;
};

const reportHydrationMismatch = (
  mismatch: HydrateMismatch,
  boundary: 'root' | 'component',
  component?: string,
  metadata?: HydrationDiagnosticMetadata,
  action = 'full-render-fallback',
) => {
  if (!HYDRATION_DEV || metadata?.expectedClientOnly) return;
  component = component ?? metadata?.component;
  const safePath = metadata?.statePath && /^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*|\[\d+\])*$/.test(metadata.statePath) ? metadata.statePath.slice(0, 160) : undefined;
  const file = metadata?.source?.file;
  const source = typeof file === 'string' && file.length <= 240 && !file.startsWith('/') && !file.includes('\\') && !file.split('/').includes('..') && !/^[a-zA-Z]+:/.test(file)
    ? { file, ...(Number.isSafeInteger(metadata?.source?.line) && metadata!.source!.line! > 0 ? { line: metadata!.source!.line } : {}), ...(Number.isSafeInteger(metadata?.source?.column) && metadata!.source!.column! > 0 ? { column: metadata!.source!.column } : {}) } : undefined;
  const safeComponent = component?.replace(/[^a-zA-Z0-9_$]/g, '_').slice(0, 80);
  console.warn({
    event: 'cossack.hydration.mismatch',
    boundary,
    ...(safeComponent ? { component: safeComponent } : {}),
    ...(source ? { source } : {}),
    ...(safePath ? { statePath: safePath } : {}),
    category: mismatch.category,
    path: mismatch.path,
    expected: mismatch.expected,
    actual: mismatch.actual,
    action,
  });
};

/** `minifyHtml` removes these nodes, so skip them. */
const isFiller = (n: Node): boolean => {
  if (n.nodeType === Node.TEXT_NODE) return (n.nodeValue || '').trim() === '';
  if (n.nodeType === Node.COMMENT_NODE) {
    const v = n.nodeValue || '';
    return !/^CRP_\d+$/.test(v) && v !== '/CRP' && v !== 'CSA-S' && v !== 'CSA-E';
  }
  return false;
};

const findSequencePairs = (nodes: Node[]): [Comment, Comment][] => {
  const pairs: [Comment, Comment][] = [];
  const stack: Comment[] = [];
  for (const n of nodes) {
    if (n.nodeType !== Node.COMMENT_NODE) continue;
    const v = n.nodeValue;
    if (v === 'CSA-S') {
      stack.push(n as Comment);
    } else if (v === 'CSA-E') {
      const start = stack.pop();
      if (start && stack.length === 0) {
        pairs.push([start, n as Comment]);
      }
    }
  }
  return pairs;
};

const domHydrationPath = (node: Node): string => {
  const parts: string[] = [];
  for (let current: Node | null = node; current?.parentNode && parts.length < 12; current = current.parentNode) {
    const index = Array.prototype.indexOf.call(current.parentNode.childNodes, current);
    parts.unshift(`${current.nodeType === Node.ELEMENT_NODE ? (current as Element).nodeName.toLowerCase() : 'node'}[${index}]`);
  }
  return `root/${parts.join('/')}`;
};

const reconcileNodeLists = (
  bpNodes: NodeListOf<ChildNode> | Node[],
  exNodes: Node[],
  map: Map<Node, Node>,
  path = 'root',
  metadata?: HydrationDiagnosticMetadata & { boundary?: 'root' | 'component' },
) => {
  let ei = 0;
  for (let bi = 0; bi < bpNodes.length; bi++) {
    const bpNode = bpNodes[bi];
    if (isFiller(bpNode)) continue;
    while (ei < exNodes.length && isFiller(exNodes[ei])) ei++;
    const exNode = exNodes[ei];
    const nodePath = `${path}/${bpNode.nodeType === Node.ELEMENT_NODE ? (bpNode as Element).nodeName.toLowerCase() : 'node'}[${bi}]`;
    if (!exNode) throw new HydrateMismatch('missing-node', nodePath, describeNode(bpNode), '<none>');
    if (bpNode.nodeType === Node.ELEMENT_NODE) {
      if (exNode.nodeType !== Node.ELEMENT_NODE || bpNode.nodeName !== exNode.nodeName) {
        throw new HydrateMismatch('element-tag', nodePath, describeNode(bpNode), describeNode(exNode));
      }
      if ((bpNode as Element).namespaceURI !== (exNode as Element).namespaceURI) {
        throw new HydrateMismatch('element-namespace', nodePath, describeNode(bpNode), describeNode(exNode));
      }
      map.set(bpNode, exNode);
      if (RAW_TEXT_TAGS.has((bpNode as Element).localName)) {
        ei++;
        continue;
      }
      reconcileNodeLists(
        bpNode.childNodes,
        Array.from(exNode.childNodes),
        map,
        `${path}/${bpNode.nodeName.toLowerCase()}[${bi}]`,
        metadata,
      );
    } else {
      if (bpNode.nodeType !== exNode.nodeType) {
        throw new HydrateMismatch('node-type', nodePath, describeNode(bpNode), describeNode(exNode));
      }
      if (bpNode.nodeType === Node.TEXT_NODE && bpNode.nodeValue !== exNode.nodeValue) {
        if (HYDRATION_DEV) reportHydrationMismatch(new HydrateMismatch('text-content', nodePath, 'text', 'text'), metadata?.boundary ?? 'root', undefined, metadata, 'text-reconcile');
        exNode.nodeValue = bpNode.nodeValue;
      }
      map.set(bpNode, exNode);
    }
    ei++;
    if (bpNode.nodeType === Node.COMMENT_NODE && /^CRP_\d+$/.test(bpNode.nodeValue || '')) {
      let depth = 1;
      while (ei < exNodes.length && depth > 0) {
        const cur = exNodes[ei];
        if (cur.nodeType === Node.COMMENT_NODE) {
          if (/^CRP_\d+$/.test(cur.nodeValue || '')) depth++;
          else if (cur.nodeValue === '/CRP') {
            depth--;
            if (depth === 0) break;
          }
        }
        ei++;
      }
    }
  }
  // Extra nodes, for example from a browser extension, would stay forever.
  while (ei < exNodes.length && isFiller(exNodes[ei])) ei++;
  if (ei < exNodes.length) {
    throw new HydrateMismatch('unexpected-node', `${path}/node[${ei}]`, 'end of template', describeNode(exNodes[ei]));
  }
};

const rebindParts = (parts: Part[], map: Map<Node, Node>) => {
  for (const part of parts) {
    if (!part) continue;
    if (part instanceof NodePart) {
      const start = map.get(part.startNode);
      const end = map.get(part.endNode);
      if (!start || !end) throw new HydrateMismatch('missing-part-anchor', 'part', 'start and end anchors', 'missing anchor');
      part.startNode = start as Comment;
      part.endNode = end as Comment;
      part._beginHydration();
    } else if (part instanceof AttributePart || part instanceof RawTextPart) {
      const el = map.get(part.element);
      if (!el) throw new HydrateMismatch('missing-part-element', 'part', 'attribute element', 'missing element');
      part.element = el as Element;
    } else if (part instanceof SpreadPart) {
      if (part.spread !== 0) continue;
      const el = map.get(part.group.element);
      if (!el) throw new HydrateMismatch('missing-part-element', 'part', 'attribute element', 'missing element');
      part.group.element = el as Element;
    } else if (part instanceof InterpolatedAttributePart) {
      if (part.position !== 0) continue;
      const el = map.get(part.attribute.element);
      if (!el) throw new HydrateMismatch('missing-part-element', 'part', 'attribute element', 'missing element');
      part.attribute.element = el as Element;
    } else if (part instanceof StylePart) {
      const anchor = map.get(part.use.anchor);
      if (anchor) part.use.anchor = anchor;
    }
  }
};

const renderedChildren = (container: Node): Node[] =>
  Array.from(container.childNodes).filter((node) => !isManagedStyle(node));

/** Adopts the server HTML. Renders again when the HTML does not match the template. */
export const hydrate = (result: TemplateResult, container: Node, metadata?: HydrationDiagnosticMetadata) => {
  if (renderedChildren(container).length === 0) {
    return render(result, container);
  }
  const cached = containerCache.get(container);
  const identity = templateIdentity(result);
  if (cached && cached.identity === identity) {
    cached.parts.forEach((part, i) => part.update(result.values[i]));
    return;
  }
  if (cached) {
    containerCache.delete(container);
    for (const part of cached.parts) {
      if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
    }
  }

  let parts: Part[] = [];
  try {
    const { fragment: blueprint, parts: compiled } = compileTemplate(result);
    parts = compiled;
    const map = new Map<Node, Node>();
    reconcileNodeLists(blueprint.childNodes, renderedChildren(container), map, 'root', HYDRATION_DEV ? metadata : undefined);
    rebindParts(parts, map);
    bindHydrationMetadata(parts, metadata);
    adoptValues(parts, result.values);
  } catch (e) {
    disposeFailedParts(parts);
    if (e instanceof HydrateMismatch) {
      if (HYDRATION_DEV) reportHydrationMismatch(e, 'root', undefined, metadata);
      return render(result, container);
    }
    throw e;
  }

  containerCache.set(container, { identity, parts });
  if (container.isConnected) flushStyleAcquisitions();
};
