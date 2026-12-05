# TASK-07: End-to-end proof: network chain through Rex, live Agent Content and Identity in a temporary home-one copy, timing receipt

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer (AC-2..AC-4)
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: verification
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-04 (the chain exercises 04's mise, just and Python module), TASK-06 (the chain runs 06's network module CLIs through Rex)
> Files: packages/rex-codegen/test/network-chain.e2e.test.ts, packages/rex-codegen/test/home-one.e2e.test.ts, packages/rex-codegen/test/fixtures/e2e.rex-codegen.toml, packages/rex-codegen/test/fixtures/home-one/identity.rex-codegen.toml, packages/rex-codegen/test/fixtures/conformance/agent-content.calls.json, packages/rex-codegen/test/fixtures/conformance/identity.calls.json, packages/rex-codegen/test/helpers.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T7)

## Context

This task is the end-to-end proof and the receipt: the whole network chain (mise, just, fixture-cli, Python module, network module unbundled and bundled) through one isolated Rex server, the conformance command per target and packaging, live Agent Content and Identity in a temporary home-one copy, and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run with TIMING lines. home-one itself is never modified; the six Identity files are written only into the copy.

Since ask-39 (owner amendment q-01-11), every live Identity step runs in a copy checked out at exactly Home One commit e22e27ae066c02d6e7a5270aede898deccf260c6, never the moving HEAD of ../home-one. That commit carries the sprint's fixes to Home One's enrollment test and the enrollment command's new helper launch, which AC-4 follows: the enroll helper starts through tools/enroll-worker/dev.mjs and is proven with a keyed challenge, and nothing is written to tools/enroll-worker/.dev.vars. This task itself still makes no Home One commit.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle Lua that passes `rex config check --json` with 0 errors and 0 warnings. Every service answers through `rex do`. An HTTP 404 on a state-changing call and a re-coded tRPC UNAUTHORIZED return rpc_error with rpc_code 404/401, not unknown_outcome or config_refused. A CLI timeout (-32098) and a Rex outer timeout on a state-changing call return unknown_outcome retryable=false. A file_env + write_file_from_field/remove_file mint -> use -> revoke -> refused (-32092 -> config_refused) flow runs inside ONE Rex server.
- [ ] AC-2: Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI. Every method is called at least once. Successes validate against the advertised result schema. Each error code is in the method's errors[] or the pinned table; a 400-599 status missing from errors[] is allowed at runtime but listed as `undeclared` in the report. Discover deep-equals the committed document. The JSON report is written to a printed temp path before any assertion runs, and one line per method is printed: `CONFORMANCE target=<t> packaging=<p> method=<m> calls=<n> ok=<n> codes=<list>`, with calls >= 1 for every method.
- [ ] AC-3: Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under wrangler dev with local R2 and a runtime-minted AGENT_CONTENT_MCP_TOKEN. The network module in trpc mode reads apps/agent-content/worker/src/trpc-router.ts. list_agents, get_agent, list_kbs and get_kb make real HTTP calls through Rex and their results validate against their schemas. A call with the token unset is refused in Lua before exec. A call with a wrong token returns rpc_error 401 with no trpcCode (the Worker answers before tRPC runs). get_agent for an unknown name returns rpc_error 404 with data.trpcCode NOT_FOUND.
- [ ] AC-4: Identity live (Bun AC4 kept, codes re-pinned): every live Identity step runs in a `git clone --shared` of ../home-one (HOME_ONE_DIR overrides) checked out detached at exactly e22e27ae066c02d6e7a5270aede898deccf260c6, never the source's moving HEAD; the test fails closed, naming that commit, when the source lacks it or the copy's HEAD is not it, and refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from e22e27ae066c. It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6. generate and --check pass. The document passes linter validate + lint with zero diagnostics and equals live rpc.discover run with no credential env vars. Biome 2.6.8 and `bun run --filter identity test` (run once, with a finite 1_500_000 ms deadline), lint, typecheck and fallow stay green, and the copy has no apps/identity/tools/enroll-worker/.dev.vars before that test runs or after the live run. Then, against local wrangler dev + local D1 + the isolated tools/enroll-worker (started through tools/enroll-worker/dev.mjs --local with a per-run env file outside the copy, and proven by its keyed GET /ready challenge before the enroll token is sent), inside ONE Rex server seeded with IDENTITY_DEVICE_SECRET_FILE (0600) and writable IDENTITY_BADGE_FILE / IDENTITY_REFRESH_TOKEN_FILE: identity_health returns {"ok":true}; identity_bind returns instanceId and writes both token files 0600; an unknown project returns rpc_error 404, not unknown_outcome; an unset or empty credential ref is refused before exec; identity_refresh succeeds; identity_close returns null (HTTP 204) and removes both token files; identity_refresh afterwards returns config_refused (-32092) with 0 HTTP requests at the Worker. home-one itself is never modified.
- [ ] AC-5: No secret anywhere: canaries (runtime tokens, the device secret, minted badge and refresh tokens, a stderr canary) appear in 0 generated files, 0 config or document files, 0 release binaries, 0 Lua error strings, 0 Rex server log lines and 0 conformance reports.
- [ ] AC-6: Receipt (unchanged): TIMING lines for generate and --check on e2e.rex-codegen.toml and on the Identity config are printed; dist/ holds no binary after generate or --check and holds the CLIs after `generate --release` with compile=true. The receipt run is `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` with its output quoted.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle Lua that passes `rex … | AC-1 | `REQUIRE_REX=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI. | AC-2 | `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under wrangler dev with l… | AC-3 | `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Identity live (Bun AC4 kept, codes re-pinned): every live Identity step runs in a `git clone --shared` of ../home-one (HOME_ONE_DIR overrides) checked out detached at exactly e22e27ae066c02d6e7a5270aede898deccf260c6, never the source's movi… | AC-4 | `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | No secret anywhere: canaries (runtime tokens, the device secret, minted badge and refresh tokens, a stderr canary) appear in 0 generated files, 0 config or document files, 0 release binaries, 0 Lua error strings, 0 Rex server log lines and … | AC-5 | `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Receipt (unchanged): TIMING lines for generate and --check on e2e.rex-codegen.toml and on the Identity config are printed; dist/ holds no binary after generate or --check and holds the CLIs after `generate --release` with compile=true. | AC-6 | `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-07",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T4 and T6: the generator covers mise, just, the Python example and the network module, and the emitted network CLIs pass the conformance command against loopback servers; the network-chain and home-one e2e tests and their fixtures do not exist. ../home-one is a clone that holds Home One commit e22e27ae066c02d6e7a5270aede898deccf260c6 (its HEAD may be later; the Identity copy checks that commit out).",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/test/network-chain.e2e.test.ts` exits 1",
    "`test -f packages/rex-codegen/test/home-one.e2e.test.ts` exits 1",
    "`test -d ../home-one/apps/identity` exits 0",
    "`git -C ../home-one cat-file -e e22e27ae066c02d6e7a5270aede898deccf260c6^{commit}` exits 0",
    "`node --version` exits 0 (v24.14.0 on this Mac): Home One's enrollment command and tools/enroll-worker/dev.mjs run on node",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag and exits 2); python3 is on PATH"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/test/network-chain.e2e.test.ts",
   "packages/rex-codegen/test/home-one.e2e.test.ts",
   "packages/rex-codegen/test/fixtures/e2e.rex-codegen.toml",
   "packages/rex-codegen/test/fixtures/home-one/identity.rex-codegen.toml",
   "packages/rex-codegen/test/fixtures/conformance/agent-content.calls.json",
   "packages/rex-codegen/test/fixtures/conformance/identity.calls.json",
   "packages/rex-codegen/test/helpers.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REQUIRE_REX=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + loopback-services.ts servers + network and Python module CLIs",
   "scenario": {
    "id": "TASK-07.AC-1",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + loopback-services.ts servers + network and Python module CLIs",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_REX=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-1\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + loopback-services.ts servers + network and Python module CLIs",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle L",
        "Every service answers through `rex do`.",
        "An HTTP 404 on a state-changing call and a re-coded tRPC UNAUTHORIZED return rpc_error with rpc_code 404/401, not unknown_outcome or config_refused.",
        "`REQUIRE_REX=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle Lua that passes `rex config check --json` with 0 errors and 0 warnings. Every service answers through `rex do`. An HTTP 404 on a state-changing call and a re-coded tRPC UNAUTHORIZED return rpc_error with rpc_code 404/401, not unknown_outcome or config_refused. A CLI timeout (-32098) and a Rex outer timeout on a state-changing call return unknown_outcome retryable=false. A file_env + write_file_from_field/remove_file mint -> use -> revoke -> refused (-32092 -> config_refused) flow runs inside ONE Rex server."
  },
  {
   "id": "AC-2",
   "verify": "REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "generated CLIs against loopback services and local wrangler dev Workers",
   "scenario": {
    "id": "TASK-07.AC-2",
    "test_tier": "e2e",
    "verification_service": "generated CLIs against loopback services and local wrangler dev Workers",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-2\"` against generated CLIs against loopback services and local wrangler dev Workers",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI.",
        "Each error code is in the method's errors[] or the pinned table; a 400-599 status missing from errors[] is allowed at runtime but listed as `undeclared` in the report.",
        "The JSON report is written to a printed temp path before any assertion runs, and one line per method is printed: `CONFORMANCE target=<t> packaging=<p> method=<m> calls=<n> ok=<n> codes=<list>`, with calls >= 1 for every ",
        "`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI. Every method is called at least once. Successes validate against the advertised result schema. Each error code is in the method's errors[] or the pinned table; a 400-599 status missing from errors[] is allowed at runtime but listed as `undeclared` in the report. Discover deep-equals the committed document. The JSON report is written to a printed temp path before any assertion runs, and one line per method is printed: `CONFORMANCE target=<t> packaging=<p> method=<m> calls=<n> ok=<n> codes=<list>`, with calls >= 1 for every method."
  },
  {
   "id": "AC-3",
   "verify": "REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-3\"",
   "test_tier": "e2e",
   "verification_service": "local wrangler dev Agent Content Worker + R2 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-07.AC-3",
    "test_tier": "e2e",
    "verification_service": "local wrangler dev Agent Content Worker + R2 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-3\"` against local wrangler dev Agent Content Worker + R2 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under",
        "A call with a wrong token returns rpc_error 401 with no trpcCode (the Worker answers before tRPC runs).",
        "get_agent for an unknown name returns rpc_error 404 with data.trpcCode NOT_FOUND.",
        "`REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under wrangler dev with local R2 and a runtime-minted AGENT_CONTENT_MCP_TOKEN. The network module in trpc mode reads apps/agent-content/worker/src/trpc-router.ts. list_agents, get_agent, list_kbs and get_kb make real HTTP calls through Rex and their results validate against their schemas. A call with the token unset is refused in Lua before exec. A call with a wrong token returns rpc_error 401 with no trpcCode (the Worker answers before tRPC runs). get_agent for an unknown name returns rpc_error 404 with data.trpcCode NOT_FOUND."
  },
  {
   "id": "AC-4",
   "verify": "REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-4\"",
   "test_tier": "e2e",
   "verification_service": "local wrangler dev Identity + local D1 + tools/enroll-worker + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-07.AC-4",
    "test_tier": "e2e",
    "verification_service": "local wrangler dev Identity + local D1 + tools/enroll-worker + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-4\"` against local wrangler dev Identity + local D1 + tools/enroll-worker + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Identity live (Bun AC4 kept, codes re-pinned): the Identity copy's `git rev-parse HEAD` prints e22e27ae066c02d6e7a5270aede898deccf260c6, and contracts.ts and http.ts match e22e27ae066c.",
        "It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6.",
        "Biome 2.6.8 and `bun run --filter identity test` (run once inside its 1_500_000 ms deadline), lint, typecheck and fallow stay green.",
        "AC-4 prints `RECEIPT enroll helper launcher=tools/enroll-worker/dev.mjs ready=204 hmac=match` before `RECEIPT local enroll Worker <url> granted the enrolled device access to hackerpug-ai/clever-girl-e2e`.",
        "AC-4 prints exactly one line `RECEIPT enroll-worker .dev.vars absent before=true after=true`.",
        "`REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)",
        "the Identity copy's `git rev-parse HEAD` prints anything other than e22e27ae066c02d6e7a5270aede898deccf260c6 (the copy followed ../home-one's moving HEAD)",
        "the enroll helper is started with `wrangler dev` instead of tools/enroll-worker/dev.mjs, or a .dev.vars file appears in the copy's apps/identity/tools/enroll-worker/",
        "the Identity package test is retried, skipped, filtered or run without its finite deadline"
       ]
      }
     }
    ]
   },
   "text": "Identity live (Bun AC4 kept, codes re-pinned): every live Identity step runs in a `git clone --shared` of ../home-one (HOME_ONE_DIR overrides) checked out detached at exactly e22e27ae066c02d6e7a5270aede898deccf260c6, never the source's moving HEAD; the test fails closed, naming that commit, when the source lacks it or the copy's HEAD is not it, and refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from e22e27ae066c. It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6. generate and --check pass. The document passes linter validate + lint with zero diagnostics and equals live rpc.discover run with no credential env vars. Biome 2.6.8 and `bun run --filter identity test` (run once, with a finite 1_500_000 ms deadline), lint, typecheck and fallow stay green, and the copy has no apps/identity/tools/enroll-worker/.dev.vars before that test runs or after the live run. Then, against local wrangler dev + local D1 + the isolated tools/enroll-worker (started through tools/enroll-worker/dev.mjs --local with a per-run env file outside the copy, and proven by its keyed GET /ready challenge before the enroll token is sent), inside ONE Rex server seeded with IDENTITY_DEVICE_SECRET_FILE (0600) and writable IDENTITY_BADGE_FILE / IDENTITY_REFRESH_TOKEN_FILE: identity_health returns {\"ok\":true}; identity_bind returns instanceId and writes both token files 0600; an unknown project returns rpc_error 404, not unknown_outcome; an unset or empty credential ref is refused before exec; identity_refresh succeeds; identity_close returns null (HTTP 204) and removes both token files; identity_refresh afterwards returns config_refused (-32092) with 0 HTTP requests at the Worker. home-one itself is never modified."
  },
  {
   "id": "AC-5",
   "verify": "REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-5\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + filesystem scan",
   "scenario": {
    "id": "TASK-07.AC-5",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + filesystem scan",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-5\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + filesystem scan",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "No secret anywhere: canaries (runtime tokens, the device secret, minted badge and refresh tokens, a stderr canary) appear in 0 generated files, 0 config or document files, 0 release binaries, 0 Lua error strings, 0 Rex s",
        "`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "No secret anywhere: canaries (runtime tokens, the device secret, minted badge and refresh tokens, a stderr canary) appear in 0 generated files, 0 config or document files, 0 release binaries, 0 Lua error strings, 0 Rex server log lines and 0 conformance reports."
  },
  {
   "id": "AC-6",
   "verify": "REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-6\"",
   "test_tier": "e2e",
   "verification_service": "real generate, --check and --release runs",
   "scenario": {
    "id": "TASK-07.AC-6",
    "test_tier": "e2e",
    "verification_service": "real generate, --check and --release runs",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-6\"` against real generate, --check and --release runs",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Receipt (unchanged): TIMING lines for generate and --check on e2e.rex-codegen.toml and on the Identity config are printed; dist/ holds no binary after generate or --check and holds the CLIs after `generate --release` wit",
        "The receipt run is `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` with its output quoted.",
        "`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Receipt (unchanged): TIMING lines for generate and --check on e2e.rex-codegen.toml and on the Identity config are printed; dist/ holds no binary after generate or --check and holds the CLIs after `generate --release` with compile=true. The receipt run is `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` with its output quoted."
  }
 ]
}
-->

