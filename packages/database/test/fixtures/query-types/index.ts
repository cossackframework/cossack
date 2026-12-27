import {
  BaseEntity, Column, DeleteDateColumn, Entity, In, IsNull, JoinTable, ManyToMany, ManyToOne, OneToMany, OneToOne, PrimaryColumn, PrimaryGeneratedColumn, sql,
  type FindOptions, type ORM, type Relation, type RowOf,
} from "@cossackframework/database";

type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends (<X>() => X extends B ? 1 : 2) ? true : false;
type DataKey<T> = Exclude<keyof T, keyof BaseEntity>;
declare function same<A, B>(result: Equal<A, B>): void;

@Entity()
class Country extends BaseEntity {
  @PrimaryColumn({ type: "varchar" }) declare code: string;
  @Column("varchar") declare name: string;
}

@Entity()
class User extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column("varchar") declare name: string;
  @Column("varchar") declare email: string;
  @Column({ type: "varchar", select: false }) declare passwordHash?: string;
  @Column({ type: "json", nullable: true }) declare settings: { theme: string } | null;
  @Column({ type: "json" }) declare anything: any;
  @Column({ type: "json" }) declare unknownJson: unknown;
  @OneToMany(() => Post, (post) => post.author) declare posts: Relation<Post[]>;
  @OneToOne(() => Profile, (profile) => profile.user) declare profile: Relation<Profile | null>;
  @ManyToMany(() => Tag) @JoinTable() declare tags: Tag[];

  greeting() { return `Hello ${this.name}`; }
  async friends() { return User.find(); }
  async drafts() { return Post.find({ where: { authorId: this.id }, with: { author: true } }); }
}

@Entity()
class Profile extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column("varchar") declare bio: string;
  @OneToOne(() => User, (user) => user.profile) declare user: Relation<User>;
}

@Entity()
class Post extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column("varchar") declare title: string;
  @Column({ type: "enum", enum: ["draft", "published"] }) declare status: "draft" | "published";
  @DeleteDateColumn() declare deletedAt: Date | null;
  declare authorId: number;
  @ManyToOne(() => User, (user) => user.posts) declare author: Relation<User>;
  @OneToMany(() => Comment, (comment) => comment.post) declare comments: Relation<Comment[]>;
}

@Entity()
class Comment extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column("varchar") declare body: string;
  @ManyToOne(() => Post, (post) => post.comments) declare post: Relation<Post>;
  @ManyToOne(() => User) declare writer: Relation<User> | null;
}

@Entity()
class Tag extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column("varchar") declare label: string;
}

export async function columns() {
  const [user] = await User.find();
  same<DataKey<NonNullable<typeof user>>, "id" | "name" | "email" | "passwordHash" | "settings" | "anything" | "unknownJson" | "greeting" | "friends" | "drafts">(true);
  same<NonNullable<typeof user>, RowOf<User>>(true);
  user!.greeting().toUpperCase();
  user!.settings?.theme.toUpperCase();
  const saved = await user!.save();
  same<typeof saved.name, string>(true);
  // @ts-expect-error A relation that the query did not load is not in the row.
  user!.posts;
  // @ts-expect-error save() keeps the type of the row.
  saved.posts;
  // @ts-expect-error A hidden column can be missing.
  user!.passwordHash.length;

  const country = await Country.findOne({ where: { code: "VN" } });
  same<typeof country, Country | null>(true);
}

export async function select() {
  const users = await User.find({ select: ["id", "name"], with: { posts: true } });
  const user = users[0]!;
  same<DataKey<typeof user>, "id" | "name" | "posts" | "greeting" | "friends" | "drafts">(true);
  same<typeof user.id, number>(true);
  same<typeof user.posts, RowOf<Post>[]>(true);
  same<(typeof user.posts)[number]["title"], string>(true);
  user.greeting();
  await user.reload();
  // @ts-expect-error The query did not select this column.
  user.email;
  // @ts-expect-error A related row does not have its own relations.
  user.posts[0]!.author;

  const secret = await User.findOne({ where: { id: 1 }, select: ["passwordHash"] });
  secret!.passwordHash.toUpperCase();

  // @ts-expect-error Only columns can be selected.
  await User.find({ select: ["posts"] });
  // @ts-expect-error Unknown column.
  await User.find({ select: ["nmae"] });
  // @ts-expect-error A relation is not a column.
  await User.find({ where: { posts: [] } });
  // @ts-expect-error A relation is not a column.
  await User.find({ order: { posts: "asc" } });
}

