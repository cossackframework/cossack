import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

/** An organization with its own database. Rows are in the main database only. */
@Entity({ tableName: 'tenants', managed: true })
export class Tenant extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  /** The first part of its address: `<slug>.<your host>`. */
  @Column({ type: 'varchar', name: 'slug', length: 63, unique: true })
  declare slug: string;

  @Column({ type: 'text', name: 'name' })
  declare name: string;

  /** A file name, or the `{tenant}` in TENANT_DATABASE_URL. */
  @Column({ type: 'varchar', name: 'database', length: 191, unique: true })
  declare database: string;

  /** `archived` answers 503. `deleted` answers 404 and can be restored for 30 days. */
  @Column({ type: 'varchar', name: 'status', length: 16, default: 'creating' })
  declare status: 'creating' | 'active' | 'archived' | 'deleted';

  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @Column({ type: 'datetime', name: 'deleted_at', nullable: true })
  declare deletedAt: Date | null;

  @Column({ type: 'datetime', name: 'created_at' })
  declare createdAt: Date;
}