## Out of scope

- home-one commits (6 files written to a temporary copy only)
- gRPC module
- Node bridge and custom program hooks
- Rust

## Risks

- Error-code collision in option 1 (verified): @trpc/server 11.35.1's TRPC_ERROR_CODES_BY_KEY uses -32002 PAYMENT_REQUIRED and -32003 FORBIDDEN, the very numbers option 1 pinned for invalid_response and config_refused (it had already moved unknown_outcome off tRPC's -32001). This plan re-pins the CLI-owned codes to -32090/-32091/-32092/-32097/-32098; tRPC maps a code to an HTTP status by its last two digits, and 490-498 are not registered statuses. The OpenRPC planner should confirm the block.
- Home One keeps moving: local main was 976d9d4e8 on 2026-12-05, one brain-only commit past e22e27ae066c. The Identity copy checks out exactly e22e27ae066c, so later commits cannot change the Identity proof; moving the pin takes a new owner decision. AC-3's Agent Content copy still follows ../home-one HEAD as written. Between 15c1580f8 and e22e27ae066c, Agent Content's worker changed only its tRPC error text and its error-path allowlist; the four procedures and data.code are unchanged. Cycle 2 proved AC-3 on a 15c1580f8 clone, so the first run without HOME_ONE_DIR is AC-3's first run on the newer Worker.
- The Identity package test at e22e27ae066c took 486 s and 669 s on this Mac at load averages of 6.8 to 8.2, both above the old 480 s cap. Cycle 2 ran at load averages of 12 to 14. The 1_500_000 ms cap is about 2.2 times the slowest measured run, so host load should not reach it, and a hang still ends.
- Since e22e27ae066c, apps/identity depends on the action-network-client-generator v0.2.0 tarball from this repo's GitHub releases. `bun install --frozen-lockfile` took 9 s here; a machine that has not cached that tarball fetches it from GitHub.
- The OpenRPC agents (open-rpc-planner, -implementer, -reviewer) are not in brain's agents folder (300 entries checked); T1 names open-rpc-implementer, so the run must supply them per run again until follow-up 3 lands.
- Dev-mode CLIs run as `#!/usr/bin/env bun` scripts, so the Rex server's PATH must contain bun. A Rex server started by launchd may not have it, and the action then fails as service_unavailable. Release builds (compiled binaries plus install-prefix or explicit command_strategy) avoid it; the docs must say so.
- Closed schemas over usage 7.5.0 and just 1.59.0 JSON break loudly on a tool upgrade that adds a field, by design (the serde-style rule); the loader checks the version first so the message is clear.
- CI runs no Rex, mise, just, wrangler or home-one, and option 1 forbids editing ci.yml, so in CI those e2e parts skip through the existing luaToolSkip rule (CI=true and tool missing, unless REQUIRE_REX=1). The real proof is the local receipt run with REQUIRE_REX=1 REQUIRE_HOME_ONE=1; CI proves install, lint, types, the linter gate, the Python module protocol and the network runtime against loopback servers.
- T7 is heavy: a shared clone plus bun install of home-one, three wrangler dev processes (Agent Content, Identity, enroll-worker) with local R2 and D1, and port collisions. Expect minutes per run and port flakiness; probe for free ports and kill process groups on exit.
- --watch knows a module's inputs only through the watch_paths the module returns (plus [watch] extras). A module that under-reports misses changes; the network module must list the router or document file, and the guide must say so.
- Emitted CLI and JSON must be Biome-clean under both clever-girl's Biome 2.6.9 and home-one's 2.6.8. Round 4 showed 2.6.8 passing on equivalent files; T6 checks 2.6.9 and T7 checks 2.6.8.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit).

