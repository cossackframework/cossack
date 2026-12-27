import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// A Node application reads these when a test imports it.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cossack-test-'));
process.env.DB_PATH = path.join(directory, 'database.sqlite');
process.env.APP_SECRET ??= `test-${crypto.randomUUID()}`;
process.env.APP_URL ??= 'http://localhost';
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));
