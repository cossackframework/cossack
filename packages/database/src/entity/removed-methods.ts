import { ConfigurationError } from "../errors.js";

const REMOVED: Readonly<Record<string, (model: string) => string>> = {
  findBy: (model) => `${model}.findBy(where) is now ${model}.find({ where }).`,
  softDelete: (model) => `${model}.softDelete(where) is now ${model}.delete(where), which sets the date of a @DeleteDateColumn(). ` +
    "Without that column, delete() removes the rows.",
};

/** Plain JavaScript gets the replacement too, not only "is not a function". */
export function refuseRemovedMethods<T extends object>(target: T, modelName: (self: T) => string): void {
  for (const [method, message] of Object.entries(REMOVED)) {
    Object.defineProperty(target, method, {
      configurable: true,
      writable: true,
      value(this: T) { throw new ConfigurationError(message(modelName(this))); },
    });
  }
}