## Agent instructions

These cover the ask-39 revision. The task branch already holds cycle 1's tests at 3953bed, where AC-1, AC-2, AC-3, AC-5 and AC-6 passed in cycle 2. Their assertions stay exactly as they are; only the shared Identity helpers and the deadlines below change.

1. Start state. Merge the trunk into the task branch if it moved. `git -C ../home-one cat-file -e e22e27ae066c02d6e7a5270aede898deccf260c6^{commit}` must exit 0. Leave HOME_ONE_DIR unset for every receipt: cycle 2's /tmp/task07-baseline clone sits at 15c1580f8, lacks the pinned commit, and the tests now fail closed on it.
2. RED for this revision, on the unchanged 3953bed tree: with HOME_ONE_DIR unset, `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-4"` exits 1 at `Home One Identity differs from 15c1580f8: apps/identity/src/http.ts`, because the copy follows ../home-one's HEAD. Keep cycle 1's RED logs for the other criteria.
3. Pin the copy (helpers.ts `cloneHomeOne`, line 551). Name the full SHA once, as a constant. When `identityPin` is true, do these steps in order after `git clone --shared`:
   - Run `git -c advice.detachedHead=false checkout --detach e22e27ae066c02d6e7a5270aede898deccf260c6` in the copy with a 60_000 ms cap.
   - Assert that `git rev-parse HEAD` (60_000 ms cap) prints that SHA.
   - Keep the contracts.ts/http.ts diff with its constant changed from 15c1580f8 to e22e27ae066c.
   - Only then run `bun install --frozen-lockfile`.

   A failed checkout throws an error naming the source path and the commit. The unpinned path that AC-3 uses is unchanged. AC-2's live conformance, AC-4, AC-5 and AC-6 reach Identity through this helper, so all of them run on e22e27ae066c.
