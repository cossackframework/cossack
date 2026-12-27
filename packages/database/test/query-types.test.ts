import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { it } from "vitest";

it("types the rows of a query from its select and with, through the published declarations", async () => {
  const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin/tsc");
  const project = fileURLToPath(new URL("./fixtures/query-types/tsconfig.json", import.meta.url));
  try {
    await promisify(execFile)(process.execPath, [tsc, "-p", project], { timeout: 60_000 });
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    throw new Error(`Query types failed:\n${stdout}\n${stderr}`);
  }
}, 65_000);
