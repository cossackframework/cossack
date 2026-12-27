import { commandSpecs } from '../command-specs.js';
import { runWithSpec } from '../command-spec.js';
import { findProjectRoot } from '../fs-utils.js';
import { documentation } from '../documentation-service.js';

function printPackage(pkg) {
  console.log(`${pkg.name} ${pkg.version}`);
  for (const name of pkg.exports ?? []) console.log(`  ${name}`);
  if (pkg.guides?.length) console.log(`\nGuides:\n${pkg.guides.map(guide => `  ${guide.page.padEnd(40)} ${guide.title}`).join('\n')}`);
  for (const [name, symbols] of Object.entries(pkg.symbols ?? {})) console.log(`\n${name}\n  ${symbols.join(', ')}`);
  for (const declaration of pkg.declarations ?? []) console.log(`\n${declaration.imports.join(', ')}\n${JSON.stringify(declaration, null, 2)}`);
}

export function docsCommand(args, ctx) {
  return runWithSpec(commandSpecs.docs, args, ctx, async () => {
    const root = await findProjectRoot(ctx.cwd).catch(() => undefined);
    const { package: name, symbols, symbol, full } = ctx.flags;
    const [first, ...rest] = args;
    const { ok, data, diagnostics } = await documentation(root, { package: name, symbols, symbol, full,
      ...(first === 'search' ? { search: rest.join(' ') } : first ? { page: first } : {}) });
    if (ctx.flags.json || full) return { exitCode: ok ? 0 : 1, data, diagnostics };
    if (data.markdown) console.log(data.markdown);
    else if (data.results) {
      for (const { heading, title, text, read } of data.results) console.log(`${heading ? `${title}: ${heading}` : title}\n  ${text}\n  ${read}\n`);
      if (!data.results.length) console.log('Nothing found. Try other words, or run cossack docs for the list of pages.');
    } else if (data.package) printPackage(data.package);
    else {
      console.log(`${data.guide}\n\n## Pages\n`);
      for (const { page, description } of data.pages) console.log(`${page.padEnd(30)} ${description}`);
      console.log('\n## Installed packages\n');
      for (const pkg of data.packages) console.log(`${pkg.name.padEnd(36)} ${pkg.version}`);
    }
    for (const diagnostic of diagnostics) console.error(`${diagnostic.code}: ${diagnostic.message}`);
    return ok ? 0 : 1;
  }, docsHelp);
}

export function docsHelp() {
  return commandSpecs.docs.help(`cossack docs [page | search <words>] [--package <name>] [--json]

Read the documentation of the installed version. It needs no network.

  cossack docs                       How to work with the packages, and the list of pages.
  cossack docs forms                 One page.
  cossack docs forms#show-errors     One section of a page.
  cossack docs search upload a file  The sections that fit the words best.
  cossack docs --package @cossackframework/ui
                                     The imports and guides of a package.
  cossack docs --package @cossackframework/ui --symbols
                                     The names that a package exports.
  cossack docs --package @cossackframework/ui --symbols --symbol Button
                                     The type, props and comments of one export.

--full returns every detail of the packages as JSON: export targets, all
declarations and command schemas. It can be larger than 10 MB.`);
}