4. Identity package test budget (home-one.e2e.test.ts, the four checks at lines 157-166). Change the `test` cap from 480_000 to 1_500_000; lint, typecheck and fallow keep 120_000. Run the test once, with no retry, and print `RECEIPT Home One Identity test exit=<n> elapsed_ms=<n>`.
5. Start the enroll helper through dev.mjs (helpers.ts `startIdentity`, line 867). Today it calls `startLocalWorker` with tools/enroll-worker/wrangler.jsonc, which runs `wrangler dev`. Replace that with these steps:
   - Make a private folder under the test's temp dir (`mkdtemp`, then chmod 0700).
   - In it, write `helper.env` (mode 0600) holding `ENROLL_TOKEN=<32 random bytes, base64url>` and `ENROLL_READY_PROOF=<32 random bytes, base64url>`, one per line. Both values are 43 characters, the form the helper accepts.
   - Spawn `node tools/enroll-worker/dev.mjs --config tools/enroll-worker/wrangler.jsonc --ip 127.0.0.1 --port <free port> --env-file <helper.env> --local`. Use cwd apps/identity, `detached: true`, and `localWorkerEnv(registry)` plus `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=true` and `CLOUDFLARE_INCLUDE_PROCESS_ENV=false`, the two values the enrollment command pins.
   - Prove the helper before sending the token. Poll `GET /ready` with `X-Enroll-Challenge: <fresh 32-byte base64url>`, 1_000 ms per attempt and 90_000 ms in all. Accept only a 204 whose `X-Enroll-Ready` equals the hex HMAC-SHA-256 of that challenge keyed with ENROLL_READY_PROOF (`node:crypto` `createHmac`).
   - Only then POST /enroll and /grant with `X-Enroll-Token` as today.
   - Stop the helper like `startLocalWorker`'s `stop`: SIGTERM, then SIGKILL, to its process group.
   - Return the readiness key next to `enrollToken`, and add it to AC-5's runtime-token canaries (network-chain.e2e.test.ts, the `canaries` list near line 573).

   The test itself writes nothing into apps/identity/tools/enroll-worker/. dev.mjs creates a git-ignored `.wrangler/` folder there, which is expected.
