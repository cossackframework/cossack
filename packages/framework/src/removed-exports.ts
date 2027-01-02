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
const MENTION = new RegExp(`\\b(?:${Object.values(REMOVED).flatMap(names => Object.keys(names)).join('|')})\\b`);

export interface RemovedImport {
  message: string;
  offset: number;
}

export function findRemovedImports(code: string): RemovedImport[] {
  if (!MENTION.test(code) || !Object.keys(REMOVED).some(source => code.includes(source))) return [];
  const { program } = parseSync('module.ts', code, { lang: 'ts' }) as unknown as { program: { body: any[] } };
  return program.body.flatMap(statement => {
    const names = Object.hasOwn(REMOVED, statement.source?.value) ? REMOVED[statement.source.value] : undefined;
    if (!names) return [];
    return (statement.specifiers ?? []).flatMap((specifier: any) => {
      const name = (specifier.imported ?? (specifier.type === 'ExportSpecifier' ? specifier.local : undefined));
      const message = names[name?.name ?? name?.value];
      return message ? [{ message, offset: specifier.start }] : [];
    });
  });
}
