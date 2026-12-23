import { serializeFormValues } from './ssr-form-values';
import { getTemplateAnalysis, RAW_TEXT_TAGS, tokenizeHtml, type AttributeBinding, type TemplateAnalysis } from './template-analysis';
import { recordStyleScope, stylesForScope, type FinalizedStyles } from './style-runtime';
import { acquireStyle, flushStyleAcquisitions, isManagedStyle, releaseStyle, updateStyleRoot, type StyleUse } from './style-registry';
import { ComponentResult, isComponentResult } from './component';
import { compileComponentTags, mayContainComponentTags, type ComponentPlan, type TemplatePlan, type TemplateSlot } from './component-tags';
import { CossackElement, pushCurrentInstance, popCurrentInstance, getComponentRange, setComponentRange, type ComponentRange } from './cossack-element';
import { LiveResult, RepeatResult, KeyResult, BindResult, PreventDefaultResult, IfDefinedResult, GuardResult, CacheResult, resolveField, setField } from './directives';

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

  /** Component that created this template. Used for Light DOM style ownership. */
  public __cossackOwner?: CossackElement;
  /** Scope applied only to elements statically owned by this template. */
  public __cossackScope?: string;
}

export type SVGTemplateResult = TemplateResult<2>;

/** The types template diagnostics check bindings against; see attributes.ts. */
export type { TemplateTypeMap } from './attributes';

/** A template result owned by the component that is rendering, as `html` and `svg` create it. */
const ownedTemplate = <T extends TemplateResultType>(strings: TemplateStringsArray, values: unknown[], type: T): TemplateResult<T> => {
  const result = new TemplateResult(strings, values, type);
  const owner = CossackElement.currentRenderingInstance;
  if (owner) {
    result.__cossackOwner = owner;
    result.__cossackScope = owner._getStyleScopeId();
  }
  return result;
};

// The component-tag plan of each call site's strings, or null without tags.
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

/** The component() result of one component tag. */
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
      // `nothing` in an interpolated value removes it, as for an attribute.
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

/** Lit-compatible sentinel that removes the value in its binding context. */
export const nothing: unique symbol = Symbol.for('cossack-nothing');

// A supplied object gets its own overload so an optional union discriminator can
// contextually type callbacks without the optional parameter's undefined branch.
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

