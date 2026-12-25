import { sql, type Migration } from '../../index.js';

const up = [
  sql.fragment`
    CREATE TABLE roles (
      id VARCHAR(191) PRIMARY KEY,
      name VARCHAR(191) NOT NULL UNIQUE,
      permissions ${sql.type('json')},
      meta ${sql.type('json')},
      created_at VARCHAR(32) NOT NULL
    )
  `,
];

export default {
  name: '0003_create_roles',
  managed: true,
  operations: {
    up,
    down: [
      { kind: 'drop-table', tableName: 'roles' },
    ],
  },
} satisfies Migration;
