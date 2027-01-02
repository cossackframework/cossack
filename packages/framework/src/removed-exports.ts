import { parseSync } from 'vite';

const EXAMPLE = 'Assign a new value to change it: this.cart = { ...this.cart, lines: [...this.cart.lines, line] }.';

/** Exports that older code can still import, and what to write now. */
const REMOVED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '@cossackframework/core': {
    Store: `@Store() is now @State(). ${EXAMPLE}`,
    ClientStore: `@ClientStore() is now @ClientState(). ${EXAMPLE}`,
    StoreOptions: 'StoreOptions is now StateOptions.',
  },
  '@cossackframework/framework/config': {
    requireEnv: "requireEnv('NAME') is now env('NAME'), a global function that needs no import. It throws when the variable is missing.",
    requireBinding: "requireBinding('DB') is now binding('DB'), a global function that needs no import. It throws when the binding is missing.",
    configVariable: "configVariable() is gone. In a config file, read the variable with env('NAME', ''), or convert it with defineConfig() and a schema.",
    requireConfigVariable: "requireConfigVariable() is gone. In a config file, read the variable with env('NAME'), or convert it with defineConfig() and a schema.",
  },
  '@cossackframework/framework/api-handler': {
    createApiHandler: 'Export one handler for each method from a file in src/pages: export const GET = defineApi({ handler: ({ c }) => c.json({ ok: true }) }), with defineApi from @cossackframework/framework/api.',
  },
};
const MENTION = new RegExp(`\\b(?:${Object.values(REMOVED).flatMap(names => Object.keys(names)).join('|')}|this\\s*\\.\\s*env)\\b`);
const THIS_ENV = "this.env is gone. Read a binding with binding('DB'), or binding('DB', null) if it is optional, and a setting with config('app.name').";

export interface RemovedImport {
  message: string;
  offset: number;
}

/** Reads of `this.env` in classes that extend `Cossack` or `CossackService` directly and have no `env` of their own. */
function environmentReads(body: any[]): RemovedImport[] {
  const bases = new Set(body.flatMap(statement => statement.type === 'ImportDeclaration' && statement.source.value === '@cossackframework/core'
    ? statement.specifiers.filter((item: any) => ['Cossack', 'CossackService'].includes(item.imported?.name)).map((item: any) => item.local.name) : []));
  const found: RemovedImport[] = [];
  const visit = (node: any, inside: boolean): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      inside = bases.has(node.superClass?.name) && !node.body.body.some((member: any) => member.key?.name === 'env');
    } else if (inside && node.type === 'MemberExpression' && node.object.type === 'ThisExpression' && !node.computed && node.property.name === 'env') {
      found.push({ message: THIS_ENV, offset: node.start });
    }
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) visit(child, inside);
  };
  for (const statement of body) visit(statement, false);
  return found;
}

/** Removed names that the code imports, and reads of the removed `this.env`. */
export function findRemovedImports(code: string): RemovedImport[] {
  if (!MENTION.test(code) || !Object.keys(REMOVED).some(source => code.includes(source))) return [];
  const { program } = parseSync('module.ts', code, { lang: 'ts' }) as unknown as { program: { body: any[] } };
  const imports = program.body.flatMap(statement => {
    const names = Object.hasOwn(REMOVED, statement.source?.value) ? REMOVED[statement.source.value] : undefined;
    if (!names) return [];
    return (statement.specifiers ?? []).flatMap((specifier: any) => {
      const name = (specifier.imported ?? (specifier.type === 'ExportSpecifier' ? specifier.local : undefined));
      const message = names[name?.name ?? name?.value];
      return message ? [{ message, offset: specifier.start }] : [];
    });
  });
  return [...imports, ...environmentReads(program.body)];
}
