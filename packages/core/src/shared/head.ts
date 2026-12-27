/** `string & {}` keeps autocomplete and lets `head()` go without a return type. */
import { enterRender, exitRender } from './server-fn';

export type HeadTagName = 'title' | 'meta' | 'link' | 'script' | 'style' | 'base' | (string & {});

export interface HeadTag {
    tag: HeadTagName;
    attributes?: Record<string, string | number | boolean | undefined>;
    children?: string;
}

export interface HeadContext {
  title: string;
  description: string;
  image: string;
  meta: HeadTag[];
  links: HeadTag[];
  scripts: HeadTag[];
  tags: HeadTag[];
}

export interface HeadValue {
  title?: string;
  description?: string;
  image?: string;
  meta?: HeadTag[];
  links?: HeadTag[];
  scripts?: HeadTag[];
  tags?: HeadTag[];
}

export function buildHeadContext(tags: HeadTag[]): HeadContext {
  const context: HeadContext = {
    title: '',
    description: '',
    image: '',
    meta: [],
    links: [],
    scripts: [],
    tags: [],
  };

  for (const tag of tags) {
    switch (tag.tag) {
      case 'title':
        context.title = tag.children || '';
        break;
      case 'meta':
        const name = tag.attributes?.name || tag.attributes?.property;
        if (name === 'description' || name === 'og:description') {
          context.description = String(tag.attributes?.content || '');
        } else if (name === 'og:image' || name === 'twitter:image') {
          context.image = String(tag.attributes?.content || '');
        }
        context.meta.push(tag);
        break;
      case 'link':
        context.links.push(tag);
        break;
      case 'script':
        context.scripts.push(tag);
        break;
      default:
        context.tags.push(tag);
        break;
    }
  }

  return context;
}

/** Tags add up from the page out to the App. An outer `title` replaces an inner one. */
export function mergeHead(context: HeadContext, value: HeadValue): HeadTag[] {
  const title = value.title ?? context.title;

  const meta = [...context.meta, ...(value.meta ?? [])];
  const links = [...context.links, ...(value.links ?? [])];
  const scripts = [...context.scripts, ...(value.scripts ?? [])];
  const tags = [...context.tags, ...(value.tags ?? [])];

  if (isDevMode()) {
    warnIfMisplaced('meta', value.meta, ['meta']);
    warnIfMisplaced('links', value.links, ['link']);
  }

  const result: HeadTag[] = [];
  if (title) result.push({ tag: 'title', children: title });

  // `context` holds the inner levels, and the innermost value wins.
  const add = (key: 'name' | 'property', name: string, content: string | undefined) => {
    if (content && !meta.some((tag) => tag.attributes?.[key] === name)) {
      result.push({ tag: 'meta', attributes: { [key]: name, content } });
    }
  };
  add('name', 'description', value.description);
  add('property', 'og:description', value.description);
  add('property', 'og:image', value.image);
  add('name', 'twitter:image', value.image);

  result.push(...meta);
  result.push(...links);
  result.push(...scripts);
  result.push(...tags);
  return result;
}

function isDevMode(): boolean {
  return !!import.meta.env?.DEV;
}

const warnedShapes = new WeakSet<object>();
function warnIfMisplaced(category: string, tags: HeadTag[] | undefined, expected: string[]): void {
  if (!tags || tags.length === 0) return;
  for (const tag of tags) {
    if (expected.includes(tag.tag)) continue;
    if (warnedShapes.has(tag)) continue;
    warnedShapes.add(tag);
    const suggestion = tag.tag === 'link' ? 'links' : tag.tag === 'script' ? 'scripts' : 'meta';
    // eslint-disable-next-line no-console
    console.warn(
      `[cossack/head] A { tag: '${tag.tag}' } was returned in the \`${category}\` array. ` +
        `Move it to the \`${suggestion}\` array for predictable head management.`,
    );
  }
}

export interface Headed {
  head(ctx: HeadContext): HeadValue;
}

export function composeHead(
  pageInstance: Headed,
  layoutInstances: Headed[],
  appInstance: Headed,
): HeadTag[] {
  const emptyCtx = buildHeadContext([]);
  let tags = mergeHead(emptyCtx, runHead(pageInstance, emptyCtx));
  for (let i = layoutInstances.length - 1; i >= 0; i--) {
    const headContext = buildHeadContext(tags);
    tags = mergeHead(headContext, runHead(layoutInstances[i], headContext));
  }
  const finalHeadContext = buildHeadContext(tags);
  return mergeHead(finalHeadContext, runHead(appInstance, finalHeadContext));
}

function runHead(instance: Headed, ctx: HeadContext): HeadValue {
  enterRender();
  try {
    return instance.head(ctx);
  } finally {
    exitRender();
  }
}

function createHeadElement(tag: HeadTag): Element {
  const el = document.createElement(tag.tag);
  el.setAttribute('data-cossack', '');
  for (const [key, value] of Object.entries(tag.attributes ?? {})) {
    if (value !== undefined && value !== false) el.setAttribute(key, value === true ? '' : String(value));
  }
  if (tag.children) el.textContent = tag.children;
  return el;
}

/** The browser hides the value of `nonce`, so it cannot be compared. */
const headElementKey = (el: Element): string => JSON.stringify([
  el.tagName, el.textContent, ...[...el.attributes].filter(({ name }) => name !== 'nonce').map(({ name, value }) => `${name}=${value}`).sort(),
]);

/** Puts the elements in the order of the list. Elements that are already in order stay where they are. */
function placeInOrder(elements: Element[]): void {
  let previous: Element | undefined;
  for (const el of elements) {
    if (previous) {
      if (!el.isConnected || !(previous.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) previous.parentNode!.insertBefore(el, previous.nextSibling);
    } else if (!el.isConnected) {
      const next = elements.find(other => other.isConnected);
      (next?.parentNode ?? document.head).insertBefore(el, next ?? null);
    }
    previous = el;
  }
}

/** Whether the order of this tag decides which style wins. The server puts these after the application CSS. */
export const isStyleTag = (tag: HeadTag): boolean =>
  tag.tag === 'style' || (tag.tag === 'link' && String(tag.attributes?.rel ?? '').toLowerCase().split(/\s+/).includes('stylesheet'));

/** Adds a stylesheet or a script again only when it changed: a new element loads or runs again. */
export function applyHeadTags(tags: HeadTag[]): void {
  const current = new Map<string, Element[]>();
  for (const el of document.head.querySelectorAll('[data-cossack]')) {
    const key = headElementKey(el);
    current.set(key, [...current.get(key) ?? [], el]);
  }
  const styles: Element[] = [];
  const others: Element[] = [];
  let title: string | undefined;
  for (const tag of tags) {
    if (tag.tag === 'title') {
      title = tag.children || title;
      continue;
    }
    const created = createHeadElement(tag);
    (isStyleTag(tag) ? styles : others).push(current.get(headElementKey(created))?.shift() ?? created);
  }
  for (const el of [...current.values()].flat()) el.remove();
  if (title) document.title = title;
  placeInOrder(others);
  placeInOrder(styles);
}
