import { SourceMap } from 'node:module';
import { describe, expect, it } from 'vitest';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';
import { lineSourceMap } from '../src/server-source-map';

const origin = (map: object, output: string, text: string) => {
  const at = output.indexOf(text);
  const line = output.slice(0, at).split('\n').length - 1;
  const entry = new SourceMap(map as never).findEntry(line, at - (output.lastIndexOf('\n', at) + 1)) as { originalLine: number; originalColumn: number };
  return [entry.originalLine + 1, entry.originalColumn + 1];
};

describe('server source map', () => {
  it('maps lines after inserted lines', () => {
    const map = lineSourceMap('/a.ts?x', 'one\ntwo three\nfour', 'import x;\none\nadded\ntwo three\nfour');
    expect(map.sources).toEqual(['/a.ts']);
    expect(origin(map, 'import x;\none\nadded\ntwo three\nfour', 'three')).toEqual([2, 5]);
  });

  it('points at the loader of server$ and at the methods after it', async () => {
    const source = [
      "import { Cossack, Page, Server, server$ } from '@cossackframework/core';",
      '@Page()',
      'export default class Home extends Cossack {',
      '  tasks = server$(',
      '    async () => (await load())',
      '      .map(failHere),',
      '    { initial: [] },',
      '  );',
      '  other = server$(async () => {',
      '    return await second();',
      '  }, { initial: null });',
      '  @Server() async save() { throw problem(); }',
      '  render() { return null; }',
      '}',
    ].join('\n');
    const plugin = cossackSecurityPlugin({ logRpcEndpoints: false });
    const { code, map } = await (plugin.transform as Function).call({ environment: { name: 'ssr' } }, source, '/app/src/pages/index.ts');
    expect(origin(map, code, 'load()')).toEqual([5, 24]);
    expect(origin(map, code, 'failHere')).toEqual([6, 12]);
    expect(origin(map, code, 'second()')).toEqual([10, 18]);
    expect(origin(map, code, 'problem()')).toEqual([12, 34]);
  });
});
