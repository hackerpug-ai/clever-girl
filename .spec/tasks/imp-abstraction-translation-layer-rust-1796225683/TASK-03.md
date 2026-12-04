# TASK-03: Engine, unifying config, presets, OpenRPC loaders and generate/--check/--watch

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer (AC-1, AC-3) + bun-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (the openrpc and openrpc-discover loaders read documents only through 01's reader), TASK-02 (the presets and --check run 02's plugin, runners and conformance command)
> Files: packages/rex-codegen/src/config.ts, packages/rex-codegen/src/selection.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/presets.ts, packages/rex-codegen/src/watch.ts, packages/rex-codegen/src/cli.ts, packages/rex-codegen/src/registry.ts, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/loaders/openrpc.ts, packages/rex-codegen/src/loaders/openrpc-discover.ts, packages/rex-codegen/test/engine.e2e.test.ts, packages/rex-codegen/test/fixtures/launch-trace.c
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
- [ ] AC-2: Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs. The duplicate refusal includes base_lua: when a base action name equals a generated action name, generate and --check both exit 1 naming that name and the base_lua path, before generate writes any file or runs any hook and before --check compares any file. A base action name is the value of a Lua 5.1 string literal written as the field `name = <string literal>` (the identifier `name`, then `=`, then a quoted or long-bracket string, outside comments, its value decoded by Lua 5.1 escape rules) anywhere in the base_lua file. Not promised: base action names written any other way (for example `["name"] = ...` or a name built at run time) and duplicates among base actions themselves; the bundle's load-time assert names those when Rex loads it.
- [ ] AC-3: --check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary, as this launch rule states. The engine owns the direct children of its own process, and in generate and --check each one is one of four kinds, started from argv the configuration supplies: (1) an openrpc-discover input's `command` with its `argv_prefix`; (2) a module input's `command`, sent a request with `release: false`; (3) in --check only, a module-reported service `command` with its `argv_prefix`, run by TASK-02's conformance probes; (4) in generate only, a `[hooks]` argv as written, plus the written path for after_one_file_write. The one allowed rewrite is the documented one in openrpc-discover.ts: an executable that is `bun`, the running Bun or a `#!/usr/bin/env bun` script starts as `<running Bun> --no-env-file <script> <args>`. Every other direct child is forbidden, whatever API or path starts it, so the engine never starts `bun build` itself. No file that begins with Mach-O or ELF magic appears in the project directory or the engine's TMPDIR. Not promised: processes an owned child starts (a configured hook or module may run a build of its own), launches that do not go through the C library's posix_spawn, posix_spawnp, execve, fork or vfork, files written outside the project directory and the engine's TMPDIR, and launches by loaders that later tasks add (each states its own).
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
   "packages/rex-codegen/test/engine.e2e.test.ts",
   "packages/rex-codegen/test/fixtures/launch-trace.c"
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
        "Base collision (needs no Rex, never skipped): in a temp project whose bundle holds input `live` (generated action `live_health`) and a base_lua that returns an action written `name = \"live_health\"`, generate exits 1 with stderr naming `live_health` and the base_lua path, the bundle file does not exist, and a configured before_all_write hook left no marker file.",
        "After a clean generate with a non-colliding base_lua, rewriting base_lua to `name = \"live\\95health\"` (an escape that decodes to live_health) makes --check exit 1 naming `live_health` and the base_lua path with the bundle's hash and mtime unchanged, and makes generate exit 1 with the bundle unchanged.",
        "A base_lua that has `name = \"live_health\"` only inside a `--` line comment and a `--[[ ]]` block comment generates with exit 0.",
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
   "text": "Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs. The duplicate refusal includes base_lua: when a base action name equals a generated action name, generate and --check both exit 1 naming that name and the base_lua path, before generate writes any file or runs any hook and before --check compares any file. A base action name is the value of a Lua 5.1 string literal written as the field `name = <string literal>` (the identifier `name`, then `=`, then a quoted or long-bracket string, outside comments, its value decoded by Lua 5.1 escape rules) anywhere in the base_lua file. Not promised: base action names written any other way (for example `[\"name\"] = ...` or a name built at run time) and duplicates among base actions themselves; the bundle's load-time assert names those when Rex loads it."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
   "scenario": {
    "id": "TASK-03.AC-3",
    "test_tier": "integration",
    "verification_service": "real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` against real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document.",
        "It exits 0 and writes nothing when clean (file hashes and mtimes unchanged).",
        "generate and --check start no `bun build` child and create no binary.",
        "Launch trace (macOS): the test compiles packages/rex-codegen/test/fixtures/launch-trace.c with `xcrun clang -dynamiclib` into a temp dir that is neither the project directory nor the engine's TMPDIR, and starts every traced generate and --check process with DYLD_INSERT_LIBRARIES set to that library, LAUNCH_TRACE_FILE set to a trace file, and TMPDIR set to an empty test-owned dir. The library interposes posix_spawn, posix_spawnp, execve, fork and vfork, writes `<pid>\\t<call>\\t<path>\\t<argv joined by 0x1F>` before it makes the real call, and aborts the process when it cannot write the line. The lines whose pid equals the engine process's pid are every direct child that process started.",
        "Trace fixture and positive controls: one openrpc-discover input, one module input that reports services `one` and `two`, and one after_all_write hook; every configured executable is a file in the project that is neither bare `bun` nor the Bun runtime. The clean generate trace holds the discover child, the module child and the hook child; the clean --check trace holds the discover child, the module child and conformance children for both selectors, and no hook child. Every engine line is owned: its path is absolute, and its executable (argv[2] when the path is the running Bun and argv[1] is `--no-env-file`, otherwise the path) resolves to a configured executable. A fork or vfork line from the engine is forbidden. The module child's request has `release: false`.",
        "Failing controls: the clean run is repeated in each mode with a `--preload` file in the engine process that starts `bun build --help` one way each: Bun.spawnSync with the PATH name `bun`, Bun.spawnSync with process.execPath, and Bun.$ with process.execPath (six runs). Each run's engine lines hold exactly one forbidden line, its argv contains `build`, and the test asserts the classifier reports it.",
        "Binary scan: after each clean mode, no file in the project directory tree or the engine's TMPDIR begins with Mach-O magic (FE ED FA CE, FE ED FA CF, CE FA ED FE, CF FA ED FE, CA FE BA BE) or ELF magic (7F 45 4C 46); the real network module case (compile = true) asserts the same for its project directory after generate and --check.",
        "The launch-trace case is skipped only when CI=true and the platform is not macOS. Anywhere else a missing `xcrun clang`, a library that fails to build, or a clean run with no engine line fails it.",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)",
        "a clean generate or --check trace with no engine line (the tracer saw nothing, so the run proves nothing)",
        "a forbidden engine line in a clean generate or --check run"
       ]
      }
     }
    ]
   },
   "text": "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary, as this launch rule states. The engine owns the direct children of its own process, and in generate and --check each one is one of four kinds, started from argv the configuration supplies: (1) an openrpc-discover input's `command` with its `argv_prefix`; (2) a module input's `command`, sent a request with `release: false`; (3) in --check only, a module-reported service `command` with its `argv_prefix`, run by TASK-02's conformance probes; (4) in generate only, a `[hooks]` argv as written, plus the written path for after_one_file_write. The one allowed rewrite is the documented one in openrpc-discover.ts: an executable that is `bun`, the running Bun or a `#!/usr/bin/env bun` script starts as `<running Bun> --no-env-file <script> <args>`. Every other direct child is forbidden, whatever API or path starts it, so the engine never starts `bun build` itself. No file that begins with Mach-O or ELF magic appears in the project directory or the engine's TMPDIR. Not promised: processes an owned child starts (a configured hook or module may run a build of its own), launches that do not go through the C library's posix_spawn, posix_spawnp, execve, fork or vfork, files written outside the project directory and the engine's TMPDIR, and launches by loaders that later tasks add (each states its own)."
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

