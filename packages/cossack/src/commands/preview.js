import { findProjectRoot } from '../fs-utils.js';
import { commandSpecs } from '../command-specs.js';
import { runWithSpec } from '../command-spec.js';
import { createPreview, cleanupPreview } from '../preview-service.js';

export async function previewCommand(args, ctx) {
  return runWithSpec(commandSpecs.preview, args, ctx, async () => {
    const root = await findProjectRoot(ctx.cwd);
    const { account: accountId, state, name, mode, smoke: smokePath, 'secrets-file': secretsFile } = ctx.flags;
    const data = args[0] === 'create'
      ? await createPreview(root, { accountId, state, name, mode, smokePath, secretsFile, dryRun: ctx.dryRun })
      : await cleanupPreview(root, { accountId, state });
    if (!ctx.flags.json) console.log(`Preview ${data.name}: ${data.status}${data.url ? `\n${data.url}` : ''}`);
    return data;
  });
}

export function previewHelp() {
  return commandSpecs.preview.help(`cossack preview create --account <ID> --name <LABEL> [--mode <name>] [--smoke /] [--secrets-file <JSON>] [--dry-run] [--json]
cossack preview cleanup [--account <ID>] [--state .cossack/preview.json] [--json]

create builds and deploys a Cloudflare preview of the Worker, then requests the
--smoke path. cloudflare.config.ts gets isPreview: true and must name other
databases, buckets and namespaces than production, or the command stops.
--secrets-file is a JSON object with a value for each bindings.secret().
The state file records the preview before the deployment starts, so cleanup can
delete it after a failure. cleanup deletes the preview, not the databases,
buckets and namespaces that it uses.`);
}
