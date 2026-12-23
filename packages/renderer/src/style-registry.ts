import { COMPONENT_STYLE_ATTRIBUTE, type FinalizedStyles } from './style-runtime';

type StyleRoot = Document | ShadowRoot;

interface StyleEntry {
  count: number;
  readonly element: HTMLStyleElement;
}

export interface StyleUse {
  readonly styles: FinalizedStyles;
  anchor: Node;
  root: StyleRoot | null;
  released: boolean;
}

const registries = new WeakMap<StyleRoot, Map<string, StyleEntry>>();
const managedStyles = new WeakSet<Node>();
const pending = new Set<StyleUse>();
let releases: { root: StyleRoot; scopeId: string }[] = [];
let resolveScheduled = false;
let releaseScheduled = false;

const isDocument = (node: Node): node is Document => node.nodeType === 9;
const isShadowRoot = (node: Node): node is ShadowRoot =>
  typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot;

const styleRootOf = (anchor: Node, final: boolean): StyleRoot | null => {
  const root = anchor.getRootNode();
  if (isDocument(root) || isShadowRoot(root)) return root;
  return final ? anchor.ownerDocument : null;
};

const createStyle = (root: StyleRoot, { scopeId, cssText }: FinalizedStyles): HTMLStyleElement => {
  const doc = isDocument(root) ? root : root.ownerDocument;
  const element = doc.createElement('style');
  element.setAttribute(COMPONENT_STYLE_ATTRIBUTE, scopeId);
  element.textContent = cssText;
  if (isDocument(root)) {
    (root.head ?? root.documentElement)?.appendChild(element);
  } else {
    let reference = root.firstChild;
    while (reference && managedStyles.has(reference)) reference = reference.nextSibling;
    root.insertBefore(element, reference);
  }
  return element;
};

const attach = (use: StyleUse, root: StyleRoot): void => {
  let entries = registries.get(root);
  if (!entries) {
    entries = new Map();
    registries.set(root, entries);
  }
  const { scopeId } = use.styles;
  let entry = entries.get(scopeId);
  if (!entry) {
    const existing = root.querySelector<HTMLStyleElement>(`style[${COMPONENT_STYLE_ATTRIBUTE}="${scopeId}"]`);
    entry = { count: 0, element: existing ?? createStyle(root, use.styles) };
    managedStyles.add(entry.element);
    entries.set(scopeId, entry);
  }
  entry.count++;
  use.root = root;
};

const resolvePending = (final: boolean): void => {
  for (const use of pending) {
    const root = styleRootOf(use.anchor, final);
    if (!root) continue;
    pending.delete(use);
    attach(use, root);
  }
};

const applyReleases = (): void => {
  releaseScheduled = false;
  resolvePending(true);
  const batch = releases;
  releases = [];
  for (const { root, scopeId } of batch) {
    const entries = registries.get(root);
    const entry = entries?.get(scopeId);
    if (!entry || --entry.count > 0) continue;
    entries!.delete(scopeId);
    managedStyles.delete(entry.element);
    entry.element.remove();
  }
};

const scheduleResolve = (): void => {
  if (resolveScheduled) return;
  resolveScheduled = true;
  queueMicrotask(() => {
    resolveScheduled = false;
    resolvePending(true);
  });
};

const scheduleRelease = (): void => {
  if (releaseScheduled) return;
  releaseScheduled = true;
  setTimeout(applyReleases, 0);
};

export const acquireStyle = (styles: FinalizedStyles, anchor: Node): StyleUse => {
  const use: StyleUse = { styles, anchor, root: null, released: false };
  pending.add(use);
  scheduleResolve();
  return use;
};

/** Waits one macrotask, because the next page can use the same styles. */
export const releaseStyle = (use: StyleUse): void => {
  if (use.released) return;
  use.released = true;
  if (!use.root) {
    pending.delete(use);
    return;
  }
  releases.push({ root: use.root, scopeId: use.styles.scopeId });
  use.root = null;
  scheduleRelease();
};

export const updateStyleRoot = (use: StyleUse): void => {
  if (use.released || !use.root || !use.anchor.isConnected) return;
  const root = use.anchor.getRootNode();
  if (root === use.root || !(isDocument(root) || isShadowRoot(root))) return;
  releases.push({ root: use.root, scopeId: use.styles.scopeId });
  attach(use, root);
  scheduleRelease();
};

export const flushStyleAcquisitions = (): void => {
  if (pending.size > 0) resolvePending(false);
};

export const isManagedStyle = (node: Node): boolean => managedStyles.has(node);
