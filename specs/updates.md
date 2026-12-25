# Updates after 1.0.0

How a project moves from one release to the next without work, and what each release must keep. User guide: [upgrading](../docs/upgrading.md). Merging: [upgrade-merges.md](./upgrade-merges.md).

## The upgrade runs the new release's code

`cossack upgrade` resolves the tag. For a newer release it installs that release's `cossack` in a temporary folder and runs `cossack upgrade <dir> --tag <exact version>` with the same options (`packages/cossack/src/upgrade-handoff.js`). A bug in an installed CLI can then be fixed by the next release.

- Every release must accept the arguments of `handoffArguments()` and print one JSON result with `--json`. An installed 1.0.0 keeps passing them. A test checks this.
- The version decides, not a flag: the fetched CLI has the target's version, so it does not hand over again.
- For an older release named by its exact version, the installed CLI does the work, because it knows both releases.
