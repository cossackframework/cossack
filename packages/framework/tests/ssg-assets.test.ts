// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'vite';
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cossackConfig, cossackLang, cossackMiddlewares, cossackPages } from '../src/vite-plugin';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';
import { cossackSsg } from '../src/vite-ssg-plugin';

const dependencies = fileURLToPath(new URL('../node_modules', import.meta.url));

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const page = (options: string) => `
  import { Cossack, Page, Server, State, html } from '@cossackframework/core';
  import photo from '../../assets/photo.png';
  import dot from '../../assets/dot.png';
  import sheet from '../../assets/extra.css?url';
  import model from '../../assets/shape.model';
  import plain from '/plain.png?url';
  import { label } from '#shared/label';
  import { tone } from 'tone:warm';
  import serverOnly from '../../assets/server-only.png';
  import unused from '../../assets/unused.png';
  @Page({ transport: 'http'${options} })
  export default class Assets extends Cossack {
    @State() fromInit = '';
    // The client build strips init(), and with it the only use of this asset.
    async init() { this.fromInit = serverOnly; }
    @Server() async report() { return unused.length; }
    render() {
      return html\`<img id="photo" src=\${photo}><img id="dot" src=\${dot}><i id="sheet" title=\${sheet}></i>
        <i id="model" title=\${model}></i><i id="plain" title=\${plain}></i>
        <img id="init" src=\${this.fromInit}><i id="alias" title=\${label + '-' + tone}></i>\`;
    }
  }
`;

async function application() {
  const root = await mkdtemp(join(tmpdir(), 'cossack-ssg-assets-'));
  roots.push(root);
  await mkdir(join(root, 'node_modules'), { recursive: true });
  for (const name of await readdir(dependencies)) {
    if (!name.startsWith('.')) await symlink(join(dependencies, name), join(root, 'node_modules', name), 'dir').catch(() => {});
  }
  const files: Record<string, string | Buffer> = {
    'package.json': JSON.stringify({ type: 'module' }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler' } }),
    'public/plain.png': Buffer.alloc(8192, 6),
    // Larger than Vite's inline limit, so each becomes a file. `dot` stays a data URL.
    'src/fonts/text.woff2': Buffer.alloc(8192, 1),
    'src/assets/photo.png': Buffer.alloc(8192, 2),
    'src/assets/backdrop.png': Buffer.alloc(8192, 3),
    'src/assets/server-only.png': Buffer.alloc(8192, 4),
    'src/assets/unused.png': Buffer.alloc(8192, 8),
    'src/assets/shape.model': Buffer.alloc(8192, 5),
    'src/assets/dot.png': Buffer.alloc(16, 7),
    'src/assets/extra.css': '.extra { background: url(./backdrop.png); }',
    'src/App.ts': `
      import { Cossack, html } from '@cossackframework/core';
      import font from './fonts/text.woff2?url';
      export class App extends Cossack {
        head() { return { links: [{ tag: 'link', attributes: { rel: 'preload', as: 'font', href: font } }] }; }
        render() { return html\`\${this.children}\`; }
      }
    `,
    'shared/label.ts': "export const label: string = 'shared';",
    'shared/tones/warm.ts': "export const tone: string = 'warm';",
    'src/pages/static/index.ts': page(', ssg: true'),
    'src/pages/dynamic/index.ts': page(''),
    'src/client/entry-client.ts': `
      import { createClientApp } from '@cossackframework/framework/client/app';
      import { App } from '../App';
      void createClientApp({ container: '#root', AppComponent: App });
    `,
    'server.ts': "export { App } from './src/App';\nexport { default as registry } from 'virtual:cossack-pages';\n",
  };
  for (const [file, content] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), content);
  }
  return root;
}

const buildApplication = (root: string, ssr: boolean) => build({
  root, configFile: false, logLevel: 'silent', mode: 'production', assetsInclude: ['**/*.model'],
  resolve: { alias: [
    { find: '@cossackframework/framework/client/app', replacement: fileURLToPath(new URL('../dist/esm/client/app.js', import.meta.url)) },
    { find: '#shared', replacement: join(root, 'shared') },
    { find: /^tone:(.*)$/, replacement: join(root, 'shared/tones/$1.ts') },
    { find: '@', replacement: join(root, 'src') },
  ] },
  plugins: [cossackSecurityPlugin({ devWarning: false }), cossackPages({ templateDiagnostics: false }), cossackLang(),
    cossackMiddlewares(), cossackConfig(), cossackSsg({ baseUrl: 'https://site.example.test' })],
  ...(ssr ? { ssr: { noExternal: true as const } } : {}),
  build: {
    outDir: ssr ? 'dist/server' : 'dist/client', minify: false, manifest: !ssr, ...(ssr ? { ssr: join(root, 'server.ts') } : {}),
    rolldownOptions: { input: join(root, ssr ? 'server.ts' : 'src/client/entry-client.ts'), output: { assetFileNames: 'assets/[name].[hash][extname]' } },
  },
});

describe('assets in statically generated pages', () => {
  it('have the URLs of the client build', async () => {
    vi.stubEnv('VITEST', '');
    const root = await application();
    const client = join(root, 'dist/client');
    await buildApplication(root, false);
    const html = await readFile(join(client, 'static/index.html'), 'utf8');
    const manifest = JSON.parse(await readFile(join(client, '.vite/manifest.json'), 'utf8')) as Record<string, { file: string }>;
    const built = (source: string) => {
      const entry = Object.entries(manifest).find(([key]) => key.endsWith(source))?.[1];
      expect(entry, source).toBeDefined();
      return `/${entry!.file}`;
    };
    // The build minifies the HTML, which drops the quotes around simple values.
    const attribute = (pattern: string) => html.match(new RegExp(`${pattern}="([^"]*)"`))?.[1];

    expect(attribute('rel=preload[^>]* href')).toBe(built('src/fonts/text.woff2'));
    expect(attribute('id=photo src')).toBe(built('src/assets/photo.png'));
    expect(attribute('id=sheet title')).toBe(built('src/assets/extra.css'));
    expect(attribute('id=model title')).toBe(built('src/assets/shape.model'));
    expect(attribute('id=dot src')).toBe(`data:image/png;base64,${Buffer.alloc(16, 7).toString('base64')}`);
    expect(attribute('id=plain title')).toBe('/plain.png');
    expect(attribute('id=alias title') ?? html.match(/id=alias title=([^ >]*)/)?.[1]).toBe('shared-warm');
    expect(html).not.toMatch(/\/src\/|\/@fs\//);

    // An asset only server code uses is not in the client build, so static generation writes it.
    const serverOnly = attribute('id=init src')!;
    expect(serverOnly).toMatch(/^\/assets\/server-only\.[\w-]{8}\.png$/);
    expect(await readFile(join(client, serverOnly))).toEqual(Buffer.alloc(8192, 4));
    // One that no static page shows stays private.
    expect((await readdir(join(client, 'assets'))).filter(name => name.startsWith('unused'))).toEqual([]);

    // A page rendered per request gets the same URLs from the server build.
    await buildApplication(root, true);
    const server = await readFile(join(root, 'dist/server/server.js'), 'utf8');
    for (const source of ['src/fonts/text.woff2', 'src/assets/photo.png', 'src/assets/shape.model']) {
      expect(server).toContain(`"${built(source)}"`);
    }
  }, 120_000);
});
