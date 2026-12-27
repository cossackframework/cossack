import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isActionValidationError } from '@cossackframework/core/input';
import { describe, expect, it } from 'vitest';
import { findUncheckedServerMethods } from '../../framework/src/vite-security-plugin';
import { cellValue, filters, insertCells, rowKey, rowKeys, sort } from '../app/src/studio-input';
import { FILTER_OPERATORS } from '../app/src/studio-page';

const source = fileURLToPath(new URL('../app/src', import.meta.url));

it('every server method that takes arguments has an input schema', () => {
  const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(10);
  const missing = files.flatMap((file) =>
    findUncheckedServerMethods(readFileSync(path.join(source, file), 'utf8'), path.join(source, file))
      .map(({ className, method }) => `${file} ${className}.${method}`));
  expect(missing).toEqual([]);
});

describe('method inputs', () => {
  it('accept every filter, key and value that Studio sends', async () => {
    await filters.parse(FILTER_OPERATORS.map(({ value: operator }) =>
      operator.endsWith('null') ? { column: 'id', operator } : { column: 'id', operator, value: '1' }));
    await sort.parse([{ column: 'id', direction: 'desc' }]);
    await rowKeys.parse([
      { id: 1 }, { id: 'a' }, { id: { $type: 'bigint', value: '9007199254740993' } }, { id: { $type: 'blob', value: 'AA==' } }, {},
    ]);
    await rowKeys.parse(Array.from({ length: 500 }, (_, id) => ({ id })));
    await cellValue.parse({ mode: 'null' });
    await cellValue.parse({ mode: 'value', value: '' });
    await insertCells.parse({
      id: { mode: 'omit' }, note: { mode: 'null' }, name: { mode: 'value', value: 'Ada' },
      key: { mode: 'value', value: 'x', valueKind: 'uuid-v7' },
    });
  });

  it.each([
    ['an unknown operator', filters, [{ column: 'id', operator: 'or 1=1' }]],
    ['a filter value that is not text', filters, [{ column: 'id', operator: 'eq', value: { a: 1 } }]],
    ['an unknown direction', sort, [{ column: 'id', direction: 'desc; DROP TABLE people' }]],
    ['a key that is a list', rowKey, ['1']],
    ['a key with an object', rowKey, { id: { a: 1 } }],
    ['a key with an unknown tag', rowKey, { id: { $type: 'raw', value: '1' } }],
    ['text in place of the keys', rowKeys, 'all'],
    ['more than 1000 keys', rowKeys, Array.from({ length: 1001 }, (_, id) => ({ id }))],
    ['a value without its text', cellValue, { mode: 'value' }],
    ['an unknown mode', insertCells, { id: { mode: 'raw', value: 'now()' } }],
    ['an unknown kind', insertCells, { id: { mode: 'value', value: '1', valueKind: 'sql' } }],
    ['a column without a value', insertCells, { id: null }],
  ])('refuse %s', async (_name, schema, value) => {
    await expect(schema.parse(value)).rejects.toSatisfy(isActionValidationError);
  });
});
