# Cleanup roadmap — clever-girl
How this code is organized and what clean means here: [profile.md](profile.md).
Last run: none yet

## Decisions
- 2026-12-03 · The rex-codegen sprint (`imp-abstraction-translation-layer-rust-1796225683`) rebuilds `packages/action-network-client-generator` as an external network module in its TASK-05 and TASK-06, and creates the root `AGENTS.md`. Prefer cleanups that survive that rebuild (shared helpers, test helpers, pins) over deep reshapes of files it may replace. (research note: this run's trajectory read of that sprint's plan; not confirmed by the owner)
- 2026-12-03 · The root `AGENTS.md` links `profile.md` and `roadmap.md` once it lands on `main`; this run did not create it because that sprint's branch is creating it. (research note: work in flight; not confirmed)

## Work list (coarse, in rank order)
| # | Work | Kind | Where | Why now |
|---|---|---|---|---|
| 1 | Split `config.ts` by job (types and defaults, refusal catalog, raw validation, URL canonicalization, resolved-service validation, run-time resolution) | clean | `packages/action-network-client-generator/src/config.ts` | 1,340 lines, eight jobs; changed in 8 of the package's commits; a split comes before any move |
| 2 | One home for the small shared helpers (`isPlainObject` ×4, issue-path formatting ×2, chunk joining ×2, Zod↔JSON Schema ×4, `actionNameSegment` out of the tRPC reader) | clean | `packages/action-network-client-generator/src/` | each copy drifts on its own; survives the rex-codegen rebuild |
| 3 | One owner per policy: reserved request headers, the Rex action-name pattern, the HTTP method set | clean | `src/openapi.ts`, `src/client.ts`, `src/trpc.ts`, `src/lua-generator.ts`, `src/contract.ts` | each is computed in two or three places today |
| 4 | Split `client.ts` (request building, header policy, fetch and lost-reply classification, reply decoding, hooks) and `builder.ts` (planning, module loading, entry rendering, compiling, writing) | clean | `src/client.ts`, `src/builder.ts` | 519 and 360 lines, eight and seven jobs; hot in the FIX-01 commits |
| 5 | One test helper module for the end-to-end tests (`runCmd`, `spawnManaged`, `startIsolatedRex`, `makeTempDir`, `luaToolSkip`, `makeUuidV4`) | clean | `packages/action-network-client-generator/test/` | copied between test files; the most-changed file is a test (10 commits) |
| 6 | Get `scripts/check-workflows.sh` and `scripts/check-release.sh` under test; move release.yml's five inline sha512 pipelines into `scripts/` | clean | `scripts/`, `.github/workflows/release.yml` | no test or CI step runs the scripts |

## Next up
1. Item 1. `/clean-code-plan repo "only packages/action-network-client-generator/src/config.ts; split it by job"`
2. Item 2. `/clean-code-plan repo "one home for the shared helpers in packages/action-network-client-generator/src"`

## Log (newest first)
- 2026-12-03 · initialized · 1 slice (20 product files), every file opened · stack page drafted: bun-typescript · 6 work items · 1 directory prompt recorded · not confirmed (`--go`)
