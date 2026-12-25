import { BaseEntity, Column, Entity, Index, PrimaryColumn } from '../../index.js';

/** Which tenants a main session reached, so signing out ends those sessions too. */
@Entity({ tableName: 'tenant_sessions', managed: true })
export class TenantSession extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'session_public_id', length: 36 })
  declare sessionPublicId: string;

  @PrimaryColumn({ type: 'varchar', name: 'tenant_id', length: 191 })
  declare tenantId: string;

  @Index('tenant_sessions_user_id')
  @Column({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @Column({ type: 'datetime', name: 'created_at' })
  declare createdAt: Date;
}
