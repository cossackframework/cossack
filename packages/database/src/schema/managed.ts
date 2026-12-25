import type { EntityMetadata } from "../metadata/types.js";
import type { EntitySchema, OrmSchema } from "./types.js";

function managedPart(entity: EntitySchema, managed: NonNullable<EntityMetadata["managed"]>, recorded?: EntitySchema): EntitySchema {
  const columns = new Set(managed.columns);
  const indexes = new Set(managed.indexes);
  const relations = new Set(managed.relations);
  return {
    ...entity,
    columns: [...entity.columns.filter(item => columns.has(item.columnName)), ...(recorded?.columns.filter(item => !columns.has(item.columnName)) ?? [])],
    indexes: [...entity.indexes.filter(item => indexes.has(item.name)), ...(recorded?.indexes.filter(item => !indexes.has(item.name)) ?? [])],
    relations: [...entity.relations.filter(item => relations.has(item.propertyName)), ...(recorded?.relations.filter(item => !relations.has(item.propertyName)) ?? [])],
  };
}

/** `previous` with the managed tables as the installed packages declare them, so a diff has only the project's changes. */
export function withManagedTables(previous: OrmSchema, desired: OrmSchema, metadata: readonly EntityMetadata[]): OrmSchema {
  const managed = new Map(metadata.flatMap(item => item.managed ? [[item.tableName, item.managed] as const] : []));
  const recorded = new Map(previous.entities.map(entity => [entity.tableName, entity]));
  return {
    ...previous,
    entities: [
      ...previous.entities.filter(entity => !managed.has(entity.tableName)),
      ...desired.entities.flatMap(entity => {
        const part = managed.get(entity.tableName);
        return part ? [managedPart(entity, part, recorded.get(entity.tableName))] : [];
      }),
    ],
  };
}
