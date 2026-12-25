import { describe, expect, it } from 'vitest';
import { missingTableHint, missingTableName } from '../src/shared/missing-table';

describe('missing table', () => {
  it('reads the messages of SQLite, D1, PostgreSQL and MySQL, also from a cause', () => {
    expect(missingTableName(new Error('no such table: sessions'))).toBe('sessions');
    expect(missingTableName(new Error('D1_ERROR: no such table: users: SQLITE_ERROR'))).toBe('users');
    expect(missingTableName(new Error('Failed', { cause: new Error('relation "users" does not exist') }))).toBe('users');
    expect(missingTableName(new Error("Table 'app.users' doesn't exist"))).toBe('app.users');
    expect(missingTableHint(new Error('no such table: sessions'))).toContain('pnpm migrate');
  });

  it('ignores other errors and circular causes', () => {
    const circular = new Error('x'); circular.cause = circular;
    for (const error of [circular, undefined, null, 'no such table: x', new Error('no such column: x')]) expect(missingTableHint(error)).toBeUndefined();
  });
});
