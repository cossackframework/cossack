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
const post = Post.create({ title: "Poetical Science", author: user });
await post.save();
```

Add `| null` to a relation to one row that can be missing, such as
`Relation<User | null>`. A key can be empty, and queries leave out a soft-deleted row.

## Loading relations

```ts
const users = await User.find({ with: { posts: true } });
users[0].posts; // Post rows
```

`with` names the relations. A relation that you do not load is not in the type of the row.
To load relations of relations, use an object:

```ts
const users = await User.find({
  select: ["id", "name"],
  with: {
    posts: {
      select: ["id", "title"],
      where: { published: true },
      order: { createdAt: "desc" },
      limit: 3,
      with: { comments: { with: { author: true } } },
    },
  },
});
```

| Option | Use |
| --- | --- |
| `select` | Only these columns. You do not need the key columns |
| `where` | A filter, as in `find()`. A relation to one row is `null` when the filter leaves it out |
| `order` | The order of a list |
| `limit` | The most rows for each parent. Only for a list |
| `with` | Relations of the related model |
| `withDeleted` | Includes soft-deleted rows of this relation |

- Each relation is one query for all parents, not one for each parent. Many keys need more
  than one query, for example more than 100 on D1.
- `limit` uses `ROW_NUMBER()`, so MySQL must be version 8 or later. Rows with the same
  order are sorted by their primary key.
- `with` can be 8 levels deep. More throws a `RelationDepthError` before the first query.
- Columns with `select: false` stay hidden on each level, unless `select` names them.

### Saving a row with relations

`save()` writes only relations that you changed. If you loaded a many-to-many relation
with `where` or `limit`, `save()` throws when you change the list, because it would delete
the other rows.

To set a relation that the query did not load, set its key column (`post.authorId`) or
load it with `with`.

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
  declare profile: Relation<UserProfile | null>;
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
