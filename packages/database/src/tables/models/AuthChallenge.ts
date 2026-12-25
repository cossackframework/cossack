import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

@Entity({ tableName: 'auth_challenges', managed: true })
export class AuthChallenge extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Column({ type: 'varchar', name: 'kind', length: 32 })
  declare kind: string;

  @Column({ type: 'varchar', name: 'user_id', length: 191, nullable: true })
  declare userId: string | null;

  @Column({ type: 'text', name: 'challenge' })
  declare challenge: string;

  @Column({ type: 'integer', name: 'attempts' })
  declare attempts: number;

  @Column({ type: 'datetime', name: 'expires_at' })
  declare expiresAt: Date;
}
