---
title: "Assistants and MCP"
description: "Let a model or a coding agent call functions of your application."
---

# Assistants and MCP

A tool is a function of your application that a model can call. Define it once. The assistant on your site and agents that connect through the [Model Context Protocol](https://modelcontextprotocol.io) (MCP) can both use it.

```bash
pnpm exec cossack add ai
```

This adds:

| File | Content |
| --- | --- |
| `src/ai/tools.ts` | The tools |
| `src/ai/assistant.ts` | `answer(c, messages)`, which asks Claude and runs the tools |
| `src/pages/assistant/index.ts` | A chat page at `/assistant` |
| `src/pages/api/mcp.ts` | An MCP server at `/api/mcp` |
| `src/config/ai.ts` | The model and the two secrets |

Set the [API key](https://platform.claude.com/settings/keys) in `ANTHROPIC_API_KEY`. On Node.js, `ant auth login` of the [Claude CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart) also works on your computer, without a key. Each answer costs money, so the page allows ten questions per minute. If the project has the `auth` feature, only a signed-in user can ask.

## Tools

```typescript
// src/ai/tools.ts
import { ClientVisibleError, input } from '@cossackframework/core';
import { defineTool } from '@cossackframework/framework/mcp';
import { findOrder } from '../orders';

export const tools = {
  find_order: defineTool({
    description: 'Finds an order of the signed-in customer. Use it for questions about delivery.',
    input: input.object({
      number: input.string({ maxLength: 20 }).describe('The number on the invoice, such as A-1042.'),
    }),
    readOnly: true,
    authorize: ({ c }) => !!c.get('user'),
    async run({ input, c }) {
      const order = await findOrder(c.get('user').id, input.number);
      if (!order) throw new ClientVisibleError('There is no such order.');
      return { status: order.status, delivery: order.delivery };
    },
  }),
};
```

The model chooses a tool by its `description` and the descriptions of its fields. The returned value is the answer, as JSON.

| Option | Meaning |
| --- | --- |
| `input` | An [`input.object()`](./validation.md), or an object schema of a library that supports [Standard JSON Schema](https://standardschema.dev). Without it, the tool takes no input. |
| `authorize({ c })` | Who can see and call the tool. Default: everyone who can use the chat or the server. |
| `run({ input, c, signal })` | The function. `signal` stops when the caller disconnects. |
| `title` | A short name for people |
| `readOnly` | The tool changes nothing. Default: `false` |
| `destructive` | The tool can delete or overwrite data. Default: the opposite of `readOnly` |
| `idempotent` | A second call with the same input changes nothing more. Default: the value of `readOnly` |

An agent reads the last three to decide whether it asks its user first. They do not limit what `run` does.

A name can have letters, digits, `_` and `-`, up to 64 characters.

The model sees the message of a `ClientVisibleError`, of invalid input and of an authorization error. For any other error it sees "The tool failed.", and the server logs `COSSACK_TOOL_FAILED`.

A model can be tricked by text that it reads, such as a comment of a visitor. So check in `run` what this user is allowed to do, as in a server method.

## MCP server

```typescript
// src/pages/api/mcp.ts
import { bearerToken, defineMcp } from '@cossackframework/framework/mcp';
import { tools } from '../../ai/tools';

export const POST = defineMcp({
  name: 'my-shop',
  authorize: bearerToken(() => config('ai.mcpToken')),
  tools,
});
```

`authorize` is required. `bearerToken()` compares the `Authorization: Bearer <token>` header with your token, and refuses everyone while no token is set. Write your own function to find the user of a token, or `true` for a public server. `instructions` tells the agent how to use the tools together.

`cossack add ai` writes a random `MCP_TOKEN` for development. Connect Claude Code to the running app:

```bash
claude mcp add --transport http my-shop http://localhost:5173/api/mcp --header "Authorization: Bearer <token>"
```

The server answers JSON-RPC requests with `POST`. It keeps no sessions and opens no streams. A request can have 1 MiB and a batch 20 messages. A page of another site cannot use the server.

## Use the tools in your own code

`modelTools(c, tools)` returns the tools that this visitor can use. Each one has `name`, `description`, `inputSchema` and `run()`, which fits `betaTool()` of the Anthropic SDK:

```typescript
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { modelTools } from '@cossackframework/framework/mcp';

const list = (await modelTools(c, tools)).map(tool => betaTool(tool));
```

For the SDK of another provider, map the same four fields.

## The model

`src/config/ai.ts` names the model, `claude-opus-5-6`. Anthropic keeps the requests to this model for 30 days, and it is not available to an organization with zero data retention. Choose another [model](https://platform.claude.com/docs/en/about-claude/models/overview) there.

If the model declines a request for safety reasons, `src/ai/assistant.ts` lets another Claude model answer. To turn this off, remove `fallbacks` and its entry in `betas`.

The conversation is in the browser, and each question sends the last 41 messages. Save it in your database if visitors should find it again.
