const RECORD_LINK = Symbol.for("@cossackframework/database/record-link");

export type RecordKey = string | number | bigint;

/** A link to one record of a RomeDB document table. */
export class RecordLink {
  readonly [RECORD_LINK] = true;

  constructor(readonly table: string, readonly key: RecordKey) {
    if (!table) throw new TypeError("A record link requires a table name.");
    if (key === undefined || key === null || key === "") throw new TypeError(`A record link to ${table} requires a key.`);
    Object.freeze(this);
  }

  toString(): string {
    return `${this.table}:${String(this.key)}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

export function isRecordLink(value: unknown): value is RecordLink {
  return typeof value === "object" && value !== null && RECORD_LINK in value;
}
