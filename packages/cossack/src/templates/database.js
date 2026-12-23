import { loadStub } from './load-stub.js';

export function userModelTemplate({ className }) {
  return loadStub('user-model.ts.stub', { className });
}

export function migrationTemplate({ name }) {
  return loadStub('migration.ts.stub', { name });
}

export function seederTemplate({ name }) {
  return loadStub('seeder.ts.stub', { name });
}