## Agent instructions

Reading list, in this order:

1. [PRIMARY PATTERN] `packages/rex-codegen/test/engine.e2e.test.ts` at b0c67df, lines 288-473: the two AC-3 cases and `observeLaunches`. Keep them, and add the launch-trace case beside them.
2. `packages/rex-codegen/src/engine.ts`: `render` (the duplicate-name check and the `wrapBundle` call) and `run` (every file renders before any hook or write).
3. `packages/rex-codegen/src/loaders/openrpc-discover.ts`: `credentialFreeArgv`, the one argv rewrite the trace classifier allows.
4. `packages/rex-codegen/src/presets.ts`: `wrapBundle` and its load-time duplicate assert.
5. `packages/rex-codegen/test/helpers.ts`: `luaToolSkip`, `runCmd` and `makeShortTempDir`. Read only: TASK-07 owns this file.

Coding standards: `AGENTS.md` at the repository root (section "Verification gates"), with the root Biome 2.6.9 and TypeScript 7.0.2 configuration.

Work notes:

- AC-1, AC-4, AC-5 and AC-6 passed review at b0c67df. Keep their tests and assertions as they are.
- Start the tracer from the library source in the 2026-12-04 ask-32 amendment below; it is the probed source. Build it once per test run. Start each traced engine process so the test knows its pid (`Bun.spawn(...).pid`, or the `pid` in the printed JSON summary).
- Write the skip gate inline in engine.e2e.test.ts (`process.env.CI === "true" && process.platform !== "darwin"`). Do not add it to helpers.ts.
- The base-collision case needs no Rex. Do not wrap it in `luaToolSkip`.
- Do not edit `conformance.ts`, `helpers.ts` or any network module file. Other tasks own them.
- Cycle 2's independent `REX_AUTOSTART=0 bun test` run failed 3 network-module cases (U-TASK-03-3; the orchestrator owns it). Run the full root suite once before handoff, attach its log, and report any failure as you find it, with no edit outside this task's files.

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
- The launch tracer relies on Bun's signature keeping `com.apple.security.cs.allow-dyld-environment-variables` (Bun 1.4.2 has it). A Bun build without it ignores DYLD_INSERT_LIBRARIES; the clean runs then trace no engine line and the case fails, not passes. CI (ubuntu-24.04) skips the case, so the launch rule's proof is the local macOS receipt.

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

