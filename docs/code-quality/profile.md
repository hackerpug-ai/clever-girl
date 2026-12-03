# Code organization plan — clever-girl
Stack page: `brain/docs/clean-code/stacks/bun-typescript.md` (TypeScript on Bun), drafted 2026-12-03 by this repo's first cleanup run and proposed to brain; the roadmap's decisions say where it landed. Written 2026-12-03 by `/clean-code-plan` initialization under `--go`: **not confirmed by the owner yet**.

## Architecture in one paragraph
A Bun workspace with one package, `packages/action-network-client-generator`, whose `src/` is flat and
published as TypeScript source (no build step; `package.json` `exports` and `bin` point at `src/*.ts`).
Inside it, dependencies point one way: the types-only contract (`contract.ts`) depends on nothing; the
two contract readers (`trpc.ts`, `openapi.ts`), the Lua generator (`lua-generator.ts`), the config
policy (`config.ts`) and the Lua value repair (`from-lua.ts`) depend on the contract and `zod`; the HTTP
client runtime (`client.ts`) depends on config and from-lua; the build orchestrator (`builder.ts`)
depends on all of those; the two entry points (`cli.ts` for the generator, `runtime-cli.ts` for each
compiled program) sit on top. Two exceptions run against that direction today: the reader `trpc.ts`
owns the shared action-name helper that `openapi.ts` and `lua-generator.ts` import, and `config.ts`
is one 1,340-line module holding eight jobs. Outside the package, `.github/workflows/` holds CI
(`ci.yml`, also the reusable workflow `release.yml` calls) and `scripts/` holds operator shell checks
that read GitHub or the workflow YAML and change nothing.

## Where things go
| Kind of code | Path |
|---|---|
| A workspace package | `packages/<name>/` with its own `package.json`, `tsconfig.json`, `src/`, `test/` (CONTRIBUTING.md) |
| The shared contract every stage reads (types only, no runtime code) | `packages/action-network-client-generator/src/contract.ts` |
| A contract reader for one interface (tRPC, OpenAPI) | `src/<interface>.ts` (`trpc.ts`, `openapi.ts`) |
| Config types, validation, refusal codes and run-time resolution | `src/config.ts` (to be split by job; roadmap item 1) |
| The HTTP client runtime a compiled program calls | `src/client.ts` |
| Generated-text renderers with no I/O (Lua, entry files) | `src/lua-generator.ts`; the entry-file renderer lives in `src/builder.ts` today |
| Build orchestration with file and process I/O | `src/builder.ts` |
| A process entry point (thin: parse argv, call a module, print JSON) | `src/cli.ts` (generator), `src/runtime-cli.ts` (compiled program) |
| The public API | `src/index.ts` re-exports; the subpath exports in `package.json` |
| Small helpers shared by two or more modules (`isPlainObject`, issue-path formatting, chunk joining, Zod↔JSON Schema) | none yet: today each module keeps a private copy (roadmap item 2). New shared helpers go in one module under `src/`, never in a reader |
| End-to-end tests (real loopback services, compiled binaries, `luac`/`rex` when present) | `packages/<name>/test/*.test.ts` |
| Test helpers used by two or more test files | none yet: copied between test files today (roadmap item 5) |
| Reference docs for a package | `packages/<name>/docs/` (shipped through `files`) |
| CI workflows | `.github/workflows/` |
| Operator shell checks and helpers a workflow calls | `scripts/*.sh` |
| Brand assets | `assets/` (governed by `assets/AGENTS.md`) |

## Good examples
Proposed under `--go`, not confirmed:
- `packages/action-network-client-generator/src/from-lua.ts` — a small pure module with one job.
- `packages/action-network-client-generator/src/contract.ts` — the types-only home of shared knowledge.
- `packages/action-network-client-generator/src/trpc.ts` — a reader: duck-typed input, no I/O, throws on bad input (its action-name helper is the exception; see below).
- `scripts/find-release.sh` — a short shell helper that never reads a failed request as an empty answer.

## Patterns not to copy
- **A private copy of a shared helper.** `isPlainObject` is defined in `src/config.ts`, `src/client.ts`,
  `src/openapi.ts` and `src/from-lua.ts`; `src/client.ts` `formatIssuePath` repeats `src/config.ts`
  `formatFieldPath`. Import the one home instead.
- **A shared helper living in one of its callers.** `actionNameSegment` lives in the reader `src/trpc.ts`
  and is imported by `src/openapi.ts` and `src/lua-generator.ts`.
- **One policy computed in two places.** Reserved request headers are computed in `src/openapi.ts` and
  `src/client.ts`; the Rex action-name pattern is `src/trpc.ts` `ACTION_SEGMENT_PATTERN` and an inline
  regex in `src/lua-generator.ts`.
- **Test helpers copied between test files.** `runCmd`, `spawnManaged`, `makeTempDir` and `luaToolSkip`
  are copied between `test/openapi-fixture.test.ts` and `test/trpc-generator.test.ts`; `makeUuidV4` is
  in all four test files.

## Project rules
- **P-1** A refusal carries a short code and a field path, never the offending value or a credential.
  *Why:* config and replies carry tokens; `test/config-security.test.ts` asserts no secret reaches a result.
- **P-2** A relative import names the `.ts` file (`./config.ts`). *Why:* the package ships its source and
  resolves with `allowImportingTsExtensions`; every file does it today.
- **P-3** No relative import leaves its package. *Why:* each package publishes alone (CONTRIBUTING.md).
- **P-4** A failed call is an error, never a made-up success. *Why:* CONTRIBUTING.md; a caller could
  repeat a change the service already applied.
- **P-5** Credentials are named by environment variable and never baked into generated Lua or entry
  files. *Why:* CONTRIBUTING.md; generated files are committed and shipped.
- **P-6** Workflow job and step names, the Bun version and the release tag pattern are one string
  contract across `.github/workflows/*.yml`, `scripts/check-workflows.sh` and `scripts/check-release.sh`:
  change them together. *Why:* the scripts look the runs up by those strings.

## Tool command
none (no duplication or complexity tool is installed in this repo).

## Testing
- **Policy:** real services only, no mocks (CONTRIBUTING.md: "Tests make their tokens at run time and
  talk to real loopback services"). The only skip is `luaToolSkip` (CI without `luac5.1`/`rex`).
- **One area's tests:** `cd packages/action-network-client-generator && bun test test/<file>.test.ts`.
  The whole suite: `bun run test` from the root (CI runs `bun test` at the root).
- **Test points:** config → `validateConfig`, `resolveServiceRequestConfig`, `assertConfigSafeForBuild`;
  client → `createClientRegistry` + `callServiceOperation` against a `Bun.serve` loopback server;
  readers → `inspectTrpcRouter`, `inspectOpenApiApp`; build → `buildClient` with a temp `outDir`, then
  spawn the compiled binary; `runtime-cli.ts` is reached only through a compiled binary.
- **Library wrappers:** none. `zod` is used directly in seven `src/` modules; `@trpc/server` and
  `@hono/zod-openapi` are read duck-typed by the readers, never imported in `src/`.

## Directory prompts
| File | Governs | Describes |
|---|---|---|
| `assets/AGENTS.md` | `assets/` | a decision's home (owner decisions vs working defaults), the file inventory, never-again rules (never paste the mark into `social-preview.svg`; update both one-color files), the export procedure |

No root `AGENTS.md` on `main` yet: the rex-codegen sprint creates one on branch
`kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-01` (in flight on 2026-12-03).
