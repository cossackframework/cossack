import { parseSync } from 'vite';

const EXAMPLE = 'Assign a new value to change it: this.cart = { ...this.cart, lines: [...this.cart.lines, line] }.';

const JOB_STORE = 'createD1JobStore(db) is now createSqlJobStore(db).';
const NOTIFICATION_STORE = 'createD1NotificationStore(db) is now createSqlNotificationStore(db).';

/** Exports that older code can still import, and what to write now. */
const REMOVED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '@cossackframework/core': {
    Store: `@Store() is now @State(). ${EXAMPLE}`,
    ClientStore: `@ClientStore() is now @ClientState(). ${EXAMPLE}`,
    StoreOptions: 'StoreOptions is now StateOptions.',
    Ref: '@Ref() is now a field with createRef(): inputRef = createRef<HTMLInputElement>().',
  },
  '@cossackframework/core/input': {
    parseInput: 'parseInput() is now validate(), which does not throw: const { valid, data, errors } = await validate(schema, value).',
  },
  '@cossackframework/renderer': {
    when: "when() is now a ternary: ${open ? html`<p>Open</p>` : ''}.",
    choose: "choose() is now a ternary for each case: ${status === 'busy' ? html`<b>Busy</b>` : html`<i>Idle</i>`}.",
    map: 'map() is now the .map() of the array: ${rows.map(row => html`<li>${row.name}</li>`)}. For another iterable, write [...rows].map().',
    range: 'range() is now Array.from(): ${Array.from({ length: 5 }, (_, index) => html`<li>${index}</li>`)}.',
    classMap: "classMap() is now text in the class attribute: class=\"tab ${active ? 'tab-active' : ''}\".",
    styleMap: "styleMap() is now text in the style attribute: style=\"color: ${failed ? 'red' : 'green'}\".",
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
  '@cossackframework/core/jobs': { createD1JobStore: JOB_STORE },
  '@cossackframework/core/notifications': {
    createD1NotificationStore: NOTIFICATION_STORE,
    escapeNotificationHtml: 'escapeNotificationHtml(value) is removed. Write notificationHtml`${value}`, which escapes the value.',
  },
  '@cossackframework/core/workflows': {
    validateWorkflowIdentity: 'validateWorkflowIdentity() is removed. The workflow runtime checks each identity.',
  },
  '@cossackframework/framework/jobs': { createD1JobStore: JOB_STORE },
  '@cossackframework/framework/notifications': { createD1NotificationStore: NOTIFICATION_STORE },
  '@cossackframework/framework/cors': {
    defaultCorsConfig: 'defaultCorsConfig is removed. createCorsMiddleware() uses src/config/cors.ts and its own defaults.',
    createOriginResolver: 'createOriginResolver() is removed. Use createCorsMiddleware(), which reads the allowed origins.',
    isCorsPath: 'isCorsPath() is removed. Use createCorsMiddleware(), which checks the path.',
  },
  '@cossackframework/framework/locale': {
    localeMiddleware: 'localeMiddleware is now createLocaleMiddleware().',
  },
  '@cossackframework/framework/plugins': {
    getPlugin: 'getPlugin(name) is now plugins.find(plugin => plugin.name === name).',
  },
  '@cossackframework/framework/root': {
    STATE_ELEMENT_ID: "STATE_ELEMENT_ID is removed. The id of the state element is 'cossack-state'.",
    escapeRawScript: 'escapeRawScript() is removed. renderRoot() escapes the scripts of the page.',
    escapeRawStyle: 'escapeRawStyle() is removed. renderRoot() escapes the styles of the page.',
  },
  '@cossackframework/database': {
    isSQLFragment: 'isSQLFragment(value) is now value instanceof SQLFragment.',
    snakeCase: 'snakeCase(name) is now defaultNamingStrategy.columnName(name).',
    defaultSelectColumns: 'defaultSelectColumns() is removed. Name the columns: Model.find({ select: [...] }).',
    columnDDL: 'columnDDL() is removed. Use createTableDDL(), or renderOperation() for one change.',
    ORM_SCHEMA_VERSION: 'ORM_SCHEMA_VERSION is now orm.schema().version.',
    inspectFinalizedMetadata: 'inspectFinalizedMetadata() is now orm.inspectMetadata().',
    inspectProviderCapabilities: 'inspectProviderCapabilities() is now orm.inspectCapabilities().',
  },
};
const MENTION = new RegExp(Object.entries(REMOVED).map(([source, names]) =>
  `\\{[^{}]*\\b(?:${Object.keys(names).join('|')})\\b[^{}]*\\}\\s*from\\s*['"]${source}['"]`).join('|') + '|this\\s*\\.\\s*env\\b');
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
  if (!MENTION.test(code)) return [];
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