6. `.dev.vars` guard (AC-4). Run an `lstat` that does not follow links on the copy's apps/identity/tools/enroll-worker/.dev.vars before the Identity package test and again after the live run. Assert ENOENT both times, and print `RECEIPT enroll-worker .dev.vars absent before=true after=true`. `.dev.vars*` is git-ignored, so `git status` cannot show this file, and a leftover one makes every enrollment in Home One's suite exit 5.
7. Deadlines (TASK-13's rule: raise a test's deadline by the cap of each child it now awaits). These are numeric literals:
   - AC-4's deadline in home-one.e2e.test.ts (line 267) goes from 1_500_000 to 2_730_000. That adds the suite's extra 1_020_000, 60_000 for the checkout, 60_000 for the rev-parse and 90_000 for the helper proof.
   - AC-6's goes from 900_000 to 1_020_000 (checkout and rev-parse).
   - In network-chain.e2e.test.ts, the live AC-2 test goes from 600_000 to 810_000, and AC-5 goes from 900_000 to 1_110_000.
8. Negative controls, each on a disposable copy of the candidate, each exiting 1 at the named point:
   - Drop the checkout: the `git rev-parse HEAD` assertion fails, because HEAD is 976d9d4e8 or later.
   - Create `apps/identity/tools/enroll-worker/.dev.vars` in the copy right after `cloneHomeOne`: the before-check fails, and the Identity test never starts.
   - Key the HMAC with a different key: `startIdentity` throws after 90_000 ms with 0 /enroll requests.
