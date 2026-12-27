import './metadata';
import type { Context } from 'hono';
import { enforceActionAuthorization } from './action-authorization';
import { enforceActionInput } from './action-input';
import { readFormData } from './context';
import { isServer } from './environment';
import { fieldErrorsOf, isClientVisibleError, type FieldErrors } from './errors';
import { flash, flashed, selectInput } from './flash';
import { parseFormData } from './forms';
import { __ } from './i18n';
import { enforceMethodRateLimit } from './rate-limit';
import { RpcError } from './rpc-stream';
import { collectServerMethodMetadata } from './server-method-metadata';
import { isSchema, validate, type InputOf, type RawInputOf, type Schema, type ValidationResult } from './standard-schema';

type FormPaths<T, Depth extends unknown[] = []> = Depth['length'] extends 8 ? never
  : T extends Date | File | Blob ? never
  : T extends readonly (infer Item)[] ? `${number}` | (FormPaths<Item, [...Depth, unknown]> extends infer Path extends string ? `${number}.${Path}` : never)
  : T extends object ? { [Key in Extract<keyof T, string>]: Key | (FormPaths<T[Key], [...Depth, unknown]> extends infer Path extends string ? `${Key}.${Path}` : never) }[Extract<keyof T, string>]
  : never;
/** A field name, such as `email`, `address.city` or `items.0.name`. */
export type FormFieldPath<T> = FormPaths<T>;
type ValueAtPath<T, P extends string> = P extends `${infer Key}.${infer Rest}`
  ? T extends readonly (infer Item)[] ? Key extends `${number}` ? ValueAtPath<Item, Rest> : never
    : Key extends keyof T ? ValueAtPath<T[Key], Rest> : never
  : T extends readonly (infer Item)[] ? P extends `${number}` ? Item : never
    : P extends keyof T ? T[P] : never;
export type FormFieldValue<T, P extends string> = ValueAtPath<T, P>;

export type FormSubmitResult<Result = unknown> =
  | { status: 'submitted'; result: Result }
  | { status: 'invalid'; errors: FieldErrors }
  | { status: 'failed'; error: unknown }
  | { status: 'busy' };

export interface FormOptions<S extends Schema, Result = unknown> {
  /** The values at the start. They also give the shape of the form data in `post()`. */
  values: RawInputOf<S>;
  /** A `@Server({ input })` method of the component, or a function that runs in the browser with the parsed data. */
  action: (data: InputOf<S>) => Result;
  /** The HTML ID of the form. It must be unique on the page. Default: `form`. */
  id?: string;
  /** When a field is checked the first time. A field with an error is checked on each input. Default: `blur`. */
  validateOn?: 'input' | 'blur' | 'submit';
  /** Runs in the browser after the action. */
  onSuccess?: (result: Awaited<Result>, form: FormState<S, Result>) => unknown;
  /** `false` does not keep the typed values when `post()` finds an error. Credentials and files are never kept. */
  keep?: boolean;
  /** The largest body of `post()` in bytes, files included. Default: 8 MiB. */
  maxBytes?: number;
}

export type FormFieldKind = 'text' | 'checkbox' | 'file' | 'files' | 'select-multiple';
export interface FormFieldOptions {
  /** Needed for files. By default, a boolean gives a checkbox and a list gives a multiple select. */
  kind?: FormFieldKind;
  /** The value of one radio button, or of one checkbox of a list. */
  option?: string;
  /** Replaces the HTML ID. */
  id?: string;
  /** The ID of a help text. */
  describedBy?: string;
}
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type ControlEvent = Event & { readonly currentTarget: Control };
// These are types, not interfaces, because an interface does not fit an index signature such as `data-*`.
/** The attributes of an input, select or textarea. */
export type FormInputAttributes = {
  id: string;
  name: string;
  type?: 'checkbox' | 'radio' | 'file';
  value?: string;
  multiple?: boolean;
  '.value'?: string;
  '.checked'?: boolean;
  'aria-invalid': 'true' | undefined;
  'aria-describedby': string | undefined;
  '@input'?: (event: ControlEvent) => void;
  '@change'?: (event: ControlEvent) => void;
  '@blur': (event: Event) => void;
};
export type FormAttributes = {
  id: string;
  method: 'post';
  enctype: 'multipart/form-data';
  novalidate: true;
  'aria-busy': 'true' | 'false';
  '@submit': (event: Event & { readonly currentTarget: HTMLFormElement }) => Promise<void>;
  '@reset': (event: Event) => void;
};
export type FormMessageAttributes = { id: string; role: 'alert'; tabindex?: -1 };
export interface FormField<Value = unknown> {
  id: string;
  name: string;
  value: Value;
  error: string | undefined;
  touched: boolean;
  dirty: boolean;
  /** For a control that has no native input. */
  set: (value: Value) => void;
  /** Attributes of the `<label>`. */
  label: { for: string };
  /** Attributes of the control. */
  input: FormInputAttributes;
  /** Attributes of the element with the error text. */
  message: FormMessageAttributes;
}
export interface FormSnapshot {
  initial?: unknown;
  values?: unknown;
  errors?: FieldErrors;
  submitted?: true;
}

