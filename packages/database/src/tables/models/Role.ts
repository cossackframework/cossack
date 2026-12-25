import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryColumn,
  type Relation,
} from '../../index.js';
import { UserRole } from './UserRole.js';

@Entity({ tableName: 'roles', managed: true })
export class Role extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 191 })
  declare id: string;

  @Column({ type: 'varchar', name: 'name', length: 191, unique: true })
  declare name: string;

  @Column({ type: 'json', name: 'permissions', nullable: true })
  declare permissions: string[] | null;

  @Column({ type: 'json', name: 'meta', nullable: true })
  declare meta: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  declare createdAt: Date;

  @OneToMany(() => UserRole, (assignment) => assignment.role)
  declare userAssignments: Relation<UserRole[]>;
}
