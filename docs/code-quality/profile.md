# Code organization plan — clever-girl
Stack page: `brain/docs/clean-code/stacks/bun-typescript.md` (TypeScript on Bun), drafted 2026-12-03 by this repo's first cleanup run and proposed to brain in hackerpug-ai/home-one#22 (open at the run's close; the roadmap's decisions track it). Written 2026-12-03 by `/clean-code-plan` initialization under `--go`: **not confirmed by the owner yet**.

## Architecture in one paragraph
A Bun workspace with one package, `packages/action-network-client-generator`, whose `src/` is flat and
published as TypeScript source (no build step; `package.json` `exports` and `bin` point at `src/*.ts`).
Inside it, dependencies point one way: the types-only contract (`contract.ts`) and the small shared
modules (`shared.ts`, `rex-action-name.ts`, `destination-url.ts`, `json-schema.ts`) sit at the bottom;
the two contract readers (`trpc.ts`, `openapi.ts`), the Lua generator (`lua-generator.ts`), the config
policy (`config.ts`) and the Lua value repair (`from-lua.ts`) depend on those and `zod`; the HTTP
client runtime (`client.ts`, with its transport in `client-transport.ts`) depends on config and
from-lua; the build orchestrator (`builder.ts`) depends on all of those; the Kamino Rex module builder
(`rex-module.ts`) depends on the builder, the Lua generator and config; the two entry points
(`cli.ts` for the generator, `runtime-cli.ts` for each compiled program) sit on top. One exception
remains: `config.ts` is still one 1,233-line module holding several jobs (roadmap item 1). Outside the package, `.github/workflows/` holds CI
(`ci.yml`, also the reusable workflow `release.yml` calls) and `scripts/` holds operator shell checks
that read GitHub or the workflow YAML and change nothing.

## Where things go
| Kind of code | Path |
|---|---|
| A workspace package | `packages/<name>/` with its own `package.json`, `tsconfig.json`, `src/`, `test/` (CONTRIBUTING.md) |
| The shared contract every stage reads (types only, no runtime code) | `packages/action-network-client-generator/src/contract.ts` |
| A contract reader for one interface (tRPC, OpenAPI) | `src/<interface>.ts` (`trpc.ts`, `openapi.ts`) |
| Config types, validation, refusal codes and run-time resolution | `src/config.ts` (still several jobs; roadmap item 1) |
| Destination URL parsing, canonical rules and the loopback transport rule | `src/destination-url.ts` |
| The HTTP client runtime a compiled program calls (registry, validation, request building, reply decoding) | `src/client.ts` |
| Sending one request: fetch, timeout, redirect refusal, bounded read, lost-reply classification | `src/client-transport.ts` |
| The compiled program's Zod <-> JSON Schema round trip | `src/json-schema.ts` |
| The Rex action-name rule (segment slug, length cap, pattern) | `src/rex-action-name.ts` |
| Generated-text renderers with no I/O (Lua, entry files) | `src/lua-generator.ts`; the entry-file renderer lives in `src/builder.ts` today |
| Build orchestration with file and process I/O | `src/builder.ts` |
| Kamino Rex module assembly (manifest, Lua entry, bundle, Kamino's name and size caps, stale-file check) | `src/rex-module.ts` |
| A process entry point (thin: parse argv, call a module, print JSON) | `src/cli.ts` (generator), `src/runtime-cli.ts` (compiled program) |
| The public API | `src/index.ts` re-exports; the subpath exports in `package.json` |
| Small pure helpers shared by two or more modules (`isPlainObject`, `formatFieldPath`) | `src/shared.ts`; never a private copy, never in a reader (`src/AGENTS.md` review rules) |
| End-to-end tests (real loopback services, compiled binaries, `luac`/`rex` when present) | `packages/<name>/test/*.test.ts` |
| Characterization tests that pin today's behavior of one module | `packages/<name>/test/<subject>.characterization.test.ts` |
| Test helpers used by two or more test files | `packages/action-network-client-generator/test/e2e-helpers.ts` (not `*.test.ts`; `test/AGENTS.md` review rule) |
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
- **One policy computed in two places.** Reserved request headers are computed in `src/openapi.ts`
  (`reservedHeaderNameSet`) and `src/client.ts` (`reservedRequestHeaderNames`), and `src/builder.ts` wires
  them (roadmap item 3).
- **A private copy of a test helper.** `test/config-security.test.ts` still defines its own `makeUuidV4`
  and `makeRuntimeToken`; import them from `test/e2e-helpers.ts` instead.
- The private-helper copies, the shared helper living in the tRPC reader, and the copied e2e helpers that
  this list named at initialization were removed on 2026-12-03; the review rules in `src/AGENTS.md` and
  `test/AGENTS.md` now refuse them.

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
  The whole suite: `bun run test` from the root (CI runs `bun test` at the root). Only
  `test/trpc-generator.test.ts`'s README quickstart test binds 127.0.0.1:3210; skip it in a parallel run
  with `-t '^(?!.*README quickstart)'`.
- **Test points:** config → `validateConfig`, `validateDestinationUrl`, `resolveServiceRequestConfig`,
  `assertConfigSafeForBuild`; client → `createClientRegistry` + `callServiceOperation` against a
  `Bun.serve` loopback server; readers → `inspectTrpcRouter`, `inspectOpenApiDocument`; Lua →
  `generateLua`; build → `buildClient` with `compile: false` and a temp `outDir` (no compile needed), or a
  compiled binary; `runtime-cli.ts` → run a `compile: false` entry with `bun <entry>`; Rex module →
  `buildRexModule` with `write: false` or a temp `outDir`, `findExtraManagedModuleFiles` on a temp folder, and
  `bundleRuntimeModule` with a test runtime module path.
- **Library wrappers:** none. `zod` is used directly in seven `src/` modules; `@trpc/server` and
  `@hono/zod-openapi` are read duck-typed by the readers, never imported in `src/`.

## Directory prompts
| File | Governs | Describes |
|---|---|---|
| `assets/AGENTS.md` | `assets/` | a decision's home (owner decisions vs working defaults), the file inventory, never-again rules (never paste the mark into `social-preview.svg`; update both one-color files), the export procedure |
| `packages/action-network-client-generator/src/AGENTS.md` | the package's `src/` | homes of shared decisions (`json-schema.ts`, `shared.ts`, `rex-action-name.ts`, `destination-url.ts`, `client-transport.ts`, and `rex-module.ts` for the Kamino module contract); three review rules against second copies |
| `packages/action-network-client-generator/test/AGENTS.md` | the package's `test/` | `e2e-helpers.ts` as the home of the shared test helpers (now also `writeManyOpsRouter`); one review rule against copying them |

No root `AGENTS.md` on `main` yet: the rex-codegen sprint creates one on branch
`kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-01` (in flight on 2026-12-03).
