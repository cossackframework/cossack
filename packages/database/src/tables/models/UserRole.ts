import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  type Relation,
} from '../../index.js';
import { Role } from './Role.js';
import { User } from './User.js';

@Entity({ tableName: 'user_roles', managed: true })
export class UserRole extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @PrimaryColumn({ type: 'varchar', name: 'role_id', length: 191 })
  declare roleId: string;

  @CreateDateColumn({ name: 'created_at' })
  declare createdAt: Date;

  @ManyToOne(() => User, (user) => user.roleAssignments)
  @JoinColumn({ name: 'user_id', referencedColumnName: 'id' })
  declare user: Relation<User>;

  @ManyToOne(() => Role, (role) => role.userAssignments)
  @JoinColumn({ name: 'role_id', referencedColumnName: 'id' })
  declare role: Relation<Role>;
}
