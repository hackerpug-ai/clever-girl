# TASK-04: Direct CLIs (mise usage, just) and external modules, proved with the Python example

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-03 (the usage and just loaders and the module runner hang off 03's engine and registry)
> Files: packages/rex-codegen/src/loaders/usage.ts, packages/rex-codegen/src/loaders/just.ts, packages/rex-codegen/src/module-protocol.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/test/helpers.ts, packages/rex-codegen/test/fixtures/justfile, packages/rex-codegen/test/inputs.e2e.test.ts, examples/python-module/module.py
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T4)

## Context

This task proves the framework shape on inputs that are not OpenRPC documents: mise via its usage spec, just via its JSON dump, and third-party modules via the clever-girl-module/v1 protocol — with the Python counter module as the worked example that later tasks, CI and the docs all reuse.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and honors double_dash and flag negate/count/var/arg/default. Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec.
- [ ] AC-2: just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused before exec.
- [ ] AC-3: Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, one bounded response line, timeout. Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive duplicate command paths across inputs.
- [ ] AC-4: The Python module (stdlib only) writes counter.openrpc.json (openrpc "1.4.1"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no servers[]) and counter_cli.py (0755). Check mode writes nothing and reports drift. The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics. `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI. These checks need the counter file, so they live here: a notification for counter_add -> no stdout, exit 2, count unchanged; counter_add followed by a second frame -> one -32600 line, count unchanged; explicit id null on counter_add -> -32600, count unchanged; by 0 sent directly on stdin -> -32602 with issues [{field:"by",code:...}] and no value echoed, count unchanged; params [2] -> -32602; rpc.discover with COUNTER_FILE unset -> the exact document; counter_add with COUNTER_FILE unset -> -32092, nothing written.
- [ ] AC-5: Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchanged); TIMING lines are printed for generate and --check.
- [ ] AC-6: Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and packages/rex-codegen/package.json depends on no module package.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and ho… | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused … | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, on… | AC-3 | `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no s… | AC-4 | `bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` | [ ] TRUE [ ] FALSE |
| 5 | Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchan… | AC-5 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and … | AC-6 | `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-04",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T3: the engine, presets and both OpenRPC loaders run generate/--check/--watch; the usage (mise) and just loaders and the module runner do not exist; examples/python-module does not exist. mise 2026.11.10, usage 7.5.0, just 1.59.0 and rex 1.0.1 are installed locally.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/src/engine.ts` exits 0",
    "`test -f packages/rex-codegen/src/loaders/usage.ts` exits 1",
    "`test -d examples/python-module` exits 1",
    "`mise --version` prints 2026.11.10 or newer; `just --version` prints 1.59.0",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag and exits 2)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/loaders/usage.ts",
   "packages/rex-codegen/src/loaders/just.ts",
   "packages/rex-codegen/src/module-protocol.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/test/helpers.ts",
   "packages/rex-codegen/test/fixtures/justfile",
   "packages/rex-codegen/test/inputs.e2e.test.ts",
   "examples/python-module/module.py"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-04.AC-1",
    "test_tier": "e2e",
    "verification_service": "mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"` against mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating fal",
        "Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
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
   "text": "mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and honors double_dash and flag negate/count/var/arg/default. Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-04.AC-2",
    "test_tier": "e2e",
    "verification_service": "just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"` against just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading po",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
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
   "text": "just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused before exec."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real child processes (sh, python3)",
   "scenario": {
    "id": "TASK-04.AC-3",
    "test_tier": "integration",
    "verification_service": "real child processes (sh, python3)",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"` against real child processes (sh, python3)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` modu",
        "Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive du",
        "`bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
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
   "text": "Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, one bounded response line, timeout. Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive duplicate command paths across inputs."
  },
  {
   "id": "AC-4",
   "verify": "bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py",
   "test_tier": "integration",
   "verification_service": "python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
   "scenario": {
    "id": "TASK-04.AC-4",
    "test_tier": "integration",
    "verification_service": "python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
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
        "implement the criterion in the task's named files, then run `bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` against python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and resu",
        "The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics.",
        "`bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI.",
        "`bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` exits 0 (written first as a failing check)"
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
   "text": "The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no servers[]) and counter_cli.py (0755). Check mode writes nothing and reports drift. The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics. `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI. These checks need the counter file, so they live here: a notification for counter_add -> no stdout, exit 2, count unchanged; counter_add followed by a second frame -> one -32600 line, count unchanged; explicit id null on counter_add -> -32600, count unchanged; by 0 sent directly on stdin -> -32602 with issues [{field:\"by\",code:...}] and no value echoed, count unchanged; params [2] -> -32602; rpc.discover with COUNTER_FILE unset -> the exact document; counter_add with COUNTER_FILE unset -> -32092, nothing written."
  },
  {
   "id": "AC-5",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
   "scenario": {
    "id": "TASK-04.AC-5",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua befor",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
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
   "text": "Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchanged); TIMING lines are printed for generate and --check."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"",
   "test_tier": "integration",
   "verification_service": "grep over the real tree",
   "scenario": {
    "id": "TASK-04.AC-6",
    "test_tier": "integration",
    "verification_service": "grep over the real tree",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"` against grep over the real tree",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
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
   "text": "Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and packages/rex-codegen/package.json depends on no module package."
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

### 2026-12-03: revise the Rex pin (ask-8, owner amendment q-01-03)

Authorized by the owner's answer to q-01-03, "Use installed 1.0.0-preview.1 (Recommended)" (answered 2026-12-03T20:41:40Z; amendment `2acaa675f0411269744cd8f49d015714bb74fe5a9e30dc15fd3655041d30bfc2`, item 2; ask ask-8, kind revise). The plan pinned the isolated Rex server to 0.1.0-preview.27, which is not on this Mac. The installed Rex is 1.0.0-preview.1 (/opt/homebrew/bin/rex -> /Applications/Rex.app, built 2026-12-02). TASK-02's reviewer reproduced its six end-to-end Lua checks on 1.0.0-preview.1, and they passed.

What changed:

- **verification_service and action steps.** AC-1, AC-2 and AC-5 now name `rex 1.0.0-preview.1 isolated server` in place of the old pin: 9 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The description names rex 1.0.0-preview.1 beside mise, usage and just. One record checks it with `rex version`, which prints `rex 1.0.0-preview.1` on its first line (probed 2026-12-03, exit 0). `rex --version` is not a valid flag and exits 2, so no check may use it.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 8 write paths, the dependency on TASK-03, the AGENT line, and the Risks. Nothing in this sprint now proves the actions on the old pin. Moving the pin back would need that build from the owner.

### 2026-12-04: move the Rex pin to 1.0.1 (ask-29, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38.050Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item `items:1`; ask ask-29, kind revise). It replaces the q-01-03 pin to 1.0.0-preview.1 recorded in the entry above. Rex updated itself to 1.0.1 on 2026-12-04, and no 1.0.0-preview.1 build is left on this Mac. Rex automatic updates (SUAutomaticallyUpdate) are off until the sprint ends. The installed Rex is /opt/homebrew/bin/rex -> /Applications/Rex.app; `rex version` prints `rex 1.0.1`, commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31 (probed 2026-12-04, exit 0).

What changed:

- **verification_service and action steps.** AC-1, AC-2 and AC-5 now name `rex 1.0.1 isolated server` in place of `rex 1.0.0-preview.1 isolated server`: 9 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The description names rex 1.0.1 beside mise, usage and just. Its record checks `rex version`, which must print `rex 1.0.1` on its first line. `rex --version` is still not a valid flag (exits 2 on 1.0.1, probed 2026-12-04), so no check may use it.

Guidance for the implementer and reviewer: run the reproduction record first. If `rex version` prints anything other than `rex 1.0.1` on its first line (for example, because automatic updates were turned back on), the fixture fails: stop and report it. Do not run the AC-1, AC-2 or AC-5 proofs on another build.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 8 write paths, the dependency on TASK-03, the AGENT line, and the Risks. The 2026-12-03 entry above stays as history.
