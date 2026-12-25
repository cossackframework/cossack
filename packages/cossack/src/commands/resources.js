import { findProjectRoot } from '../fs-utils.js';
import { commandSpecs } from '../command-specs.js';
import { runWithSpec } from '../command-spec.js';
import { planResources } from '../resource-plan.js';

export async function resourcesCommand(args, ctx) {
  return runWithSpec(commandSpecs.resources, args, ctx, async () => {
    const root = await findProjectRoot(ctx.cwd);
    const plan = await planResources(root, { accountId: ctx.flags.account, mode: ctx.flags.mode, verify: ctx.flags.verify === true });
    if (!ctx.flags.json) {
      console.log(`Worker: ${plan.worker}\nMode: ${plan.mode}`);
      for (const item of plan.resources) {
        console.log(`${item.name}: ${item.type} ${item.resource ?? item.className ?? ''} (${item.configuration}, ${item.remote})${item.nextAction ? `\n  ${item.nextAction}` : ''}`);
      }
    }
    return plan;
  });
}

export function resourcesHelp() {
  return commandSpecs.resources.help(`cossack resources plan [--mode <name>] [--verify] [--account <ID>] [--json]

List the Cloudflare resources that cloudflare.config.ts binds, and what each one
needs before a deployment. The command changes nothing.
--verify asks Cloudflare, through the project's cf CLI, if the resources exist.
--account selects the account when your login has more than one.`);
}
