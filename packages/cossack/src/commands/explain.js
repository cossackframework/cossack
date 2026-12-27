import { runWithSpec } from '../command-spec.js';
import { commandSpecs } from '../command-specs.js';
import { explainCode } from '../docs-library.js';
import { findProjectRoot } from '../fs-utils.js';

export function explainCommand(args, ctx) {
  return runWithSpec(commandSpecs.explain, args, ctx, async () => {
    const data = await explainCode(await findProjectRoot(ctx.cwd).catch(() => undefined), args[0]);
    if (ctx.flags.json === true) return { exitCode: 0, data };
    console.log(`${data.code}\n`);
    if (data.help) console.log(`${data.help}\n`);
    if (data.messages.length) console.log(`${data.messages.length > 1 ? 'Messages' : 'Message'} (… is a value):\n${data.messages.map(message => `  ${message}`).join('\n')}\n`);
    for (const { read, text } of data.docs) console.log(`${text ? `${text}\n` : ''}Read more: ${read}`);
    if (!data.docs.length) console.log(`Read more: cossack docs search ${data.code.replace(/^COSSACK_/, '').toLowerCase().replaceAll('_', ' ')}`);
    return 0;
  }, explainHelp);
}

export function explainHelp() {
  return commandSpecs.explain.help(`cossack explain <code> [--json]

Say what an error code means, how to fix it, and which page of the documentation
describes it. For example: cossack explain COSSACK_HANDLER_UNDECORATED.
The prefix COSSACK_ is optional.`);
}
