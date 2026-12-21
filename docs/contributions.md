---
title: "Contribution Guide"
description: "How to report bugs, ask for help, propose features, report security problems and send pull requests to Cossack."
---

# Contribution Guide

## Bug Reports

To encourage active collaboration, Cossack strongly encourages pull requests, not just bug reports. A pull request is reviewed once it is marked "ready for review" (not a draft) and all its checks pass.

If you file a bug report, give it a title and a clear description of the problem. Include as much relevant information as possible and a code sample that shows the problem. The goal of a bug report is to make it easy for you and others to reproduce the bug and write a fix. The fastest way is a small repository made with:

```sh
npx cossack create bug-report
```

A bug report is created in the hope that others with the same problem will work with you on a fix. Do not expect that the report will see activity at once, or that others will jump to fix it. Creating a bug report starts the path to a fix.

The source code of every Cossack package is in one repository: [cossackframework/cossack](https://github.com/cossackframework/cossack). Skills for coding assistants are in [cossackframework/skills](https://github.com/cossackframework/skills), and the icons in [cossackframework/solar-icons](https://github.com/cossackframework/solar-icons).

## Support Questions

The GitHub issue tracker is for bugs only. For help with using Cossack, use [GitHub Discussions](https://github.com/cossackframework/cossack/discussions).

## Core Development Discussion

Propose new features or improvements of existing behavior in the repository's [discussion board](https://github.com/cossackframework/cossack/discussions). If you propose a feature, please be willing to write at least some of the code that it needs.

## Which Branch?

Send every pull request to the `master` branch. Cossack is in alpha: one line of releases is maintained, and a release may contain breaking changes. Each of them is listed in the [upgrade guide](/docs/upgrading).

## Supported Versions

While Cossack is in alpha, only the latest release gets bug fixes and security fixes. Update a project with `cossack upgrade`.

## Security Vulnerabilities

If you discover a security vulnerability in Cossack, do not open a public issue. Report it privately through [the repository's security advisories](https://github.com/cossackframework/cossack/security/advisories/new), or by email to [hi@cossack.dev](mailto:hi@cossack.dev). All security vulnerabilities are addressed promptly.

## Development Setup

The repository is a pnpm workspace and needs Node.js 22 or later.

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

A pull request for a new feature or a bug fix needs a test. A change of behavior that users see needs a change in `docs/`.

## Coding Style

- TypeScript, with the settings of each package's `tsconfig.json`.
- Code for `core`, `renderer` and shared components uses Web Standard APIs, not Node.js APIs, so that it runs on Cloudflare Workers.
- A library package never depends on an application package.

## Code of Conduct

The Cossack code of conduct is derived from the Ruby code of conduct. Report a violation to [hi@cossack.dev](mailto:hi@cossack.dev).

- Participants will be tolerant of opposing views.
- Participants must ensure that their language and actions are free of personal attacks and disparaging personal remarks.
- When interpreting the words and actions of others, participants should always assume good intentions.
- Behavior that can be reasonably considered harassment will not be tolerated.
