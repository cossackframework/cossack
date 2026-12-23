export type PathSegment = string | typeof ARRAY_NEXT;

export const ARRAY_NEXT: unique symbol = Symbol('array-next');

function createContainer(made?: WeakSet<object>): Record<string, unknown> {
  const container = Object.create(null) as Record<string, unknown>;
  made?.add(container);
  return container;
}

/** A key can also reach a string, a File or an array, and these have a prototype. */
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function parseKeyPath(key: string): PathSegment[] {
  const segments: PathSegment[] = [];
  const firstBracket = key.indexOf('[');

  if (firstBracket === -1) {
    if (key.length > 0) segments.push(key);
    return segments;
  }

  if (firstBracket > 0) {
    segments.push(key.slice(0, firstBracket));
  }

  let i = firstBracket;
  while (i < key.length) {
    if (key[i] !== '[') {
      i++;
      continue;
    }
    const close = key.indexOf(']', i + 1);
    if (close === -1) break;
    const inner = key.slice(i + 1, close);
    segments.push(inner === '' ? ARRAY_NEXT : inner);
    i = close + 1;
  }

  return segments;
}

/** `address[street]` becomes a nested object, and `tags[]` becomes an array. */
export function parseFormData(
  input: FormData | Record<string, unknown>,
): Record<string, unknown> {
  const made = new WeakSet<object>();
  const root = createContainer(made);

  const pairs: Array<[string, unknown]> = [];
  if (typeof FormData !== 'undefined' && input instanceof FormData) {
    input.forEach((value, key) => pairs.push([key, value]));
  } else {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      pairs.push([k, v]);
    }
  }

  for (const [rawKey, rawValue] of pairs) {
    const segments = parseKeyPath(rawKey);
    if (segments.length === 0) continue;
    if (segments.some(segment => typeof segment === 'string' && FORBIDDEN_SEGMENTS.has(segment))) continue;
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      assignPath(root, segments, value, made);
    }
  }

  return root;
}

/** `contacts[][name]` fills the last item, or adds one when that item already has a name. */
function assignPath(
  root: Record<string, unknown>,
  segments: PathSegment[],
  value: unknown,
  made: WeakSet<object>,
): void {
  let container = root as AnyContainer;

  for (let depth = 0; depth < segments.length; depth++) {
    const seg = segments[depth];
    const isLast = depth === segments.length - 1;
    const nextSeg: PathSegment | undefined = segments[depth + 1];

    if (seg === ARRAY_NEXT) {
      if (!Array.isArray(container)) return;
      const arr = container as unknown[];
      if (isLast) {
        arr.push(value);
        return;
      }
      const childIsArray = nextSeg === ARRAY_NEXT;
      const last = arr[arr.length - 1];
      const nextKey = typeof nextSeg === 'string' ? nextSeg : undefined;
      const canMerge =
        last !== undefined &&
        typeof last === 'object' &&
        last !== null &&
        made.has(last) &&
        !Array.isArray(last) &&
        nextKey !== undefined &&
        !(nextKey in (last as Record<string, unknown>));
      if (canMerge) {
        container = last as AnyContainer;
      } else {
        const slot: unknown = childIsArray ? madeArray(made) : createContainer(made);
        arr.push(slot);
        container = slot as AnyContainer;
      }
      continue;
    }

    if (Array.isArray(container)) return;
    const obj = container as Record<string, unknown>;
    if (isLast) {
      const existing = obj[seg];
      if (existing === undefined || existing === null) {
        obj[seg] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        obj[seg] = [existing, value];
      }
      return;
    }

    const childIsArray = nextSeg === ARRAY_NEXT;
    let child = obj[seg];
    if (child === undefined || child === null) {
      child = childIsArray ? madeArray(made) : createContainer(made);
      obj[seg] = child;
    }
    // The key conflicts with an earlier one (`a=1`, then `a[x]=2`), so drop it.
    if (typeof child !== 'object' || child === null || !made.has(child) || Array.isArray(child) !== childIsArray) return;
    container = child as AnyContainer;
  }
}

function madeArray(made: WeakSet<object>): unknown[] {
  const array: unknown[] = [];
  made.add(array);
  return array;
}

type AnyContainer = Record<string, unknown> | unknown[];
