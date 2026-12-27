import "reflect-metadata";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  AfterLoad,
  BaseEntity,
  Column,
  ConfigurationError,
  DeleteDateColumn,
  Entity,
  JoinColumn,
  JoinTable,
  Like,
  ManyToMany,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  RelationDepthError,
  SchemaBuilder,
  VersionColumn,
  createORM,
  sql,
  type Relation,
} from "../src/index.js";
import type { Adapter } from "../src/adapter/types.js";
import type { ORM } from "../src/orm.js";
import { D1Driver, type D1DatabaseBinding, type D1PreparedStatement } from "../src/runtime/cloudflare.js";
import { nodeSQLite } from "../src/runtime/node.js";

@Entity({ tableName: "users" })
class User extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare name: string;
  @Column({ type: "varchar", unique: true, select: false }) declare handle?: string;
  @Column({ type: "varchar", select: false, nullable: true }) declare passwordHash?: string | null;
  @DeleteDateColumn() declare deletedAt: Date | null;
  @OneToMany(() => Post, (post) => post.author) declare posts: Relation<Post[]>;
  @OneToMany(() => Note, (note) => note.owner) declare notes: Relation<Note[]>;
  @OneToOne(() => Profile, (profile) => profile.user) declare profile: Relation<Profile | null>;
}

@Entity({ tableName: "profiles" })
class Profile extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare bio: string;
  @OneToOne(() => User, (user) => user.profile) @JoinColumn({ name: "user_id", referencedColumnName: "id" }) declare user: Relation<User>;
}

@Entity({ tableName: "notes" })
class Note extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare body: string;
  @ManyToOne(() => User, (user) => user.notes) @JoinColumn({ name: "owner_handle", referencedColumnName: "handle" }) declare owner: Relation<User> | null;
}

@Entity({ tableName: "posts" })
class Post extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare title: string;
  @Column({ type: "integer" }) declare rank: number;
  @VersionColumn() declare version: number;
  @DeleteDateColumn() declare deletedAt: Date | null;
  declare authorId: number | null;
  @ManyToOne(() => User, (user) => user.posts) declare author: Relation<User> | null;
  @OneToMany(() => Comment, (comment) => comment.post) declare comments: Relation<Comment[]>;
  @ManyToMany(() => Tag, (tag) => tag.posts, { cascade: true }) @JoinTable({ name: "post_tags" }) declare tags: Relation<Tag[]>;
}

@Entity({ tableName: "comments" })
class Comment extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare body: string;
  declare postId: number;
  declare parentId: number | null;
  @ManyToOne(() => Post, (post) => post.comments) declare post: Relation<Post>;
  @ManyToOne(() => Comment, (comment) => comment.replies) declare parent: Relation<Comment> | null;
  @OneToMany(() => Comment, (comment) => comment.parent) declare replies: Relation<Comment[]>;
}

@Entity({ tableName: "tags" })
class Tag extends BaseEntity {
  static loads = 0;
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare label: string;
  @ManyToMany(() => Post, (post) => post.tags) declare posts: Relation<Post[]>;
  @AfterLoad() counted(): void { Tag.loads++; }
}

const entities = [User, Profile, Note, Post, Comment, Tag];

class SQLiteD1Binding implements D1DatabaseBinding {
  readonly database = new DatabaseSync(":memory:");
  prepare(text: string): D1PreparedStatement {
    const { database } = this;
    let values: readonly unknown[] = [];
    const execute = () => {
      if (values.length > 100) throw new Error("D1_ERROR: too many SQL variables");
      return database.prepare(text).all(...(values as never[]));
    };
    const statement: D1PreparedStatement = {
      bind(...next: readonly unknown[]) { values = next; return statement; },
      async all<Row>() { return { success: true, results: execute() as Row[] }; },
      async run<Row>() { execute(); return { success: true, results: [] as Row[], meta: { changes: 1 } }; },
    };
    return statement;
  }
  async batch<Row>(statements: readonly D1PreparedStatement[]) {
    return Promise.all(statements.map((statement) => statement.all<Row>()));
  }
}

