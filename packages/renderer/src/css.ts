import { createCSSResult as createResult, CSSResult } from './css-result';
import { finalizeStyles } from './css-scoping';
import { registerStyleFinalizer } from './style-runtime';

export { CSSResult } from './css-result';
export type { CSSResultGroup } from './css-result';

// Register on first use, so that bundlers can drop unused CSS code.
const createCSSResult = (text: string): CSSResult => {
  registerStyleFinalizer(finalizeStyles);
  return createResult(text);
};

/** Takes numbers and other `css` values. Use `unsafeCSS()` for other text. */
export const css = (strings: TemplateStringsArray, ...values: unknown[]): CSSResult => {
  let text = strings[0];
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (typeof value === 'number') {
      text += String(value);
    } else if (value instanceof CSSResult) {
      text += value.cssText;
    } else {
      throw new Error(
        '[cossack/renderer] css`` interpolations must be numbers or CSSResult values. ' +
        'Use unsafeCSS() only for explicitly trusted raw CSS.',
      );
    }
    text += strings[i + 1];
  }
  return createCSSResult(text);
};

/** Adds text to `css` unchanged. Do not pass user input. */
export const unsafeCSS = (value: unknown): CSSResult => createCSSResult(String(value));
