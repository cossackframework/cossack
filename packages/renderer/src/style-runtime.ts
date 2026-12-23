import type { CSSResultGroup } from './css-result';

export interface FinalizedStyles {
  readonly cssText: string;
  readonly scopeId: string;
}

export interface ComponentStyle {
  readonly scopeId: string;
  readonly cssText: string;
}

type StyledClass = Function & { styles?: CSSResultGroup };
type StyleFinalizer = (styles: CSSResultGroup) => FinalizedStyles;

let finalizeStyles: StyleFinalizer | undefined;
const finalizedStyles = new WeakMap<Function, FinalizedStyles | null>();
const stylesByScope = new Map<string, FinalizedStyles>();
const emptyStyles = (value: unknown): boolean => Array.isArray(value) && value.every(emptyStyles);

export const registerStyleFinalizer = (finalizer: StyleFinalizer): void => {
  finalizeStyles = finalizer;
};

export const getFinalizedStyles = (componentClass: StyledClass): FinalizedStyles | null => {
  if (finalizedStyles.has(componentClass)) return finalizedStyles.get(componentClass)!;
  const declared = componentClass.styles;
  let result: FinalizedStyles | null;
  if (declared === undefined) result = null;
  else if (finalizeStyles) result = finalizeStyles(declared);
  // `cztntfp` is the scope hash of an empty stylesheet.
  else if (emptyStyles(declared)) result = { cssText: '', scopeId: 'cztntfp' };
  else {
    throw new TypeError(
      '[cossack/renderer] static styles must contain only CSSResult values returned by css`` or unsafeCSS().',
    );
  }
  finalizedStyles.set(componentClass, result);
  if (result && !stylesByScope.has(result.scopeId)) stylesByScope.set(result.scopeId, result);
  return result;
};

export const stylesForScope = (scopeId: string): FinalizedStyles | undefined => {
  const styles = stylesByScope.get(scopeId);
  return styles && styles.cssText !== '' ? styles : undefined;
};

// Rendering is synchronous, so one collector is enough.
let activeCollector: Map<string, ComponentStyle> | undefined;

export const recordStyleScope = (scopeId: string): void => {
  const collector = activeCollector;
  if (!collector || collector.has(scopeId)) return;
  const styles = stylesForScope(scopeId);
  if (styles) collector.set(scopeId, { scopeId, cssText: styles.cssText });
};

/** Returns the styles that a render used. Put them in `<head>` with `renderComponentStyles()`. */
export const collectComponentStyles = <T>(render: () => T): { result: T; styles: ComponentStyle[] } => {
  const previous = activeCollector;
  const collector = new Map<string, ComponentStyle>();
  activeCollector = collector;
  try {
    const result = render();
    return { result, styles: [...collector.values()] };
  } finally {
    activeCollector = previous;
    if (previous) for (const [scopeId, style] of collector) if (!previous.has(scopeId)) previous.set(scopeId, style);
  }
};

export const COMPONENT_STYLE_ATTRIBUTE = 'data-cossack-style';

export const renderComponentStyles = (styles: readonly ComponentStyle[]): string => styles
  .map(({ scopeId, cssText }) => {
    // `</style` would end the element. `<\/style` is the same CSS.
    const safeCss = cssText.replace(/<\/style/gi, '<\\/style');
    return `<style ${COMPONENT_STYLE_ATTRIBUTE}="${scopeId.replace(/[^a-z0-9_-]/gi, '')}">${safeCss}</style>`;
  })
  .join('');
