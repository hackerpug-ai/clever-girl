# Cleanup roadmap — clever-girl
How this code is organized and what clean means here: [profile.md](profile.md).
Last run: 3a6b576 2026-12-03 · sprint imp-clever-girl-action-generator-1796058640

## Decisions
- 2026-12-03 · The rex-codegen sprint (`imp-abstraction-translation-layer-rust-1796225683`) rebuilds `packages/action-network-client-generator` as an external network module in its TASK-05 and TASK-06, and creates the root `AGENTS.md`. Prefer cleanups that survive that rebuild (shared helpers, test helpers, pins) over deep reshapes of files it may replace. (research note: this run's trajectory read of that sprint's plan; not confirmed by the owner)
- 2026-12-03 · The root `AGENTS.md` links `profile.md` and `roadmap.md` once it lands on `main`; this run did not create it because that sprint's branch is creating it. (research note: work in flight; not confirmed)
- 2026-12-03 · The organization-plan edits of the first sprint cleanup are written: rows for `destination-url.ts`, `client-transport.ts`, `json-schema.ts`, `shared.ts`, `rex-action-name.ts`, `test/e2e-helpers.ts` and characterization tests; two new directory prompts. (approved plan edit under `--go`; not confirmed)
- 2026-12-03 · The stack page `bun-typescript.md` is proposed to brain in hackerpug-ai/home-one#22; it was open, unmerged, when this run closed. (this run; not confirmed)

## Work list (coarse, in rank order)
| # | Work | Kind | Where | Why now |
|---|---|---|---|---|
| 1 | Finish splitting `config.ts`: the 114-line validator transform (`createConfigValidatorSchema`), then the resolved-service validator family | clean | `packages/action-network-client-generator/src/config.ts` | still 1,233 lines and several jobs; the URL rules and env ladders left on 2026-12-03, and its validation is now pinned exactly |
| 2 | One owner for the reserved request headers and the HTTP method set | clean | `src/openapi.ts`, `src/client.ts`, `src/builder.ts`, `src/contract.ts` | each is still computed in two or three places (f3e7d82 had to edit three files) |
| 3 | A home for script tests, then pin and reshape `scripts/check-workflows.sh`, `scripts/check-release.sh` and release.yml's five inline sha512 pipelines | clean | `scripts/`, `.github/workflows/release.yml`, root `package.json` | no test or CI step runs the scripts; waits for the in-flight root `package.json`, and the GitHub-mode pins need an owner ruling |
| 4 | Pin `cli.ts`'s success paths (`--check` drift, `--lua`, `--command`, `--target`) and drop its unused `command` field | clean | `src/cli.ts` | every CLI run in the tests is a refusal |
| 5 | When `config-security.test.ts` lands from the rex-codegen branch: import `makeUuidV4` and `makeRuntimeToken` from `e2e-helpers.ts`, tighten the `test/AGENTS.md` rule to name them, and split `openapi-fixture.test.ts`'s cross-interface blocks into their own file | clean | `packages/action-network-client-generator/test/` | the last helper copies; `test/` held an in-flight file on 2026-12-03 |
| 6 | Split the rest of `client.ts` (request building and reply decoding per interface) and `builder.ts` (module loading, entry rendering) | clean | `src/client.ts`, `src/builder.ts` | 357 and 377 lines; both now have whole-value pins |

## Next up
1. Item 1. `/clean-code-plan repo "only packages/action-network-client-generator/src/config.ts; split createConfigValidatorSchema's transform"`
2. Item 2. `/clean-code-plan repo "one owner for the reserved request headers and the HTTP method set in packages/action-network-client-generator/src"`
3. Item 5, once the rex-codegen TASK-01 branch has landed. `/clean-code-plan repo "packages/action-network-client-generator/test helper copies"`

## Log (newest first)
- 2026-12-03 · sprint imp-clever-girl-action-generator-1796058640 · `82b0ed2..3a6b576` · 7 done, 0 reverted, 0 blocked (4 units repaired once after the closing review) · tests 65 → 176 passing, lint, typecheck, workflow check green → green, build none · known problems +12 −0 · directory prompts: 2 created (`src/AGENTS.md`, `test/AGENTS.md`), 0 edited · review rules: 4 added · not confirmed (`--go`)
- 2026-12-03 · initialized · 1 slice (20 product files), every file opened · stack page drafted: bun-typescript · 6 work items · 1 directory prompt recorded · not confirmed (`--go`)