// --- SSR Implementation ---

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
const NEEDS_ESCAPE = /[&<>"']/;
const ESCAPED_CHARS = /[&<>"']/g;

// SSR escapes every text and attribute value, and most need no change: test
// once, then escape in a single pass (about 5x faster than five replaces).
export const escapeHtml = (unsafe: unknown): string => {
  const str = String(unsafe);
  return NEEDS_ESCAPE.test(str) ? str.replace(ESCAPED_CHARS, (ch) => HTML_ESCAPES[ch]) : str;
};

/**
 * Text for a node-position value that is not a template, list, directive or
 * DOM node. Shared by SSR and the client so both render the same thing:
 * functions render nothing (their source must never leak into the page) and
 * any other object renders as `String(value)`, e.g. `[object Promise]` for a
 * forgotten `await`.
 */
const nodeValueText = (value: unknown): string => typeof value === 'function' ? '' : String(value);

/**
 * Unwrap value directives that only make sense as their inner value when they
 * land in a node position (`live`, `ifDefined`, `bind`).
 */
const unwrapNodeValue = (value: unknown): unknown => {
  for (;;) {
    if (value instanceof LiveResult || value instanceof IfDefinedResult) value = value.value;
    else if (value instanceof BindResult) value = resolveField(value.component, value.fieldName);
    else return value;
  }
};

/**
 * Text an attribute binding contributes to its value, identical on SSR (before
 * escaping) and the client. `null`/`undefined`/`nothing` contribute nothing,
 * functions never leak their source, and everything else, including arrays
 * and templates, is `String(value)` (`a,b`, `[object Object]`), the same as
 * Lit. Templates are never rendered as markup inside an attribute.
 */
const attributeValueText = (value: unknown): string => {
  value = unwrapNodeValue(value);
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return '';
  return String(value);
};

/**
 * True when a binding adds text to an attribute value with static text or
 * other bindings (`class="btn ${kind}"`), so attributeValueText applies and
 * `nothing` removes the attribute. False when the binding is the whole value
 * (`title=${x}`) or has a `.`, `?` or `@` prefix, is `ref` or a spread: those
 * always take the attribute's whole value.
 */
const interpolatesText = (binding: AttributeBinding): boolean =>
  !binding.whole && !/^[.?@]/.test(binding.name) && binding.name !== 'ref' && binding.name !== '...';

/** Values a client NodePart's `update()` dispatches to a dedicated handler. */
const isPartDirective = (value: unknown): boolean =>
  isComponentResult(value) || Array.isArray(value) || value instanceof RepeatResult ||
  value instanceof KeyResult || value instanceof GuardResult || value instanceof CacheResult;

/**
 * Give a client-rendered child the next free `parent:n` id. Ids follow render
 * order, so a first render (and hydration) matches SSR, but an id a live
 * sibling still holds is skipped: `${cond ? component(A) : null}${component(B)}`
 * must not hand A the id B kept from a render where A was absent.
 */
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

/** Child slots, by parent, that the subtree being updated takes: one per component it renders. */
type ChildSlots = Map<CossackElement, number>;
let recording: { slots: ChildSlots | null } | null = null;
const recordChildSlot = (parent: CossackElement, count = 1): void => {
  if (!recording) return;
  const slots = recording.slots ??= new Map();
  slots.set(parent, (slots.get(parent) ?? 0) + count);
};

/** Update a subtree and return the child slots it took, for a later render that leaves it as it is. */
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

/**
 * A subtree left as it is takes the same slots its components would on an
 * update, so a component that renders after it numbers as it would after a
 * full render (and as SSR and RPC target reconstruction number it).
 */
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
  // Framework components own render guards, loading output and development
  // boundary wrappers. SSR must use the same template as their client render.
  const wrappedRender = (instance as CossackElement & { _getWrappedTemplate?: () => unknown })._getWrappedTemplate;
  const template = typeof wrappedRender === 'function'
    ? wrappedRender.call(instance)
    : instance._finalizeRenderOutput(instance.render());
  if (!template) return '';
  return renderTemplateMarkup(isTemplateResult(template) ? template : html`${template}`, opts);
};

const valueToString = (value: unknown, opts: { hydrate?: boolean } = {}): string => {
  if (value === nothing || value === '' || value === null || value === undefined || value === false) {
    return '';
  }
  if (Array.isArray(value)) {
    // Wrap each item in CSA start/end markers when emitting hydratable SSR,
    // so the client can split the rendered items and adopt each one in place
    // instead of rebuilding the whole list.
    if (opts.hydrate) {
      return value.map((v) => `<!--CSA-S-->${valueToString(v, opts)}<!--CSA-E-->`).join('');
    }
    return value.map((v) => valueToString(v, opts)).join('');
  }
  if (isTemplateResult(value)) {
    return renderTemplateMarkup(value, opts);
  }
  if (value instanceof LiveResult || value instanceof IfDefinedResult) {
    // Node position has no attribute to omit: `ifDefined(undefined)` renders
    // empty, every other wrapped value renders as itself (same as the client).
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
    // SSR has no previous DOM, so key is transparent: just render the template.
    return valueToString(value.template, opts);
  }
  if (value instanceof GuardResult) {
    // SSR has no cross-render state, so always evaluate the factory once and
    // render its result. Memoization is a client-only optimization.
    return valueToString(value.factory(), opts);
  }
  if (value instanceof CacheResult) {
    // SSR is stateless, so caching is transparent: just render the inner value.
    return valueToString(value.value, opts);
  }
  if (value instanceof BindResult) {
    // SSR for two-way binding: emit the current field value. The DOM property
    // name (value/checked) is determined by the attribute this BindResult is
    // attached to, which the SSR scanner handles via its `.startsWith('.')`
    // branch and calls valueToString here. Writeback listeners are a
    // client-only concern. Dot-paths resolve via property access.
    const current = resolveField(value.component, value.fieldName);
    return valueToString(current, opts);
  }
  if (isComponentResult(value)) {
    const instance = new value.clazz();
    Object.assign(instance, value.props);
    if ('props' in instance) {
      (instance as any).props = value.props;
    }
    instance.children = value.children;
    instance.__parent = value.parent || CossackElement.currentRenderingInstance;
    if (value.serviceScope && typeof (instance as any)._setServiceScope === 'function') {
      (instance as any)._setServiceScope(value.serviceScope);
    }

    // Set up _id for nested components (same logic as updateComponent)
    if (instance.__parent) {
      instance._id = `${instance.__parent._id}:${(instance.__parent as any)._childCounter++}`;
    }

    // Call connectedCallback to register the component (needed for activeComponents)
    instance.connectedCallback();

    pushCurrentInstance(instance);
    try {
      return renderComponentSSR(instance, opts);
    } finally {
      popCurrentInstance();
      // An SSR instance lives for one render. Disconnect it so controllers
      // release what hostConnected acquired (intervals, subscriptions);
      // otherwise every request leaks them on long-lived servers. Core keeps
      // the instance registered for state serialization; destroy() stays the
      // owner's job.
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

// HTML attributes that serialize as presence attributes (emit the bare name
// when truthy, omit when falsy) rather than name="value". Shared by the SSR
// spread path (spreadAttributesSSR) and the SSR direct property-binding path
// so the two stay in sync.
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

/**
 * Class text a spread `class`/`className` key contributes, identical on SSR
 * and the client: `ifDefined` is unwrapped (only `undefined` drops), and
 * `nothing`, null, undefined, false and functions contribute nothing.
 */
const spreadClassText = (value: unknown): string => {
  if (value instanceof IfDefinedResult) value = value.value === undefined ? undefined : String(value.value);
  if (value === nothing || value === null || value === undefined || value === false || typeof value === 'function') return '';
  return String(value);
};

/** Class tokens, split the way `DOMTokenList` splits them. */
const classTokens = (text: string): string[] => text.split(/[ \t\n\f\r]+/).filter(Boolean);

/**
 * The spreads of one element merged in source order. SSR and the client both
 * render this result, so any number of spreads on an element renders the same
 * way on both sides:
 *
 * - Attribute, boolean attribute (`?name`) and property (`.name`) keys: a
 *   later spread overrides an earlier one. The key moves to the later
 *   position, so it is also applied after every key it overrides.
 * - `class` and `className` keys add their tokens, in spread and key order.
 * - Event keys (`@name`) stay separate per spread: each spread adds its own
 *   listener, so every spread's handler runs. `events` is keyed by
 *   `<spread>:<key>`.
 *
 * `nothing`, null, undefined and other non-objects spread nothing.
 */
interface MergedSpreads {
  entries: Map<string, unknown>;
  classes: string[];
  events: Map<string, { key: string; value: unknown }>;
}

/**
 * A spread key's name, after any `?`, `.` or `@` prefix, as the HTML attribute
 * name grammar allows it: at least one character, none of them whitespace,
 * quotes, `>`, `/`, `=` or control characters (plus `<`, which no real
 * attribute uses), and not a second prefix. Other keys are dropped on both
 * sides, so a malformed key cannot write its own markup in SSR (where the
 * client's `setAttribute` would throw). This keeps the markup well formed; it
 * does not make keys safe to take from users: a valid name such as
 * `onmouseover` or `.innerHTML` still runs script. Spread keys must come from
 * the developer.
 */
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

/**
 * SSR output for a `.prop` binding. Properties exist only on the live DOM, so
 * SSR emits markup only for those with an attribute equivalent: `.value`
 * (a temporary ` .value` attribute that serializeFormValues turns into the
 * right markup for inputs, textareas and selects) and boolean properties
 * such as `.checked`/`.disabled` (presence attributes). Every other property
 * (`.innerHTML`, `.tabIndex`, custom element data) renders nothing; the
 * client sets it on hydration.
 */
const propertyBindingSSR = (prop: string, value: unknown, directValue: boolean): string => {
  if (value instanceof BindResult) value = resolveField(value.component, value.fieldName);
  if (value instanceof LiveResult) value = value.value;
  if (value === nothing) return '';
  // Inputs and most elements take the value as a plain attribute. <textarea>,
  // <select> and tags with a static default `value` need the structural
  // serializeFormValues pass, which the temporary ` .value` attribute requests.
  if (prop === 'value') return ` ${directValue ? 'value' : '.value'}="${escapeHtml(String(value ?? ''))}"`;
  const attr = prop.toLowerCase();
  if (BOOLEAN_ATTRS.has(attr)) return value ? ` ${attr}` : '';
  return '';
};

/**
 * Markup for a plain spread key, or null when the client removes the
 * attribute: `nothing`, null, undefined, functions (their source must never
 * leak into the page), `ifDefined(undefined)` and a false boolean attribute.
 */
const spreadAttributeSSR = (name: string, value: unknown): string | null => {
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return null;
  // `ifDefined`: drop only on undefined; every other value (incl.
  // false/null/0/'') is a literal attribute string, so `false` renders as
  // "false" instead of taking the boolean branch.
  if (value instanceof IfDefinedResult) return value.value === undefined ? null : ` ${name}="${escapeHtml(String(value.value))}"`;
  if (typeof value === 'boolean') {
    const serialized = serializeBooleanAttribute(name, value);
    return serialized === null ? null : serialized === '' ? ` ${name}` : ` ${name}="${serialized}"`;
  }
  return ` ${name}="${escapeHtml(value)}"`;
};

/**
 * SSR attributes of merged spread entries, keyed by lowercase attribute name
 * in the order the client last writes them. A null value means the client
 * removes that attribute. Event keys and property keys without an attribute
 * equivalent render nothing.
 */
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
      // Same rules as a direct `.prop` binding (bind()/live() unwrapped).
      const prop = key.slice(1);
      const name = prop === 'value' ? (directValue ? 'value' : '.value') : BOOLEAN_ATTRS.has(prop.toLowerCase()) ? prop : undefined;
      if (name) put(name, propertyBindingSSR(prop, value, directValue) || null);
    } else {
      put(key, spreadAttributeSSR(key, value));
    }
  }
  return attributes;
};

/**
 * Merge spread class tokens into the start tag that begins at `tagStart` in
 * `result`, the way the client's `classList.add` does: the element's first
 * class attribute (the one browsers keep) becomes the ordered token set of
 * its value followed by the new tokens. Without a class attribute, one is
 * added. The tag is read with the shared tokenizer, so quoting style and
 * `<`, `>` or `class="..."` text inside other attribute values cannot
 * mislead it.
 */
const mergeSpreadClasses = (result: string, tagStart: number, tokens: readonly string[]): string => {
  const tag = tokenizeHtml(result.slice(tagStart))[0];
  if (tag?.type !== 'start-tag') return result;
  const attr = tag.attributes.find((a) => a.name.toLowerCase() === 'class');
  // Existing markup is already serialized; only the new tokens are escaped.
  const existing = attr && attr.valueStart >= 0 ? classTokens(result.slice(tagStart + attr.valueStart, tagStart + attr.valueEnd)) : [];
  const merged = [...new Set([...existing, ...tokens.map((token) => escapeHtml(token))])].join(' ');
  if (!attr) {
    // Before `>`, or before the `/` of `/>`.
    const at = tagStart + (tag.closed ? tag.end - (tag.selfClosing ? 2 : 1) : tag.end);
    return `${result.slice(0, at)} class="${merged}"${result.slice(at)}`;
  }
  const start = tagStart + (attr.valueStart >= 0 ? attr.valueStart : attr.nameStart);
  const end = tagStart + (attr.valueStart >= 0 ? attr.valueEnd : attr.nameEnd);
  if (attr.valueStart >= 0 && attr.quote) return result.slice(0, start) + merged + result.slice(end);
  // A bare or unquoted class gains quotes so the spaces stay inside it.
  const value = `"${merged.replace(/"/g, '&quot;')}"`;
  return result.slice(0, start) + (attr.valueStart >= 0 ? value : `class=${value}`) + result.slice(end);
};

/** Spread values of the start tag being rendered, applied when it ends. */
interface PendingSpreads {
  /** Offset of the tag's `<` in the SSR result. */
  tagStart: number;
  /** Where the last spread was written; the merged attributes go there. */
  insertAt: number;
  values: unknown[];
  directValue: boolean;
  endString: number;
  endOffset: number;
}

/**
 * Remove the attributes of the start tag at `tagStart` that the spreads set
 * or remove, except the spreads' own markup between `ownStart` and `ownEnd`.
 * The client applies spreads after the template's attributes, so a spread
 * key overrides an attribute of the same name written in the template.
 */
const removeSpreadOverrides = (result: string, tagStart: number, ownStart: number, ownEnd: number, names: Map<string, unknown>): string => {
  // Most tags share no name with their spreads: skip the tokenizer unless a
  // name occurs somewhere in the rest of the tag.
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
  // Last attribute first, so the offsets of earlier attributes stay valid.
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

/**
 * Render the merged spreads of a start tag that is now complete in `result`:
 * their attributes go where the last spread was written, attributes of the
 * same name elsewhere in the tag are dropped, and class tokens are merged
 * into the element's class attribute, the way the client applies them.
 */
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

// Template analysis depends only on the static strings and the style scope,
// so it is computed once per (strings, scope) and shared by every render and
// every TemplateResult instance (e.g. each row of a list).
const analysisFor = (result: TemplateResult): TemplateAnalysis =>
  getTemplateAnalysis(result.strings, result.__cossackScope);

// A plain loop: Array.prototype.some takes a slow path on frozen arrays.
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

/**
 * Text a raw-text binding contributes, identical on SSR and the client.
 * `</script`, `<!--` (which switches script parsing into its escaped state)
 * and `</style` would end or corrupt the element when SSR output is parsed.
 * They are rewritten into forms that mean the same inside JS/JSON strings
 * and CSS (`<\/`, `<`).
 */
const rawTextContent = (tag: string, value: unknown): string => {
  const text = rawTextString(value);
  if (tag === 'script') return text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '\\u003c!--');
  if (tag === 'style') return text.replace(/<\/(style)/gi, '<\\/$1');
  return text;
};

const rawTextSSR = (tag: string, value: unknown, first: boolean): string => {
  const text = rawTextContent(tag, value);
  // <script>/<style> content is not entity-decoded, so it is not escaped.
  if (tag === 'script' || tag === 'style') return text;
  const escaped = escapeHtml(text);
  // The parser drops one leading newline in <textarea>; keep the author's.
  return tag === 'textarea' && first && escaped.startsWith('\n') ? `\n${escaped}` : escaped;
};

class SSRScanner {
  private result: string = '';
  private stringIdx = 0;
  private charIdxForNext = 0;
  private analysis: TemplateAnalysis;
  /**
   * Offset in `result` that corresponds to offset 0 of each emitted string.
   * Attribute bindings only trim or rewrite `result` after their element's
   * `<`, so `stringStarts[tagString] + tagOffset` finds that `<` while the
   * element's start tag is being rendered.
   */
  private stringStarts: number[] = [];
  /** Spreads of the current start tag, waiting for its `>`. */
  private pendingSpreads: PendingSpreads | null = null;

  constructor(private resultObj: TemplateResult, private opts: { hydrate?: boolean } = {}) {
    this.analysis = analysisFor(resultObj);
    // The page emits each scope's stylesheet once, in <head>.
    if (resultObj.__cossackScope !== undefined) recordStyleScope(resultObj.__cossackScope);
  }

  scan(): string {
    const { values } = this.resultObj;
    const { strings, bindings, attributeGroups } = this.analysis;

    while (this.stringIdx < strings.length) {
      const str = strings[this.stringIdx];
      const pending = this.pendingSpreads;
      if (pending && pending.endString === this.stringIdx) {
        // The start tag ends in this string: apply its spreads as soon as its
        // `>` is out, then map the rest of the string past the edit.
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
        // Attribute parts on the client compare live() against the DOM but
        // otherwise treat it as its value; SSR has no DOM to compare against.
        if (binding.kind === 'attribute' && val instanceof LiveResult) val = val.value;
        // `nothing` in any slot of an attribute removes the whole attribute. A
        // spread set to `nothing` still takes part in its element's spreads.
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

          if (name === '...') {
            this.result = this.result.trimEnd();
            // A later spread on the element can override this one, so every
            // spread of the tag is merged and rendered once its `>` is out
            // (see finishSpreads). Later bindings in the tag only trim or
            // append after this offset, so it stays valid until then.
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
            // `ref` is a Cossack directive (value is a RefObject); it has no
            // meaningful HTML representation, so emit nothing. Leaving a bare
            // `ref=` in the output produces malformed HTML that misparses the
            // following attributes, which hydration (which keeps the SSR DOM)
            // cannot recover from.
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
            // `ifDefined`: drop the attribute only when the value is undefined;
            // render every other value (incl. false/null/0/'') as a normal
            // attribute string. The value is stringified explicitly so `false`
            // becomes "false" rather than being omitted (which `valueToString`
            // would do for false/null).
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
            // Default attribute binding: `name=${val}` or `name="${val}"`.
            // If the template opened a quote (`name="${val}"`), the value goes
            // inside it and the closing quote is the next string's first char,
            // rendered naturally (so `replaced = false` skips the consume
            // below, which would otherwise drop that closing quote). If the
            // template did NOT quote (`class=${classes}`), we MUST add quotes
            // around the value — emitting `class=foo bar baz` would make `bar`
            // and `baz` stray attributes (malformed HTML that breaks hydration).
            this.result += fullMatch;
            const strVal = escapeHtml(attributeValueText(val));
            if (quote) {
              this.result += strVal;
              replaced = false; // leave the closing quote in the next string
            } else {
              this.result += `"${strVal}"`;
            }
          }

          // Consume closing quote if we replaced the attribute logic (suppressed or rewrote)
          if (quote && replaced) {
            const nextStr = strings[this.stringIdx + 1];
            if (nextStr && nextStr.startsWith(quote)) {
              this.charIdxForNext = 1;
            }
          }
        } else if (binding.kind === 'raw-text') {
          // Text inside <textarea>/<title>/<script>/<style>: the parser reads
          // it as text, so hydration markers would show up verbatim. Emit the
          // text only; the client binds it as a RawTextPart.
          this.result += rawTextSSR(binding.tag, val, binding.first);
        } else if (binding.kind === 'attribute') {
          // A value in an attribute with static text or other bindings
          // (`class="a ${x} b"`, `title="${x} b"`): interpolate text, never
          // markup or markers.
          this.result += escapeHtml(attributeValueText(val));
        } else if (binding.kind === 'comment' || binding.kind === 'element') {
          // Bindings inside comments, or in a tag outside any attribute value,
          // have nowhere to render. The client drops them too.
        } else if (binding.kind === 'node' && this.opts.hydrate) {
          // True node (child) position: wrap the rendered value in the SAME
          // marker comments the client renderer uses (`<!--CRP_i-->` start,
          // `<!--/CRP-->` end) so the client can bind NodeParts directly to
          // the existing DOM instead of wiping it. Comments are invisible to
          // users and ignored by search engines.
          this.result += `<!--CRP_${this.stringIdx}-->`;
          this.result += valueToString(val, this.opts);
          this.result += `<!--/CRP-->`;
        } else {
          // Default node position, or a value mid-attribute (open quote):
          // concatenate the rendered value. Output is identical with or
          // without `hydrate` here.
          this.result += valueToString(val, this.opts);
        }
      }
      this.stringIdx++;
    }
    // A template that ends inside the start tag: merge into what is there.
    if (this.pendingSpreads) this.result = finishSpreads(this.result, this.pendingSpreads);
    return this.result;
  }
}

