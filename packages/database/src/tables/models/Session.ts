import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  type Relation,
} from '../../index.js';
import { User } from './User.js';

/** `auth` is a sign-in. `data` holds flash messages and session() values. The others are tokens. */
export type SessionKind = 'auth' | 'password_reset' | 'verify' | 'magic' | 'oauth_state' | 'data';

@Entity({ tableName: 'sessions', managed: true })
@Index('sessions_user_id_kind', ['userId', 'kind'])
export class Session extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Index('sessions_public_id_unique', { unique: true })
  @Column({ type: 'varchar', name: 'public_id', length: 36, nullable: true, unique: true })
  declare publicId: string | null;

  @Column({ type: 'varchar', name: 'user_id', length: 191, nullable: true })
  declare userId: string | null;

  @Column({ type: 'varchar', name: 'kind', length: 32, default: 'data' })
  declare kind: SessionKind;

  @Column({ type: 'json', name: 'data', nullable: true })
  declare data: Record<string, unknown> | null;

  /** Your own data. The framework does not use it. */
  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @Column({ type: 'text', name: 'location', nullable: true })
  declare location: string | null;

  @Column({ type: 'text', name: 'user_agent', nullable: true })
  declare userAgent: string | null;

  @Column({ type: 'text', name: 'ip_address', nullable: true })
  declare ipAddress: string | null;

  @Column({ type: 'boolean', name: 'second_factor', default: false })
  declare secondFactor: boolean;

  /** In a tenant's database: the main session that made this one. */
  @Index('sessions_parent_id')
  @Column({ type: 'varchar', name: 'parent_id', length: 191, nullable: true })
  declare parentId: string | null;

  @CreateDateColumn({ name: 'created_at', default: '' })
  declare createdAt: Date;

  @Column({ type: 'datetime', name: 'expires_at' })
  declare expiresAt: Date;

  @ManyToOne(() => User, (user) => user.sessions, { nullable: true })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'id' })
  declare user: Relation<User | null>;
}
