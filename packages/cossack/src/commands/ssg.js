import { commandSpecs } from '../command-specs.js';
import { findProjectRoot } from '../fs-utils.js';
import { runProjectTool, runProjectToolCaptured } from '../project-tools.js';
import { runWithSpec } from '../command-spec.js';

const spec = commandSpecs.ssg;

const LEGACY_FLAGS = new Set([
  '--base-url', '--baseUrl',
  '--out-dir', '--outDir',
  '--project-root', '--projectRoot',
  '--app',
  '--template',
]);

export async function ssgCommand(args, ctx) {
  return runWithSpec(spec, args, ctx, async () => {
  const { viteArgs, legacy } = splitArgs(args);
  if (legacy.length > 0) {
    const hasConfigurable = legacy.some((f) =>
      ['--base-url', '--baseUrl', '--out-dir', '--outDir'].includes(f.flag),
    );
    if (ctx.flags.json !== true) console.warn(
      '[cossack/ssg] The following flags are no longer supported and were ignored:\n' +
        legacy.map((f) => `  ${f.flag}${f.value !== undefined ? ` ${f.value}` : ''}`).join('\n') +
        '\nSSG now runs inside `vite build` via the `cossackSsg()` plugin.' +
        (hasConfigurable
          ? ' Configure `baseUrl` and `outDir` in vite.config.ts: cossackSsg({ baseUrl, outDir }).'
          : '') +
        '\nNote: `--app`, `--template`, and `--project-root` have no equivalent — ' +
        'the App is loaded from `src/App.ts`, the template from `src/root.ts`, ' +
        'and the project root is the nearest directory with a package.json.',
    );
  }
  const root = await findProjectRoot(ctx.cwd);
  if (!ctx.flags.json) console.log('  ssg   vite build (SSG runs via the cossackSsg plugin)');
  const selectedEnvironment = ctx.flags.env ?? (process.env.CLOUDFLARE_ENV || undefined);
  const environment = ctx.flags.env === undefined ? undefined : { CLOUDFLARE_ENV: ctx.flags.env };
  if (ctx.flags.json === true) {
    const { code } = await runProjectToolCaptured(root, 'vite', ['build', ...viteArgs], {
      ...(environment ? { env: environment } : {}), cwd: root, discardOutput: true,
    });
    return { exitCode: code, data: { exitCode: code,
      ...(selectedEnvironment ? { environment: selectedEnvironment } : {}),
      legacyFlags: legacy.map(item => item.flag),
      ...(code ? { nextActions: ['cossack ssg'] } : {}) },
      diagnostics: [...(legacy.length ? [{ code: 'COSSACK_SSG_LEGACY_OPTION_IGNORED', severity: 'warning',
        message: 'Legacy SSG options were ignored. Configure cossackSsg() in vite.config.ts.' }] : []),
      ...(code ? [{ code: 'COSSACK_SSG_BUILD_FAILED', severity: 'error',
        message: 'SSG build failed. Run cossack ssg without --json for tool diagnostics.' }] : [])] };
  }
  return runProjectTool(root, 'vite', ['build', ...viteArgs], { cwd: root, ...(environment ? { env: environment } : {}) });
  });
}

export function splitArgs(args) {
  const viteArgs = [];
  const legacy = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (LEGACY_FLAGS.has(a)) {
      const value = i + 1 < args.length && !args[i + 1].startsWith('-') ? args[i + 1] : undefined;
      legacy.push({ flag: a, value });
      if (value !== undefined) i += 1;
    } else if (a.includes('=') && LEGACY_FLAGS.has(a.split('=')[0])) {
      legacy.push({ flag: a.split('=')[0], value: a.slice(a.indexOf('=') + 1) });
    } else {
      viteArgs.push(a);
    }
  }
  return { viteArgs, legacy };
}

export function ssgHelp() {
  return commandSpecs.ssg.help(`cossack ssg [options]

Pre-render pages marked with \`ssg: true\` (and all \`.md\`/\`.mdx\` pages) to
static HTML.

SSG runs as part of \`vite build\` (via the \`cossackSsg\` plugin), so this
command delegates to \`vite build\`. Extra args are forwarded to vite.
--env selects a Cloudflare environment before Vite loads project config. Vite
--mode remains an independent choice.

SSG options are configured on the \`cossackSsg\` plugin in \`vite.config.ts\`:

    import { cossackSsg } from '@cossackframework/framework/vite-ssg-plugin';

    export default defineConfig({
      plugins: [/* ... */, cossackSsg({
        baseUrl: 'https://example.com',  // default: getSiteUrl() (APP_URL)
        outDir: 'dist/client',           // default: <root>/dist/client
        enabled: true,                   // default: true; false skips SSG
      })],
    });`);
}