/**
 * Render a template to markup that may still contain temporary ` .value`
 * attributes. Nested templates and components use this so the document is
 * post-processed by serializeFormValues (a parse5 pass) once, at the
 * outermost renderToString, instead of once per nested template.
 */
const renderTemplateMarkup = (result: TemplateResult, opts: { hydrate?: boolean }): string =>
  new SSRScanner(result, opts).scan();

export const renderToString = (result: TemplateResult, opts: { hydrate?: boolean } = {}): string =>
  serializeFormValues(renderTemplateMarkup(result, opts));

// --- Client-Side Implementation ---

/** Development-only context; source files must be project-relative. Values are never captured. */
export interface HydrationDiagnosticMetadata {
  component?: string;
  source?: { file: string; line?: number; column?: number };
  statePath?: string;
  fields?: Record<number, string>;
  /** Suppress expected differences at this boundary while still reconciling DOM. */
  expectedClientOnly?: boolean;
}
const HYDRATION_DEV = !!(import.meta as any).env?.DEV;
const RENDERER_DEV = HYDRATION_DEV;

/** Index of the `occurrence`-th (0-based) entry equal to `key`, or -1. */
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
      // Unknown or consumed capabilities cannot be shared with another checkpoint.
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

/** @internal Local, one-use draft checkpoint. Contains no serializable state or live DOM restoration. */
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
    // An unmatched component must not inherit the enclosing part's checkpoint,
    // even when a custom connection hook publishes a template synchronously.
    this.updateNode(template, branch ?? null);
  }
  private componentInstance: CossackElement | null = null;
  // Live view of this part's markers handed to component instances, so the
  // range stays correct if the part is rebound to other anchors.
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
  // Cache for nested template result updates
  private _cachedTemplateIdentity: object | null = null;
  private _cachedParts: Part[] | null = null;
  // The unsafeHTML string this part's nodes were parsed from: an update with
  // the same string leaves them in place instead of parsing it again.
  private _unsafeHTML: string | undefined = undefined;
  // The template result this part last applied, and the child slots its
  // components took. A result is a snapshot of its values: the same object
  // again (a `guard()` whose deps did not change, a template kept from an
  // earlier render) leaves the subtree as it is, components included.
  private _committed: TemplateResult | undefined = undefined;
  private _committedSlots: ChildSlots | null = null;
  // Tracked key for the `key()` directive
  private _key: unknown = undefined;
  private _keySet = false;
  // Memoization state for the `guard()` directive: the last deps compared and
  // the value the factory produced. `factory` only runs again when deps change.
  private _guardDeps: unknown[] | null = null;
  private _guardHasDeps = false;
  private _guardValue: unknown = undefined;
  // Caching state for the `cache()` directive. Each entry is keyed by the
  // template's `strings` and holds the detached DOM nodes (including anchor
  // comments) plus the Part tree bound to them. When a previously-rendered
  // template is shown again, those nodes are moved back in place and their
  // parts re-applied, preserving component state and DOM identity.
  private _cacheMap = new Map<object, { nodes: Node[]; parts: Part[] }>();
  // The template strings currently displayed (so we know which entry to
  // detach when switching). Null when the current value is not a template.
  private _cacheCurrent: object | null = null;
  // When true, the next update() adopts the existing DOM (produced by SSR)
  // instead of clearing and rebuilding. Set via _beginHydration() so external
  // hydration setup (rebindParts, _adoptSequence) doesn't reach into private
  // state directly.
  private _hydrating = false;

  constructor(
    public startNode: Comment,
    public endNode: Comment,
  ) {}

  /**
   * Mark this part so its next `update()` adopts the existing DOM in place
   * (hydration) instead of clearing and rebuilding. Used by the hydration
   * setup paths after anchors have been rebound to existing nodes.
   * @internal
   */
  _beginHydration(): void {
    this._hydrating = true;
  }

  update(value: unknown) {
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
      // `guard`: resolve to its (possibly cached) inner value before any other
      // dispatch. The factory only runs when the deps change; otherwise the
      // previously-produced value is reused, which keeps template part caches
      // intact (in-place update) instead of recomputing.
      if (value instanceof GuardResult) {
        value = this._resolveGuard(value);
        if (!(value instanceof CacheResult)) this._cacheDrafts.clear();
      } else if (this._guardHasDeps) {
        // The memo belongs to consecutive guards: a guard after another value starts over.
        this._guardHasDeps = false;
        this._guardDeps = null;
        this._guardValue = undefined;
      }
      // Every other kind of value replaces the nodes an unsafeHTML string left.
      if (!isUnsafeHTML(value)) this._unsafeHTML = undefined;
      // `cache`: keep previously-rendered template subtrees alive across swaps so
      // toggling back to a cached template reattaches its DOM/parts rather than
      // rebuilding. Non-template values are unwrapped and handled normally.
      let fromCache = false;
      if (value instanceof CacheResult) {
        this.prepareCacheDrafts();
        const inner = value.value;
        if (isTemplateResult(inner)) {
          // The cache fast-path returns early, which would otherwise skip the
          // component/child-part teardown below. Tear down any prior render
          // state held by this part (a previously-rendered component, repeat, or
          // array) so switching INTO cache() does not leak it.
          if (this.componentInstance) this.disposeComponent();
          if (this._childParts.length > 0) this.clearChildParts();
          this.updateCache(inner);
          return;
        }
        value = inner;
        fromCache = true;
      } else if (this._cacheMap.size > 0 || this._cacheCurrent) {
        // Switching AWAY from cache() to an entirely non-cache value: the
        // stashed subtrees are no longer reachable, so dispose their parts
        // (components/listeners/etc.) instead of retaining them until dispose().
        for (const entry of this._cacheMap.values()) {
          for (const part of entry.parts) {
            if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
          }
        }
        this._cacheMap.clear();
        this._cacheCurrent = null;
      }
      // Switching from a cached template to a non-template value: detach & stash
      // the current subtree so it can be restored later, then clear bookkeeping.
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

  /**
   * Resolve a `guard()` directive to the value it should render this turn.
   * Shallow-compares the new deps to the previous render's deps: if they are
   * equal, reuse the cached value (factory is NOT called again); otherwise call
   * the factory, cache its result, and return it. A single dep value is wrapped
   * into a one-element array so both call shapes compare the same way.
   */
  private _resolveGuard(result: GuardResult): unknown {
    // Snapshot array deps (shallow clone) so in-place mutations between
    // renders are detected. Without this, a caller that mutates the same
    // deps array would leave _guardDeps and newDeps aliasing the same array,
    // and _depsEqual would always see them as equal — skipping the factory
    // when it should re-run.
    const newDeps = Array.isArray(result.deps) ? [...result.deps] : [result.deps];
    if (this._guardHasDeps && this._depsEqual(this._guardDeps, newDeps)) {
      return this._guardValue;
    }
    this._guardDeps = newDeps;
    this._guardHasDeps = true;
    this._guardValue = result.factory();
    return this._guardValue;
  }

  /**
   * Shallow array equality for `guard()` deps. Same length and every element
   * `===`. Used to decide whether to skip the factory.
   */
  private _depsEqual(a: unknown[] | null, b: unknown[]): boolean {
    if (a === null || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * Adoption path: the nodes between startNode/endNode were rendered by SSR
   * from `value`. Bind part state to the existing DOM instead of clearing.
   * Every branch here preserves the SSR nodes when possible; structural
   * mismatches bubble up as a HydrateMismatch (caught by hydrate(), which
   * falls back to a full render).
   */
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
      // key() forces a remount when the key changes; on initial hydration the
      // SSR DOM already reflects the template, so adopt it and remember the
      // key. Non-template payloads (rare) fall through to the normal rebuild.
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
      // On hydration the SSR DOM reflects the factory's output, so evaluate the
      // factory once (priming the memo cache), then adopt whatever it produced.
      const resolved = this._resolveGuard(value);
      this._hydrateValue(resolved);
      return;
    }
    if (value instanceof CacheResult) {
      // On hydration the SSR DOM reflects the inner value; adopt it and prime
      // the cache bookkeeping so a subsequent swap to another template works.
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
      // Expected empty; remove any stray SSR nodes.
      this.clear();
      return;
    }
    if (value instanceof Node) {
      // SSR rendered this node; keep it as-is.
      return;
    }
    if (isUnsafeHTML(value)) {
      // The existing DOM already holds the parsed HTML from SSR (the same
      // string the client has). Keep it; a future update with a different
      // value rebuilds via updateNode. If the part is unexpectedly empty,
      // fall through to a rebuild.
      if (this.startNode.nextSibling !== this.endNode) {
        this._unsafeHTML = value.value;
        return;
      }
      this.clear();
      this._clearTemplateCache();
      this.updateNode(value);
      return;
    }
    // Primitives, functions and plain objects (incl. Promises) render as text,
    // the same as SSR's `escapeHtml(nodeValueText(value))`.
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

  /**
   * Adopt a component's SSR-rendered output: create the instance (preserving
   * state/reactivity) and bind its render listener to HYDRATE the existing
   * DOM on its first render instead of clearing and rebuilding. Subsequent
   * renders reconcile via the normal updateNode cache path.
   */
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
            // Best-effort: adopt the component's SSR-rendered output. This
            // succeeds when the server and client render the same structure
            // (the common case, and always in production). It can diverge in
            // dev (where the client wraps render() in devtools marker
            // comments that SSR doesn't emit) or with non-deterministic
            // render — on any mismatch, fall back to a clean rebuild so the
            // component always ends up correct.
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
      Object.assign(this.componentInstance, result.props);
      if ('props' in this.componentInstance) {
        (this.componentInstance as any).props = result.props;
      }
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
      // A retained child keeps its id but still takes its slot in this
      // render's sequence, so later new siblings number after it.
      advanceChildCounter(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
    }
    const instance = this.componentInstance;
    if (this._draft?.snapshot.component?.instance === instance) this.restoreComponentDraft(instance);
    Object.assign(instance, result.props);
    if ('props' in instance) {
      (instance as any).props = result.props;
    }
    instance.children = result.children;
    instance.requestUpdate();
  }

  /**
   * Adopt a list (array or repeat) whose SSR output is wrapped in CSA item
   * markers. Splits the existing nodes into per-item NodeParts (anchored on
   * the CSA comments) and hydrates each item. Falls back to rebuild if the
   * CSA structure doesn't match the item count.
   */
  private _adoptSequence(items: unknown[], keys?: unknown[]) {
    const nodes = this._nodesBetween();
    const pairs = findSequencePairs(nodes);
    // If the SSR item count doesn't match, we can't safely adopt — rebuild.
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

  /**
   * Hydrate a nested TemplateResult against the SSR DOM that already sits
   * between this part's anchors. Populates `_cachedParts` so subsequent
   * updates reconcile in place via the normal `updateNode` cache path.
   */
  private _adoptTemplate(value: TemplateResult) {
    const { fragment: blueprint, parts } = compileTemplate(value);
    try {
      const existing = this._nodesBetween();
      const map = new Map<Node, Node>();
      reconcileNodeLists(blueprint.childNodes, existing, map, 'root', HYDRATION_DEV ? hydrationMetadata!.get(this) : undefined);
      rebindParts(parts, map);
      bindHydrationMetadata(parts, HYDRATION_DEV ? hydrationMetadata!.get(this) : undefined);
      for (let i = 0; i < value.values.length; i++) {
        if (parts[i]) parts[i]!.update(value.values[i]);
      }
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
        // Preserve the renderer's existing best-effort destruction behavior.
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
      Object.assign(this.componentInstance, result.props);
      if ('props' in this.componentInstance) {
        (this.componentInstance as any).props = result.props;
      }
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
      // A retained child keeps its id but still takes its slot in this
      // render's sequence, so later new siblings number after it.
      advanceChildCounter(this.componentInstance);
      setComponentRange(this.componentInstance, this.range);
    }
    const instance = this.componentInstance;
    if (this._draft?.snapshot.component?.instance === instance) this.restoreComponentDraft(instance);
    Object.assign(instance, result.props);
    if ('props' in instance) {
      (instance as any).props = result.props;
    }
    instance.children = result.children;
    instance.requestUpdate();
  }

  private updateRepeat(result: RepeatResult) {
    const { items, keyFn, templateFn } = result;
    // Key -> queue of parts. Duplicate keys are reused in order; every part
    // left over (including parts from a previous unkeyed array render) is
    // disposed so its DOM and components never leak.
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
    // Dispose of the rows that left before placing the others: a removed row
    // still in the DOM would make every row after it look out of place and move,
    // which drops focus and reloads iframes in rows that did not change.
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
        // Record ownership before user templates/connection hooks can throw.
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
      // Key changed (or first render): tear down & rebuild so the subtree
      // (and any CSS animations / child components) re-runs from scratch.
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
      // Hidden instances still belong to the outgoing tree. Keep their captured
      // drafts, not live tasks/DOM owned by a page that may now be retired.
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

  /**
   * `cache()` render path. Keeps previously-rendered template subtrees (their
   * DOM nodes AND Part tree) alive across template swaps so toggling back
   * restores the same nodes/state instead of rebuilding.
   *
   *   - Same template as last render → in-place part update (the common,
   *     unchanged case; identical to a plain `updateNode` cache hit).
   *   - Switching away from a different template → detach that template's nodes
   *     into a stashed entry (keeps its parts alive, bound to those nodes).
   *   - Switching to a previously-stashed template → move its nodes back in and
   *     apply the new values to its parts. DOM identity preserved.
   *   - Switching to a never-seen template → build fresh (degrades to a normal
   *     render) and record it as the current entry.
   */
  private updateCache(result: TemplateResult) {
    const identity = templateIdentity(result);
    const recovery = this._cacheDrafts.get(identity);
    this._cacheDrafts.delete(identity);
    if (this._cacheCurrent === identity && this._cachedParts) {
      // Same template → update parts in place.
      applyDrafts(this._cachedParts, recovery, identity);
      this._cachedParts.forEach((part, i) => {
        part.update(result.values[i]);
      });
      return;
    }

    // Switching templates: stash whatever subtree is currently shown so it can
    // be restored later. This covers both a cached template and a plain (non
    // cache-routed) render that a previous value left here.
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
      // Restore a previously-cached subtree: move its nodes back into the DOM
      // (between this part's anchors) and re-apply values to its parts.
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
      // Never-seen template: build fresh. `_stashCurrent` (above) already
      // detached the previous subtree and cleared the active template cache
      // (_cachedParts/Strings); we must NOT call _clearTemplateCache() here
      // because that would also wipe the just-stashed `cache()` entries.
      this.clear();
      this.updateNode(result, recovery ?? null);
    }
    this._cacheCurrent = identity;
  }

  /**
   * Stash the currently-displayed subtree (nodes + parts) into the cache map
   * keyed by its template strings, so it can be restored on a later render.
   * The nodes are detached from the DOM but kept alive (with their parts still
   * bound to them). Does nothing if there is no current template cache entry.
   */
  private _stashCurrent() {
    if (!this._cachedParts) return;
    const identity = this._cacheCurrent ?? this._cachedTemplateIdentity;
    if (!identity) {
      // No template strings to key on (e.g. plain value); just drop the cache.
      this._clearTemplateCache();
      this.clear();
      return;
    }
    const nodes = this._nodesBetween();
    // Detach the nodes into a DocumentFragment so they leave the live DOM but
    // stay together; keep the captured node references for reinsertion.
    const frag = document.createDocumentFragment();
    for (const node of nodes) frag.appendChild(node);
    this._cacheMap.set(identity, { nodes, parts: this._cachedParts });
    // Drop the active-cache bookkeeping so the next render starts clean. Do NOT
    // dispose the cached parts — they belong to the stashed entry now.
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
    this._draft = undefined;
    this._componentDraft = undefined;
    this._cacheDrafts.clear();
    this.clear();
    this._clearTemplateCache();
    // Tear down the `cache()` stash: its parts hold detached subtrees (and any
    // components within them) that are no longer reachable once this part is
    // disposed.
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
      // Check if we have a cached template with the same strings
      if (this._cachedTemplateIdentity === templateIdentity(value) && this._cachedParts) {
        // Template structure is the same, just update the parts
        applyDrafts(this._cachedParts, branch, templateIdentity(value));
        this._cachedParts.forEach((part, i) => {
          part.update(value.values[i]);
        });
      } else {
        // Template structure changed, clear and re-render
        this._clearTemplateCache();
        this.clear();
        const container = document.createDocumentFragment();
        if (branch) pendingDrafts.set(container, branch);
        render(value, container);
        this.startNode.parentNode!.insertBefore(container, this.endNode);
        if (this.startNode.isConnected) flushStyleAcquisitions();
        // Cache the template strings and parts for future updates
        const cached = containerCache.get(container.firstChild?.childNodes[0] || container);
        if (cached) {
          this._cachedTemplateIdentity = cached.identity;
          this._cachedParts = cached.parts;
        }
      }
    } else if (isUnsafeHTML(value)) {
      // The same string again, such as an icon's artwork on every render: its nodes stay.
      if (this._unsafeHTML === value.value && this.startNode.nextSibling !== this.endNode) return;
      this._clearTemplateCache();
      this.clear();
      this._unsafeHTML = value.value;
      const parent = this.startNode.parentNode!;
      const owner = this.startNode.ownerDocument!;
      if (parent instanceof Element && parent.namespaceURI === 'http://www.w3.org/2000/svg'
        && !['foreignObject', 'desc', 'title'].includes(parent.localName)) {
        // Parse in the actual SVG context, including foreignObject's HTML integration.
        // innerHTML preserves the existing inert-script behavior of unsafeHTML.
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
      // Values that `update()` dispatches itself (components, lists, key,
      // guard, cache) can reach here through key()/component render output.
      // Wrapping them in a template routes them back through a child part's
      // `update()`. Anything else must NOT be wrapped: `update()` would send it
      // straight back here and recurse until the stack overflows.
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
    } else if (value === nothing || value === '' || value === null || value === undefined || value === false || typeof value === 'function') {
      this._clearTemplateCache();
      this.clear();
    } else {
      // Primitives and other objects (incl. Promises) render as text, matching SSR.
      const text = nodeValueText(value);
      const node = this.startNode.nextSibling;
      if (node && node.nodeType === Node.TEXT_NODE && node.nextSibling === this.endNode) {
        if (node.nodeValue !== text) {
          node.nodeValue = text;
        }
        // A cached template is never followed by a lone text node, but keep
        // the bookkeeping honest if one was left behind.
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
    // Dispose cached sub-parts before dropping them. Cached parts may hold live
    // component instances (rendered via nested templates); without disposing
    // them, re-rendering a part with a different value leaks those components'
    // WebSockets / observers / listeners for the page's lifetime.
    if (this._cachedParts) {
      for (const part of this._cachedParts) {
        if (part && typeof (part as any).dispose === 'function') (part as any).dispose();
      }
    }
    this._cachedTemplateIdentity = null;
    this._cachedParts = null;
    // NOTE: the `cache()` stash map (`_cacheMap`) is intentionally NOT cleared
    // here — `_clearTemplateCache` is invoked by `updateNode` on every template
    // switch (including the fresh-build path inside `updateCache` itself), so
    // clearing it here would wipe entries that were just stashed. The stash is
    // torn down explicitly in `dispose()` and when the part switches away from
    // the cache directive entirely.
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

/**
 * Claims the stylesheet of the style scope a template instance was rendered
 * in, for as long as the instance exists. It lives in the instance's parts
 * array after the binding parts, so every path that disposes an instance
 * releases it.
 */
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

/**
 * The spread groups of each element. A `class` attribute binding on the same
 * element rewrites the whole attribute, so it re-adds the spreads' class
 * tokens afterwards: the element always shows its own class plus the
 * spreads', whichever part updates first, which is what SSR renders.
 */
const elementSpreads = new WeakMap<Element, Set<SpreadGroup>>();

const reapplySpreadClasses = (element: Element): void => {
  const spreads = elementSpreads.get(element);
  if (spreads) for (const spread of spreads) spread.reapplyClasses();
};

/**
 * One spread binding (`...=${props}`). All spreads on an element share one
 * SpreadGroup, which merges them the same way SSR does (see mergeSpreads).
 */
class SpreadPart implements Part {
  constructor(readonly group: SpreadGroup, readonly spread: number) {}
  update(value: unknown) {
    this.group.update(this.spread, value);
  }
}

/**
 * Applies the merged spreads of one element. Template parts always update
 * together in index order, so the group stores the value of each spread and
 * applies the merged result when the element's last spread updates.
 */
class SpreadGroup {
  private values: unknown[] = [];
  private selectCommit = new SelectValueCommit();
  private previousEntries = new Map<string, unknown>();
  // Per-key state for `bind()` directives routed through the spread (e.g.
  // component(Input, { '.value': bind(this, 'name') })). Mirrors the per-part
  // fields AttributePart uses for the direct .value="${bind(...)}" path.
  private bindStates = new Map<string, {
    listener: EventListener;
    lastKind: 'value' | 'checked' | null;
    lastValue: unknown;
    boundComponent: unknown;
    boundField: string;
  }>();
  // Tracks the class tokens the spreads have added to the element, so updates
  // remove only those (not the component's own classes) and merge with the
  // existing class list instead of overwriting it.
  private spreadClasses: string[] = [];
  // One delegating listener per spread event key, keyed like
  // MergedSpreads.events. The handler is swapped on each render, so fresh
  // closures never pile up, and the storage is private to this group so an
  // `@event` attribute part on the same element is independent of it.
  private eventHandlers = new Map<string, { eventName: string; listener: EventListener; handler: EventListener | undefined }>();
  // Attributes written in the template, by lowercase name: the static value,
  // or null for a bound one. A spread key overrides a static attribute; when
  // the key is dropped, the static value comes back, as SSR renders it.
  private templateAttributes = new Map<string, string | null>();

  /** Called while compiling, with the template's own element. */
  constructor(public element: Element) {
    for (const attr of Array.from(element.attributes)) {
      this.templateAttributes.set(attr.name.toLowerCase(), attr.value.includes('__CRP_') ? null : attr.value);
    }
  }

  /** Add a spread to the group while the template compiles; returns its position. */
  add(): number {
    return this.values.push(undefined) - 1;
  }

  update(spread: number, value: unknown) {
    this.values[spread] = value;
    if (spread === this.values.length - 1) this.commit();
  }

  /** Add the spreads' class tokens again after the class attribute was rewritten. */
  reapplyClasses() {
    for (const cls of this.spreadClasses) this.element.classList.add(cls);
  }

  private commit() {
    const { entries, classes, events } = mergeSpreads(this.values);
    const selectPending = this.selectCommit.cancel();

    // Undo what the previous render applied and this one no longer sets.
    for (const [key, entry] of this.eventHandlers) {
      if (events.has(key)) continue;
      this.element.removeEventListener(entry.eventName, entry.listener);
      this.eventHandlers.delete(key);
    }
    for (const key of this.previousEntries.keys()) {
      if (entries.has(key)) continue;
      if (key.startsWith('.')) {
        // Detach a previously-bound writeback listener when the key is dropped.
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
        // bind() via the spread — same two-way handling as the direct path so
        // component(Input, { '.value': bind(this, 'name') }) works. Without
        // this, element.value = BindResult renders "[object Object]".
        if (val === nothing) {
          (this.element as any)[propName] = undefined;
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
        } else if (val instanceof LiveResult && (propName === 'value' || propName === 'checked')) {
          // live() via the spread: compare against the live DOM value (not the
          // last-rendered value) so an in-progress user edit isn't clobbered,
          // and a divergent DOM value is corrected. Mirrors AttributePart.
          const el = this.element as any;
          if (propName === 'checked') {
            const boolValue = Boolean(val.value);
            if (el.checked !== boolValue) el.checked = boolValue;
          } else {
            const strValue = val.value == null ? '' : String(val.value);
            if (el.value !== strValue) el.value = strValue;
          }
        } else if (val instanceof BindResult) {
          // bind() on a non-form property (.disabled/.data-*) — read-only
          // fallback: push the current field value, no writeback. Mirrors
          // AttributePart.updateBind's unsupported-property branch. Without
          // this, element.disabled = BindResult sets a truthy [object Object].
          (this.element as any)[propName] = resolveField(val.component, val.fieldName);
        } else if (val instanceof LiveResult) {
          (this.element as any)[propName] = val.value;
        } else {
          (this.element as any)[propName] = val;
        }
      } else if (key.startsWith('?')) {
        this.writeAttribute(key.slice(1), val !== nothing && val ? '' : null);
      } else if (val === nothing || val === null || val === undefined || typeof val === 'function') {
        // Functions never become attributes; their source must not leak into
        // the DOM (SSR renders nothing for them either).
        this.writeAttribute(key, null);
      } else if (val instanceof IfDefinedResult) {
        // `ifDefined` via the spread (e.g. component(El, { href: ifDefined(url) })):
        // drop only on undefined; render every other value (incl. false/null) as a
        // literal attribute string, mirroring the AttributePart path. Checked
        // before the `typeof val === 'boolean'` branch so `false` renders as
        // "false".
        this.writeAttribute(key, val.value === undefined ? null : String(val.value));
      } else if (typeof val === 'boolean') {
        this.writeAttribute(key, serializeBooleanAttribute(key, val));
      } else {
        this.writeAttribute(key, String(val));
      }
    }
    // Merge with the element's own classes instead of overwriting them.
    this.applySpreadClass(classes);
    this.previousEntries = entries;
  }

  /**
   * Set the attribute, or remove it for null, unless the element already has
   * that value: an unchanged setAttribute still queues a mutation record and
   * restyles. Compared with the DOM, not with the last commit, since a bound
   * attribute of the same name may have written it since.
   */
  private writeAttribute(name: string, next: string | null) {
    if (this.element.getAttribute(name) === next) return;
    if (next === null) this.element.removeAttribute(name);
    else this.element.setAttribute(name, next);
  }

  /** Give a dropped key's attribute back to the template. */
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
    // Unwrap `preventDefault(handler)` into a wrapper that prevents the
    // event default first and applies `novalidate` to the bound <form>.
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

  /**
   * Merge the spreads' classes into the element's existing class list
   * (preserving the component's own classes) instead of overwriting. Tracks
   * the added tokens so a later update or removal only touches those.
   */
  private applySpreadClass(tokens: string[]) {
    // The same tokens as the last render are on the element already: a rewrite
    // of the class attribute puts them back through reapplyClasses.
    if (tokens.length === this.spreadClasses.length && tokens.every((cls, index) => cls === this.spreadClasses[index])) return;
    // Remove the tokens from the previous render, then add the new ones.
    for (const cls of this.spreadClasses) {
      this.element.classList.remove(cls);
    }
    for (const cls of tokens) {
      this.element.classList.add(cls);
    }
    // A class attribute only the spreads created goes away with their last
    // token, as in SSR output, instead of staying behind empty.
    if (tokens.length === 0 && !this.templateAttributes.has('class') && this.element.getAttribute('class') === '') {
      this.element.removeAttribute('class');
    }
    this.spreadClasses = tokens;
    // Registered on use, not construction: hydration rebinds the group to the
    // SSR element first.
    if (tokens.length > 0) {
      let spreads = elementSpreads.get(this.element);
      if (!spreads) elementSpreads.set(this.element, spreads = new Set());
      spreads.add(this);
    }
  }

  /**
   * Two-way bind for a `.value`/`.checked` key routed through the spread.
   * Mirrors AttributePart.updateBind: push the current field value into the
   * DOM (dirty-checked) and attach the writeback listener once.
   */
  private applySpreadBind(key: string, propName: 'value' | 'checked', bind: BindResult) {
    const el = this.element as any;
    const component = bind.component;

    // Render direction: dirty-checked push of the current field value.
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

    // Attach/recreate the writeback listener when the target changes.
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
      // Update the stored last-comitted value so the next render dirty-checks.
      state.lastKind = propName;
      state.lastValue = propName === 'checked' ? Boolean(current) : (current == null ? '' : String(current));
    }
  }
}

/**
 * An attribute whose value is text with bindings in it: several bindings, or
 * one binding next to static text (`viewBox="0 0 ${w} ${h}"`,
 * `class="btn ${kind}"`). Each binding adds `attributeValueText(value)`, the
 * same text SSR renders, and `nothing` in any binding removes the attribute.
 * Template parts update together in index order, so the attribute is written
 * once per render, when its last binding updates, and only when the assembled
 * value differs from the one on the element. The browser never sees a value
 * with only some bindings filled in.
 */
class AttributeInterpolation {
  private values: unknown[];
  // What the last commit left on the element: the value, or null when the
  // attribute is absent. Undefined until the first commit, which compares
  // against the element instead (the SSR value after hydration).
  private written: string | null | undefined = undefined;

  /**
   * @param name     Name to write, as compileTemplate resolves it.
   * @param domName  The attribute the parser created, removed for `nothing`.
   * @param segments N+1 static text segments around N bindings.
   */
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
    // Rewriting `class` drops the tokens a spread on this element added.
    if (this.name === 'class') reapplySpreadClasses(this.element);
  }
}

/** One binding of an AttributeInterpolation. */
class InterpolatedAttributePart implements Part {
  constructor(readonly attribute: AttributeInterpolation, readonly position: number) {}
  update(value: unknown) {
    this.attribute.update(this.position, value);
  }
}

/**
 * A binding that is an attribute's whole value (`title=${x}`), or a binding
 * with a `.`, `?` or `@` prefix, or `ref`.
 */
class AttributePart implements Part {
  private selectCommit = new SelectValueCommit();
  // Tracks the last value this part committed (for the `.value`/`.checked`
  // dirty check). Plain bindings skip the write when the new value equals
  // this; `live()` instead compares against the live DOM. Matches Lit's
  // semantics where `live()` switches the comparison source.
  private lastFormValue: unknown = undefined;
  private lastFormKind: 'value' | 'checked' | null = null;
  // The attribute text the last commit wrote, or null when it removed the
  // attribute; undefined before the first commit, which always writes. A
  // render with the same value writes nothing: an unchanged setAttribute still
  // queues a mutation record and restyles the element.
  private writtenAttribute: string | null | undefined = undefined;
  // Two-way binding (`bind()`) state: the writeback listener is attached once
  // and reuses this stored closure so re-renders don't pile up duplicates. We
  // also track which component/field the closure writes to so a re-render with
  // a different `bind(otherComponent, 'field')` recreates the listener instead
  // of silently writing to the old target.
  private bindListener: ((e: Event) => void) | null = null;
  // `@event` binding: the current handler and the one listener that calls it.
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

  /**
   * @param name     Binding name as authored (`.innerHTML`, `@myEvent`). The
   *                 parser lowercases HTML attribute names, so the template
   *                 analysis supplies the original case.
   * @param domName  The marker attribute the parser actually created, which is
   *                 what has to be removed from the element.
   */
  constructor(
    public element: Element,
    public name: string,
    private domName: string = name,
  ) {}
  update(value: unknown) {
    this.commit(value);
  }
  /**
   * Set the attribute, or remove it for null, only when the bound value changed since the last
   * commit. An unchanged binding leaves the attribute as it is, so what the user or other code
   * set meanwhile stays (a `<details>` the user opened, a style a drag set).
   */
  private writeAttribute(name: string, domName: string, next: string | null) {
    if (next === this.writtenAttribute) return;
    this.writtenAttribute = next;
    if (next === null) {
      // Removed under the name it was set with: an SVG keeps `viewBox` in its own case.
      this.element.removeAttribute(name);
      if (domName !== name && this.element.hasAttribute(domName)) this.element.removeAttribute(domName);
    } else this.element.setAttribute(name, next);
    // Rewriting `class` drops the tokens a spread on this element added.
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
    // `ifDefined`: drop the attribute only when the value is undefined; render
    // every other value (including false/null/0/'') as a normal attribute. The
    // unwrap is done up front so the rest of update() sees the plain value and
    // just needs the `isIfDefined` flag to opt out of the default false/null
    // omission in the final setAttribute branch.
    let isIfDefined = false;
    if (value instanceof IfDefinedResult) {
      isIfDefined = true;
      value = value.value;
    }
    if (value instanceof BindResult) {
      this.updateBind(value);
      return;
    }
    // Detach any bind() writeback listener when this part is no longer bound
    // (e.g. template conditionally switched from bind(...) to a plain value).
    if (this.bindListener) {
      this._detachBindListener();
    }
    if (this.name === 'ref') {
      if (typeof value === 'function') {
        // Function ref: call the function with the element
        (value as (...args: any[]) => void)(this.element);
      } else if (value && typeof value === 'object' && 'value' in value) {
        // RefObject: assign the element to ref.value
        (value as { value: unknown }).value = this.element;
      }
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
      return;
    }

    if (this.name.startsWith('@')) {
      // Stable delegating wrapper: register a single listener per part that
      // delegates to whatever handler is stored at any given moment. This
      // avoids remove/add churn during dispatch (re-entrancy) and correctly
      // disables when value becomes non-function (null/undefined). The state
      // is per part, so a spread `@event` on the same element is unaffected.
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
      // Unwrap `preventDefault(handler)` into the inner handler; when present,
      // wrap it so the event's default is prevented first. `novalidate` (on by
      // default for the directive) disables browser-native validation on the
      // bound <form> since Cossack encourages custom `@Validate` validation.
      // Toggling { novalidate } across re-renders sets/removes the attribute so
      // the latest value always wins (a form previously rendered with the
      // default must have native validation restored when switched to false).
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
      // `.value`/`.checked` on form fields get Lit-style dirty-checking so a
      // re-render doesn't clobber an in-progress user edit; `live()` switches
      // the comparison to the live DOM (see `lastFormValue`).
      const isFormProp =
        propName === 'value' || propName === 'checked'
          ? this.element instanceof HTMLInputElement ||
            this.element instanceof HTMLTextAreaElement ||
            this.element instanceof HTMLSelectElement
          : false;
      if (isFormProp) {
        if (propName === 'checked') {
          const boolValue = Boolean(value);
          const shouldWrite = isLive
            ? (this.element as any).checked !== boolValue // compare against live DOM
            : this.lastFormKind !== 'checked' || this.lastFormValue !== boolValue; // dirty check
          if (shouldWrite) {
            (this.element as any).checked = boolValue;
            this.lastFormValue = boolValue;
            this.lastFormKind = 'checked';
          }
        } else {
          const strValue = value == null ? '' : String(value);
          const shouldWrite = isLive
            ? (this.element as any).value !== strValue // compare against live DOM
            : this.lastFormKind !== 'value' || String(this.lastFormValue) !== strValue; // dirty check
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
      // `ifDefined`: drop only on `undefined`; render everything else (incl.
      // false/null/0/'') as a literal attribute string. Must be checked before
      // the `typeof value === 'boolean'` branch so `false` renders as "false".
      this.writeAttribute(this.name, this.domName, value === undefined ? null : String(value));
    } else if (value === null || value === undefined) {
      this.writeAttribute(this.name, this.domName, null);
    } else if (typeof value === 'boolean') {
      this.writeAttribute(this.name, this.domName, serializeBooleanAttribute(this.name, value));
    } else {
      this.writeAttribute(this.name, this.domName, attributeValueText(value));
    }
  }

  /**
   * Two-way binding (`bind(this, 'field')`). Called when the part's value is a
   * `BindResult`. The DOM property (value/checked) is inferred from the bound
   * attribute name; a writeback listener is attached once and reuses the same
   * closure across re-renders so duplicates never accumulate.
   *
   * The render-direction write uses the same dirty-check as a plain `.value`
   * binding so a re-render with an unchanged field does not clobber a user's
   * in-progress edit — the field typically only changes BECAUSE the user
   * edited the input, so skipping is correct and avoids a feedback loop.
   */
  private updateBind(bind: BindResult) {
    // `.value` / `.checked` only — bind() is a form-element directive.
    const propName = this.name.startsWith('.') ? this.name.slice(1) : this.name;
    if (propName !== 'value' && propName !== 'checked') {
      // Unsupported property: fall back to a plain property assignment so the
      // render still reflects the current field value, with no writeback.
      (this.element as any)[propName] = resolveField(bind.component, bind.fieldName);
      if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
      // Detach any listener from a previous bind() — switching from .value to
      // .foo on the same part would otherwise leave the old listener attached.
      if (this.bindListener) {
        this._detachBindListener();
      }
      return;
    }

    const el = this.element as any;
    const component = bind.component as any;

    // Render direction: push current field value into the DOM (dirty-checked
    // against the last value we committed, so an unchanged field — e.g. the
    // user is mid-edit and nothing else changed — is left alone).
    const current = resolveField(component, bind.fieldName);
    if (propName === 'checked') {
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
        // Store the normalized string we actually wrote (not `current`), so a
        // null/undefined field compares equal to '' on the next render instead
        // of churning every time (String(undefined) === 'undefined' !== '').
        this.lastFormValue = strValue;
        this.lastFormKind = 'value';
      }
    }

    // Attach the writeback listener exactly once per part lifecycle. Recreate
    // it when ANY of the captured inputs change: DOM property, event type, OR
    // the bound component/field — otherwise a `bind(otherComponent, 'field')`
    // re-render would keep writing to the old target.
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
        // `currentTarget` is the element the listener is registered on. Using
        // `target` would read from a bubbled child instead (e.g. an internal
        // input inside a custom element's shadow root).
        const source = e.currentTarget as Element & Record<string, any>;
        const next = propName === 'checked' ? !!source[propName] : source[propName];
        // Plain assignment on a `@State` field triggers requestUpdate on the
        // client (see cossack.ts setupStateProperty), driving the re-render.
        // Dot-paths write through setField so @Store nested writes hit the
        // reactive Proxy trap.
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

    // `.value`/`.checked` are not real HTML attributes — strip the binding
    // marker so it never appears in the DOM.
    if (this.element.hasAttribute(this.domName)) this.element.removeAttribute(this.domName);
  }
}

interface RawTextState {
  tag: string;
  /** N+1 static text segments around N bindings. */
  segments: string[];
  /** Latest value per binding, shared by every part of the element. */
  values: unknown[];
}

/**
 * A binding inside `<textarea>`, `<title>`, `<script>` or `<style>`. The
 * parser reads that content as text, so there are no comment anchors: the
 * part owns the element's whole `textContent`.
 */
class RawTextPart implements Part {
  constructor(public element: Element, private state: RawTextState, private position: number) {}

  update(value: unknown) {
    const { tag, segments, values } = this.state;
    values[this.position] = value;
    let text = segments[0];
    for (let i = 0; i < values.length; i++) text += rawTextContent(tag, values[i]) + segments[i + 1];
    // Hydration leaves matching SSR text alone.
    if (this.element.textContent !== text) this.element.textContent = text;
  }
}

/** Owns a pending plain/live select write across synchronous template updates. */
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

/**
 * Dynamic <option> children are committed after select attribute/spread parts.
 * Browsers ignore a value with no matching option, so retry after the complete
 * template is applied, provided the original bind is still active.
 */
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

/**
 * Pick the DOM event that signals a user edit for a given element + property.
 * Text-like inputs and textareas fire `input`; checkbox/radio/range inputs
 * and `<select>` update on `change`.
 */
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
  // Fall back to `input` for anything else (covers custom elements that
  // dispatch input events on edit).
  return 'input';
};

const containerCache = new WeakMap<Node, { identity: object; parts: Part[] }>();

/**
 * Compile a TemplateResult into a fresh DOM fragment with marker comments
 * (`<!--CRP_i-->` / `<!--/CRP-->`) for node positions and `__CRP_i__`
 * placeholders inside dynamic attributes, then walk it to create the Part
 * objects bound to those markers. The returned fragment has NOT had values
 * applied — the caller is responsible for `part.update(values[i])`.
 *
 * Shared by `render()` (append into a wiped container) and `hydrate()`
 * (rebind the parts to the existing SSR DOM).
 */
// Parsed <template> per template identity (strings + type + scope). Each
// render clones it instead of re-parsing the markup, as Lit does.
const templateElements = new WeakMap<object, HTMLTemplateElement>();
const getTemplateElement = (result: TemplateResult, { strings, bindings }: TemplateAnalysis): HTMLTemplateElement => {
  const identity = templateIdentity(result);
  const cached = templateElements.get(identity);
  if (cached && cached.ownerDocument === document) return cached;

  // Same classification as SSR: node bindings get comment anchors, attribute
  // and raw-text bindings get inline placeholders, comment/element bindings
  // are dropped.
  let htmlString = '';
  for (let i = 0; i < strings.length - 1; i++) {
    const binding = bindings[i];
    if (binding.kind === 'attribute' && binding.start && binding.name === '...') {
      // The parser keeps only the first of several attributes with one name,
      // so each spread gets its own name. compileTemplate finds spreads by
      // their binding, not by this name, and removes the attribute.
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
    // Parsing through an SVG element gives every fragment child the correct
    // namespace while allowing the HTML parser to switch back inside
    // <foreignObject>. Only the wrapper's children become template output.
    // They stay in the template's inert document: adopted into the page's
    // document, even in an unconnected fragment, a <use> fetches its href,
    // which is still the `__CRP_i__` placeholder here.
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

  // Property, event and boolean bindings keep the author's case
  // (`.innerHTML`, `@myEvent`); the parser lowercased the attribute name.
  // Plain attributes use the parser's name, which also applies SVG case
  // adjustments such as `viewBox`.
  const authoredName = (index: number, domName: string): string => {
    const binding = bindings[index];
    return binding?.kind === 'attribute' && /^[.@?]/.test(binding.name) ? binding.name : domName;
  };
  const isSpread = (index: number): boolean => {
    const binding = bindings[index];
    return binding?.kind === 'attribute' && binding.name === '...';
  };
  // All spreads on one element share a group, in source (attribute) order.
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
        // Raw-text bindings: one RawTextPart per binding, all sharing the
        // element's text segments so the whole text is re-joined per update.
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
          // A spread with several markers in one attribute is not supported.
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

        // Text with bindings in it: one part per binding, all feeding one
        // AttributeInterpolation that writes the assembled value once.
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

  // Index `strings.length - 1` is past every binding: loops over values never
  // reach it, while disposal (which walks the whole array) releases it.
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
  // Template changed (or first render). Dispose any existing parts so their
  // component instances (WebSockets, IntersectionObservers, listeners) are
  // torn down before we wipe the DOM and rebuild — otherwise re-rendering a
  // container with a different template leaks every old child component.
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
      // Component styles of this shadow root sit at its start; keep them.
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

/**
 * Error thrown when hydration cannot confidently match the existing DOM to the
 * template (structural mismatch). Caught by `hydrate()` which falls back to a
 * full `render()` so correctness is guaranteed even when adoption gives up.
 */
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

/**
 * A "filler" node: structurally insignificant and safe to skip during the
 * lockstep walk. Two kinds:
 *  - whitespace-only text nodes: SSR output is minified (whitespace between
 *    tags collapsed/removed) while the client blueprint is compiled from the
 *    unminified template, so the two differ only in these nodes.
 *  - non-CRP comments: `minifyHtml` strips user HTML comments in production,
 *    so the blueprint (which keeps them) must skip them to stay aligned.
 *    Cossack hydration markers (`<!--CRP_i-->`, `<!--/CRP-->`) are NOT filler —
 *    they anchor NodeParts and must be matched.
 */
const isFiller = (n: Node): boolean => {
  if (n.nodeType === Node.TEXT_NODE) return (n.nodeValue || '').trim() === '';
  if (n.nodeType === Node.COMMENT_NODE) {
    const v = n.nodeValue || '';
    // Hydration markers (CRP node anchors + CSA list-item anchors) are
    // structurally significant and must be matched. All other comments are
    // stripped by minifyHtml in production and must be skipped.
    return !/^CRP_\d+$/.test(v) && v !== '/CRP' && v !== 'CSA-S' && v !== 'CSA-E';
  }
  return false;
};

/**
 * Find top-level `<!--CSA-S-->` / `<!--CSA-E-->` pairs in a node list. List
 * items can themselves be lists (nested arrays/repeat), so matching is
 * depth-aware: only pairs whose `CSA-E` returns the depth to zero are
 * returned as items of THIS list; nested pairs belong to a child part and
 * are resolved when that child adopts its own item.
 */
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

/**
 * Walk a blueprint node-list and an existing node-list in lockstep, recording
 * the correspondence in `map`. The two lists share identical static structure;
 * they differ only where the blueprint has a marker pair `CRP_i` / `/CRP` and
 * the existing DOM has the rendered value nodes in between. Those value nodes
 * are skipped here — they are owned by the NodePart bound to the surrounding
 * marker comments. Whitespace-only text nodes are skipped on both sides so
 * that minified SSR output aligns with the unminified client blueprint.
 */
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
    if (isFiller(bpNode)) continue; // skip blueprint whitespace-only text
    // Skip existing filler to stay aligned with the next meaningful node.
    while (ei < exNodes.length && isFiller(exNodes[ei])) ei++;
    const exNode = exNodes[ei];
    const nodePath = `${path}/${bpNode.nodeType === Node.ELEMENT_NODE ? (bpNode as Element).nodeName.toLowerCase() : 'node'}[${bi}]`;
    if (!exNode) throw new HydrateMismatch('missing-node', nodePath, describeNode(bpNode), '<none>');
    // Elements must match by tag; text/comment nodes by type. Without the
    // tag check a <p> in the DOM would silently absorb a <div> template's
    // parts, producing a corrupted tree.
    if (bpNode.nodeType === Node.ELEMENT_NODE) {
      if (exNode.nodeType !== Node.ELEMENT_NODE || bpNode.nodeName !== exNode.nodeName) {
        throw new HydrateMismatch('element-tag', nodePath, describeNode(bpNode), describeNode(exNode));
      }
      if ((bpNode as Element).namespaceURI !== (exNode as Element).namespaceURI) {
        throw new HydrateMismatch('element-namespace', nodePath, describeNode(bpNode), describeNode(exNode));
      }
      map.set(bpNode, exNode);
      if (RAW_TEXT_TAGS.has((bpNode as Element).localName)) {
        // Raw-text content has no child nodes or comment anchors to adopt.
        // Bindings there are RawTextParts that reconcile the text themselves,
        // and native textarea values are text in SSR but properties on the
        // client.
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
    // After a start marker, skip the existing value nodes up to the MATCHING
    // `/CRP`. Node-position values can themselves be templates that emit
    // nested `CRP`/`/CRP` marker pairs at the same level, so we track depth:
    // each nested start increments, each `/CRP` decrements; stop at depth 0.
    if (bpNode.nodeType === Node.COMMENT_NODE && /^CRP_\d+$/.test(bpNode.nodeValue || '')) {
      let depth = 1;
      while (ei < exNodes.length && depth > 0) {
        const cur = exNodes[ei];
        if (cur.nodeType === Node.COMMENT_NODE) {
          if (/^CRP_\d+$/.test(cur.nodeValue || '')) depth++;
          else if (cur.nodeValue === '/CRP') {
            depth--;
            if (depth === 0) break; // matched the outer /CRP; leave ei on it
          }
        }
        ei++;
      }
    }
  }
  // Ensure there are no remaining non-filler existing nodes. Without this,
  // hydration could "succeed" while leaving extra DOM behind (e.g. nodes
  // injected by a browser extension, or leftover SSR divergence) that no Part
  // manages and subsequent updates would never remove. Falling back to a full
  // render is the safe outcome.
  while (ei < exNodes.length && isFiller(exNodes[ei])) ei++;
  if (ei < exNodes.length) {
    throw new HydrateMismatch('unexpected-node', `${path}/node[${ei}]`, 'end of template', describeNode(exNodes[ei]));
  }
};

/**
 * Rebind compiled parts (initially bound to blueprint nodes) to the
 * corresponding existing DOM nodes recorded by `reconcileNodeLists`. Node
 * parts are additionally marked for one-shot adoption of their existing value
 * nodes. Called recursively for nested template adoption.
 */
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
      // The element's spreads share one group: rebind it once.
      if (part.spread !== 0) continue;
      const el = map.get(part.group.element);
      if (!el) throw new HydrateMismatch('missing-part-element', 'part', 'attribute element', 'missing element');
      part.group.element = el as Element;
    } else if (part instanceof InterpolatedAttributePart) {
      // The bindings of one attribute share its interpolation: rebind it once.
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

// A shadow root container keeps its component styles at its start; they are
// not rendered output.
const renderedChildren = (container: Node): Node[] =>
  Array.from(container.childNodes).filter((node) => !isManagedStyle(node));

/**
 * Hydrate an existing container whose children were produced by SSR
 * (`renderToString(result, { hydrate: true })`). Binds Part objects to the
 * existing DOM nodes and adopts their SSR-rendered values instead of clearing
 * and rebuilding — preserving the server-rendered DOM (no flash, no lost
 * input/scroll, no duplicate component initialization).
 *
 * If the existing DOM cannot be confidently matched to the template, falls
 * back to a full `render()` so behaviour is always correct.
 */
export const hydrate = (result: TemplateResult, container: Node, metadata?: HydrationDiagnosticMetadata) => {
  // Nothing to hydrate (e.g. client-only render) — fall back to render.
  if (renderedChildren(container).length === 0) {
    return render(result, container);
  }
  // Already hydrated/managed by this template — use the fast update path.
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
    for (let i = 0; i < result.values.length; i++) {
      if (parts[i]) parts[i]!.update(result.values[i]);
    }
  } catch (e) {
    disposeFailedParts(parts);
    if (e instanceof HydrateMismatch) {
      // Mismatch between SSR output and client template (divergent render
      // output, manual DOM edits, etc.). Safe fall back to a full render so
      // behaviour is always correct. Warn so the lost hydration is visible —
      // a silent fallback here would hide a real SSR/client divergence.
      if (HYDRATION_DEV) reportHydrationMismatch(e, 'root', undefined, metadata);
      return render(result, container);
    }
    throw e;
  }

  containerCache.set(container, { identity, parts });
  if (container.isConnected) flushStyleAcquisitions();
};
