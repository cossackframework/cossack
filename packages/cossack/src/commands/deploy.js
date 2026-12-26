import path from 'node:path';
import { showCommandHelp, validateCommand } from '../command-spec.js';
import { commandSpecs } from '../command-specs.js';
import { findProjectRoot } from '../fs-utils.js';
import { commandFailure, diagnosticCode, diagnosticMessage, writeResult } from '../output.js';
import { DEFAULT_MODE, inspectDeployment, inspectBuiltDeployment, removeCloudflareOutput } from '../deployment.js';
import { inspectConfigurationRequirements } from '../config-inspection.js';
import { runProjectTool } from '../project-tools.js';
import { buildWithBudgets } from '../build-budgets.js';
import { keepPreviousClientFiles } from '../previous-client-files.js';

export async function deployCommand(args, ctx) {
  if (showCommandHelp(commandSpecs.deploy, args, ctx, deployHelp)) return 0;
  if (!validateCommand(commandSpecs.deploy, args, ctx)) return 1;
  const json = ctx.flags.json === true;
  let data;
  try {
    const root = await findProjectRoot(ctx.cwd);
    const mode = ctx.flags.mode ?? DEFAULT_MODE;
    const inspection = await inspectDeployment(root, mode);
    data = { ...inspection.summary, dryRun: ctx.dryRun, steps: [], artifact: null };
    const report = (ok, diagnostics = []) => {
      if (json) writeResult('deploy', { ok, data, diagnostics });
      else {
        for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message}`);
        console.log(ok ? (ctx.dryRun ? 'Build and deployment validation passed. Nothing was uploaded.' : 'Deployment completed.')
          : 'Deployment stopped.');
      }
      return ok ? 0 : 1;
    };
    const step = async (name, run) => {
      const started = performance.now();
      const exitCode = await run();
      data.steps.push({ name, exitCode, durationMs: Math.round(performance.now() - started) });
      return exitCode;
    };
    const stdio = json ? { stdio: ['ignore', 'ignore', 'ignore'] } : {};
    if (inspection.diagnostics.some(item => item.severity === 'error')) return report(false, inspection.diagnostics);
    const requirements = await inspectConfigurationRequirements(root, { mode, check: true });
    data.configurationRequirements = requirements;
    if (!requirements.valid) return report(false, requirements.diagnostics);

    await removeCloudflareOutput(root);
    const { exitCode, budgets, diagnostics: buildDiagnostics = [] } = await buildWithBudgets(root, mode, env =>
      step('build', () => runProjectTool(root, 'vite', ['build', '--mode', mode], { env, ...stdio })));
    Object.assign(data, budgets);
    const diagnostics = [...buildDiagnostics];
    if (exitCode) return report(false, budgets ? diagnostics : [{ code: 'COSSACK_DEPLOY_BUILD_FAILED', severity: 'error',
      message: `build failed with exit code ${exitCode}. Run without --json for tool diagnostics.` }]);
    data.artifact = await inspectBuiltDeployment(root, inspection.config, mode);
    if (!ctx.dryRun) {
      const previous = await keepPreviousClientFiles(root, inspection.config, { keep: ctx.flags['no-previous-files'] !== true });
      data.previousFiles = previous.kept;
      diagnostics.push(...previous.diagnostics);
    }

    const uploaded = await step('deploy', () => runProjectTool(root, 'cf', ['deploy', '--prebuilt', '--mode', mode,
      ...(ctx.flags['secrets-file'] ? ['--secrets-file', path.resolve(ctx.cwd, ctx.flags['secrets-file'])] : []),
      ...(ctx.dryRun ? ['--dry-run'] : [])], stdio));
    return report(uploaded === 0, uploaded === 0 ? diagnostics : [...diagnostics, { code: 'COSSACK_DEPLOY_UPLOAD_FAILED',
      severity: 'error', message: 'cf deploy failed. Run without --json for tool diagnostics.' }]);
  } catch (error) {
    if (json) {
      const code = diagnosticCode(error, 'COSSACK_DEPLOY_FAILED');
      writeResult('deploy', { ok: false, data, diagnostics: [{ code,
        severity: 'error', message: diagnosticMessage(error, code) }] });
      return 1;
    }
    return commandFailure(ctx, 'deploy', error.code ?? 'COSSACK_DEPLOY_FAILED', error.message);
  }
}

export function deployHelp() {
  return commandSpecs.deploy.help(`cossack deploy [--mode <name>] [--secrets-file <file>] [--no-previous-files] [--dry-run] [--json]

Validate cloudflare.config.ts, build with the selected mode, and deploy the
verified output with the cf CLI (\`cf deploy --prebuilt\`). cf creates D1
databases, KV namespaces, R2 buckets and queues that do not exist yet.
The files in /assets/ of earlier builds stay available for a day after they are
replaced, because a visitor can still get a page of the previous build. They
come from APP_URL. --no-previous-files removes them at once, for example when an
old script contains something that must not be public.
--dry-run builds and validates locally without uploading or provisioning.
The first deployment needs --secrets-file with every secret that the
configuration names, because the Worker does not exist yet. Later deployments
keep the secrets. cf checks them on a real deployment.
Auxiliary budget policies validate selected built Workers locally. This command
uploads only the primary Worker.
--json emits one versioned result with diagnostics and step results; tool
output is suppressed to prevent configuration and secret values leaking.`);
}
