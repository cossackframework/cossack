const MISSING_TABLE = [
  /no such table: ([\w."-]+)/i,
  /relation "([^"]+)" does not exist/i,
  /Table '([^']+)' doesn't exist/i,
];

/** The table name when a database error, or one of its causes, says that a table does not exist. */
export function missingTableName(error: unknown): string | undefined {
  for (let depth = 0; depth < 8 && error && typeof error === 'object'; depth++) {
    const { message, cause } = error as { message?: unknown; cause?: unknown };
    for (const pattern of MISSING_TABLE) {
      const table = typeof message === 'string' ? pattern.exec(message)?.[1] : undefined;
      if (table) return table;
    }
    error = cause;
  }
  return undefined;
}

/** One line that says how to fix the error, or undefined for any other error. */
export function missingTableHint(error: unknown): string | undefined {
  const table = missingTableName(error);
  return table && `The database has no table ${table}. Run the migrations: pnpm migrate`;
}