### 2026-12-04: AC-2 and AC-3 refined after three attempts (ask-32, refine)

Source: the attempts_due decision `attempts_due:TASK-03:2026-12-04T21:58:13.573784Z` (implementer 01a24311-58b5-7131-a4ff-59775bc2b31d, then review cycles 1 and 2, both NEEDS_FIXES, at 9369a81 and b0c67df) and triage-1 (route `contract`, target AC-3 and TC-3).

**Choice: refine.**

- Why not split: a split keeps only code that passed its checks on its own. AC-1 and AC-4 to AC-6 passed at b0c67df, but they run through the same generate and --check entry points (`run` and `render` in engine.ts) that still accept a bundle Rex refuses (F-TASK-03-5). The triage found no slice that lands without those entry points, so there is no seam to split at.
- Why refine: AC-3 failed twice for a contract reason, not a code reason. "Start no `bun build` child" named no set of launches, so each review found a route the test did not watch: PATH lookups in cycle 1 (F-TASK-03-4), then `Bun.$` in cycle 2 (F-TASK-03-6, U-TASK-03-2). Hooking one more API proves only that API. The refined rule lists the launches the engine owns, observes every launch at the C library, and says what it does not promise. The probe below shows the b0c67df engine already starts only the launches the rule allows. AC-2 already required refusing duplicates in a bundle with base_lua; the refinement says what a base action name is and makes both commands' failure part of the check.

What changed:

- AC-3: the last sentence now carries the launch rule: four kinds of engine-owned launch, the one allowed argv rewrite, everything else forbidden, a binary scan, and a stop rule. Its must_observe adds the tracer, the trace fixture with positive controls and the classifier, six failing controls, the binary scan and the skip gate. Its must_not_observe adds an empty clean trace and a forbidden line in a clean run. Its verification_service adds the tracer.
- AC-2: the duplicate refusal includes base_lua, with a closed definition of a base action name and a stop rule. Its must_observe adds three base-collision checks that need no Rex.
- Write paths: added `packages/rex-codegen/test/fixtures/launch-trace.c` (the tracer source) to `> Files:` and `guardrails.write_allowed`.
- Added `## Agent instructions` and one risk.

How a reviewer judges a launch finding against AC-3: the finding must show either a direct child of the engine process that the trace records and the classifier calls owned although the rule forbids it, or a launch through posix_spawn, posix_spawnp, execve, fork or vfork that the trace misses. A route the trace records is already judged by the classifier. A launch by an owned child is outside the rule.

Probe record, 2026-12-04, on this Mac (macOS 26.4.1, build 25E253, an admin user; no sudo, SIP unchanged, nothing installed):

