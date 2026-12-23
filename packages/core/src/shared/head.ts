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

  // Only for this level, because the inner tags already hold the inherited values.
  if (value.description) {
    result.push({ tag: 'meta', attributes: { name: 'description', content: value.description } });
    result.push({ tag: 'meta', attributes: { property: 'og:description', content: value.description } });
  }
  if (value.image) {
    result.push({ tag: 'meta', attributes: { property: 'og:image', content: value.image } });
    result.push({ tag: 'meta', attributes: { name: 'twitter:image', content: value.image } });
  }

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

export function applyHeadTags(tags: HeadTag[]): void {
  const headElement = document.head;

  headElement.querySelectorAll('[data-cossack]').forEach((el) => el.remove());

  for (const tag of tags) {
    if (tag.tag === 'title') {
      if (tag.children) document.title = tag.children;
      continue;
    }
    const el = document.createElement(tag.tag);
    el.setAttribute('data-cossack', '');
    if (tag.attributes) {
      for (const [key, value] of Object.entries(tag.attributes)) {
        el.setAttribute(key, String(value));
      }
    }
    if (tag.children) {
      el.textContent = tag.children;
    }
    headElement.appendChild(el);
  }
}
