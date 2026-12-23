import { sql, type Migration } from '@cossackframework/database';

// Also holds single-use tokens. `kind` tells the rows apart.
const up = [
  sql.fragment`
    CREATE TABLE sessions (
      id VARCHAR(191) PRIMARY KEY,
      user_id VARCHAR(191),
      kind VARCHAR(32) NOT NULL DEFAULT 'data',
      public_id VARCHAR(36),
      parent_id VARCHAR(191),
      second_factor BOOLEAN NOT NULL DEFAULT FALSE,
      data ${sql.type('json')},
      meta ${sql.type('json')},
      location TEXT,
      user_agent TEXT,
      ip_address TEXT,
      created_at VARCHAR(32) NOT NULL DEFAULT '',
      expires_at VARCHAR(32) NOT NULL
    )
  `,
  sql.fragment`CREATE UNIQUE INDEX sessions_public_id_unique ON sessions (public_id)`,
  sql.fragment`CREATE INDEX sessions_parent_id ON sessions (parent_id)`,
  sql.fragment`CREATE INDEX sessions_user_id_kind ON sessions (user_id, kind)`,
];

export default {
  name: '0002_create_sessions',
  operations: {
    up,
    down: [
      { kind: 'drop-table', tableName: 'sessions' },
    ],
  },
  up({ schema }) {
    for (const statement of up) schema.raw(statement);
  },
  down({ schema }) {
    schema.dropTable('sessions');
  },
} satisfies Migration;
