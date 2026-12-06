# End-to-end test helpers

This directory holds the package's tests (`*.test.ts`) and one shared helper module,
`e2e-helpers.ts` (intentionally not `*.test.ts`, so `bun test` does not run it as a test file).
For repo-wide code layout and project rules, see
[docs/code-quality/profile.md](../../../docs/code-quality/profile.md).

## Shared helpers (`e2e-helpers.ts`)

`e2e-helpers.ts` is the single home for the shared end-to-end test helpers:

- Types and process/temp tracking: `ManagedProc` (with module-owned `activeProcs` and `tempDirs`)
- Subprocess and Rex helpers: `runCmd`, `spawnManaged`, `startIsolatedRex`, `luaToolSkip`
- Fixture and teardown helpers: `makeTempDir`, `writeManyOpsRouter`, `sha256Hex`, `makeUuidV4`,
  `makeRuntimeToken`, `stopManagedProcs`, `removeTempDirs`

Import these from `./e2e-helpers.ts` and call `stopManagedProcs()` and `removeTempDirs()` from
`afterEach` in the teardown order your file needs around any file-local servers.

## Review rules

- **One home for e2e test helpers.** Refuse a `*.test.ts` file that defines a local copy of
  `ManagedProc`, `runCmd`, `spawnManaged`, `startIsolatedRex`, `makeTempDir`, `luaToolSkip`,
  `sha256Hex`, or a local `activeProcs` or `tempDirs` teardown loop instead of importing from
  `./e2e-helpers.ts`. Why: copying the ~112-line helper block and teardown loops across test files
  splits fixes to process teardown, isolated Rex startup, and Lua tool skipping so copies drift.
  Check: compare the diff against `./e2e-helpers.ts` and run
  `grep -En '^(async )?function (runCmd|spawnManaged|startIsolatedRex|makeTempDir|luaToolSkip|sha256Hex)\b|^type ManagedProc\b|^const (activeProcs|tempDirs)\b' packages/action-network-client-generator/test/*.test.ts`
  (expect no matches).
