---
title: "Contribution Guide"
description: "How to report bugs, ask for help, propose features, report security problems and send pull requests to Cossack."
---

# Contribution Guide

## Bug Reports

Describe the problem clearly and include code that reproduces it. The best report is a small repository made with:

```sh
npx cossack create bug-report
```

A pull request with a fix is even better. We review it when it is marked "ready for review" and all its checks pass.

All packages are in [cossackframework/cossack](https://github.com/cossackframework/cossack). Skills for coding assistants are in [cossackframework/skills](https://github.com/cossackframework/skills), and the icons are in [cossackframework/solar-icons](https://github.com/cossackframework/solar-icons).

## Support Questions

The issue tracker is for bugs only. For help, use [GitHub Discussions](https://github.com/cossackframework/cossack/discussions).

## Core Development Discussion

Propose features in [GitHub Discussions](https://github.com/cossackframework/cossack/discussions). Please be ready to write some of the code.

## Which Branch?

Send every pull request to `master`. Cossack is in beta, so a release can still contain a few breaking changes. The [upgrade guide](/docs/upgrading) lists them.

## Supported Versions

Only the latest release gets bug fixes and security fixes. Update a project with `cossack upgrade`.

## Security Vulnerabilities

Do not open a public issue for a security problem. Report it through [the repository's security advisories](https://github.com/cossackframework/cossack/security/advisories/new) or by email to [hi@cossack.dev](mailto:hi@cossack.dev).

## Development Setup

You need Node.js 22.19 or later and pnpm.

```sh
pnpm install
pnpm build
pnpm dev
```

Before you send a pull request, run:

```sh
pnpm typecheck
pnpm test:unit
```

Add a test for a new feature or a bug fix. If users see the change, update `docs/`.

## Coding Style

- Code for `core`, `renderer` and shared components uses Web Standard APIs, not Node.js APIs, so that it runs on Cloudflare Workers.
- A library package never depends on an application package.

## Code of Conduct

The Cossack code of conduct is derived from the Ruby code of conduct. Report a violation to [hi@cossack.dev](mailto:hi@cossack.dev).

- Participants will be tolerant of opposing views.
- Participants must ensure that their language and actions are free of personal attacks and disparaging personal remarks.
- When interpreting the words and actions of others, participants should always assume good intentions.
- Behavior that can be reasonably considered harassment will not be tolerated.
