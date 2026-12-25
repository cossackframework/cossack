import { cloudflareCommand, readD1ToolingBindings, remoteDatabaseId, type CloudflareCommand } from '@cossackframework/database/tooling';
import prompts from 'prompts';
import { OperationQueue } from './queue.js';
import type { StudioConnection, StudioQueryResult, StudioStatement } from './schema-types.js';

export interface D1Binding {
  binding: string;
  accountId?: string;
  databaseName?: string;
  databaseId?: string;
}

export type BindingPrompt = (bindings: readonly D1Binding[]) => Promise<string | undefined>;

export interface RemoteD1Options {
  projectRoot: string;
  binding?: string;
  mode?: string;
  command?: CloudflareCommand;
  prompt?: BindingPrompt;
}

export async function selectD1Binding(
  bindings: readonly D1Binding[],
  requested?: string,
  prompt: BindingPrompt = defaultBindingPrompt,
): Promise<D1Binding> {
  if (requested) {
    const match = bindings.find((binding) => binding.binding === requested);
    if (!match) {
      throw new Error(
        `D1 binding "${requested}" was not found. Available bindings: ` +
        (bindings.map((binding) => binding.binding).join(', ') || '(none)'),
      );
    }
    return match;
  }
  if (bindings.length === 0) throw new Error('No D1 database bindings are configured for this project.');
  if (bindings.length === 1) return bindings[0];
  if (!process.stdin.isTTY && prompt === defaultBindingPrompt) {
    throw new Error('Several D1 bindings are configured. Pass --database <binding>.');
  }
  const selected = await prompt(bindings);
  const binding = bindings.find((candidate) => candidate.binding === selected);
  if (!binding) throw new Error('No D1 binding was selected.');
  return binding;
}

async function defaultBindingPrompt(bindings: readonly D1Binding[]): Promise<string | undefined> {
  const result = await prompts({
    type: 'select',
    name: 'binding',
    message: 'D1 database binding',
    choices: bindings.map((binding) => ({
      title: binding.databaseName
        ? `${binding.binding} (${binding.databaseName})`
        : binding.binding,
      value: binding.binding,
    })),
  });
  return result.binding;
}

interface D1Response {
  success: boolean;
  error?: string;
  results?: Record<string, unknown>[];
  meta?: { changes?: number; last_row_id?: number };
}

export class RemoteD1Connection implements StudioConnection {
  readonly info;
  private readonly queue = new OperationQueue();

  constructor(
    private readonly command: CloudflareCommand,
    private readonly databaseId: string,
    readonly binding: D1Binding,
    mode?: string,
  ) {
    this.info = {
      provider: 'd1-remote' as const,
      label: binding.databaseName ?? binding.binding,
      remote: true,
      binding: binding.binding,
      mode,
    };
  }

  async execute(sql: string, parameters: readonly unknown[] = []): Promise<StudioQueryResult> {
    const [result] = await this.batch([{ sql, parameters }]);
    return result!;
  }

  async batch(statements: readonly StudioStatement[]): Promise<StudioQueryResult[]> {
    if (!statements.length) return [];
    return this.queue.run(async () => {
      const started = performance.now();
      const body = { batch: statements.map(({ sql, parameters = [] }) => ({ sql, params: parameters })) };
      const responses = await this.command(['d1', 'query', this.databaseId, '--body', JSON.stringify(body)]) as D1Response[];
      const failed = responses.find((response) => !response.success);
      if (failed) throw new Error(failed.error ?? 'The remote D1 query failed.');
      if (responses.length !== statements.length) {
        throw new Error(`Cloudflare returned ${responses.length} result(s) for ${statements.length} statement(s).`);
      }
      const durationMs = (performance.now() - started) / statements.length;
      return responses.map(({ results = [], meta }) => ({ rows: results, affectedRows: Number(meta?.changes ?? 0),
        insertId: meta?.last_row_id == null ? undefined : String(meta.last_row_id), durationMs }));
    });
  }

  close(): Promise<void> {
    return this.queue.close(async () => {});
  }
}

export async function createRemoteD1Connection({ projectRoot, mode, prompt, ...options }: RemoteD1Options): Promise<RemoteD1Connection> {
  const bindings = await readD1ToolingBindings({ cwd: projectRoot, target: 'remote', ...(mode ? { mode } : {}) });
  const binding = await selectD1Binding(bindings, options.binding, prompt);
  const command = options.command ?? await cloudflareCommand(projectRoot, binding.accountId);
  return new RemoteD1Connection(command, await remoteDatabaseId(binding, command), binding, mode);
}
