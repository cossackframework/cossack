import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryColumn,
  type Relation,
} from '@cossackframework/database';
import { OAuthAccount } from './OAuthAccount';
import { Session } from './Session';
import { UserRole } from './UserRole';

export interface RoleAssignment {
  id: string;
  name: string;
  permissions: string[];
}

@Entity({ tableName: 'users' })
export class User extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Column({ type: 'varchar', name: 'email', length: 191, unique: true })
  declare email: string;

  @Column({ type: 'text', name: 'name', nullable: true })
  declare name: string | null;

  @Column({ type: 'text', name: 'password_hash', nullable: true })
  declare passwordHash: string | null;

  @Column({ type: 'text', name: 'avatar', nullable: true })
  declare avatar: string | null;

  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  /** `unconfirmed` waits for the email link. `pending` waits for an administrator. */
  @Column({ type: 'varchar', name: 'status', length: 16, default: 'active' })
  declare status: 'active' | 'unconfirmed' | 'pending' | 'disabled';

  /** Manages every tenant. Only the value in the main database counts. */
  @Column({ type: 'boolean', name: 'network_admin', default: false })
  declare networkAdmin: boolean;

  /** True for an account that exists only in this tenant's database. */
  @Column({ type: 'boolean', name: 'tenant_account', default: false })
  declare tenantAccount: boolean;

  @CreateDateColumn({ name: 'created_at' })
  declare createdAt: Date;

  @OneToMany(() => Session, (session) => session.user)
  declare sessions: Relation<Session[]>;

  @OneToMany(() => OAuthAccount, (account) => account.user)
  declare oauthAccounts: Relation<OAuthAccount[]>;

  @OneToMany(() => UserRole, (assignment) => assignment.user)
  declare roleAssignments: Relation<UserRole[]>;
}

declare module '@cossackframework/core' {
  interface User {
    id: string;
    email: string;
    name: string;
    avatar: string | null;
    meta: Record<string, unknown> | null;
    roles: RoleAssignment[];
  }
}
