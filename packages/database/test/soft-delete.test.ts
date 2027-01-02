import "reflect-metadata";
import { describe, expect, it } from "vitest";
import {
  BaseEntity,
  Column,
  DeleteDateColumn,
  Entity,
  IsNotNull,
  IsNull,
  LessThan,
  MoreThan,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  SchemaBuilder,
  createORM,
  type FindWhere,
  type RowOf,
} from "../src/index.js";
import { nodeSQLite } from "../src/runtime/node.js";
import type { ORM } from "../src/orm.js";

@Entity({ tableName: "folders" })
class Folder extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare name: string;
  @OneToMany(() => Document, (document) => document.folder) declare documents: Document[];
}

@Entity({ tableName: "documents" })
class Document extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare title: string;
  @DeleteDateColumn() declare deletedAt: Date | null;
  @ManyToOne(() => Folder, (folder) => folder.documents) declare folder: Folder | null;
}

@Entity({ tableName: "plain" })
class Plain extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare title: string;
}

async function setup(run: (orm: ORM) => Promise<void>): Promise<void> {
  const orm = createORM({ adapter: await nodeSQLite(), entities: [Folder, Document, Plain] });
  try {
    await orm.run(async () => {
      for (const entity of orm.schema().entities) await new SchemaBuilder().createTable(entity).execute(orm);
      const folder = await Folder.create({ name: "inbox" }).save();
      await Document.create({ title: "one", folder }).save();
      await Document.create({ title: "two", folder }).save();
      await Document.create({ title: "three", folder }).save();
      await run(orm);
    });
  } finally {
    await orm.close();
  }
}

const titles = (documents: readonly RowOf<Document>[]) => documents.map((document) => document.title).sort();

