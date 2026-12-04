# TASK-03: Engine, unifying config, presets, OpenRPC loaders and generate/--check/--watch

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer (AC-1, AC-3) + bun-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (the openrpc and openrpc-discover loaders read documents only through 01's reader), TASK-02 (the presets and --check run 02's plugin, runners and conformance command)
> Files: packages/rex-codegen/src/config.ts, packages/rex-codegen/src/selection.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/presets.ts, packages/rex-codegen/src/watch.ts, packages/rex-codegen/src/cli.ts, packages/rex-codegen/src/registry.ts, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/loaders/openrpc.ts, packages/rex-codegen/src/loaders/openrpc-discover.ts, packages/rex-codegen/test/engine.e2e.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T3)

## Context

This task builds the engine that makes rex-codegen a framework, not a script: one rex-codegen.toml read with a closed schema, the presets (near-source and bundle), the openrpc and openrpc-discover loaders, and generate/--check/--watch. The discover loader runs credential-free; --check compares a module CLI's live rpc.discover against its committed document.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. An unknown key, a bad env-ref name, an env ref given as a literal string, or a credential-bearing URL is refused, naming the key path. Relative paths resolve against the config dir. The generator never reads an env value or a token file. The openrpc loader reads files only through T1's reader. The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}` line, and accepts only one newline-ended line with exit 0, id 1 and a result that passes T1's reader. It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input. Actions from both loaders run in Rex.
- [ ] AC-2: Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs.
- [ ] AC-3: --check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary.
- [ ] AC-4: --watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event within 1 s; SIGINT and SIGTERM exit 0.
- [ ] AC-5: Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. [hooks] before_all_write, after_one_file_write (given the path) and after_all_write run in order as argv with no shell, and a failing hook fails the run.
- [ ] AC-6: Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged).

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | --check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. | AC-3 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | --watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event wit… | AC-4 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. | AC-5 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged). | AC-6 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-03",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T2: the rex-lua plugin, both runners, the preflight validator and conformance.ts exist under packages/rex-codegen; the engine (config/selection/presets/watch/cli, the openrpc and openrpc-discover loaders) does not.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/src/conformance.ts` exits 0",
    "`test -f packages/rex-codegen/src/engine.ts` exits 1",
    "`test -f packages/rex-codegen/src/loaders/openrpc.ts` exits 1",
    "fixture-cli.ts answers rpc.discover and a product method as a real child process"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/config.ts",
   "packages/rex-codegen/src/selection.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/src/presets.ts",
   "packages/rex-codegen/src/watch.ts",
   "packages/rex-codegen/src/cli.ts",
   "packages/rex-codegen/src/registry.ts",
   "packages/rex-codegen/src/index.ts",
   "packages/rex-codegen/src/loaders/openrpc.ts",
   "packages/rex-codegen/src/loaders/openrpc-discover.ts",
   "packages/rex-codegen/test/engine.e2e.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
   "scenario": {
    "id": "TASK-03.AC-1",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "The openrpc loader reads files only through T1's reader.",
        "The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}` line, and accepts only one newline-ended line with exit 0",
        "It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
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
   "text": "rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. An unknown key, a bad env-ref name, an env ref given as a literal string, or a credential-bearing URL is refused, naming the key path. Relative paths resolve against the config dir. The generator never reads an env value or a token file. The openrpc loader reads files only through T1's reader. The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}` line, and accepts only one newline-ended line with exit 0, id 1 and a result that passes T1's reader. It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input. Actions from both loaders run in Rex."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-03.AC-2",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIF",
        "end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-gr",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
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
   "text": "Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real filesystem + fixture-cli.ts child processes",
   "scenario": {
    "id": "TASK-03.AC-3",
    "test_tier": "integration",
    "verification_service": "real filesystem + fixture-cli.ts child processes",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` against real filesystem + fixture-cli.ts child processes",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document.",
        "It exits 0 and writes nothing when clean (file hashes and mtimes unchanged).",
        "generate and --check start no `bun build` child and create no binary.",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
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
   "text": "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"",
   "test_tier": "integration",
   "verification_service": "real node:fs events on a temp project + fixture-cli.ts",
   "scenario": {
    "id": "TASK-03.AC-4",
    "test_tier": "integration",
    "verification_service": "real node:fs events on a temp project + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"` against real node:fs events on a temp project + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "--watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes ",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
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
   "text": "--watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event within 1 s; SIGINT and SIGTERM exit 0."
  },
  {
   "id": "AC-5",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"",
   "test_tier": "integration",
   "verification_service": "real generate runs on temp files and real hook processes",
   "scenario": {
    "id": "TASK-03.AC-5",
    "test_tier": "integration",
    "verification_service": "real generate runs on temp files and real hook processes",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"` against real generate runs on temp files and real hook processes",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order.",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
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
   "text": "Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. [hooks] before_all_write, after_one_file_write (given the path) and after_all_write run in order as argv with no shell, and a failing hook fails the run."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"",
   "test_tier": "integration",
   "verification_service": "real generate and --check runs",
   "scenario": {
    "id": "TASK-03.AC-6",
    "test_tier": "integration",
    "verification_service": "real generate and --check runs",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"` against real generate and --check runs",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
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
   "text": "Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged)."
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

### 2026-12-04: Rex pin moved to the installed 1.0.1 (ask-28, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item 0; ask ask-28, kind revise). It replaces the earlier pin to 0.1.0-preview.27 in this file, and it supersedes ask-26, which asked for 1.0.0-preview.1. Rex updated itself to 1.0.1 on 2026-12-04, no 1.0.0-preview.1 build is left on this Mac, and Rex automatic updates are now off until the sprint ends.

What changed:

- **verification_service and action steps.** AC-1 and AC-2 now name `rex 1.0.1 isolated server` in place of the old pin: 6 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture and prose.** Neither named a Rex build, so nothing moved there.

Checked 2026-12-04 on this Mac. `/opt/homebrew/bin/rex` is on PATH. `rex version` exits 0 and prints `rex 1.0.1` (commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31). `rex --version` is not a valid flag, so no check may use it. On trunk commit 1c77e95, after `bun install --frozen-lockfile`, `REX_AUTOSTART=0 REQUIRE_REX=1 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-1"` (TASK-02's landed Rex check) exited 0 with 1 pass and 0 fail against an isolated server on a temp socket, so the named service runs under these isolation terms.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the test criteria table, the `reproduction` fixture, the 11 write paths, the dependencies on TASK-01 and TASK-02, the AGENT line, and the Risks.

For the next agent: each AC-1 and AC-2 receipt names rex 1.0.1 as its service and records the first line of `rex version`. Do not install, update, replace or reconfigure the installed Rex. If `rex version` prints anything other than `rex 1.0.1`, stop and report it as a blocker.
