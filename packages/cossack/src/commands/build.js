import { commandSpecs } from '../command-specs.js';
import { runProjectTool, runProjectToolCaptured } from '../project-tools.js';
import { runWithSpec } from '../command-spec.js';
import { findProjectRoot } from '../fs-utils.js';
import { buildWithBudgets } from '../build-budgets.js';
import { DEFAULT_MODE } from '../deployment.js';

const spec = commandSpecs.build;

export async function buildCommand(args, ctx) {
  return runWithSpec(spec, args, ctx, async () => {
    const root = await findProjectRoot(ctx.cwd);
    const json = ctx.flags.json === true;
    const mode = ctx.flags.mode ?? DEFAULT_MODE;
    if (!json) console.log('  build   vite build');
    const { exitCode, budgets, diagnostics = [] } = await buildWithBudgets(root, mode, async env => {
      const viteArgs = ['build', '--mode', mode, ...args];
      return json ? (await runProjectToolCaptured(root, 'vite', viteArgs, { env, discardOutput: true })).code
        : runProjectTool(root, 'vite', viteArgs, { env });
    });
    if (!json) for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message}`);
    if (exitCode && !budgets) diagnostics.push({ code: 'COSSACK_BUILD_FAILED', severity: 'error',
      message: 'Vite build failed. Run cossack build without --json for tool diagnostics.' });
    return { exitCode, data: { exitCode, mode, ...budgets, ...(exitCode && !budgets ? { nextActions: ['cossack build'] } : {}) }, diagnostics };
  });
}

export function buildHelp() {
  return commandSpecs.build.help(`cossack build

Create a production build (\`vite build\`). Pages marked \`ssg: true\` are
pre-rendered to static HTML during the build via the \`cossackSsg\` plugin.
--mode selects the Vite mode, which cloudflare.config.ts receives.
Extra args are forwarded to Vite.`);
}