describe("soft delete", () => {
  it("IsNull() and IsNotNull() type-check against nullable columns without a cast", () => {
    const live: FindWhere<Document> = { deletedAt: IsNull() };
    const trashed: FindWhere<Document> = { deletedAt: IsNotNull() };
    expect(live.deletedAt).toEqual({ operator: "is-null" });
    expect(trashed.deletedAt).toEqual({ operator: "is-not-null" });
  });

  it("Model.delete() stamps the delete date and reads hide the row by default", () => setup(async () => {
    const result = await Document.delete({ title: "two" });
    expect(result.meta.rowsAffected).toBe(1);

    expect(titles(await Document.find())).toEqual(["one", "three"]);
    expect(await Document.findOne({ where: { title: "two" } })).toBeNull();
    expect(titles(await Document.find({ where: { title: "two" } }))).toEqual([]);
    expect(await Document.count()).toBe(2);
    expect(await Document.exists({ title: "two" })).toBe(false);
    expect(titles(await Document.query().getMany())).toEqual(["one", "three"]);

    const trashed = await Document.findOne({ where: { title: "two" }, withDeleted: true });
    expect(trashed?.deletedAt).toBeInstanceOf(Date);
  }));

  it("withDeleted includes soft-deleted rows in find(), count(), exists() and query()", () => setup(async () => {
    await Document.delete({ title: "two" });

    expect(titles(await Document.find({ withDeleted: true }))).toEqual(["one", "three", "two"]);
    expect(titles(await Document.find({ where: { deletedAt: IsNotNull() }, withDeleted: true }))).toEqual(["two"]);
    expect(await Document.count(undefined, { withDeleted: true })).toBe(3);
    expect(await Document.exists({ title: "two" }, { withDeleted: true })).toBe(true);
    expect(titles(await Document.query().withDeleted().getMany())).toEqual(["one", "three", "two"]);
    expect(await Document.query().withDeleted().count()).toBe(3);
  }));

  it("restore() clears the delete date; a second delete() does not touch trashed rows", () => setup(async () => {
    await Document.delete({ title: "two" });
    const stamped = (await Document.findOne({ where: { title: "two" }, withDeleted: true }))!.deletedAt;

    expect((await Document.delete({ title: "two" })).meta.rowsAffected).toBe(0);
    expect((await Document.findOne({ where: { title: "two" }, withDeleted: true }))!.deletedAt).toEqual(stamped);

    expect((await Document.restore({ title: "two" })).meta.rowsAffected).toBe(1);
    expect((await Document.restore({ title: "two" })).meta.rowsAffected).toBe(0);
    expect(titles(await Document.find())).toEqual(["one", "three", "two"]);
    expect((await Document.findOne({ where: { title: "two" } }))!.deletedAt).toBeNull();
  }));

  it("delete() with force, and deleteAll(), remove rows for real or soft-delete every row", () => setup(async () => {
    expect((await Document.delete({ title: "two" }, { force: true })).meta.rowsAffected).toBe(1);
    expect(await Document.count(undefined, { withDeleted: true })).toBe(2);

    await Document.deleteAll();
    expect(await Document.count()).toBe(0);
    expect(await Document.count(undefined, { withDeleted: true })).toBe(2);

    await Document.deleteAll({ force: true });
    expect(await Document.count(undefined, { withDeleted: true })).toBe(0);
  }));

  it("deleteAll() leaves rows already deleted with the date they were deleted on", () => setup(async () => {
    await Document.delete({ title: "one" });
    const before = (await Document.findOne({ where: { title: "one" }, withDeleted: true }))!.deletedAt!;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await Document.deleteAll()).meta.rowsAffected).toBe(2);
    const after = (await Document.findOne({ where: { title: "one" }, withDeleted: true }))!.deletedAt!;
    expect(after.getTime()).toBe(before.getTime());
    const two = (await Document.findOne({ where: { title: "two" }, withDeleted: true }))!.deletedAt!;
    expect(two.getTime()).toBeGreaterThan(before.getTime());
  }));

  it("entity.remove() soft-deletes, entity.restore() brings it back, remove({ force }) deletes", () => setup(async () => {
    const document = (await Document.findOne({ where: { title: "one" } }))!;
    await document.remove();
    expect(document.deletedAt).toBeInstanceOf(Date);
    expect(await Document.exists({ title: "one" })).toBe(false);

    await document.restore();
    expect(document.deletedAt).toBeNull();
    expect(await Document.exists({ title: "one" })).toBe(true);

    await document.remove({ force: true });
    expect(await Document.exists({ title: "one" }, { withDeleted: true })).toBe(false);
  }));

  it("relation loading skips soft-deleted children", () => setup(async () => {
    await Document.delete({ title: "two" });
    const [folder] = await Folder.find({ with: { documents: true } });
    expect(titles(folder!.documents)).toEqual(["one", "three"]);
  }));

  it("entity.restore() writes only the delete date and leaves other edits for save()", () => setup(async () => {
    const document = await Document.create({ title: "original" }).save();
    await document.remove();
    document.title = "restored and edited";
    await document.restore();
    expect((await Document.findOne({ where: { id: document.id } }))!.title).toBe("original");
    await document.save();
    expect((await Document.findOne({ where: { id: document.id } }))!.title).toBe("restored and edited");
  }));

  it("rejects an empty where for delete() and restore()", () => setup(async () => {
    await expect(Document.delete({})).rejects.toThrow(/delete\(\) with an empty where/);
    await expect(Document.restore([{}])).rejects.toThrow(/restore\(\) with an empty where/);
    expect(await Document.count()).toBe(3);
  }));

  it("restore() requires a @DeleteDateColumn; delete() stays a hard delete without one", () => setup(async () => {
    await Plain.create({ title: "p" }).save();
    await expect(Plain.restore({ title: "p" })).rejects.toThrow(/requires a @DeleteDateColumn/);
    await expect((await Plain.findOne({ where: { title: "p" } }))!.restore()).rejects.toThrow(/requires a @DeleteDateColumn/);
    await Plain.delete({ title: "p" });
    expect(await Plain.count()).toBe(0);
  }));

  it("keeps the caller's own condition on the delete date next to the guard", () => setup(async () => {
    await Document.delete({ title: "one" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const between = new Date();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await Document.delete({ title: "two" });
    await expect(Document.delete({ deletedAt: LessThan(new Date(Date.now() + 60_000)) })).rejects.toThrow(/force: true/);
    await expect(Document.delete([{ title: "three" }, { deletedAt: IsNotNull() }])).rejects.toThrow(/matches no live row/);
    expect(titles(await Document.find())).toEqual(["three"]);
    expect((await Document.restore({ deletedAt: MoreThan(between) })).meta.rowsAffected).toBe(1);
    expect(titles(await Document.find())).toEqual(["three", "two"]);
    await expect(Document.restore({ deletedAt: IsNull() })).rejects.toThrow(/matches no deleted row/);
    await Document.delete({ deletedAt: LessThan(new Date(Date.now() + 60_000)) }, { force: true });
    expect(titles(await Document.find({ withDeleted: true }))).toEqual(["three", "two"]);
  }));

  it("names the replacement of a removed method", () => setup(async (orm) => {
    const removed = [Document, orm.model(Document)] as unknown as Record<"findBy" | "softDelete", (where: object) => unknown>[];
    for (const target of removed) {
      expect(() => target.findBy({ title: "one" })).toThrow("Document.findBy(where) is now Document.find({ where }).");
      expect(() => target.softDelete({ title: "one" })).toThrow("Document.softDelete(where) is now Document.delete(where)");
    }
    expect(await Document.count()).toBe(3);
  }));

  it("reloads a soft-deleted entity", () => setup(async () => {
    const document = (await Document.findOne({ where: { title: "one" } }))!;
    await document.remove();
    await document.reload();
    expect(document.deletedAt).toBeInstanceOf(Date);
  }));
});
