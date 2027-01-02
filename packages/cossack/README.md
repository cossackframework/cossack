# Cossack CLI

The CLI of the [Cossack Framework](https://cossack.dev). It creates projects,
generates code, adds features, and builds and deploys. It requires Node.js 22 or later.

```bash
npx cossack create my-app
cd my-app
pnpm install
pnpm dev
```

A new project has the CLI as a dependency: run it with `pnpm exec cossack`. To
install it globally, run `pnpm add -g cossack`.

## Commands

Run `cossack <command> --help` for the options of a command. The
[CLI reference](../../docs/cossack-cli.md) describes each command.

| Command | Description |
| --- | --- |
| `create <name>` | Scaffold a new Cossack project. |
| `dev` | Start the Vite dev server. |
| `build` | Production build, including pages marked `ssg: true`. |
| `start` | Start the production server. |
| `deploy` | Build and deploy to Cloudflare (`--mode`, `--dry-run`, `--json`). |
| `preview <create\|cleanup>` | Create and clean up isolated Cloudflare previews. |
| `resources plan` | List the Cloudflare bindings and what each one needs. |
| `inspect <scope>` | Show static facts: `routes`, `cloudflare`, `providers`, `workflows`, `schedules`. |
| `check [scope]` | Check types, templates, browser code, routes and configuration in one list, or only one scope. Exits nonzero on errors. |
| `call <path> [method] [arguments]` | Open a page of the running development server, or call a server method of it. |
| `logs` | Read the output of the development server, or only `--errors`. |
| `explain <code>` | Say what an error code means and how to fix it. |
| `specs` | Print the app model as JSON (`--output`, `--schema`). |
| `generate <type> <name>` (`g`) | Generate a page/component/layout/middleware/service/model/migration/seeder. |
| `delete <type> <name>` (`d`) | Delete a generated file/folder. |
| `add <feature>` | Add a feature and the features it requires. |
| `remove <feature>` | Remove a feature and anything that depends on it. |
| `plugins <list\|check\|upgrade\|remove>` | Manage the plugins in `src/plugins/<name>/`. Add one with `add plugin <directory\|tarball\|npm package>`. |
| `adapter <node\|cloudflare>` | Switch the active runtime adapter. |
| `lang <sub>` | Manage localization catalogs (`publish`, `add <locale>`, `extract`, `check`, `types`). |
| `migration <sub>` (`migrate`) | Manage model-first ORM migrations (`generate`, `snapshot`, `squash`, `up`, `down`, `status`, `rehash`, `check`, `baseline`, `plan`). |
| `schema <sub>` | ORM schema commands (`inspect`, `pull`, `diff`, `check`). |
| `seeder <sub>` (`seed`) | Run registered seeders (`list`, `run`). |
| `studio` | Inspect the configured database in a local browser. |
| `routes` | List all routes in the project. |
| `typecheck` | Write the generated types, then run `tsc --noEmit`. |
| `config` | List the type origins of the configuration. `--generate` writes the types. |
| `ssg` | Pre-render pages marked `ssg:true` to static HTML. |
| `image optimize` | Generate image variants from `<Image>` usages (requires ImageMagick). |
| `docs [page \| search <words>]` | Read and search the documentation of the installed version, offline. |
| `traces` | Read recorded development snapshots and timelines. |
| `test-results` | Read recorded test results. |
| `cms <command>` | Manage a running CMS site through its API. `--site <id>` selects one site of a network. |
| `upgrade [dir]` | Update the Cossack dependencies, and merge changes into ejected copies and plugins. |
| `eject <package> <path>` | Copy a file that a mounted package serves into the project, where it overrides the package's file. |
| `info` | Print system/environment info for bug reports. |
| `version` (`v`) | Print the CLI version. |

### Global options

| Option | Description |
| --- | --- |
| `--force` | Overwrite existing files / skip confirmation. |
| `--dry-run` | Show the planned changes without writing files. |
| `--help`, `-h` | Show help. |
| `--version` | Print the CLI version. |

## Examples

```bash
# Create a project without questions
cossack create my-app --preset=minimal --yes

# Generate code
cossack generate page dashboard --head --title "Dashboard"
cossack generate page hello --no-index          # -> src/pages/hello.ts (flat, no folder)
cossack generate component UserCard
cossack generate migration create_posts

# Add features
cossack add database --database d1
cossack add auth --auth-methods credentials,oauth --oauth github
cossack add dashboard --features users,sessions

# Switch the runtime. Database data is not migrated.
cossack adapter cloudflare --database=turso

# Database
cossack migration up
cossack seeder run
```

## Presets and features

The presets are `minimal`, `database`, `auth` and `full-stack`. The default is
`full-stack`, or `minimal` with `--features cms`.

The features are `ui`, `database`, `studio`, `auth`, `dashboard`, `markdown`,
`examples`, `resource`, `mutation`, `scoped-service`, `protected-route`, `jobs`,
`turnstile`, `ai`, `schedules`, `notifications`, `workflows` and `cms`. `cms` and
`examples` cannot be combined.
