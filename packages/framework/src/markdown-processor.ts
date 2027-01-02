import { splitMarkdownSource } from './markdown-source.js';
import { renderMarkdownHtml } from './markdown-html.js';
import { validateMarkdownFrontmatter, MarkdownFrontmatterError, type MarkdownFrontmatter, type MarkdownFrontmatterOptions, type MarkdownFrontmatterExtensions } from './markdown-frontmatter.js';
export * from './markdown-frontmatter.js';
export { highlightCode } from './markdown-code.js';

export interface MarkdownResult<Extensions extends object = Record<never, never>> {
  html: string;
  frontmatter: MarkdownFrontmatter<Extensions>;
}

export async function processMarkdown(source: string, filename?: string): Promise<MarkdownResult> {
  return processWithOptions(source, { filename });
}

export interface ConfiguredMarkdownProcessor<Extensions extends object> {
  (source: string, filename?: string): Promise<MarkdownResult<Extensions>>;
  readonly frontmatterExtensions: MarkdownFrontmatterExtensions<Extensions>;
}

export function createMarkdownProcessor<Extensions extends object>(options: Omit<MarkdownFrontmatterOptions<Extensions>, 'source' | 'filename'>): ConfiguredMarkdownProcessor<Extensions> {
  const extensions = Object.freeze(options.extensions ?? {}) as MarkdownFrontmatterExtensions<Extensions>;
  const processor = (source: string, filename?: string): Promise<MarkdownResult<Extensions>> => processWithOptions(source, { ...options, extensions, filename });
  Object.defineProperty(processor, 'frontmatterExtensions', { value: extensions, enumerable: true });
  return processor as ConfiguredMarkdownProcessor<Extensions>;
}

async function processWithOptions<Extensions extends object = Record<never, never>>(source: string, options: MarkdownFrontmatterOptions<Extensions>): Promise<MarkdownResult<Extensions>> {
  let parts;
  try { parts = splitMarkdownSource(source); } catch {
    throw new MarkdownFrontmatterError([{ code: 'COSSACK_MARKDOWN_FRONTMATTER_INVALID', field: '<metadata>',
      source: { file: options.filename ?? '<markdown>', line: 1, column: 1 }, expected: 'valid YAML metadata' }]);
  }
  const frontmatter = validateMarkdownFrontmatter(parts.metadata, { ...options, source });
  return { html: renderMarkdownHtml(parts.content), frontmatter };
}
