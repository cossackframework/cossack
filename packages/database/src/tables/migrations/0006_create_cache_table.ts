import { sql, type Migration } from '../../index.js';

// `key` is a reserved word in MySQL.
const up = [
  sql.fragment`
    CREATE TABLE cache_items (
      ${sql.id('key')} VARCHAR(191) PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at BIGINT,
      updated_at BIGINT NOT NULL
    )
  `,
  sql.fragment`CREATE INDEX cache_items_expires_at_index ON cache_items (expires_at)`,
];

export default {
  name: '0006_create_cache_table',
  managed: true,
  operations: {
    up,
    down: [
      { kind: 'drop-table', tableName: 'cache_items' },
    ],
  },
} satisfies Migration;
