export function turnstileRecipeFiles() {
  return {
    'src/turnstile-input.ts': `import { input } from '@cossackframework/core/input';
export const contactInput = input.object({ message: input.string({ required: true, maxLength: 1000 }), token: input.string({ maxLength: 2048 }) });
`,
    'src/config/turnstile.ts': `import type { EnvFunction } from '@cossackframework/framework/config';
export const requirements = { variables: {
  TURNSTILE_SITE_KEY: { type: 'string', required: true },
  TURNSTILE_SECRET_KEY: { type: 'string', required: true, secret: true },
  TURNSTILE_HOSTNAME: { type: 'string', required: true },
} } as const;
export default ({ env }: { env: EnvFunction }) => ({ siteKey: env('TURNSTILE_SITE_KEY'), secret: env('TURNSTILE_SECRET_KEY'), hostname: env('TURNSTILE_HOSTNAME') });
`,
    'src/pages/contact/index.ts': `import { Cossack, Page, Server, State, ActionValidationError, createForm } from '@cossackframework/core';
import type { InputOf } from '@cossackframework/core/input';
import { html, component } from '@cossackframework/renderer';
import { Turnstile } from '@cossackframework/ui';
import { createTurnstileVerifier } from '@cossackframework/auth/turnstile';
import { contactInput } from '../../turnstile-input';

@Page({ transport: 'http' })
export default class ContactPage extends Cossack {
  form = createForm(this, contactInput, { id: 'contact-form', values: { message: '', token: '' }, action: this.send, onSuccess: () => { this.sent++; } });
  @State() siteKey = '';
  @State() sent = 0;

  async init() { this.siteKey = config('turnstile.siteKey'); }

  @Server({ input: contactInput })
  async send({ token }: InputOf<typeof contactInput>) {
    const verifier = createTurnstileVerifier({ secret: config('turnstile.secret'), expectedHostname: config('turnstile.hostname'), expectedAction: 'contact' });
    const result = await verifier.verify({ token });
    if (!result.success) throw new ActionValidationError({ _: 'Complete a fresh verification before sending.' });
    // Store or send the message here.
  }

  render() {
    const { form } = this;
    const message = form.field('message');
    return html\`<main><h1>Contact</h1><form ...=\${form.attributes}>
      <label ...=\${message.label}>Message</label><textarea ...=\${message.input}></textarea>
      \${message.error ? html\`<p ...=\${message.message}>\${message.error}</p>\` : ''}
      \${component(Turnstile, { id: 'contact-verification', siteKey: this.siteKey, action: 'contact',
        // Cloudflare accepts a token once.
        resetKey: \`\${this.sent}\${form.error ?? ''}\`, responseFieldName: 'token', onTokenChange: token => form.setValue('token', token) })}
      \${form.error ? html\`<p ...=\${form.message}>\${form.error}</p>\` : ''}
      <button type="submit" ?disabled=\${form.pending}>Send</button>
      \${form.submitted ? html\`<p role="status">Message sent.</p>\` : ''}
    </form></main>\`;
  }
}
`,
  };
}
export function aiRecipeFiles({ auth = false, projectName = 'my-cossack-app' } = {}) {
  return {
    'src/config/ai.ts': `import type { EnvFunction } from '@cossackframework/framework/config';
export const requirements = { variables: {
  ANTHROPIC_API_KEY: { type: 'string', required: false, secret: true },
  MCP_TOKEN: { type: 'string', required: false, secret: true },
} } as const;
export default ({ env }: { env: EnvFunction }) => ({
  apiKey: env('ANTHROPIC_API_KEY', ''),
  model: 'claude-opus-5-6',
  mcpToken: env('MCP_TOKEN', ''),
});
`,
    'src/ai/tools.ts': `import { ClientVisibleError, input } from '@cossackframework/core';
import { defineTool } from '@cossackframework/framework/mcp';

/** The assistant of this site and the agents at /api/mcp call these functions. */
export const tools = {
  current_time: defineTool({
    description: 'Returns the current date and time. Use it when an answer depends on today.',
    input: input.object({
      timeZone: input.string({ maxLength: 64 }).optional().describe('An IANA time zone, such as Asia/Tokyo. Default: UTC.'),
    }),
    readOnly: true,
    run({ input: { timeZone = 'UTC' } }) {
      try {
        return { time: new Intl.DateTimeFormat('en', { dateStyle: 'full', timeStyle: 'long', timeZone }).format(new Date()) };
      } catch {
        throw new ClientVisibleError(\`\${timeZone} is not a time zone.\`);
      }
    },
  }),
};
`,
    'src/ai/assistant.ts': `import Anthropic from '@anthropic-ai/sdk';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { ClientVisibleError } from '@cossackframework/core';
import { modelTools } from '@cossackframework/framework/mcp';
import type { Context } from 'hono';
import { tools } from './tools';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

const SYSTEM = 'You are the assistant of this site. Answer in plain text without Markdown. If you do not know something, say so.';

/** Answers the last message. It yields the text while the model writes it. */
export async function* answer(c: Context, messages: ChatMessage[]): AsyncGenerator<string> {
  const client = new Anthropic({ apiKey: config('ai.apiKey') || undefined });
  const runner = client.beta.messages.toolRunner({
    model: config('ai.model'),
    max_tokens: 16_000,
    max_iterations: 10,
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    // If the model declines a request, another Claude model answers. A message thread can skip that.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thread: false,
    system: SYSTEM,
    messages,
    tools: (await modelTools(c, tools)).map(tool => betaTool(tool)),
    stream: true,
  }, { signal: c.req.raw.signal });
  try {
    for await (const turn of runner) {
      for await (const event of turn) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
      }
      const { stop_reason } = await turn.finalMessage();
      if (stop_reason === 'refusal') throw new ClientVisibleError('The assistant cannot help with this.');
      if (stop_reason === 'max_tokens') throw new ClientVisibleError('The answer is too long. Ask for a shorter one.');
    }
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError) {
      throw new ClientVisibleError('The assistant is busy. Try again in a minute.', { cause: error });
    }
    throw error;
  }
}
`,
    'src/pages/api/mcp.ts': `import { bearerToken, defineMcp } from '@cossackframework/framework/mcp';
import { tools } from '../../ai/tools';

export const POST = defineMcp({
  name: '${projectName}',
  authorize: bearerToken(() => config('ai.mcpToken')),
  tools,
});
`,
    'src/pages/assistant/index.ts': `import { Client, ClientState, Cossack, Page, RateLimit, RpcError, Server, input, rpc$, type HeadValue, type RpcCall } from '@cossackframework/core';
import { component, html } from '@cossackframework/renderer';
import { Bubble, Button, Message, MessageScroller, Textarea } from '@cossackframework/ui';
import { answer, type ChatMessage } from '../../ai/assistant';

const conversation = input.array(input.object({
  role: input.enum(['user', 'assistant']),
  content: input.string({ minLength: 1, maxLength: 100_000 }),
}), { minItems: 1, maxItems: 41 });

@Page({ transport: 'http' })
export default class AssistantPage extends Cossack {
  @ClientState() messages: ChatMessage[] = [];
  @ClientState() draft = '';
  @ClientState() reply = '';
  @ClientState() busy = false;
  @ClientState() failure = '';
  private call?: RpcCall<unknown, string>;

  head(): HeadValue { return { title: 'Assistant' }; }

  @Server({ input: conversation${auth ? ", authorize: (_, { context }) => !!context.get('user')" : ''} })
  @RateLimit({ window: 60_000, max: 10 })
  async *ask(messages: ChatMessage[]) { yield* answer(this.c, messages); }

  @Client()
  async send() {
    const content = this.draft.trim();
    if (!content || this.busy) return;
    const before = this.messages;
    this.messages = [...before, { role: 'user', content }];
    this.draft = '';
    this.reply = '';
    this.failure = '';
    this.busy = true;
    try {
      // An odd number of messages starts and ends with one of the visitor.
      const call = this.call = rpc$(this.ask(this.messages.slice(-41)));
      for await (const text of call) this.reply += text;
    } catch (error) {
      const stopped = error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED';
      if (!stopped) this.failure = error instanceof Error ? error.message : 'The assistant did not answer.';
    }
    if (this.reply.trim()) {
      this.messages = [...this.messages, { role: 'assistant', content: this.reply.trim() }];
    } else {
      this.messages = before;
      this.draft ||= content;
    }
    this.reply = '';
    this.busy = false;
  }

  @Client() stop() { void this.call?.cancel(); }

  @Client()
  submit(event: Event) {
    event.preventDefault();
    void this.send();
  }

  @Client()
  onKey(event: KeyboardEvent) {
    // During text composition, such as in Japanese, Enter accepts a word.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    this.submit(event);
  }

  render() {
    ${auth ? `if (!this.user) return html\`<main class="mx-auto max-w-2xl p-6"><h1 class="text-2xl font-semibold">Assistant</h1><p class="mt-4"><a class="underline" href="/auth/login">Sign in</a> to use the assistant.</p></main>\`;
    ` : ''}const bubble = (role: ChatMessage['role'], content: unknown) => {
      const variant = role === 'user' ? 'sent' : 'received';
      return component(Message, { variant }, component(Bubble, { variant }, html\`<span class="whitespace-pre-wrap">\${content}</span>\`));
    };
    return html\`<main class="mx-auto flex h-dvh max-w-2xl flex-col gap-4 p-6">
      <h1 class="text-2xl font-semibold">Assistant</h1>
      <div class="min-h-0 flex-1">
        \${component(MessageScroller, { id: 'assistant-messages', label: 'Conversation', class: 'h-full', viewportProps: { 'aria-busy': this.busy } }, html\`
          \${this.messages.map(({ role, content }) => bubble(role, content))}
          \${this.busy ? bubble('assistant', this.reply || 'Thinking…') : ''}
        \`)}
      </div>
      <p role="alert" class="text-sm text-destructive">\${this.failure}</p>
      <form class="flex items-end gap-2" @submit=\${this.submit}>
        <div class="flex-1">\${component(Textarea, { name: 'message', rows: 2, 'aria-label': 'Message', '.value': this.draft,
          '@input': (event: Event) => { this.draft = (event.target as HTMLTextAreaElement).value; }, '@keydown': this.onKey })}</div>
        \${this.busy ? component(Button, { type: 'button', variant: 'outline', '@click': this.stop }, 'Stop') : component(Button, { type: 'submit' }, 'Send')}
      </form>
    </main>\`;
  }
}
`,
  };
}
function ledgerOf(options) {
  return options.ledger === 'romedb'
    ? { import: "import { jobLedger } from './ledger';\n", database: 'jobLedger(env)' }
    : { import: '', database: 'env.JOB_STATE' };
}

function romedbLedgerFile(options) {
  return `import { rqlDatabase, createRomeDB, type RqlDatabase } from '@cossackframework/romedb';
import type { CmsStorage } from '@cossackframework/cms/storage';
import { jobStateSchema } from '@cossackframework/core/jobs';
${options.notifications ? "import { notificationStateSchema } from '@cossackframework/core/notifications';\n" : ''}import { storage } from '../cms.config';

let ledger: RqlDatabase | undefined;

/**
 * The ledger of jobs${options.notifications ? ' and notifications' : ''}: tables in the CMS's RomeDB database (ROMEDB_URL), beside its own,
 * created on first use. Unconfirmed writes wait in the CMS's pending store (ROMEDB_PENDING),
 * which its maintenance recovers. No D1 binding is needed.
 */
export function jobLedger(env: Env): RqlDatabase {
  if (!ledger) {
    const store = storage as CmsStorage<unknown>;
    ledger = rqlDatabase(createRomeDB({ ...store.databaseConnection(env), pending: store.pendingWrites(env) }), { kind: 'jobs', schema: [
      jobStateSchema,
      'CREATE TABLE IF NOT EXISTS cossack_job_receipts (key TEXT PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, value TEXT NOT NULL)',${options.notifications ? `
      notificationStateSchema,
      "CREATE TABLE IF NOT EXISTS cossack_notification_preferences (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, template TEXT NOT NULL, channel TEXT NOT NULL CHECK(channel IN ('email','in-app')), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), PRIMARY KEY(tenant_id, user_id, template, channel))",` : ''}
    ] });
  }
  return ledger;
}
`;
}

export function jobsRecipeFiles(options = {}) {
  const ledger = ledgerOf(options);
  const files = {
    'src/jobs/index.ts': `${options.notifications ? "import { createNotifications } from '../notifications';\n" : ''}import { input } from '@cossackframework/core/input';
import { defineJob, createJobRuntime, createCloudflareJobAdapter } from '@cossackframework/core/jobs';
import { createD1JobStore } from '@cossackframework/framework/jobs';
${ledger.import}export function createJobs(env: Env) {
  const ledger = ${ledger.database};
  return createJobRuntime({ namespace: env.JOB_NAMESPACE, adapter: createCloudflareJobAdapter(env.JOBS), store: createD1JobStore(ledger),
    jobs: { ${options.notifications ? `deliverNotification: defineJob({ schema: input.object({ id: input.string({ required: true, maxLength: 512 }) }), maxAttempts: 5,
      async handle(payload) { await createNotifications(env).deliver(payload.id); } }),` : ''} record: defineJob({ schema: input.object({ value: input.string({ required: true, maxLength: 1000 }) }), maxAttempts: 3,
      async handle(payload, context) {
        // One receipt per logical key, even if a handler crashes before queue acknowledgement.
        await ledger.prepare('INSERT INTO cossack_job_receipts (key,tenant,actor,value) VALUES (?,?,?,?) ON CONFLICT (key) DO NOTHING')
          .bind(context.key, context.scope.tenantId ?? '', context.scope.actorId ?? '', payload.value).run();
      } }) },
  });
}
`,
  };
  if (options.ledger === 'romedb') files['src/jobs/ledger.ts'] = romedbLedgerFile(options);
  else Object.assign(files, {
    'src/jobs/migrations/0001_job_state.sql': `CREATE TABLE cossack_jobs (
 key TEXT PRIMARY KEY, job TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','retrying','completed','failed')),
 attempt INTEGER NOT NULL, updated_at INTEGER NOT NULL, lease_until INTEGER NOT NULL, token TEXT NOT NULL, code TEXT, action TEXT
);
CREATE INDEX cossack_jobs_status ON cossack_jobs(status,updated_at);
CREATE TABLE cossack_job_receipts (key TEXT PRIMARY KEY,tenant TEXT NOT NULL,actor TEXT NOT NULL,value TEXT NOT NULL);
`,
  });
  files['src/config/jobs.ts'] = `export const requirements = { variables: { JOB_NAMESPACE: { type: 'string', required: true } }, bindings: { JOBS: { kind: 'object', required: true, runtimes: ['cloudflare'] }${options.ledger === 'romedb' ? '' : ", JOB_STATE: { kind: 'd1', required: true, runtimes: ['cloudflare'] }"} } } as const;
export default () => ({ provider: 'cloudflare-queues', ledger: '${options.ledger === 'romedb' ? 'romedb' : 'd1'}' });
`;
  return files;
}

export function schedulesRecipeFiles() {
  return {
    'src/schedules.json': JSON.stringify([{ name: 'hourly-record', cron: '0 * * * *', job: 'record', payload: { value: 'scheduled-record' }, scope: { tenantId: 'system', actorId: 'scheduler' } }], null, 2) + '\n',
    'src/schedules/index.ts': `import { createScheduleRuntime, validateScheduleDefinitions } from '@cossackframework/core/schedules';
import definitions from '../schedules.json';
import { createJobs } from '../jobs';
export function createSchedules(env: Env) {
  return createScheduleRuntime({ schedules: validateScheduleDefinitions(definitions), dispatcher: createJobs(env) });
}
`,
  };
}

export function notificationsRecipeFiles(options = {}) {
  const ledger = ledgerOf(options);
  const files = {
    'src/jobs/migrations/0002_notifications.sql': "CREATE TABLE IF NOT EXISTS cossack_notifications (\n id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL,\n channel TEXT NOT NULL CHECK(channel IN ('email','in-app')), record_json TEXT NOT NULL,\n status TEXT NOT NULL CHECK(status IN ('queued','provider-accepted','failed','unknown','delivered')),\n created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,\n is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)), code TEXT, message_id TEXT,\n token TEXT, lease_until INTEGER NOT NULL DEFAULT 0, sending TEXT CHECK(sending IN ('none','provider'))\n);\nCREATE INDEX IF NOT EXISTS cossack_notifications_inbox ON cossack_notifications(tenant_id,user_id,channel,status,created_at,id);\nCREATE TABLE cossack_notification_preferences (tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,template TEXT NOT NULL,channel TEXT NOT NULL CHECK(channel IN ('email','in-app')),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),PRIMARY KEY(tenant_id,user_id,template,channel));\n",
    'src/notifications/index.ts': `import { input } from '@cossackframework/core/input';
import { createNotificationRuntime, defineNotificationTemplate, notificationHtml } from '@cossackframework/core/notifications';
import { createD1NotificationStore, createCloudflareNotificationEmailProvider } from '@cossackframework/framework/notifications';
import { createJobs } from '../jobs';
${ledger.import.replace('./ledger', '../jobs/ledger')}export function createNotifications(env: Env) {
  const ledger = ${ledger.database};
  return createNotificationRuntime({ namespace: env.JOB_NAMESPACE,
    templates: { notice: defineNotificationTemplate({ schema: input.object({ title: input.string({ required: true, maxLength: 200 }), body: input.string({ required: true, maxLength: 2000 }) }),
      render(data) { return { subject: data.title, text: data.body, html: notificationHtml\`<h1>\${data.title}</h1><p>\${data.body}</p>\` }; } }) },
    store: createD1NotificationStore(ledger),
    email: { provider: createCloudflareNotificationEmailProvider(env.EMAIL), from: env.MAIL_FROM },
    // Preferences are application-owned. This example requires explicit opt-in.
    async preferences({ recipient, template, channel }) {
      const row = await ledger.prepare('SELECT enabled FROM cossack_notification_preferences WHERE tenant_id=? AND user_id=? AND template=? AND channel=?')
        .bind(recipient.tenantId, recipient.userId, template, channel).first<{ enabled: number }>();
      return row?.enabled === 1;
    },
    async dispatch(id, recipient) { await createJobs(env).dispatch('deliverNotification', { id }, {
      scope: { tenantId: recipient.tenantId, actorId: recipient.userId }, idempotencyKey: id,
    }); },
  });
}
`,
    'src/config/notifications.ts': `export const requirements = { variables: { MAIL_FROM: { type: 'string', required: true } }, bindings: {
  EMAIL: { kind: 'object', required: true, runtimes: ['cloudflare'] },${options.ledger === 'romedb' ? '' : " JOB_STATE: { kind: 'd1', required: true, runtimes: ['cloudflare'] },"}
} } as const;
export default () => ({ channels: ['email', 'in-app'] });
`,
  };
  if (options.ledger === 'romedb') delete files['src/jobs/migrations/0002_notifications.sql'];
  return files;
}