const adapters: [string, () => Promise<Adapter>][] = [
  ["node:sqlite", () => nodeSQLite()],
  ["D1", async () => ({ driver: new D1Driver(new SQLiteD1Binding()) })],
];

async function open(adapter: () => Promise<Adapter>, statements: string[] = []): Promise<ORM> {
  const orm = createORM({ adapter: await adapter(), entities, logger: (event) => { statements.push(event.sql); } });
  await orm.run(async () => {
    for (const entity of orm.schema().entities) await new SchemaBuilder().createTable(entity).execute(orm);
  });
  return orm;
}

async function inserted(target: { insert(rows: never): Promise<unknown> }, rows: readonly Record<string, unknown>[]): Promise<void> {
  for (let index = 0; index < rows.length; index += 10) await target.insert(rows.slice(index, index + 10) as never);
}

async function seed(): Promise<void> {
  await inserted(User, [
    { id: 1, name: "Ada", handle: "@ada", passwordHash: "SECRET" },
    { id: 2, name: "Grace", handle: "@grace", passwordHash: "SECRET" },
    { id: 3, name: "Linus", handle: "@linus", passwordHash: "SECRET" },
  ]);
  await Profile.insert({ bio: "Engines", userId: 1 } as never);
  await Note.insert([{ body: "n1", ownerHandle: "@ada" }, { body: "n2", ownerHandle: "@grace" }] as never);
  await inserted(Post, [
    { id: 1, title: "a1", rank: 1, authorId: 1 },
    { id: 2, title: "a2", rank: 3, authorId: 1 },
    { id: 3, title: "a3", rank: 3, authorId: 1 },
    { id: 4, title: "g1", rank: 5, authorId: 2 },
    { id: 5, title: "g2", rank: 4, authorId: 2 },
  ]);
  await inserted(Comment, [
    { id: 1, body: "c1", postId: 2, parentId: null },
    { id: 2, body: "c2", postId: 2, parentId: 1 },
    { id: 3, body: "c3", postId: 4, parentId: null },
  ]);
  await inserted(Tag, [{ id: 1, label: "x" }, { id: 2, label: "y" }, { id: 3, label: "z" }]);
  await sql`INSERT INTO post_tags (posts_id, tags_id) VALUES (1, 1), (1, 2), (1, 3), (2, 3), (2, 2), (4, 1)`;
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

for (const [name, adapter] of adapters) {
  describe(`relations on ${name}`, () => {
    const test = (title: string, run: (orm: ORM, statements: string[]) => Promise<void>) => it(title, async () => {
      const statements: string[] = [];
      const orm = await open(adapter, statements);
      try {
        await orm.run(async () => {
          await seed();
          statements.length = 0;
          await run(orm, statements);
        });
      } finally {
        await orm.close();
      }
    });

    test("loads nested relations with one query for each relation", async (_orm, statements) => {
      const users = await User.find({
        select: ["name"],
        order: { id: "asc" },
        with: {
          posts: { select: ["title"], order: { title: "desc" }, with: { comments: { select: ["body"], order: { id: "asc" } }, tags: { select: ["label"], order: { label: "desc" } } } },
          profile: { select: ["bio"] },
        },
      });
      expect(plain(users)).toEqual([
        { name: "Ada", profile: { bio: "Engines" }, posts: [
          { title: "a3", comments: [], tags: [] },
          { title: "a2", comments: [{ body: "c1" }, { body: "c2" }], tags: [{ label: "z" }, { label: "y" }] },
          { title: "a1", comments: [], tags: [{ label: "z" }, { label: "y" }, { label: "x" }] },
        ] },
        { name: "Grace", profile: null, posts: [
          { title: "g2", comments: [], tags: [] },
          { title: "g1", comments: [{ body: "c3" }], tags: [{ label: "x" }] },
        ] },
        { name: "Linus", profile: null, posts: [] },
      ]);
      expect(users[0]).toBeInstanceOf(User);
      expect(users[0]!.posts[0]).toBeInstanceOf(Post);
      expect(users[0]!.posts[0]!.comments).toEqual([]);
      expect(statements).toHaveLength(5);
    });

    test("limits the rows of each parent, not of the whole query", async (_orm, statements) => {
      const users = await User.find({ order: { id: "asc" }, with: { posts: { order: { rank: "desc" }, limit: 2 } } });
      expect(users.map((user) => user.posts.map((post) => post.title))).toEqual([["a2", "a3"], ["g1", "g2"], []]);
      expect(statements).toHaveLength(2);

      const filtered = await User.find({ order: { id: "asc" }, with: { posts: { where: { title: Like("%1") }, limit: 2 } } });
      expect(filtered.map((user) => user.posts.map((post) => post.title))).toEqual([["a1"], ["g1"], []]);

      const posts = await Post.find({ order: { id: "asc" }, take: 2, with: { tags: { order: { label: "desc" }, limit: 1 } } });
      expect(posts.map((post) => post.tags.map((tag) => tag.label))).toEqual([["z"], ["z"]]);
      const tags = await Tag.find({ order: { id: "asc" }, with: { posts: { limit: 1, order: { id: "desc" }, with: { author: true } } } });
      expect(tags.map((tag) => tag.posts.map((post) => post.author?.name))).toEqual([["Grace"], ["Ada"], ["Ada"]]);

      statements.length = 0;
      expect((await User.find({ with: { posts: { limit: 0 } } })).map((user) => user.posts)).toEqual([[], [], []]);
      expect(statements).toHaveLength(1);
    });

    test("filters each parent also when the filter is an OR or SQL", async () => {
      const users = await User.find({ order: { id: "asc" }, with: { posts: { where: [{ title: "a1" }, { title: "g1" }] } } });
      expect(users.map((user) => user.posts.map((post) => post.title))).toEqual([["a1"], ["g1"], []]);
      const raw = await User.find({ order: { id: "asc" }, with: { posts: { where: sql.fragment`${sql.id("posts", "rank")} > ${3} OR 1 = 1`, order: { id: "asc" }, limit: 1 } } });
      expect(raw.map((user) => user.posts.map((post) => post.title))).toEqual([["a1"], ["g1"], []]);
    });

    test("splits keys so that a statement stays below the parameter limit", async (orm, statements) => {
      const size = orm.driver.capabilities.parameterLimit > 100 ? 1100 : 250;
      await inserted(User, Array.from({ length: size }, (_, index) => ({ id: 1000 + index, name: `u${index}`, handle: `@${index}` })));
      await inserted(Post, Array.from({ length: size * 3 }, (_, index) => ({ id: 1000 + index, title: `p${index}`, rank: index, authorId: 1000 + index % size })));
      statements.length = 0;
      const filtered = await User.find({
        where: sql.fragment`id >= 1000`,
        with: { posts: { where: { title: Like("p%"), rank: size }, with: { author: true } } },
      });
      expect(filtered.filter((user) => user.posts.length).map((user) => user.posts[0]!.author!.id)).toEqual([1000]);
      const found = await User.find({ where: sql.fragment`id >= 1000`, order: { id: "asc" }, with: { posts: { where: { title: Like("p%") }, order: { rank: "desc" }, limit: 2, with: { author: { select: ["name"] } } } } });
      expect(found).toHaveLength(size);
      expect(found.every((user, index) => user.posts.length === 2 && user.posts[0]!.rank === index + size * 2 && user.posts[1]!.author!.name === user.name)).toBe(true);
      expect(statements.length).toBeLessThan(20);
    });

    test("never shows columns that the query did not ask for", async () => {
      const posts = await Post.find({ order: { id: "asc" }, with: { author: { with: { notes: { with: { owner: true } } } } } });
      const text = JSON.stringify(posts);
      expect(text).toContain("n1");
      expect(text).not.toContain("SECRET");
      expect(posts[0]!.author!.handle).toBeUndefined();
      expect(posts[0]!.author!.notes[0]!.owner!.handle).toBeUndefined();
      expect(posts[0]!.author!.passwordHash).toBeUndefined();

      const asked = await Post.findOne({ where: { id: 1 }, with: { author: { select: ["handle"] } } });
      expect(plain(asked!.author)).toEqual({ handle: "@ada" });
    });

    test("leaves out soft-deleted rows at each level", async () => {
      await Post.softDelete({ id: 2 });
      await User.softDelete({ id: 2 });
      const query = { order: { id: "asc" }, with: { comments: true } } as const;
      expect((await User.find({ order: { id: "asc" }, with: { posts: query } })).map((user) => user.posts.map((post) => post.id))).toEqual([[1, 3], []]);
      expect((await User.findOne({ where: { id: 1 }, with: { posts: { ...query, withDeleted: true } } }))!.posts.map((post) => post.id)).toEqual([1, 2, 3]);
      expect((await User.findOne({ where: { id: 1 }, withDeleted: true, with: { posts: { limit: 5 } } }))!.posts.map((post) => post.id)).toEqual([1, 3]);
      expect((await Tag.findOne({ where: { id: 3 }, with: { posts: true } }))!.posts.map((post) => post.id)).toEqual([1]);
      expect((await Post.findOne({ where: { id: 4 }, with: { author: true } }))!.author).toBeNull();
      expect((await Post.findOne({ where: { id: 4 }, with: { author: { withDeleted: true } } }))!.author!.name).toBe("Grace");
    });

    test("loads a relation of a model to itself", async () => {
      const comments = await Comment.find({ where: { postId: 2 }, order: { id: "asc" }, with: { replies: { with: { parent: true } }, parent: true } });
      expect(comments.map((comment) => [comment.id, comment.replies.map((reply) => [reply.id, reply.parent!.id]), comment.parent?.id ?? null])).toEqual([[1, [[2, 1]], null], [2, [], 1]]);
      expect(() => JSON.stringify(comments)).not.toThrow();
    });

    test("loads a row that several parents share once", async () => {
      Tag.loads = 0;
      const posts = await Post.find({ order: { id: "asc" }, with: { tags: { order: { id: "asc" } } } });
      expect(Tag.loads).toBe(3);
      expect(posts[0]!.tags[1]).toBe(posts[1]!.tags[0]);
      posts[0]!.tags.pop();
      expect(posts[1]!.tags).toHaveLength(2);
    });

    test("saves a row without a change to the relations that it did not load whole", async () => {
      const filtered = (await Post.findOne({ where: { id: 1 }, with: { author: { where: { name: "Nobody" } } } }))!;
      expect(filtered.author).toBeNull();
      filtered.title = "renamed";
      await filtered.save();
      expect((await Post.findOne({ where: { id: 1 } }))!.authorId).toBe(1);

      const partial = (await Post.findOne({ where: { id: 1 }, select: ["id", "title", "version"], with: { author: { select: ["id"] }, tags: { limit: 1 } } }))!;
      partial.title = "again";
      await partial.save();
      const stored = (await Post.findOne({ where: { id: 1 }, with: { tags: true } }))!;
      expect([stored.title, stored.authorId, stored.version, stored.tags.length]).toEqual(["again", 1, 3, 3]);

      await partial.save();
      expect((await Post.findOne({ where: { id: 1 } }))!.version).toBe(3);

      partial.tags = [];
      partial.title = "lost";
      await expect(partial.save()).rejects.toThrow(/tags was loaded with where or limit/);
      expect((await Post.findOne({ where: { id: 1 } }))!.title).toBe("again");
    });

    test("saves a changed relation", async () => {
      const post = (await Post.findOne({ where: { id: 1 }, with: { author: true, tags: { order: { id: "asc" } } } }))!;
      const ada = post.author;
      post.author = (await User.findOne({ where: { id: 2 } }))!;
      post.tags.pop();
      await post.save();
      let stored = (await Post.findOne({ where: { id: 1 }, with: { author: true, tags: { order: { id: "asc" } } } }))!;
      expect([stored.author!.name, stored.tags.map((tag) => tag.id)]).toEqual(["Grace", [1, 2]]);
      post.author = ada;
      await post.save();
      stored = (await Post.findOne({ where: { id: 1 }, with: { author: true, tags: true } }))!;
      expect(stored.author!.name).toBe("Ada");
      stored.author = null;
      await stored.save();
      expect((await Post.findOne({ where: { id: 1 } }))!.authorId).toBeNull();
    });

    test("stops at the depth limit before it sends a statement", async (_orm, statements) => {
      const cycle: { parent?: unknown } = {};
      cycle.parent = { with: cycle };
      const error = await Comment.find({ with: cycle as never }).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(RelationDepthError);
      expect(error).toMatchObject({ limit: 8, path: `Comment.${Array.from({ length: 9 }, () => "parent").join(".")}` });
      expect(statements).toEqual([]);
    });

    test("rejects a wrong query before it sends a statement", async (_orm, statements) => {
      const wrong: [unknown, RegExp][] = [
        [{ relations: ["posts"] }, /no option "relations"\. Use with/],
        [{ with: ["posts"] }, /"with" is an object/],
        [{ with: { postz: true } }, /Unknown relation User\.postz/],
        [{ with: { name: true } }, /Unknown relation User\.name/],
        [{ with: { posts: 1 } }, /User\.posts in "with" is true or an object/],
        [{ with: { posts: { take: 1 } } }, /User\.posts has no option "take"/],
        [{ with: { profile: { limit: 1 } } }, /User\.profile has no option "limit"/],
        [{ with: { posts: { limit: -1 } } }, /non-negative integer/],
        [{ with: { posts: { limit: "1; DROP TABLE users" } } }, /non-negative integer/],
        [{ with: { posts: { order: { rank: "asc; --" } } } }, /must be asc or desc/],
        [{ with: { posts: { order: { nope: "asc" } } } }, /Unknown property Post\.nope/],
        [{ with: { posts: { select: ["nope"] } } }, /Unknown property Post\.nope/],
        [{ with: { posts: { where: { nope: 1 } } } }, /Unknown property Post\.nope/],
        [{ with: { posts: { where: { title: undefined } } } }, /undefined in a where clause/],
      ];
      for (const [options, message] of wrong) {
        const error = await User.find(options as never).catch((cause: unknown) => cause);
        expect(error).toBeInstanceOf(ConfigurationError);
        expect((error as Error).message).toMatch(message);
      }
      expect(statements).toEqual([]);
    });
  });
}

describe("scope of nested relations", () => {
  it("reads every level from the database of the current tenant", async () => {
    const [acme, globex] = [await open(() => nodeSQLite()), await open(() => nodeSQLite())];
    try {
      for (const [orm, name] of [[acme, "acme"], [globex, "globex"]] as const) {
        await orm.run(async () => {
          await User.insert({ id: 1, name, handle: name } as never);
          await Post.insert({ id: 1, title: `${name} post`, rank: 1, authorId: 1 } as never);
          await Comment.insert({ id: 1, body: `${name} comment`, postId: 1 } as never);
        });
      }
      const read = () => User.findOne({ where: { id: 1 }, with: { posts: { limit: 1, with: { comments: true, author: true } } } });
      const [first, second] = await Promise.all([acme.run(read), globex.run(read)]);
      expect(JSON.stringify(first)).toContain("acme comment");
      expect(JSON.stringify(first)).not.toContain("globex");
      expect(JSON.stringify(second)).toContain("globex comment");
      expect(JSON.stringify(second)).not.toContain("acme");
      const nested = await acme.run(() => globex.run(read));
      expect(nested!.posts[0]!.author!.name).toBe("globex");
    } finally {
      await acme.close();
      await globex.close();
    }
  });

  it("reads every level in the current transaction", async () => {
    const orm = await open(() => nodeSQLite());
    try {
      await orm.run(async () => {
        await User.insert({ id: 1, name: "Ada", handle: "a" } as never);
        await expect(orm.transaction(async () => {
          await Post.insert({ id: 1, title: "draft", rank: 1, authorId: 1 } as never);
          await Comment.insert({ id: 1, body: "inside", postId: 1 } as never);
          const user = await User.findOne({ where: { id: 1 }, with: { posts: { with: { comments: true } } } });
          expect(user!.posts[0]!.comments[0]!.body).toBe("inside");
          throw new Error("roll back");
        })).rejects.toThrow("roll back");
        expect((await User.findOne({ where: { id: 1 }, with: { posts: true } }))!.posts).toEqual([]);
      });
    } finally {
      await orm.close();
    }
  });
});
