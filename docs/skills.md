---
title: "Cossack Skills for Claude Code & Open Code"
description: "Skills that teach AI coding assistants how to work with Cossack."
---

# Cossack Skills for Claude Code & Open Code

Cossack Skills are instructions for AI coding assistants. They work with [Claude Code](https://claude.com/claude-code), [Open Code](https://github.com/opencode-ai/opencode), and other tools that support Agent Skills.

| Skill | Purpose |
|-------|-------------|
| `cossack-best-practices` | Rules and built-in features of the framework. It loads automatically when the assistant works on Cossack files, such as `src/pages/**` and `src/components/**`. |
| `/setup-auth` | Add sign-in with `cossack add auth`. |
| `/setup-websocket` | Set up real-time features with SSE or Durable Objects. |
| `/setup-ui` | Set up the UI package: theme, CSS, components, and Toaster. |

For other work, such as a new page or component, ask in plain language.

## Installation

```bash
npx skills add https://github.com/cossackframework/skills
```

Then restart your tool, or run `/reload-plugins` in Claude Code.

You can also copy the [`skills/`](https://github.com/cossackframework/cossack/tree/master/skills) directory of the Cossack repository into your project. Claude Code loads it as the plugin `cossack@skills-dir`:

```bash
cp -r /path/to/cossack/skills .claude/skills/cossack
```

Use `~/.claude/skills/cossack` for all projects. To load the skills for one session, run `claude --plugin-dir /path/to/cossack/skills`.

## Troubleshooting

- If the skills do not appear, restart the tool. In Claude Code, `claude plugin list` must show `cossack@skills-dir`.
- Start Claude Code from the project root, because it only reads `.claude/skills/` there.
- A copy does not update itself. Copy the directory again to update it.
