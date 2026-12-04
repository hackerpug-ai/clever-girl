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

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle Lua that passes `rex config check --json` with 0 errors and 0 warnings. Every service answers through `rex do`. An HTTP 404 on a state-changing call and a re-coded tRPC UNAUTHORIZED return rpc_error with rpc_code 404/401, not unknown_outcome or config_refused. A CLI timeout (-32098) and a Rex outer timeout on a state-changing call return unknown_outcome retryable=false. A file_env + write_file_from_field/remove_file mint -> use -> revoke -> refused (-32092 -> config_refused) flow runs inside ONE Rex server.
- [ ] AC-2: Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI. Every method is called at least once. Successes validate against the advertised result schema. Each error code is in the method's errors[] or the pinned table; a 400-599 status missing from errors[] is allowed at runtime but listed as `undeclared` in the report. Discover deep-equals the committed document. The JSON report is written to a printed temp path before any assertion runs, and one line per method is printed: `CONFORMANCE target=<t> packaging=<p> method=<m> calls=<n> ok=<n> codes=<list>`, with calls >= 1 for every method.
- [ ] AC-3: Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under wrangler dev with local R2 and a runtime-minted AGENT_CONTENT_MCP_TOKEN. The network module in trpc mode reads apps/agent-content/worker/src/trpc-router.ts. list_agents, get_agent, list_kbs and get_kb make real HTTP calls through Rex and their results validate against their schemas. A call with the token unset is refused in Lua before exec. A call with a wrong token returns rpc_error 401 with no trpcCode (the Worker answers before tRPC runs). get_agent for an unknown name returns rpc_error 404 with data.trpcCode NOT_FOUND.
- [ ] AC-4: Identity live (Bun AC4 kept, codes re-pinned): the test refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from 15c1580f8. It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6. generate and --check pass. The document passes linter validate + lint with zero diagnostics and equals live rpc.discover run with no credential env vars. Biome 2.6.8 and `bun run --filter identity test`, lint, typecheck and fallow stay green. Then, against local wrangler dev + local D1 + the isolated tools/enroll-worker, inside ONE Rex server seeded with IDENTITY_DEVICE_SECRET_FILE (0600) and writable IDENTITY_BADGE_FILE / IDENTITY_REFRESH_TOKEN_FILE: identity_health returns {"ok":true}; identity_bind returns instanceId and writes both token files 0600; an unknown project returns rpc_error 404, not unknown_outcome; an unset or empty credential ref is refused before exec; identity_refresh succeeds; identity_close returns null (HTTP 204) and removes both token files; identity_refresh afterwards returns config_refused (-32092) with 0 HTTP requests at the Worker. home-one itself is never modified.
- [ ] AC-5: No secret anywhere: canaries (runtime tokens, the device secret, minted badge and refresh tokens, a stderr canary) appear in 0 generated files, 0 config or document files, 0 release binaries, 0 Lua error strings, 0 Rex server log lines and 0 conformance reports.
- [ ] AC-6: Receipt (unchanged): TIMING lines for generate and --check on e2e.rex-codegen.toml and on the Identity config are printed; dist/ holds no binary after generate or --check and holds the CLIs after `generate --release` with compile=true. The receipt run is `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` with its output quoted.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | e2e.rex-codegen.toml (mise, just, fixture-cli through openrpc-discover, the Python module, the network module unbundled for Hono OpenAPI and bundled as one router serving Hono and tRPC) generates near-source and bundle Lua that passes `rex … | AC-1 | `REQUIRE_REX=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Conformance per isolated target and per packaging (Hono unbundled, Hono+tRPC bundled, live Agent Content, live Identity): T2's command runs its framing probes, then the target's calls file through the real CLI. | AC-2 | `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/network-chain.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Agent Content live: in a `git clone --shared` temporary copy of ../home-one (HOME_ONE_DIR overrides; REQUIRE_HOME_ONE=1 fails closed when it is missing), after bun install --frozen-lockfile, apps/agent-content runs under wrangler dev with l… | AC-3 | `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Identity live (Bun AC4 kept, codes re-pinned): the test refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from 15c1580f8. | AC-4 | `REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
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
   "description": "After T4 and T6: the generator covers mise, just, the Python example and the network module, and the emitted network CLIs pass the conformance command against loopback servers; the network-chain and home-one e2e tests and their fixtures do not exist. ../home-one is a clone whose apps/identity/src/contracts.ts and src/http.ts match 15c1580f8.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/test/network-chain.e2e.test.ts` exits 1",
    "`test -f packages/rex-codegen/test/home-one.e2e.test.ts` exits 1",
    "`test -d ../home-one/apps/identity` exits 0",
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
        "Identity live (Bun AC4 kept, codes re-pinned): the test refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from 15c1580f8.",
        "It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6.",
        "Biome 2.6.8 and `bun run --filter identity test`, lint, typecheck and fallow stay green.",
        "`REQUIRE_HOME_ONE=1 bun test packages/rex-codegen/test/home-one.e2e.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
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
   "text": "Identity live (Bun AC4 kept, codes re-pinned): the test refuses to run if apps/identity/src/contracts.ts or src/http.ts differs from 15c1580f8. It writes exactly 6 new files into the copy's apps/identity/, and `git status` in the copy shows only those 6. generate and --check pass. The document passes linter validate + lint with zero diagnostics and equals live rpc.discover run with no credential env vars. Biome 2.6.8 and `bun run --filter identity test`, lint, typecheck and fallow stay green. Then, against local wrangler dev + local D1 + the isolated tools/enroll-worker, inside ONE Rex server seeded with IDENTITY_DEVICE_SECRET_FILE (0600) and writable IDENTITY_BADGE_FILE / IDENTITY_REFRESH_TOKEN_FILE: identity_health returns {\"ok\":true}; identity_bind returns instanceId and writes both token files 0600; an unknown project returns rpc_error 404, not unknown_outcome; an unset or empty credential ref is refused before exec; identity_refresh succeeds; identity_close returns null (HTTP 204) and removes both token files; identity_refresh afterwards returns config_refused (-32092) with 0 HTTP requests at the Worker. home-one itself is never modified."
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
- home-one main has moved from 15c1580f8 to b51d7803a. `git diff 15c1580f8 main` over apps/identity/src and apps/agent-content/worker/src is empty today, so the T7 test clones main and fails closed, naming the files, if Identity's contracts.ts or http.ts drift from 15c1580f8.
- The OpenRPC agents (open-rpc-planner, -implementer, -reviewer) are not in brain's agents folder (300 entries checked); T1 names open-rpc-implementer, so the run must supply them per run again until follow-up 3 lands.
- Dev-mode CLIs run as `#!/usr/bin/env bun` scripts, so the Rex server's PATH must contain bun. A Rex server started by launchd may not have it, and the action then fails as service_unavailable. Release builds (compiled binaries plus install-prefix or explicit command_strategy) avoid it; the docs must say so.
- Closed schemas over usage 7.5.0 and just 1.59.0 JSON break loudly on a tool upgrade that adds a field, by design (the serde-style rule); the loader checks the version first so the message is clear.
- CI runs no Rex, mise, just, wrangler or home-one, and option 1 forbids editing ci.yml, so in CI those e2e parts skip through the existing luaToolSkip rule (CI=true and tool missing, unless REQUIRE_REX=1). The real proof is the local receipt run with REQUIRE_REX=1 REQUIRE_HOME_ONE=1; CI proves install, lint, types, the linter gate, the Python module protocol and the network runtime against loopback servers.
- T7 is heavy: a shared clone plus bun install of home-one, three wrangler dev processes (Agent Content, Identity, enroll-worker) with local R2 and D1, and port collisions. Expect minutes per run and port flakiness; probe for free ports and kill process groups on exit.
- --watch knows a module's inputs only through the watch_paths the module returns (plus [watch] extras). A module that under-reports misses changes; the network module must list the router or document file, and the guide must say so.
- Emitted CLI and JSON must be Biome-clean under both clever-girl's Biome 2.6.9 and home-one's 2.6.8. Round 4 showed 2.6.8 passing on equivalent files; T6 checks 2.6.9 and T7 checks 2.6.8.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit).

