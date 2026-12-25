import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

@Entity({ tableName: 'tenant_network', managed: true })
export class TenantNetwork extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'key', length: 191 })
  declare key: string;

  @Column({ type: 'text', name: 'value' })
  declare value: string;

  @Column({ type: 'datetime', name: 'updated_at' })
  declare updatedAt: Date;
}
