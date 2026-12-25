import { BaseEntity, Column, Entity, Index, PrimaryColumn } from '../../index.js';

/** Which accounts can open a tenant. Their roles are in the tenant's own database. */
@Entity({ tableName: 'tenant_members', managed: true })
export class TenantMember extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'tenant_id', length: 191 })
  declare tenantId: string;

  @Index('tenant_members_user_id')
  @PrimaryColumn({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @Column({ type: 'datetime', name: 'created_at' })
  declare createdAt: Date;
}
