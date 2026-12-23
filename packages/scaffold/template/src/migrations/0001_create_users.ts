import { sql, type Migration } from '@cossackframework/database';

const up = [
  sql.fragment`
    CREATE TABLE users (
      id VARCHAR(191) PRIMARY KEY,
      email VARCHAR(191) NOT NULL UNIQUE,
      name TEXT,
      password_hash TEXT,
      avatar TEXT,
      meta ${sql.type('json')},
      status VARCHAR(16) NOT NULL DEFAULT 'active',
      network_admin BOOLEAN NOT NULL DEFAULT FALSE,
      tenant_account BOOLEAN NOT NULL DEFAULT FALSE,
      created_at VARCHAR(32) NOT NULL
    )
  `,
];

export default {
  name: '0001_create_users',
  operations: {
    up,
    down: [
      { kind: 'drop-table', tableName: 'users' },
    ],
  },
  up({ schema }) {
    for (const statement of up) schema.raw(statement);
  },
  down({ schema }) {
    schema.dropTable('users');
  },
} satisfies Migration;
