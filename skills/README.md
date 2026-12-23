# Cossack Skills

Agent Skills for apps built with the [Cossack Framework](https://github.com/cossackframework/cossack). They teach coding assistants the built-in features and rules of the framework.

| Skill | Use |
|---|---|
| [`cossack-best-practices`](./cossack-best-practices/SKILL.md) | Loads automatically when the assistant works on Cossack files. |
| [`/setup-auth`](./setup-auth/SKILL.md) | Add sign-in with `cossack add auth`. |
| [`/setup-websocket`](./setup-websocket/SKILL.md) | Set up real-time features with SSE or Durable Objects. |
| [`/setup-ui`](./setup-ui/SKILL.md) | Set up the UI package: theme, components and messages. |

For other work, such as a new page or component, ask in plain language.

## Installation

```bash
npx skills add https://github.com/cossackframework/skills
```

Then restart your tool, or run `/reload-plugins` in Claude Code. The skills work with [Claude Code](https://claude.com/claude-code), [Open Code](https://github.com/opencode-ai/opencode), [ZCode](https://zcode.z.ai/) and other tools that support Agent Skills.

## Repository

The [`cossackframework/skills`](https://github.com/cossackframework/skills) repository is a copy of `skills/` in [`cossackframework/cossack`](https://github.com/cossackframework/cossack). Make changes there. The documentation is on [cossack.dev](https://cossack.dev).
