export const ENDPOINT_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const EXAMPLE = 'Write `export const GET = defineApi({ handler: ({ c }) => c.json({ ok: true }) })`, with `defineApi` from `@cossackframework/framework/api` and one export for each method.';

/** The endpoint forms that the router refuses. The build and the router use the same text. */
export const ENDPOINT_MISTAKES = {
  default: () => `The file exports a function as default. A page is a class that extends Cossack. For an HTTP endpoint: ${EXAMPLE}`,
  plain: (method: string) => `${method} is a plain function. ${EXAMPLE}`,
  noRender: (className: string) => `${className} has no render(), so it is not a page. For an HTTP endpoint: ${EXAMPLE}`,
};
