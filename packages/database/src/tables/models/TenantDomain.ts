import { BaseEntity, Column, Entity, Index, PrimaryColumn } from '../../index.js';

@Entity({ tableName: 'tenant_domains', managed: true })
export class TenantDomain extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'host', length: 191 })
  declare host: string;

  @Index('tenant_domains_tenant_id')
  @Column({ type: 'varchar', name: 'tenant_id', length: 191 })
  declare tenantId: string;

  /** The tenant's other hosts redirect here. */
  @Column({ type: 'boolean', name: 'is_primary', default: false })
  declare isPrimary: boolean;

  /** The domain works only after this is set. */
  @Column({ type: 'datetime', name: 'verified_at', nullable: true })
  declare verifiedAt: Date | null;

  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @Column({ type: 'datetime', name: 'created_at' })
  declare createdAt: Date;
}