## Amendments

### 2026-12-04: revise the Rex pin to 1.0.1 (ask-30, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item 2; ask ask-30, kind revise). It replaces the q-01-03 pin to 1.0.0-preview.1 and supersedes ask-27, which asked to move this file to that pin and was never published. The plan pinned the isolated Rex server to 0.1.0-preview.27, which is not on this Mac. Rex updated itself to 1.0.1 on 2026-12-04, and no 1.0.0-preview.1 build is left here. The installed Rex is 1.0.1 (/opt/homebrew/bin/rex -> /Applications/Rex.app; `rex version` prints `rex 1.0.1`, commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31). Rex automatic updates are off until the sprint ends (`defaults read com.superlogical.rex SUAutomaticallyUpdate` prints 0, probed 2026-12-04).

What changed:

- **verification_service and action steps.** AC-1, AC-3, AC-4 and AC-5 now name `rex 1.0.1 isolated server` in place of the old pin: 12 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The Rex record now checks the pin with `rex version`, which prints `rex 1.0.1` on its first line (probed 2026-12-04, exit 0). The old record used `rex --version`, which is not a valid flag and exits 2, so no check may use it. The python3 check in the same record is unchanged.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 7 write paths, the dependencies on TASK-04 and TASK-06, the AGENT line, and the Risks. Every proof for this task runs on exactly rex 1.0.1.
