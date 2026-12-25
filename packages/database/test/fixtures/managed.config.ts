import { BaseEntity, Column, Entity, PrimaryColumn, sql, type Migration } from "../../src/index.js";
import { nodeSQLite } from "../../src/runtime/node.js";
import { accountMigrations, accountModels, cacheMigrations, cacheModels, User } from "../../src/tables/index.js";

@Entity()
class Member extends User {
  @Column({ type: "varchar", length: 40, name: "phone", nullable: true })
  declare phone: string | null;
}

@Entity({ tableName: "posts" })
class Post extends BaseEntity {
  @PrimaryColumn({ type: "varchar", length: 40 })
  declare id: string;
}

const own: Migration = { name: "0001_own", operations: { up: [sql.fragment`SELECT 1`] } };

export default {
  entities: [...accountModels, ...cacheModels, Member, Post],
  adapter: () => nodeSQLite(),
  migrations: [...accountMigrations, ...cacheMigrations, own],
};
