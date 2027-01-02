export class LiveResult {
  declare private readonly __cossackDirectiveBrand: void;
  constructor(public readonly value: unknown) {}
}

export class RepeatResult<T = unknown> {
  constructor(
    public readonly items: readonly T[],
    public readonly keyFn: (item: T, index: number) => unknown,
    public readonly templateFn: (item: T, index: number) => unknown,
  ) {}
}

export class KeyResult {
  constructor(
    public readonly value: unknown,
    public readonly template: unknown,
  ) {}
}

export class BindResult {
  declare private readonly __cossackDirectiveBrand: void;
  constructor(
    public readonly component: unknown,
    public readonly fieldName: string,
  ) {}
}

export class PreventDefaultResult {
  declare private readonly __cossackDirectiveBrand: void;
  constructor(
    public readonly handler: EventListener,
    public readonly novalidate: boolean,
  ) {}
}

export class IfDefinedResult {
  declare private readonly __cossackDirectiveBrand: void;
  constructor(public readonly value: unknown) {}
}

export class GuardResult {
  constructor(
    public readonly deps: unknown,
    public readonly factory: () => unknown,
  ) {}
}

/** A value that can change in place, without a render of the template around it. @internal */
export class LiveSlot {
  /** @internal */
  readonly parts = new Set<{ update(value: unknown): void; readonly startNode: Node }>();
  constructor(public value: unknown = null) {}

  /** Returns false when the slot is not on the page. */
  update(value: unknown): boolean {
    this.value = value;
    const parts = [...this.parts].filter(part => part.startNode.isConnected);
    for (const part of parts) part.update(this);
    return parts.length > 0;
  }

  toString(): string { return String(this.value); }
}

export class CacheResult {
  constructor(public readonly value: unknown) {}
}

/** Compares with the value in the DOM, not with the last rendered value. */
export const live = (value: unknown) => new LiveResult(value);

/** Renders a list. A row with the same key keeps its DOM when the order changes. */
export function repeat<T>(
  items: readonly T[],
  template: (item: T, index: number) => unknown,
): RepeatResult<T>;
export function repeat<T>(
  items: readonly T[],
  keyFn: (item: T, index: number) => unknown,
  template: (item: T, index: number) => unknown,
): RepeatResult<T>;
export function repeat<T>(
  items: readonly T[],
  keyFnOrTemplate: (item: T, index: number) => unknown,
  template?: (item: T, index: number) => unknown,
): RepeatResult<T> {
  if (template === undefined) {
    return new RepeatResult(items, (_item: T, index: number) => index, keyFnOrTemplate);
  }
  return new RepeatResult(items, keyFnOrTemplate, template);
}

/** `{ active: true, hidden: false }` gives `active`. */
export const classMap = (classInfo: Record<string, string | boolean | number>) => {
  return Object.keys(classInfo)
    .filter((key) => classInfo[key])
    .join(' ');
};

const cssPropertyName = (key: string): string =>
  key.includes('-') ? key : key.replace(/(?:^(webkit|moz|ms|o)|)(?=[A-Z])/g, '-$&').toLowerCase();

/** `{ fontSize: '1rem' }` gives `font-size:1rem`. Null values are left out. */
export const styleMap = (styleInfo: Record<string, string | undefined | null>) => {
  return Object.keys(styleInfo)
    .filter((key) => styleInfo[key] != null)
    .map((key) => `${cssPropertyName(key)}:${styleInfo[key]}`)
    .join(';');
};

/** Builds the template again when `value` changes. */
export const key = (value: unknown, template: unknown) => new KeyResult(value, template);

/** Two-way binding, for example `.value=${bind(this, 'address.city')}`. */
export const bind = (component: unknown, fieldName: string) =>
  new BindResult(component, fieldName);

/** @internal */
export function resolveField(component: unknown, path: string): unknown {
  const comp = component as any;
  if (!path.includes('.')) return comp?.[path];
  const parts = path.split('.');
  let current: any = comp?.[parts[0]];
  for (let i = 1; i < parts.length; i++) {
    if (current == null) return undefined;
    current = current[parts[i]];
  }
  return current;
}

/** @internal */
export function setField(component: unknown, path: string, value: unknown): void {
  const comp = component as any;
  if (!comp) return;
  if (!path.includes('.')) {
    comp[path] = value;
    return;
  }
  const parts = path.split('.');
  if (comp[parts[0]] == null) comp[parts[0]] = {};
  let current: any = comp[parts[0]];
  for (let i = 1; i < parts.length - 1; i++) {
    if (current == null || typeof current !== 'object') return;
    if (current[parts[i]] == null || typeof current[parts[i]] !== 'object') {
      current[parts[i]] = {};
    }
    current = current[parts[i]];
  }
  if (current != null && typeof current === 'object') {
    current[parts[parts.length - 1]] = value;
  }
}

/** Also sets `novalidate` on the form. Pass `{ novalidate: false }` to keep native validation. */
export const preventDefault = (
  handler: EventListener,
  options?: { novalidate?: boolean },
) => new PreventDefaultResult(handler, options?.novalidate ?? true);

/** Leaves out the attribute only for `undefined`. `null` and `false` render as text. */
export const ifDefined = (value: unknown) => new IfDefinedResult(value);

/** Runs `factory` again only when a value in `deps` changes (`===`). */
export const guard = (deps: unknown, factory: () => unknown) => new GuardResult(deps, factory);

/** Keeps the DOM and state of a template while another template shows. */
export const cache = (value: unknown) => new CacheResult(value);

export const when = (
  condition: unknown,
  trueCase: (c: unknown) => unknown,
  falseCase?: (c: unknown) => unknown,
) => (condition ? trueCase(condition) : falseCase?.(condition));

/** Uses the first case that equals the value (`===`). */
export const choose = <T>(
  value: T,
  cases: Array<[T, (v: T, i: number) => unknown]>,
  defaultCase?: () => unknown,
): unknown => {
  for (let i = 0; i < cases.length; i++) {
    const [lookup, fn] = cases[i];
    if (lookup === value) return fn(value, i);
  }
  return defaultCase?.();
};

export const map = <T>(
  iterable: Iterable<T> | ArrayLike<T>,
  identityFn: (item: T, index: number) => unknown,
): unknown[] => Array.from(iterable, identityFn);

/** Puts `joiner` between the items. */
export const join = <T>(
  iterable: Iterable<T> | ArrayLike<T>,
  valueFn: (item: T, index: number) => unknown,
  joiner: unknown | ((index: number) => unknown),
): unknown[] => {
  const arr = Array.from(iterable);
  const out: unknown[] = [];
  const sepFn = typeof joiner === 'function' ? (joiner as (i: number) => unknown) : () => joiner;
  for (let i = 0; i < arr.length; i++) {
    out.push(valueFn(arr[i], i));
    if (i < arr.length - 1) out.push(sepFn(i));
  }
  return out;
};

/** The numbers from start to end, without end. */
export const range = (startOrEnd: number, end?: number, step = 1): number[] => {
  const start = end === undefined ? 0 : startOrEnd;
  const stop = end === undefined ? startOrEnd : end;
  const out: number[] = [];
  if (step === 0) return out;
  if (step > 0) {
    for (let n = start; n < stop; n += step) out.push(n);
  } else {
    for (let n = start; n > stop; n += step) out.push(n);
  }
  return out;
};

export type RefCallback = (el: Element | undefined) => void;
