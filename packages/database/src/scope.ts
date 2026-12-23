import type { ORM } from "./orm.js";

// Vite can load two copies of this module, so the registry is global.
const ORM_REGISTRY = Symbol.for("@cossackframework/database/orm-registry");
const registryHost = globalThis as typeof globalThis & Record<symbol, unknown>;

function ormRegistry(): Set<ORM> {
  const existing = registryHost[ORM_REGISTRY];
  if (existing instanceof Set) return existing as Set<ORM>;
  const created = new Set<ORM>();
  registryHost[ORM_REGISTRY] = created;
  return created;
}

const registered = ormRegistry();

const SCOPE_SEQUENCE = Symbol.for("@cossackframework/database/scope-sequence");

export function nextScopeSequence(): number {
  const next = (typeof registryHost[SCOPE_SEQUENCE] === "number" ? registryHost[SCOPE_SEQUENCE] as number : 0) + 1;
  registryHost[SCOPE_SEQUENCE] = next;
  return next;
}

export function registerORM(orm: ORM): void {
  registered.add(orm);
}

export function unregisterORM(orm: ORM): void {
  registered.delete(orm);
}

export function currentORM(): ORM | undefined {
  let current: ORM | undefined;
  let innermost = 0;
  for (const orm of registered) {
    const sequence = typeof orm.currentScopeSequence === "function"
      ? orm.currentScopeSequence()
      : (orm.isCurrentScope() ? Number.MIN_VALUE : 0);
    if (sequence > innermost) { innermost = sequence; current = orm; }
  }
  return current?.currentScopedORM();
}