- `codesign -dv --entitlements - ~/.bun/bin/bun` (Bun 1.4.2): hardened runtime with `com.apple.security.cs.allow-dyld-environment-variables` and `com.apple.security.cs.disable-library-validation`, so dyld loads DYLD_INSERT_LIBRARIES into Bun with no SIP change.
- `xcrun --find clang` resolves Xcode's clang. `xcrun clang -dynamiclib -O2 -Wall -o launch-trace.dylib launch-trace.c` built the library below, with one warning that vfork is deprecated.
- Route probe: a Bun script started with the library traced 11 of 11 launches under its own pid: Bun.spawn (absolute path and PATH name), Bun.spawnSync (absolute), Bun.$ (absolute, PATH name, and with `.env({})`), and node:child_process spawnSync, execSync, execFileSync, spawnSync with `shell: true`, and exec. All went through posix_spawn; the shell routes show `/bin/sh -c ...` as the direct child.
- Engine probe against the b0c67df CLI: `bun [--preload <control>] packages/rex-codegen/src/cli.ts generate --config <project>/rex-codegen.toml [--check]`, with one openrpc-discover input, one module input reporting services `one` and `two`, and the classifier in AC-3. Clean generate exited 0 with 2 engine launches (`<bun> --no-env-file <project>/fixture`, `<project>/module`) and 0 forbidden. Clean --check exited 0 with 44 engine launches (the discover child, the module child, and 21 conformance children for each of `one` and `two`) and 0 forbidden. Each failing control (Bun.spawnSync by PATH name, Bun.spawnSync by process.execPath, Bun.$ by process.execPath) added exactly 1 forbidden line, `... build --help`, in generate and in --check: 6 of 6. A rerun with an `after_all_write = ["./hook"]` hook added `<project>/hook` to the clean generate trace (3 engine launches) and nothing to the clean --check trace; both stayed at 0 forbidden. No line came from another pid, because the engine starts its children with an empty environment.
- Not probed: Linux. The trace case skips on CI (ubuntu-24.04) under the gate in AC-3.

Library source as probed (sha256 `342bbef93af1da07e7914438140400aa78a061375dca3c97fa1979214c711306`):

```c
// Records every process-creation call made through the C library by the
// process that loads it (DYLD_INSERT_LIBRARIES). One line per call, written
// before the real call so a failed or denied launch is still recorded:
//   <pid>\t<call>\t<path>\t<argv[0]>\x1f<argv[1]>...\n
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define INTERPOSE(replacement, original) \
  __attribute__((used)) static struct { const void *r; const void *o; } \
  interpose_##original __attribute__((section("__DATA,__interpose"))) = { \
    (const void *)(unsigned long)&replacement, (const void *)(unsigned long)&original };

static void record(const char *call, const char *path, char *const argv[]) {
  const char *file = getenv("LAUNCH_TRACE_FILE");
  if (!file) return;
  char line[16384];
  int n = snprintf(line, sizeof line, "%d\t%s\t%s\t", getpid(), call, path ? path : "");
  for (int i = 0; argv && argv[i] && n < (int)sizeof line - 2; i++)
    n += snprintf(line + n, sizeof line - n, "%s%s", i ? "\x1f" : "", argv[i]);
  if (n > (int)sizeof line - 2) n = sizeof line - 2;
  line[n++] = '\n';
  int fd = open(file, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600);
  if (fd < 0) abort(); // an unrecordable launch must not pass silently
  write(fd, line, n);
  close(fd);
}

static int t_posix_spawn(pid_t *pid, const char *path, const posix_spawn_file_actions_t *fa,
                         const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawn", path, argv);
  return posix_spawn(pid, path, fa, attr, argv, envp);
}
static int t_posix_spawnp(pid_t *pid, const char *file, const posix_spawn_file_actions_t *fa,
                          const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawnp", file, argv);
  return posix_spawnp(pid, file, fa, attr, argv, envp);
}
static int t_execve(const char *path, char *const argv[], char *const envp[]) {
  record("execve", path, argv);
  return execve(path, argv, envp);
}
static pid_t t_fork(void) {
  record("fork", "", NULL);
  return fork();
}
static pid_t t_vfork(void) {
  record("vfork", "", NULL);
  return fork(); // a wrapper cannot return through vfork safely
}
INTERPOSE(t_posix_spawn, posix_spawn)
INTERPOSE(t_posix_spawnp, posix_spawnp)
INTERPOSE(t_execve, execve)
INTERPOSE(t_fork, fork)
INTERPOSE(t_vfork, vfork)
```

Not changed: the objective; AC-1, AC-4, AC-5 and AC-6 and their checks; the first three sentences of AC-3; every verify command; the test criteria table; the `reproduction` fixture; the Rex 1.0.1 pin and its isolation terms (ask-28); the Rex-on-CI convention (Rex-backed cases use `luaToolSkip(REX_BIN)` from packages/rex-codegen/test/helpers.ts, skipped only when CI=true, Rex is absent and REQUIRE_REX is not 1); the dependencies on TASK-01 and TASK-02; the AGENT line. No assertion that b0c67df proves is lowered: the existing AC-3 cases, `observeLaunches` and the duplicate-prefix check stay.

For the next agent: TASK-04 depends on this task and has not started. Its usage and just loaders will add their own launches; AC-3 does not judge them.