9. GREEN logs, on the clean candidate with HOME_ONE_DIR unset:
   - Run the AC-2, AC-4, AC-5 and AC-6 verify commands twice each, and AC-1 and AC-3 once.
   - Then run the receipt `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` once and quote it.
   - Then run the five gates in root AGENTS.md `## Verification gates`.
10. Rex stays exactly rex 1.0.1 under the ask-28 isolation terms. Do not install or update Rex. Do not modify ../home-one or any file outside `> Files:`.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-07/cycle-2.blocked.json` and `triage-1.json`: the failure this revision answers.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_01AstdaLekwMBrCB3CLk4S45-q0.json`: the owner's q-01-11 amendment, verbatim.
3. packages/rex-codegen/test/helpers.ts at 3953bed [PRIMARY]: `runCmd` (line 29, 60_000 ms default cap at line 62), `checkedCmd` (527), `homeOneSource` (540), `cloneHomeOne` (551), `startLocalWorker` (634), `stageIdentityConfig` (835), `startIdentity` (867) and `localWorkerEnv` (957).
4. packages/rex-codegen/test/home-one.e2e.test.ts at 3953bed [PRIMARY]: AC-4 (lines 117-268) and AC-6 (272-298). Also network-chain.e2e.test.ts: the live AC-2 test (366-410) and AC-5 (412-621).
5. Home One at e22e27ae066c, read only (`git -C ../home-one show e22e27ae066c:<path>`):
   - apps/identity/tools/enroll-worker/dev.mjs.
   - apps/identity/tools/enroll-worker/index.js: `readiness`, `authorize` and the `/enroll` and `/grant` routes.
   - apps/identity/scripts/enroll.mjs: lines 36-68 (the helper launcher, the `.dev.vars` paths and `EXIT_STALE_DEV_VARS`), 186-200 (the refusal), 536-556 (the helper arguments) and 788-800 (the helper environment).
   - apps/identity/test/enroll-cli.test.ts: READY-4 (line 1631).
6. TASK-13.md `## Acceptance Criteria` AC-1: the deadline rule.
7. AGENTS.md (root): `## Verification gates`.

## Coding standards

