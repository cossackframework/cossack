export type ConstraintViolation = "unique" | "foreign-key" | "not-null";

const CODES: Record<string, ConstraintViolation> = {
  "23505": "unique", ER_DUP_ENTRY: "unique",
  "23503": "foreign-key", ER_ROW_IS_REFERENCED_2: "foreign-key", ER_NO_REFERENCED_ROW_2: "foreign-key",
  "23502": "not-null", ER_BAD_NULL_ERROR: "not-null",
};
const MESSAGES: readonly [RegExp, ConstraintViolation][] = [
  [/UNIQUE constraint failed|duplicate (?:key|entry)|unique (?:constraint|index)/i, "unique"],
  [/FOREIGN KEY constraint|foreign key/i, "foreign-key"],
  [/NOT NULL constraint/i, "not-null"],
];

/** Which rule of the table an error of a write broke, or `null` for another error. */
export function constraintViolation(error: unknown): ConstraintViolation | null {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 8; depth++) {
    const { code, message, cause } = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof code === "string" && Object.hasOwn(CODES, code)) return CODES[code]!;
    // The message of a QueryError can have the text of the query. The one of the driver is in its cause.
    const known = typeof message === "string" && !("sql" in current) ? MESSAGES.find(([pattern]) => pattern.test(message)) : undefined;
    if (known) return known[1];
    current = cause;
  }
  return null;
}
