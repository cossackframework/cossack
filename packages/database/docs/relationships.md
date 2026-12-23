---
title: Relationships
description: Define, save, and load relations between models.
---

# Relationships

Relations load only when a query asks for them.

## One-to-many and many-to-one

```ts
@Entity()
export class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @OneToMany(() => Post, (post) => post.author)
  declare posts: Relation<Post[]>;
}
```

```ts
@Entity()
export class Post extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @Column({ name: "author_id", type: "integer" })
  declare authorId: number;

  @ManyToOne(() => User, (user) => user.posts, {
    nullable: false,
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "author_id", referencedColumnName: "id" })
  declare author: Relation<User>;
}
```

The `authorId` property is optional. Add it to query or set the key directly. When you
assign the relation, `save()` also sets the key:

```ts
const post = Post.create({ title: "Poetical Science" });
post.author = user;
await post.save();
```

## Loading relations

```ts
const users = await User.find({ relations: ["posts"] });
```

`with` is an alias of `relations`. The ORM loads related rows in batches, not one query
for each parent. It does not load relations of relations.

## One-to-one

Put `@JoinColumn()` on the model that holds the key:

```ts
@Entity()
class UserProfile extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @OneToOne(() => User, (user) => user.profile, { nullable: false, onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id", referencedColumnName: "id" })
  declare user: Relation<User>;
}

@Entity()
class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @OneToOne(() => UserProfile, (profile) => profile.user)
  declare profile: Relation<UserProfile>;
}
```

A missing profile loads as `null`.

## Many-to-many

Put `@JoinTable()` on one side only:

```ts
@Entity()
class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @ManyToMany(() => Role, (role) => role.users, {
    cascade: ["insert", "update"],
  })
  @JoinTable({
    name: "user_roles",
    joinColumn: { name: "user_id", referencedColumnName: "id" },
    inverseJoinColumn: { name: "role_id", referencedColumnName: "id" },
  })
  declare roles: Relation<Role[]>;
}

@Entity()
class Role extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @ManyToMany(() => User, (user) => user.roles)
  declare users: Relation<User[]>;
}
```

`save()` updates the join table only from the side with `@JoinTable()`, and only with
`cascade`.

## Options

| Option | Use |
| --- | --- |
| `cascade` | `["insert", "update"]` or `true` saves related entities too. Off by default |
| `onDelete` | What the database does when the other row is deleted. The ORM deletes no related entities |
| `nullable` | Whether the relation can be empty |
| `createForeignKeyConstraints: false` | Keeps the relation in the ORM without a database constraint |

## Registration

Put every relation target in the `entities` of `createORM()`. It throws for a missing
target, a wrong inverse property or an unknown column.

`orm.inspectMetadata()` returns a frozen description of entities, columns, indexes and
relations for tools.