- Real services only: a real shared clone, real `bun install`, Home One's real Identity suite, real wrangler dev and dev.mjs Workers with local D1, and a real isolated Rex. No mocked process, filesystem or HTTP server.
- The pinned SHA appears once, as a full-SHA constant in helpers.ts.
- The Identity package test runs once per AC-4 run, under its 1_500_000 ms cap. No retry loop, `-t` filter or skip.
- Every deadline is a numeric literal set by instruction 7. No bunfig.toml timeout and no `setDefaultTimeout`.
- No new dependency: `node:crypto` covers the random values and the HMAC.
- Error messages name the commit, the file or the step, never a token, key or secret.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

Probed 2026-12-05 on this Mac with Bun 1.4.2 and node v24.14.0, in a `git clone --shared` of ../home-one checked out detached at e22e27ae066c02d6e7a5270aede898deccf260c6. Local main was 976d9d4e8, so the checkout was needed.

- **Pin.** `git diff --name-only e22e27ae066c HEAD -- apps/identity/src/contracts.ts apps/identity/src/http.ts` printed nothing. Against 15c1580f8, contracts.ts is unchanged, and http.ts only adds `export` to five helpers (`refusal`, `responseForFailure`, `bearerToken`, `isJsonContentType`, `readCappedBytes`). The REST routes (GET /health, /bind, POST /refresh) are unchanged; a new /trpc door sits beside them. At the pin, apps/identity holds no generated/ folder and no .fallowrc.json, and apps/identity/biome.json and both tsconfig files match 15c1580f8. Biome in the copy prints `Version: 2.6.8`.
- **Install.** The clone took 4 s, and `bun install --frozen-lockfile` exited 0 in 9 s.
- **Identity suite.** `bun run --no-orphans --filter identity test` exited 0 twice. The first run took 486 s (Vitest 13 files, 318 tests, 404.99 s; Bun CLI tests 28 pass, 76.62 s). The second took 669 s (Vitest 548.15 s; Bun CLI tests 118.97 s). Load averages were 6.8 to 8.2. lint, typecheck and fallow each exited 0 in 1 to 2 s. During the q-01-11 fix, the same suite at e28931476 took 473.71 s in Vitest plus 131.64 s in the Bun CLI tests. After both runs, `git status --porcelain --untracked-files=all` printed nothing, and tools/enroll-worker held no `.dev.vars`.
- **Helper through dev.mjs.** In the same copy, the probe applied the D1 migrations and started Identity under `wrangler dev --local` with a test-owned WRANGLER_REGISTRY_PATH. It then started the helper with `node tools/enroll-worker/dev.mjs ... --env-file <private helper.env> --local` and the two CLOUDFLARE_* values above. The keyed `GET /ready` check passed after 616 ms. POST /enroll answered 200 with a 43-character secret, and POST /grant answered 200. No `.dev.vars` appeared. dev.mjs created the git-ignored `tools/enroll-worker/.wrangler/`, and `git status` stayed empty.

## Amendments

### 2026-12-04: revise the Rex pin to 1.0.1 (ask-30, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item 2; ask ask-30, kind revise). It replaces the q-01-03 pin to 1.0.0-preview.1 and supersedes ask-27, which asked to move this file to that pin and was never published. The plan pinned the isolated Rex server to 0.1.0-preview.27, which is not on this Mac. Rex updated itself to 1.0.1 on 2026-12-04, and no 1.0.0-preview.1 build is left here. The installed Rex is 1.0.1 (/opt/homebrew/bin/rex -> /Applications/Rex.app; `rex version` prints `rex 1.0.1`, commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31). Rex automatic updates are off until the sprint ends (`defaults read com.superlogical.rex SUAutomaticallyUpdate` prints 0, probed 2026-12-04).

What changed:

- **verification_service and action steps.** AC-1, AC-3, AC-4 and AC-5 now name `rex 1.0.1 isolated server` in place of the old pin: 12 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The Rex record now checks the pin with `rex version`, which prints `rex 1.0.1` on its first line (probed 2026-12-04, exit 0). The old record used `rex --version`, which is not a valid flag and exits 2, so no check may use it. The python3 check in the same record is unchanged.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 7 write paths, the dependencies on TASK-04 and TASK-06, the AGENT line, and the Risks. Every proof for this task runs on exactly rex 1.0.1.

### 2026-12-05: re-pin AC-4's live Identity proof to Home One e22e27ae066c (ask-39, owner amendment q-01-11)

Authorized by the owner's answer to q-01-11, "Sprint fixes Home One's test (Recommended)": answered 2026-12-05T05:06:39Z; amendment `cb88d115ed42d086c190a181cace3968667831a7980e5ff08055b6d3c6279f98`, item 0; ask ask-39, kind revise.