const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const PATH_PART = /^(?:[a-zA-Z_][a-zA-Z0-9_]{0,127}|0|[1-9][0-9]{0,4})$/;
const INDEX = /^(?:0|[1-9][0-9]{0,4})$/;
const HTML_ID = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/;
// A browser refuses a cookie above 4 KB, and the flash cookie holds both.
const KEPT_VALUES_BYTES = 1500;
const KEPT_ERRORS_BYTES = 900;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (!isRecord(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) if (!FORBIDDEN.has(key)) copy[key] = clone(value[key]);
  return copy as T;
}
function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((item, index) => same(item, right[index]));
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
}
function pathParts(path: string): string[] {
  const parts = String(path).split('.');
  if (parts.some(part => !PATH_PART.test(part) || FORBIDDEN.has(part))) throw new TypeError(`[Cossack] Invalid form field path '${path}'.`);
  return parts;
}
function read(root: unknown, parts: string[]): unknown {
  let current = root;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
function write(root: unknown, parts: string[], value: unknown): void {
  let current = root as Record<string, unknown>;
  parts.forEach((part, index) => {
    if (!isRecord(current) && !Array.isArray(current)) throw new TypeError(`[Cossack] The form has no field '${parts.join('.')}'.`);
    if (Array.isArray(current) && (!INDEX.test(part) || Number(part) > current.length)) {
      throw new TypeError(`[Cossack] '${parts.join('.')}' must use an index of the list, or its length to add an item.`);
    }
    if (index === parts.length - 1) { current[part] = value; return; }
    current[part] ??= INDEX.test(parts[index + 1]!) ? [] : {};
    current = current[part] as Record<string, unknown>;
  });
}
const covers = (path: string, key: string) => key === path || key.startsWith(`${path}.`);

/** Keep only the fields of the form, because the values of a page go to the browser. */
function pick(shape: unknown, value: unknown): unknown {
  if (!isRecord(shape) || !isRecord(value) || !Object.keys(shape).length) return clone(value);
  return Object.fromEntries(Object.keys(shape).map(key => [key, key in value ? pick(shape[key], value[key]) : clone(shape[key])]));
}
function overlay(base: unknown, value: unknown): unknown {
  if (!isRecord(base) || !isRecord(value)) return clone(value);
  const result = clone(base);
  for (const key of Object.keys(value)) result[key] = overlay(base[key], value[key]);
  return result;
}
/** Give the data of a native form the same types as the values in the browser. */
function shaped(shape: unknown, value: unknown): unknown {
  if (value instanceof File && !value.name && !value.size) value = undefined;
  if (Array.isArray(shape)) {
    if (value === undefined) return [];
    const list = isRecord(value) ? Object.keys(value).filter(key => INDEX.test(key)).sort((a, b) => Number(a) - Number(b)).map(key => (value as Record<string, unknown>)[key])
      : Array.isArray(value) ? value : [value];
    return list.map(item => shaped(shape[0], item)).filter(item => item !== undefined);
  }
  if (typeof shape === 'boolean') return value === undefined || value === 'false' ? false : value === 'on' || value === 'true' ? true : value;
  if (isRecord(shape) && (value === undefined || isRecord(value))) {
    const source = value ?? {};
    return Object.fromEntries([...new Set([...Object.keys(shape), ...Object.keys(source)])].map(key => [key, shaped(shape[key], source[key])]));
  }
  return value;
}
function scalarPaths(value: unknown, path = ''): string[] {
  const nested = Array.isArray(value) ? value.some(item => typeof item === 'object' && item !== null) : isRecord(value);
  if (!nested) return path ? [path] : [];
  return Object.entries(value as object).flatMap(([key, item]) => scalarPaths(item, path ? `${path}.${key}` : key));
}
const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

const VISIBLE_CODES = new Set(['COSSACK_RPC_CLIENT_ERROR', 'COSSACK_RPC_RATE_LIMITED', 'COSSACK_AUTH_UNAUTHENTICATED', 'COSSACK_AUTH_FORBIDDEN']);
function messageFor(error: unknown): string {
  if (isClientVisibleError(error) || error instanceof RpcError && VISIBLE_CODES.has(error.code)) return error.message;
  return __('Could not submit the form. Try again.');
}

const formsOf = new WeakMap<object, Map<string, FormState<any, any>>>();
const unclaimed = new WeakMap<object, Record<string, FormSnapshot>>();

export function serializeForms(owner: object): Record<string, FormSnapshot> | undefined {
  const entries = [...formsOf.get(owner) ?? []].flatMap(([id, form]) => {
    const snapshot = form.__snapshot();
    return snapshot ? [[id, snapshot] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}
export function hydrateForms(owner: object, snapshots: Record<string, FormSnapshot>): void {
  unclaimed.set(owner, snapshots);
  for (const [id, form] of formsOf.get(owner) ?? []) if (Object.hasOwn(snapshots, id)) form.__hydrate(snapshots[id]!);
}
export function captureForms(owner: object): ReadonlyMap<string, FormState<any, any>> | undefined {
  return formsOf.get(owner);
}
export function adoptForms(owner: object, drafts: ReadonlyMap<string, FormState<any, any>> | undefined): void {
  for (const [id, form] of formsOf.get(owner) ?? []) {
    const draft = drafts?.get(id);
    if (draft && draft !== form) form.__adopt(draft);
  }
}

/** The state of one form. Create it with `createForm()`. */
export class FormState<S extends Schema, Result = unknown> {
  readonly id: string;
  private readonly declared: RawInputOf<S>;
  private readonly actionName?: string;
  private initial: unknown;
  private current: unknown;
  private failures: FieldErrors = Object.create(null);
  /** Errors that only the server knows. They stay until the field changes. */
  private readonly remote = new Set<string>();
  private readonly visited = new Set<string>();
  private readonly edited = new Set<string>();
  private readonly bound = new Map<string, { id: string; name: string; kind: FormFieldKind }>();
  private readonly handlers = new Map<string, Pick<FormInputAttributes, '@change' | '@blur'>>();
  private checking?: AbortController;
  private kept?: FormSnapshot;
  private busy = false;
  private done = false;
  private outcome?: Awaited<Result>;

  constructor(private readonly owner: object, readonly schema: S, private readonly options: FormOptions<S, Result>) {
    this.id = options.id ?? 'form';
    if (!HTML_ID.test(this.id)) throw new TypeError(`[Cossack] '${this.id}' is not a valid form ID.`);
    if (!isSchema(schema)) throw new TypeError('[Cossack] createForm() needs a schema, such as input.object().');
    if (typeof options.action !== 'function') throw new TypeError('[Cossack] createForm() needs an action. Declare the method before the form.');
    const methods = collectServerMethodMetadata(owner.constructor);
    this.actionName = Object.keys(methods).find(name => (owner as Record<string, unknown>)[name] === options.action);
    if (isServer && this.actionName && !methods[this.actionName].input) {
      throw new Error(`[Cossack] The form '${this.id}' calls ${owner.constructor.name}.${this.actionName}(), which does not check its input. Write @Server({ input: schema }).`);
    }
    this.declared = clone(options.values);
    this.initial = this.current = this.declared;
    if (isServer) {
      this.kept = flashed<FormSnapshot>(this.flashKey);
      this.applyKept();
    }
  }

  /** The values as the user typed them. */
  get values(): RawInputOf<S> { return clone(this.current) as RawInputOf<S>; }
  /** Error messages by field path. */
  get errors(): Readonly<FieldErrors> {
    const { _, ...errors } = this.failures;
    return errors;
  }
  /** The message for the whole form. */
  get error(): string | undefined { return this.failures._; }
  /** An action is running. */
  get pending(): boolean { return this.busy; }
  /** The last submit worked, and the values did not change after it. */
  get submitted(): boolean { return this.done; }
  /** What the action returned. */
  get result(): Awaited<Result> | undefined { return this.outcome; }
  get dirty(): boolean { return !same(this.initial, this.current); }

  /** Attributes of the `<form>`. */
  get attributes(): FormAttributes {
    return {
      id: this.id, method: 'post', enctype: 'multipart/form-data', novalidate: true, 'aria-busy': this.busy ? 'true' : 'false',
      '@submit': this.onSubmit, '@reset': this.onReset,
    };
  }
  /** Attributes of the element that shows `error`. */
  get message(): FormMessageAttributes { return { id: `${this.id}-message`, role: 'alert', tabindex: -1 }; }

  field<P extends FormFieldPath<RawInputOf<S>>>(path: P, options: FormFieldOptions = {}): FormField<FormFieldValue<RawInputOf<S>, P>> {
    const parts = pathParts(path);
    const value = read(this.current, parts);
    const { option } = options;
    const kind = options.kind ?? (typeof value === 'boolean' || option !== undefined && Array.isArray(value) ? 'checkbox' : Array.isArray(value) ? 'select-multiple' : 'text');
    const id = options.id ?? [this.id, ...parts, ...(option === undefined ? [] : [option.replace(/[^A-Za-z0-9_-]/g, '-')])].join('-');
    if (!HTML_ID.test(id) || options.describedBy !== undefined && /[^\w\s-]/.test(options.describedBy)) throw new TypeError(`[Cossack] '${path}' needs valid HTML IDs.`);
    const name = parts[0] + parts.slice(1).map(part => `[${part}]`).join('') + (Array.isArray(value) && kind !== 'text' || kind === 'files' ? '[]' : '');
    if (!this.bound.has(path) || option === undefined) this.bound.set(path, { id, name, kind });
    const error = this.errorAt(path);
    const messageId = `${options.id ?? [this.id, ...parts].join('-')}-error`;
    const { '@change': change, '@blur': blur } = this.handlersOf(path, option);
    const input: FormInputAttributes = {
      id, name, 'aria-invalid': error === undefined ? undefined : 'true',
      'aria-describedby': [options.describedBy, error === undefined ? undefined : messageId].filter(Boolean).join(' ') || undefined, '@blur': blur,
    };
    if (kind === 'checkbox') Object.assign(input, { type: 'checkbox', '.checked': option === undefined ? value === true : Array.isArray(value) && value.includes(option), '@change': change }, option === undefined ? {} : { value: option });
    else if (option !== undefined) Object.assign(input, { type: 'radio', value: option, '.checked': value === option, '@change': change });
    else if (kind === 'file' || kind === 'files') Object.assign(input, { type: 'file', multiple: kind === 'files', '@change': change });
    else if (kind === 'select-multiple') Object.assign(input, { multiple: true, '@change': change });
    else Object.assign(input, { '.value': value === undefined || value === null ? '' : String(value), '@input': change });
    return {
      id, name, value: clone(value) as FormFieldValue<RawInputOf<S>, P>, error, touched: this.visited.has(path),
      dirty: !same(read(this.initial, parts), value), set: next => this.setValue(path, next),
      label: { for: id }, input, message: { id: messageId, role: 'alert' },
    };
  }

  setValue<P extends FormFieldPath<RawInputOf<S>>>(path: P, value: FormFieldValue<RawInputOf<S>, P>): void {
    const next = clone(this.current);
    write(next, pathParts(path), clone(value));
    if (same(this.current, next)) return;
    const failed = this.errorAt(path) !== undefined;
    this.current = next;
    this.done = false;
    for (const key of [...this.remote]) if (covers(path, key) || covers(key, path)) this.remote.delete(key);
    for (const key of Object.keys(this.failures)) if (key.startsWith(`${path}.`)) delete this.failures[key];
    this.sync();
    this.notify();
    if (failed || this.options.validateOn === 'input') void this.check(path);
  }

  /** Show your own error at a field. It stays until the field changes. */
  setError(path: FormFieldPath<RawInputOf<S>> | '_', message: string): void {
    this.failures[path] = message;
    this.remote.add(path);
    this.notify();
  }

  clearErrors(): void {
    this.failures = Object.create(null);
    this.remote.clear();
    this.notify();
  }

  /** Go back to the values of the last `reset(values)` or of the last submit. With values, set new ones, such as the record of an edit form in `init()`. */
  reset(values?: RawInputOf<S>): void {
    if (values !== undefined) this.initial = pick(this.declared, values);
    this.current = this.initial;
    this.visited.clear();
    this.edited.clear();
    this.checking?.abort();
    this.failures = Object.create(null);
    this.remote.clear();
    if (isServer) this.applyKept();
    this.sync();
    this.notify();
  }

  /** Go back to the values of `createForm()`. */
  clear(): void { this.reset(this.declared); }

  /** Check all fields and show the errors. */
  async validate(): Promise<ValidationResult<InputOf<S>>> {
    this.checking?.abort();
    const result = await validate(this.schema, this.values);
    this.show(result.errors ?? {});
    return result;
  }

  /** Check the values and run the action. The form calls it on submit. */
  async submit(): Promise<FormSubmitResult<Awaited<Result>>> {
    if (this.busy) return { status: 'busy' };
    this.busy = true;
    this.done = false;
    delete this.failures._;
    this.checking?.abort();
    this.notify();
    const sent = this.values;
    try {
      const checked = await validate(this.schema, sent);
      if (!checked.valid) {
        this.show(checked.errors);
        return { status: 'invalid', errors: checked.errors };
      }
      try {
        const run = this.actionName ? () => (this.owner as Record<string, (data: unknown) => unknown>)[this.actionName!]!(sent) : () => this.options.action(checked.data);
        this.outcome = await run() as Awaited<Result>;
      } catch (error) {
        const errors = fieldErrorsOf(error);
        if (errors) {
          for (const path of Object.keys(errors)) {
            if (path !== '_' && !same(read(sent, path.split('.')), read(this.current, path.split('.')))) delete errors[path];
          }
          if (!Object.keys(errors).length) errors._ = (error as Error).message;
          this.show(errors, true);
          return { status: 'invalid', errors };
        }
        if (!(error instanceof RpcError) && !isClientVisibleError(error)) console.error(error);
        this.show({ _: messageFor(error) });
        return { status: 'failed', error };
      }
      this.initial = sent;
      this.done = same(sent, this.current);
      this.show({});
    } finally {
      this.busy = false;
      this.notify();
    }
    await this.options.onSuccess?.(this.outcome, this);
    return { status: 'submitted', result: this.outcome };
  }

  /** Handle a form post without JavaScript. Return the result from `post()` of the page. */
  async post(): Promise<Response> {
    if (!isServer) throw new Error('[Cossack] form.post() runs only on the server.');
    const name = this.actionName;
    if (!name) throw new Error(`[Cossack] form.post() needs a @Server method as the action of the form '${this.id}'.`);
    const owner = this.owner as Record<string, (...args: unknown[]) => unknown> & { c: Context; _redirectResponse?: Response };
    const { c } = owner;
    const limited = await enforceMethodRateLimit(c, owner.constructor, name, `form:${owner.constructor.name}`);
    if (limited) return limited;
    const posted = shaped(this.declared, parseFormData(await readFormData(c.req, this.options.maxBytes)));
    const signal = c.req.raw.signal;
    let errors: FieldErrors | undefined;
    try {
      const payload = await enforceActionInput(owner.constructor, name, [posted], { signal });
      await enforceActionAuthorization(owner.constructor, name, payload, c, signal);
      const result = await owner[name]!(...payload);
      if (result instanceof Response) return result;
      if (owner._redirectResponse) return owner._redirectResponse;
    } catch (error) {
      errors = fieldErrorsOf(error) ?? (isClientVisibleError(error) ? { _: error.message } : undefined);
      if (!errors) throw error;
    }
    flash(this.flashKey, errors ? this.keep(posted, errors) : { submitted: true });
    const url = new URL(c.req.url);
    return c.redirect(url.pathname + url.search, 303);
  }

  private get flashKey(): string { return `form:${this.owner.constructor.name}:${this.id}`; }

  private keep(posted: unknown, errors: FieldErrors): FormSnapshot {
    const kept: FieldErrors = {};
    const fields = new Set(Object.keys(isRecord(this.declared) ? this.declared : {}));
    const open = isRecord(this.declared) && !fields.size;
    for (const [path, message] of Object.entries(errors)) {
      const key = open || fields.has(path.split('.')[0]!) ? path : '_';
      if (kept[key] === undefined && jsonBytes({ ...kept, [key]: message }) <= KEPT_ERRORS_BYTES) kept[key] = message;
    }
    if (this.options.keep === false) return { errors: kept };
    const values = selectInput(posted as Record<string, unknown>, { fields: scalarPaths(posted) });
    return jsonBytes(values) > KEPT_VALUES_BYTES ? { errors: kept } : { errors: kept, values };
  }

  private applyKept(): void {
    if (!this.kept) return;
    if (this.kept.values !== undefined) this.current = overlay(this.initial, this.kept.values);
    if (this.kept.errors) this.failures = Object.assign(Object.create(null), this.kept.errors);
    this.done = this.kept.submitted === true;
  }

  private errorAt(path: string): string | undefined {
    if (this.failures[path] !== undefined) return this.failures[path];
    const below = Object.keys(this.failures).find(key => key.startsWith(`${path}.`)
      && ![...this.bound.keys()].some(other => other.length > path.length && covers(other, key)));
    return below && this.failures[below];
  }

  private show(errors: FieldErrors, remote = false): void {
    this.failures = Object.assign(Object.create(null), errors);
    this.remote.clear();
    if (remote) for (const path of Object.keys(errors)) this.remote.add(path);
    const hidden = Object.keys(errors).find(key => key !== '_' && ![...this.bound.keys()].some(path => covers(path, key)));
    if (hidden) this.failures._ ??= errors[hidden]!;
    this.notify();
  }

  /** A Standard Schema checks the whole value, so show only the errors that are due. */
  private async check(path: string): Promise<void> {
    this.checking?.abort();
    const checking = this.checking = new AbortController();
    try {
      const { errors = {} } = await validate(this.schema, this.values, { signal: checking.signal });
      if (checking.signal.aborted) return;
      const next: FieldErrors = Object.create(null);
      for (const [key, message] of Object.entries(errors)) if (covers(path, key) || this.failures[key] !== undefined) next[key] = message;
      for (const key of this.remote) if (this.failures[key] !== undefined) next[key] = this.failures[key]!;
      // Removing it here can move the submit button during a click.
      if (this.failures._ !== undefined) next._ ??= this.failures._;
      this.failures = next;
      this.notify();
    } catch (error) {
      if (!checking.signal.aborted) throw error;
    }
  }

  private handlersOf(path: string, option?: string): Pick<FormInputAttributes, '@change' | '@blur'> {
    const key = option === undefined ? path : `${path}=${option}`;
    let handlers = this.handlers.get(key);
    if (!handlers) this.handlers.set(key, handlers = {
      '@change': ({ currentTarget: control }) => {
        this.edited.add(path);
        this.setValue(path as FormFieldPath<RawInputOf<S>>, this.valueOf(control, path, option) as never);
      },
      '@blur': () => {
        this.visited.add(path);
        const changed = this.edited.has(path) || !same(read(this.initial, pathParts(path)), read(this.current, pathParts(path)));
        if (changed && !this.busy && !this.remote.has(path) && this.options.validateOn !== 'submit') void this.check(path);
        this.notify();
      },
    });
    return handlers;
  }

  private valueOf(control: Control, path: string, option?: string): unknown {
    if (control.type === 'checkbox') {
      const { checked } = control as HTMLInputElement;
      if (option === undefined) return checked;
      const list = (read(this.current, pathParts(path)) as unknown[] | undefined) ?? [];
      return checked ? [...list.filter(item => item !== option), option] : list.filter(item => item !== option);
    }
    if (control.type === 'file') {
      const files = Array.from((control as HTMLInputElement).files ?? []);
      return (control as HTMLInputElement).multiple ? files : files[0];
    }
    if (control.type === 'select-multiple') return Array.from((control as HTMLSelectElement).selectedOptions, item => item.value);
    return control.value;
  }

  /** The template cannot clear a file input or change the options of a multiple select. */
  private sync(): void {
    if (isServer || typeof document === 'undefined') return;
    for (const [path, { id, kind }] of this.bound) {
      if (kind !== 'file' && kind !== 'files' && kind !== 'select-multiple') continue;
      const control = document.getElementById(id) as Control | null;
      const value = read(this.current, pathParts(path));
      if (control?.type === 'file' && (value === undefined || value === null || Array.isArray(value) && !value.length) && control.value) control.value = '';
      if (control?.type === 'select-multiple') {
        for (const item of Array.from((control as HTMLSelectElement).options)) item.selected = Array.isArray(value) && value.includes(item.value);
      }
    }
  }

  private readonly onSubmit = async (event: Event & { readonly currentTarget: HTMLFormElement }): Promise<void> => {
    event.preventDefault();
    const element = event.currentTarget;
    const { status } = await this.submit();
    if (status === 'invalid' || status === 'failed') this.focus(element);
  };
  private readonly onReset = (event: Event): void => {
    // The browser would write its own default values after this event.
    event.preventDefault();
    this.reset();
  };

  private focus(element: HTMLFormElement): void {
    for (const control of Array.from(element.elements) as Control[]) {
      if (control.disabled || control.type === 'hidden') continue;
      for (const [path, { id, name }] of this.bound) {
        if ((control.id === id || control.name === name) && this.errorAt(path) !== undefined) { control.focus(); return; }
      }
    }
    element.querySelector<HTMLElement>(`#${this.message.id}`)?.focus();
  }

  private notify(): void {
    if (!isServer) (this.owner as { requestUpdate?: () => unknown }).requestUpdate?.();
  }

  /** @internal */
  __snapshot(): FormSnapshot | undefined {
    const snapshot: FormSnapshot = {
      ...(same(this.declared, this.initial) ? {} : { initial: this.initial }),
      ...(same(this.initial, this.current) ? {} : { values: this.current }),
      ...(Object.keys(this.failures).length ? { errors: { ...this.failures } } : {}),
      ...(this.done ? { submitted: true as const } : {}),
    };
    return Object.keys(snapshot).length ? snapshot : undefined;
  }
  /** @internal */
  __hydrate(snapshot: FormSnapshot): void {
    if (snapshot.initial !== undefined) this.initial = snapshot.initial;
    this.current = snapshot.values ?? this.initial;
    this.failures = Object.assign(Object.create(null), snapshot.errors);
    for (const path of Object.keys(this.failures)) this.remote.add(path);
    this.done = snapshot.submitted === true;
  }
  /** @internal */
  __adopt(draft: FormState<S, Result>): void {
    if (draft.dirty) {
      this.current = draft.current;
      this.failures = Object.assign(Object.create(null), draft.failures);
      for (const path of draft.remote) this.remote.add(path);
      for (const path of draft.visited) this.visited.add(path);
    }
    this.done = draft.done;
    this.outcome = draft.outcome;
  }
}

/** A form of this component. The schema gives the types and the checks, in the browser and on the server. */
export function createForm<S extends Schema, Result>(owner: object, schema: S, options: FormOptions<S, Result>): FormState<S, Result> {
  const form = new FormState(owner, schema, options);
  let forms = formsOf.get(owner);
  if (!forms) formsOf.set(owner, forms = new Map());
  if (forms.has(form.id)) throw new Error(`[Cossack] Two forms of ${owner.constructor.name} have the ID '${form.id}'. Set another id.`);
  forms.set(form.id, form);
  const snapshots = unclaimed.get(owner);
  if (snapshots && Object.hasOwn(snapshots, form.id)) form.__hydrate(snapshots[form.id]!);
  return form;
}
