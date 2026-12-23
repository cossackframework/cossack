let renderingDepth = 0;

export function enterRender(): void {
  renderingDepth++;
}

export function exitRender(): void {
  if (renderingDepth > 0) renderingDepth--;
}

export function isRendering(): boolean {
  return renderingDepth > 0;
}

const RENDER_GUARD_MESSAGE =
  '[Cossack] A server function cannot be called during a synchronous render phase (render()/head()/loadingTemplate()). ' +
  'Use get()/init() to load data before render, or move the server call into ' +
  'an event handler. render()/head()/loadingTemplate() are synchronous and a server function would ' +
  'either stringify as "[object Promise]" or leak server-only code into the ' +
  'client bundle.';

/** `process.env.NODE_ENV` does not exist in browsers. */
function isDevEnv(): boolean {
  return !!import.meta.env?.DEV;
}

/** Throws in development and warns in production, where an error would break the page. */
export function assertNotRendering(): void {
  if (renderingDepth <= 0) return;
  if (!isDevEnv()) {
    // eslint-disable-next-line no-console
    console.warn(RENDER_GUARD_MESSAGE);
    return;
  }
  throw new Error(RENDER_GUARD_MESSAGE);
}