Cycle 2 ran at 3953bed. AC-1, AC-2, AC-3, AC-5 and AC-6 passed there. AC-4 passed once, then failed inside Home One's enroll-cli test, which counted the verification shell as a survivor of an interrupted enrollment. In the root receipt, the Identity package test also hit its 480 s cap (triage-1, route world). The sprint fixed Home One under q-01-11, and e22e27ae066c carries those fixes: e28931476, 908fd5402 and the enrollment command's new helper launch.

What changed:

- **Pin.** The Identity copy checks out exactly e22e27ae066c02d6e7a5270aede898deccf260c6, never the moving HEAD of ../home-one, and fails closed when it cannot. The contracts.ts/http.ts check now compares with e22e27ae066c instead of 15c1580f8. This lives in the shared helper, so AC-2's live conformance, AC-5 and AC-6 also run on that commit; their assertions are unchanged.
- **Budget.** The Identity package test gets a finite 1_500_000 ms deadline in place of 480_000, sized from the probe (486 s and 669 s here). It runs once, with no retry. The deadlines of the tests that await the new children grow by those children's caps (instruction 7).
- **Enrollment helper.** AC-4's enroll helper starts through tools/enroll-worker/dev.mjs with a private per-run env file and is proven by its keyed GET /ready challenge before the token is sent. AC-4 also asserts that the copy has no tools/enroll-worker/.dev.vars before the Identity test and after the live run, since a leftover file makes Home One's enrollment command exit 5.
- **Reproduction fixture.** ../home-one must hold e22e27ae066c, and node must be on PATH.
- **Risks.** The 15c1580f8 bullet is replaced by the pin, budget and install risks.
- **Agent guidance.** `## Agent instructions`, `## Reading list`, `## Coding standards` and `## Planner probe` are added.

Not changed:

- The objective, and the text of AC-1, AC-2, AC-3, AC-5 and AC-6.
- Every verify command, the Rex 1.0.1 pin and its isolation terms, and the CI convention (the luaToolSkip rule).
- The 7 write paths. The clone and helper changes live in helpers.ts, which is already listed, so no new test file is needed.
- The dependencies on TASK-04 and TASK-06, and the AGENT line.

No assertion that 3953bed proves is lowered. AC-4 keeps:

- the six files only, generate and --check, and the linter;
- Biome 2.6.8 and the full Identity suite, which only gets a longer, still finite deadline;
- lint, typecheck and fallow;
- every Rex call, including the live bind and health.

## Handoff

```json
{
  "task": "TASK-07",
  "commit_sha": "1d369250011dabbed1c901202212a04ca0b99b5a",
  "done": "AC-4 now asserts the Worker’s HTTP 204 close response alongside Rex null and credential-file cleanup. AC-5 scans for the actual badge and refresh token minted during conformance. All six focused checks and the full live workspace receipt passed. The receipt reads “168 pass”, “0 fail”, and “Ran 168 tests across 14 files. [1075.16s]”.",
  "deviations": [
    "The 200/null mutation ran only the live Identity portion in a disposable clone, and the clean AC-4 and workspace commands ran the entire Identity package suite.",
    "The live workspace receipt also supplies current proof for the workspace test gate because its flags leave the same tests enabled with CI unset and the tools present."
  ],
  "concerns": [
    "The historical parameter child exit and limiter reset timestamp were unavailable. The controlled experiments show how both assertions fail and the exact observations retained from the historical run are stated separately."
  ],
  "findings": [
    "The plain serial trunk baseline at bf2b3a6 passed 161 tests, including both unchanged network cases.",
    "A controlled launch hold on trunk reproduced the network failures with SIGKILL and exit 137 at 15004 ms against the 15000 ms cap and at 3004 ms against the 3000 ms cap.",
    "The natural pinned Identity diagnostic recorded 429, 429, 429, while the crossed-window diagnostic observed 401 about 41 seconds after the first 429 and failed the original assertion.",
    "Each report leak control failed at identity-report.json, and both controls checked combined stdout and stderr for the actual credential and found it absent."
  ],
  "scope_impact": [
    {
      "target": "TASK-07",
      "found": "Home One AC-27 assumes the 429 assertions stay within one live 60-second bind-limiter window across an intervening D1 query. The controlled run observed the limiter reset and reproduced the upstream 401 and original failing assertion.",
      "change": "Route any stabilization to Home One’s apps/identity/cli/client.test.ts:4125-4142 and retain TASK-07’s pinned full Identity suite."
    }
  ],
  "feedback": []
}
```
