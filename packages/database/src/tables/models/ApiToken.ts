import { BaseEntity, Column, Entity, Index, PrimaryColumn } from '../../index.js';

/** A password for an app or a script. It acts as the user who made it. */
@Entity({ tableName: 'api_tokens', managed: true })
export class ApiToken extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Index('api_tokens_user_id')
  @Column({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @Column({ type: 'text', name: 'name' })
  declare name: string;

  @Column({ type: 'varchar', name: 'secret_hash', length: 64 })
  declare secretHash: string;

  @Column({ type: 'varchar', name: 'scope', length: 16 })
  declare scope: 'read' | 'write';

  /** Your own data. The framework does not use it. */
  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @Column({ type: 'datetime', name: 'created_at' })
  declare createdAt: Date;

  @Column({ type: 'datetime', name: 'last_used_at', nullable: true })
  declare lastUsedAt: Date | null;

  @Column({ type: 'datetime', name: 'expires_at', nullable: true })
  declare expiresAt: Date | null;
}
