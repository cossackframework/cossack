import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

@Entity({ tableName: 'auth_attempts', managed: true })
export class AuthAttempt extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Column({ type: 'integer', name: 'attempts' })
  declare attempts: number;

  @Column({ type: 'datetime', name: 'expires_at' })
  declare expiresAt: Date;
}
