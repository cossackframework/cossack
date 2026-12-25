import { BaseEntity, Column, Entity, PrimaryColumn } from '../../index.js';

@Entity({ tableName: 'user_security', managed: true })
export class UserSecurity extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'user_id', length: 191 })
  declare userId: string;

  @Column({ type: 'text', name: 'totp_secret', nullable: true })
  declare totpSecret: string | null;

  /** Sign-in asks for a code only after this is set. */
  @Column({ type: 'datetime', name: 'totp_confirmed_at', nullable: true })
  declare totpConfirmedAt: Date | null;

  /** The last used time step, so a code works only once. */
  @Column({ type: 'integer', name: 'totp_last_step', nullable: true })
  declare totpLastStep: number | null;

  @Column({ type: 'json', name: 'recovery', nullable: true })
  declare recovery: string[] | null;

  @Column({ type: 'datetime', name: 'updated_at' })
  declare updatedAt: Date;
}