export async function nested() {
  const user = await User.findOne({
    where: { id: 1 },
    with: {
      posts: {
        select: ["id", "title"],
        where: { status: In(["draft"]), deletedAt: IsNull() },
        order: { title: "desc" },
        limit: 3,
        with: { comments: { with: { writer: { select: ["name"] } } }, author: true },
      },
      profile: true,
      tags: { where: sql.fragment`1 = 1` },
    },
  });
  const post = user!.posts[0]!;
  same<DataKey<typeof post>, "id" | "title" | "comments" | "author">(true);
  same<typeof post.author, RowOf<User>>(true);
  same<(typeof post.comments)[number]["body"], string>(true);
  same<NonNullable<(typeof post.comments)[number]["writer"]>["name"], string>(true);
  same<NonNullable<typeof user>["profile"], RowOf<Profile> | null>(true);
  same<NonNullable<typeof user>["tags"], Tag[]>(true);
  user!.profile?.bio.toUpperCase();
  user!.posts.push(...user!.posts);
  // @ts-expect-error The profile can be missing.
  user!.profile.bio;
  // @ts-expect-error The writer can be missing.
  post.comments[0]!.writer.name;
  // @ts-expect-error The query did not select this column.
  post.comments[0]!.writer?.email;
  // @ts-expect-error The query did not select this column.
  post.status;

  const filtered = await Post.findOne({ where: { id: 1 }, with: { author: { where: { name: "Ada" } } } });
  // @ts-expect-error A filter can leave out the author.
  filtered!.author.name;
  filtered!.author?.name.toUpperCase();
}

export async function mistakes() {
  // @ts-expect-error Unknown option.
  await User.find({ wehre: { id: 1 } });
  // @ts-expect-error `with` is an object.
  await User.find({ with: ["posts"] });
  // @ts-expect-error The option is `with`.
  await User.find({ relations: ["posts"] });
  // @ts-expect-error Unknown relation.
  await User.find({ with: { psots: true } });
  // @ts-expect-error A column is not a relation.
  await User.find({ with: { name: true } });
  // @ts-expect-error Unknown nested option.
  await User.find({ with: { posts: { wehre: { id: 1 } } } });
  // @ts-expect-error Unknown nested column.
  await User.find({ with: { posts: { select: ["titel"] } } });
  // @ts-expect-error Unknown value of a nested column.
  await User.find({ with: { posts: { where: { status: "gone" } } } });
  // @ts-expect-error Unknown option two levels down.
  await User.find({ with: { posts: { with: { comments: { limti: 1 } } } } });
  // @ts-expect-error One related row has no limit.
  await Post.find({ with: { author: { limit: 1 } } });
}

export async function dynamic(options: FindOptions<User>, fields: readonly ("id" | "name")[], withPosts: boolean) {
  const [any] = await User.find(options);
  same<typeof any extends { name: string } | undefined ? true : false, false>(true);
  any?.name?.toUpperCase();
  any?.posts?.[0]?.title.toUpperCase();
  const [some] = await User.find({ select: fields });
  // @ts-expect-error The list of columns is not known here.
  some!.name.length;
  const [maybe] = await User.find({ with: { ...(withPosts ? { posts: true } : {}) } });
  maybe?.posts?.length;
  // @ts-expect-error The query loads posts only sometimes.
  maybe!.posts.length;
}

export async function writing(orm: ORM) {
  const author = (await User.findOne({ where: { id: 1 } }))!;
  const post = Post.create({ title: "Engines", author });
  // @ts-expect-error A new row has only the relations that you set.
  post.author.name;
  post.author = author;
  await post.save();
  const list: RowOf<Post>[] = [post, (await Post.findOne({ where: { id: 1 } }))!];
  void list;
  const loaded = (await Post.findOne({ where: { id: 1 }, with: { author: true } }))!;
  loaded.author = author;
  // @ts-expect-error insert() takes columns only.
  await Post.insert({ title: "Engines", author });
  await orm.save(loaded);
  same<Awaited<ReturnType<typeof orm.save<typeof loaded>>>, typeof loaded>(true);
}

export async function builder() {
  const [user] = await User.query().select("id", "name").where({ name: "Ada" }).orderBy("name").getMany();
  user!.name.toUpperCase();
  // @ts-expect-error The query did not select this column.
  user!.email;
  const one = await User.query("u").addSelect("passwordHash").getOne();
  one!.passwordHash.toUpperCase();
  one!.email.toUpperCase();
  // @ts-expect-error The builder loads no relations.
  one!.posts;
  // @ts-expect-error A relation is not a column.
  User.query().select("posts");
}

export class Reports {
  names() { return User.find({ select: ["name"] }); }
  chosen(fields: ("id" | "name")[]) { return User.find({ select: fields, with: { posts: { select: ["title"], limit: 1 } } }); }
  posts() { return Post.query().select("id", "title").getMany(); }
}

export type UserCard = RowOf<User, { select: ["id"]; with: { posts: true } }>;
export const card = (user: UserCard): string => `${user.id} ${user.posts.length}`;
