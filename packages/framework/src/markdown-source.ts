import { parse } from 'yaml';

const METADATA = /^---[ \t]*(?:\r\n|\n|\r)(?:([\s\S]*?)(?:\r\n|\n|\r))?---[ \t]*(?:\r\n|\n|\r|$)/;

/** Splits the metadata from the content. Throws when the metadata is not valid YAML. */
export function splitMarkdownSource(source: string): { metadata: unknown; content: string } {
  const text = source.replace(/^\uFEFF/, '');
  const match = METADATA.exec(text);
  return match ? { metadata: parse(match[1] ?? '') || {}, content: text.slice(match[0].length) } : { metadata: {}, content: text };
}
