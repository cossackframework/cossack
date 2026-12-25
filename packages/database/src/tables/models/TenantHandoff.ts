import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

/** A one-time code that moves a sign-in from the main host to a tenant's host. */
@Entity({ tableName: 'tenant_handoffs', managed: true })
export class TenantHandoff extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 64 })
  declare id: string;

  @Column({ type: 'varchar', name: 'session_id', length: 191 })
  declare sessionId: string;

  @Column({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @Column({ type: 'varchar', name: 'tenant_id', length: 191 })
  declare tenantId: string;

  @Column({ type: 'datetime', name: 'expires_at' })
  declare expiresAt: Date;
}
