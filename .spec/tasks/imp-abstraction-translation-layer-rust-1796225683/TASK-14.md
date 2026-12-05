# TASK-14: Carry each method's credential groups into its own Rex action, and add generate --release

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-03 (needs its landed engine.ts and cli.ts generate and --check entry points, which this task changes), TASK-06 (needs its landed network-module.ts module-run, env ref groups and release compile, which this task changes), TASK-12 (needs its landed check-mode comparison of each release binary with its SHA-256 record, which `--check --release` runs)
> Files: packages/action-network-client-generator/src/network-module.ts, packages/rex-codegen/src/module-protocol.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/model.ts, packages/rex-codegen/src/cli.ts, packages/rex-codegen/test/network-module.e2e.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T7: the production gaps TASK-07's end-to-end proof found, ask-38)

## Context

TASK-07, the sprint's end-to-end proof, is blocked on two gaps in landed production code (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-07/cycle-1.blocked.json`). Both are outside TASK-07's write paths, and no pending task owns the files. This task closes both, and a third gap the planner's probe found on the way. **TASK-07 waits on this task.** It runs again only after TASK-14 lands, with its acceptance assertions unchanged.

**Gap 1: credential groups are service-wide, so Identity's bind is not checked in Lua (TASK-07 AC-4).** A generated Rex action checks, in Lua before `rex.exec`, that each of its env ref groups has a set, non-empty variable (`R.check_env_groups`, called at packages/rex-codegen/src/plugins/rex-lua/runners.ts:550). The network module computes one list of groups per service: the intersection of what every method needs (packages/action-network-client-generator/src/network-module.ts:895). The engine (packages/rex-codegen/src/engine.ts:132) and the model (packages/rex-codegen/src/model.ts:263) give that one list to every action. Identity's health needs no credential, so the intersection holds only the URL ref, and bind's device-secret ref is never checked in Lua. With that ref unset or empty, Rex 1.0.1 runs the CLI, and the CLI refuses: `{"ok":false,"error":"config_refused","rpc_code":-32092}`, with 0 HTTP requests. TASK-07's AC-4 needs the refusal in Lua, before exec, while health stays callable with no credentials.

The fix: the module protocol carries each method's own groups. `env_ref_groups` keeps its meaning, the groups every method needs, so the Python example and every existing response stay valid. A new optional member, `method_env_ref_groups`, maps a method name to the groups that method needs beyond `env_ref_groups`. The engine checks it, and the model appends a method's own groups to the service's groups for that action alone.

**Gap 2: `generate --release` does not exist (TASK-07 AC-6).** cli.ts:18 rejects the flag (`Unknown option '--release'`, exit 1), and the engine never sets `release` in the module request (engine.ts:56-65), so the schema default `release: false` always goes out. The network module already compiles binaries when it receives `release: true` with `compile = true` (network-module.ts:1326).

**Gap 3, found by the planner's probe: the network module cannot compile when the engine runs it.** The engine starts every module with an empty environment (`env: {}` in `readChildLine`, packages/rex-codegen/src/loaders/openrpc-discover.ts:43). The network module runs its compile as `bun build --compile ...` (`resolveCompileArgs`, packages/action-network-client-generator/src/builder.ts:71), so the child looks `bun` up on PATH and finds nothing: module-run writes `Executable not found in $PATH: "bun"` to stderr and exits 1. Through the engine, `generate --release` then fails in about 0.1 s with `input identity: module identity: child exited unsuccessfully or timed out`. TASK-07's AC-5 did not see this, because it called module-run directly with the test's full environment. The fix: `compileCliBinary` runs the same arguments with the module's own Bun, `process.execPath`, in place of `bun`. builder.ts and `resolveCompileArgs` stay unchanged.

**Why one task.** All three gaps touch engine.ts or network-module.ts, so one task keeps two tasks off the same lines.

**Write paths, and why each one:**

| File | Why |
|---|---|
| packages/action-network-client-generator/src/network-module.ts | Reports `method_env_ref_groups` (its response type, its closed response schema and `computeServiceEnvRefGroups`), and compiles with `process.execPath` |
| packages/rex-codegen/src/module-protocol.ts | The closed `clever-girl-module/v1` service entry accepts the optional `method_env_ref_groups` |
| packages/rex-codegen/src/engine.ts | Refuses an unknown method name or an undeclared ref in it, passes it to the model, sends `release` in the module request, and lets `generate()` take `release` |
| packages/rex-codegen/src/model.ts | `openRpcToCliModel` appends a method's own groups after the service's groups, for that action only |
| packages/rex-codegen/src/cli.ts | Accepts `--release` with generate and --check, and refuses it with --watch |
| packages/rex-codegen/test/network-module.e2e.test.ts (new) | The three tests that prove AC-1 and AC-2 |

**Rules kept intact.** TASK-03's declared-action-names rule (ask-36: the engine compares only the names plugins declare and reads no name from Lua) and TASK-04's mise separator rule (ask-37) do not change. This task does not touch the rex-lua plugin, presets.ts or the usage and just loaders, and the argv models those loaders build do not go through `openRpcToCliModel`. The openrpc and openrpc-discover loaders pass no per-method groups, so their actions do not change either.

For the pinned decisions D1-D19 and T7's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Each module action checks its own method's credential refs in Lua. The closed `clever-girl-module/v1` service entry gains one optional member, `method_env_ref_groups`: an object from method name to a list of env ref groups (each group a non-empty list of env var names), naming the groups that method needs beyond the service's `env_ref_groups`. A response without it, such as the Python example's, reads as `{}`. Each generated action checks in Lua, before `rex.exec`, exactly its service's `env_ref_groups` followed by its own method's entry, in that order. In generate and in --check, before any write, the engine refuses a key that names no method of that service's document (`<service_id>: method_env_ref_groups names unknown method <name>`) and a name that is not declared as a ref in that input's module_config (`<service_id>: undeclared environment ref <name>`, the existing message). The network module keeps `env_ref_groups` as the groups every method needs, and reports for each method that needs more exactly its own groups that are not in `env_ref_groups`, in the order it builds them now: the url ref, the method's effective auth, each non-optional header in name order, then its after_success hooks in config order. A method that needs nothing more gets no key. For the Identity contract (packages/action-network-client-generator/test/fixtures/identity.openapi.json with `url = { env = "CHAIN_IDENTITY_URL" }` and the operation_auth and four after_success hooks of TASK-07's identity config), module-run reports `env_ref_groups` `[["CHAIN_IDENTITY_URL"]]` and `method_env_ref_groups` `{"bind":[["IDENTITY_DEVICE_SECRET_FILE"],["IDENTITY_BADGE_FILE"],["IDENTITY_REFRESH_TOKEN_FILE"]],"close":[["IDENTITY_BADGE_FILE"],["IDENTITY_REFRESH_TOKEN_FILE"]],"refresh":[["IDENTITY_REFRESH_TOKEN_FILE"]]}`. Through a rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), `identity_bind` with IDENTITY_DEVICE_SECRET_FILE unset, and again set to "", is refused with exactly `{"ok":false,"error":"config_refused","reason":"missing_env_ref"}`: the Lua refusal, with no `rpc_code` because the CLI never ran. The loopback server receives no request for it. `identity_health` returns `{"ok":true}` with exactly one `GET /health` in each of those servers and in a third where none of the three credential refs is set. Every test in the new file passes its own deadline: the sum of the caps of the child processes it awaits one after another, plus 30_000 ms, the rule TASK-13 set for network-module.test.ts. Stop rule: this criterion covers the Lua check before exec, that is, which env refs must be set and non-empty. It promises nothing about the CLI's own checks after exec (a credential file's mode, owner, size or content, or a token file that close removed: those stay the CLI's -32092, as TASK-07's refresh-after-close expects), about modules other than the network module reporting per-method groups, or about the openrpc, openrpc-discover, usage and just loaders, whose actions do not change. A finding about any of these is not a finding against this task.
- [ ] AC-2: `generate --release` forwards release, and only an explicit release with compile = true writes binaries. packages/rex-codegen/src/cli.ts accepts `--release` with generate and with --check, and refuses it with --watch (exit 1, `Use --release with generate or --check, not --watch`, nothing written). A run with `--release` sends `release: true` in every module request; every other run sends `release: false`, as now. For the network module, `generate --release` with compile = true writes `dist/<binary>` (mode 0755) and `dist/<binary>.sha256`, and the Lua it writes runs that binary. Plain generate and --check write no file under dist/, and their Lua runs the emitted script. With compile = false, `--release` writes no binary either. `--check --release` after `generate --release` exits 0 and leaves the binary's mtime unchanged. The network module compiles with its own Bun (`process.execPath`), not `bun` looked up on PATH, because the engine starts every module with an empty environment. The compiled binary, run with an empty environment, answers `rpc.discover` with the emitted document, and its `health` call reaches the loopback server exactly once. Every test in the new file passes its own deadline, as AC-1 states. Stop rule: this criterion promises nothing about how long a compile takes, about compile_target or cross-compilation, about modules other than the network module (they receive `release` and decide for themselves; the Python example ignores it), or about binaries an earlier release run left in dist/ (a later plain generate leaves them in place, and a plain --check then reports Lua drift, because its Lua names the script). A finding about any of these is not a finding against this task.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Each Identity action checks in Lua its service's groups plus its own method's groups: bind refuses an unset or empty device-secret ref before exec with 0 HTTP requests, health runs with no credential ref set, and the engine refuses an unknown method or undeclared ref in method_env_ref_groups. | AC-1 | `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | generate --release sends release: true; only a release run with compile = true writes dist/ binaries and Lua that runs them; plain generate and --check write none; the network module compiles with its own Bun. | AC-2 | `bun test packages/rex-codegen/test/network-module.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-14",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-03, TASK-04, TASK-06, TASK-12 and TASK-13 landed (planned on 7c4f2dc). The network module reports one env_ref_groups list per service, the intersection of what every method needs (network-module.ts:895), and the engine (engine.ts:132) and model (model.ts:263) give that list to every action, so Identity's bind is not checked in Lua for its device secret. cli.ts rejects `--release`, and the engine never sets `release` in the module request. The network module compiles with `bun` from PATH while the engine starts modules with an empty environment. packages/rex-codegen/test/network-module.e2e.test.ts does not exist.",
   "seed_method": "cli",
   "records": [
    "`shasum -a 256 packages/rex-codegen/src/engine.ts packages/rex-codegen/src/cli.ts packages/rex-codegen/src/model.ts packages/rex-codegen/src/module-protocol.ts packages/action-network-client-generator/src/network-module.ts` prints, in that order, `dfb6bfdd5408e1293a299e9c055de62d7363107845c66d29fe65c88adecf7a15`, `69450027843844b4a95868ba6b9f9fbeaf451031156a66831ff5911f8a26ca83`, `64895a3fd1b09ba41d3d0aaf206f40052750fb4a547e294ce0b50ebf01fd2072`, `3b1b12f502a18aa85e846fac59c254702b3ef13f2aab6cac25d0b221dfb912f4` and `286368d7109906d2b25b872f4cafd9a0f9319d2af2074022ec02e97af059e365`",
    "`test -f packages/rex-codegen/test/network-module.e2e.test.ts` exits 1",
    "`grep -c method_env_ref_groups packages/rex-codegen/src/module-protocol.ts` prints 0 (exit 1)",
    "after `bun install --frozen-lockfile`, `bun packages/rex-codegen/src/cli.ts generate --release` prints `Unknown option '--release'` and exits 1",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag); `bun --version` prints 1.4.2"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/network-module.ts",
   "packages/rex-codegen/src/module-protocol.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/src/model.ts",
   "packages/rex-codegen/src/cli.ts",
   "packages/rex-codegen/test/network-module.e2e.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) loading the generated bundle; the real generator CLI with real network module-run children; the emitted Identity CLI as a real child per call; a loopback Bun.serve Identity server counting requests",
   "scenario": {
    "id": "TASK-14.AC-1",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) loading the generated bundle; the real generator CLI with real network module-run children; the emitted Identity CLI as a real child per call; a loopback Bun.serve Identity server counting requests",
    "negative_control": {
     "would_fail_if": [
      "the fix is absent (the start state): with IDENTITY_DEVICE_SECRET_FILE unset, `identity_bind` is refused by the CLI after exec as `{\"ok\":false,\"error\":\"config_refused\",\"rpc_code\":-32092}`, not in Lua, and the test fails at its refusal assertion",
      "the engine drops the per-method groups (`methodEnvRefGroups: {}`): the same CLI refusal with `rpc_code: -32092`, and the test fails",
      "the per-method groups are applied to every action of the service: `identity_health` is refused in Lua with the device secret unset (`exit=1`, `http=[]`), and the test fails",
      "the engine ignores a method_env_ref_groups key that names no method, or a name in it that module_config does not declare: generate exits 0 and writes actions.lua, and the engine test fails",
      "the network module reports bind's groups inside env_ref_groups, or reports none for bind: the module-run assertion fails"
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
        "on the start tree, write the new test file exactly as agent instruction 3 gives it, then run `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-1\"` and keep the log: watch it exit 1 with 2 fail, the Rex test at the identity_bind refusal (received `\"rpc_code\": -32092` in place of `\"reason\": \"missing_env_ref\"`) and the engine test at `Unknown property \"method_env_ref_groups\" is not allowed`; this is the RED",
        "make the production change of agent instruction 4 and run `./node_modules/.bin/biome check --write` on the six files",
        "run `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-1\"` on the clean candidate twice, then once more with `--timeout 1` before `-t`",
        "on two disposable copies of the candidate, apply agent instruction 5's AC-1 controls (per-method groups dropped; per-method groups applied service-wide), run `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-1\"` in each, keep both logs and never commit a mutation",
        "run the regression filters `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2|AC-3\"` and `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts` on the clean candidate"
       ]
      },
      "end_state": {
       "must_observe": [
        "`REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-1\"` exits 0 with `2 pass` and `0 fail`, twice, and again with `--timeout 1`",
        "the log holds `AC-1 device secret unset: identity_bind exit=1 error={\"ok\":false,\"error\":\"config_refused\",\"reason\":\"missing_env_ref\"} http=0` and the same line for `device secret empty`",
        "the log holds `identity_health exit=0` with `http=[\"GET /health\"]` for `device secret unset`, `device secret empty` and `no credentials`",
        "the log holds `AC-1 module-run env_ref_groups=[[\"CHAIN_IDENTITY_URL\"]]` with the bind, close and refresh entries AC-1 lists and no health key, and an `AC-1 Lua env groups` line in which bind has four groups and health has only `{ { \"CHAIN_IDENTITY_URL\" } }`",
        "the engine test logs `exit=1` for both cases in generate and in --check, with `method_env_ref_groups names unknown method nope` and `undeclared environment ref UNDECLARED_TOKEN`, and no actions.lua is written",
        "the RED log, from the start tree, exits 1 with the Rex test failing on `\"rpc_code\": -32092` where `\"reason\": \"missing_env_ref\"` was expected",
        "control logs: with per-method groups dropped, identity_bind is refused with `rpc_code: -32092` and the run exits 1; with them applied service-wide, identity_health is refused (`exit=1`, `http=[]`) and the run exits 1",
        "the engine.e2e.test.ts and inputs.e2e.test.ts regression runs exit 0 with `0 fail`: TASK-03's declared action names (ask-36) and module checks, and TASK-04's mise separator rule (ask-37), module runner and Python module, are unchanged"
       ],
       "must_not_observe": [
        "`grep -c method_env_ref_groups packages/rex-codegen/src/module-protocol.ts` printing 0 on the candidate (the start state: the protocol carries no per-method groups)",
        "an identity_bind refusal on the candidate that carries `rpc_code` (the CLI ran)",
        "a request at the loopback server during an identity_bind refusal",
        "identity_health refused in any of the three Rex servers",
        "`this test timed out after 1ms` or `a beforeEach/afterEach hook timed out for this test` in the `--timeout 1` run"
       ]
      }
     }
    ]
   },
   "text": "Each module action checks its own method's credential refs in Lua. The closed `clever-girl-module/v1` service entry gains one optional member, `method_env_ref_groups`: an object from method name to a list of env ref groups (each group a non-empty list of env var names), naming the groups that method needs beyond the service's `env_ref_groups`. A response without it, such as the Python example's, reads as `{}`. Each generated action checks in Lua, before `rex.exec`, exactly its service's `env_ref_groups` followed by its own method's entry, in that order. In generate and in --check, before any write, the engine refuses a key that names no method of that service's document (`<service_id>: method_env_ref_groups names unknown method <name>`) and a name that is not declared as a ref in that input's module_config (`<service_id>: undeclared environment ref <name>`, the existing message). The network module keeps `env_ref_groups` as the groups every method needs, and reports for each method that needs more exactly its own groups that are not in `env_ref_groups`, in the order it builds them now: the url ref, the method's effective auth, each non-optional header in name order, then its after_success hooks in config order. A method that needs nothing more gets no key. For the Identity contract (packages/action-network-client-generator/test/fixtures/identity.openapi.json with `url = { env = \"CHAIN_IDENTITY_URL\" }` and the operation_auth and four after_success hooks of TASK-07's identity config), module-run reports `env_ref_groups` `[[\"CHAIN_IDENTITY_URL\"]]` and `method_env_ref_groups` `{\"bind\":[[\"IDENTITY_DEVICE_SECRET_FILE\"],[\"IDENTITY_BADGE_FILE\"],[\"IDENTITY_REFRESH_TOKEN_FILE\"]],\"close\":[[\"IDENTITY_BADGE_FILE\"],[\"IDENTITY_REFRESH_TOKEN_FILE\"]],\"refresh\":[[\"IDENTITY_REFRESH_TOKEN_FILE\"]]}`. Through a rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), `identity_bind` with IDENTITY_DEVICE_SECRET_FILE unset, and again set to \"\", is refused with exactly `{\"ok\":false,\"error\":\"config_refused\",\"reason\":\"missing_env_ref\"}`: the Lua refusal, with no `rpc_code` because the CLI never ran. The loopback server receives no request for it. `identity_health` returns `{\"ok\":true}` with exactly one `GET /health` in each of those servers and in a third where none of the three credential refs is set. Every test in the new file passes its own deadline: the sum of the caps of the child processes it awaits one after another, plus 30_000 ms, the rule TASK-13 set for network-module.test.ts. Stop rule: this criterion covers the Lua check before exec, that is, which env refs must be set and non-empty. It promises nothing about the CLI's own checks after exec (a credential file's mode, owner, size or content, or a token file that close removed: those stay the CLI's -32092, as TASK-07's refresh-after-close expects), about modules other than the network module reporting per-method groups, or about the openrpc, openrpc-discover, usage and just loaders, whose actions do not change. A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-2\"",
   "test_tier": "integration",
   "verification_service": "the real generator CLI with real network module-run children, a real `bun build --compile`, the compiled Identity binary run as a child, and a loopback Bun.serve Identity server counting requests",
   "scenario": {
    "id": "TASK-14.AC-2",
    "test_tier": "integration",
    "verification_service": "the real generator CLI with real network module-run children, a real `bun build --compile`, the compiled Identity binary run as a child, and a loopback Bun.serve Identity server counting requests",
    "negative_control": {
     "would_fail_if": [
      "the fix is absent (the start state): `generate --release` exits 1 with `Unknown option '--release'`, and the test fails at its third step",
      "cli.ts parses `--release` but the engine does not send it (the `release,` line removed from the module request): `generate --release` exits 0 with dist/ empty and Lua that names the script, and the test fails",
      "the network module compiles with `bun` looked up on PATH (the start state of compileCliBinary): `generate --release` exits 1 with `module identity: child exited unsuccessfully or timed out`, because the engine starts the module with an empty environment",
      "cli.ts sends `release: true` on every run: plain generate writes dist/identity, and the test fails at its first step",
      "check mode rebuilds or rewrites the binary: its mtime changes after `--check --release`, and the test fails"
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
        "on the start tree, with the new test file written as agent instruction 3 gives it, run `bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-2\"` and keep the log: watch it exit 1 at its third step, `AC-2 --release exit=1 ... Unknown option '--release'`; this is the RED",
        "make the production change of agent instruction 4 (the same commit as AC-1's)",
        "run `bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-2\"` on the clean candidate twice, then once more with `--timeout 1` before `-t`",
        "on three disposable copies of the candidate, apply agent instruction 5's AC-2 controls (release not sent; compile through PATH; release always sent), run `bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-2\"` in each, keep the three logs and never commit a mutation",
        "run the regression filters `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-2|TASK-12 binary hash\"` and `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` on the clean candidate"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/network-module.e2e.test.ts -t \"AC-2\"` exits 0 with `1 pass` and `0 fail`, twice, and again with `--timeout 1`",
        "the log holds, in order: `AC-2 generate exit=0 dist=[] command=<dir>/generated/cli/index.ts`, `AC-2 --check exit=0 dist=[] command=<dir>/generated/cli/index.ts`, `AC-2 --release exit=0 dist=[\"identity\",\"identity.sha256\"] command=<dir>/dist/identity`, `AC-2 --check --release exit=0 dist=[\"identity\",\"identity.sha256\"] command=<dir>/dist/identity` and `AC-2 --release --watch exit=1` with `Use --release with generate or --check, not --watch`",
        "the log holds `AC-2 compiled binary health: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}} http=[\"GET /health\"]` and `AC-2 compile=false --release dist=[]`",
        "the RED log, from the start tree, exits 1 at `AC-2 --release exit=1` with `Unknown option '--release'`",
        "control logs: release not sent gives `AC-2 --release exit=0 dist=[]` and exit 1; compile through PATH gives `AC-2 --release exit=1` with `module identity: child exited unsuccessfully or timed out` and exit 1; release always sent gives `AC-2 generate exit=0 dist=[\"identity\",\"identity.sha256\"]` and exit 1",
        "the network-module.test.ts and engine.e2e.test.ts regression runs exit 0 with `0 fail` (TASK-06's compile, TASK-12's binary hash check, and the engine module that requires `release: false` on plain runs)"
       ],
       "must_not_observe": [
        "a file under dist/ after plain generate or --check",
        "a changed binary mtime after `--check --release`",
        "the compile-through-PATH control passing (exit 0)",
        "`this test timed out after 1ms` or `a beforeEach/afterEach hook timed out for this test` in the `--timeout 1` run"
       ]
      }
     }
    ]
   },
   "text": "`generate --release` forwards release, and only an explicit release with compile = true writes binaries. packages/rex-codegen/src/cli.ts accepts `--release` with generate and with --check, and refuses it with --watch (exit 1, `Use --release with generate or --check, not --watch`, nothing written). A run with `--release` sends `release: true` in every module request; every other run sends `release: false`, as now. For the network module, `generate --release` with compile = true writes `dist/<binary>` (mode 0755) and `dist/<binary>.sha256`, and the Lua it writes runs that binary. Plain generate and --check write no file under dist/, and their Lua runs the emitted script. With compile = false, `--release` writes no binary either. `--check --release` after `generate --release` exits 0 and leaves the binary's mtime unchanged. The network module compiles with its own Bun (`process.execPath`), not `bun` looked up on PATH, because the engine starts every module with an empty environment. The compiled binary, run with an empty environment, answers `rpc.discover` with the emitted document, and its `health` call reaches the loopback server exactly once. Every test in the new file passes its own deadline, as AC-1 states. Stop rule: this criterion promises nothing about how long a compile takes, about compile_target or cross-compilation, about modules other than the network module (they receive `release` and decide for themselves; the Python example ignores it), or about binaries an earlier release run left in dist/ (a later plain generate leaves them in place, and a plain --check then reports Lua drift, because its Lua names the script). A finding about any of these is not a finding against this task."
  }
 ]
}
-->

## Out of scope

- TASK-07's files: packages/rex-codegen/test/helpers.ts, network-chain.e2e.test.ts, home-one.e2e.test.ts and its fixtures. TASK-07 owns them and runs after this task. The new test uses helpers.ts read-only.
- builder.ts and `resolveCompileArgs`. The legacy network-client builder keeps its argv; only network-module.ts's compile call changes.
- The emitted CLI's own credential checks in jsonrpc-cli.ts (file mode, owner, size, content, a removed token file). They stay as TASK-06 set them.
- The rex-lua plugin, runners, preflight, presets.ts, and the openrpc, openrpc-discover, usage and just loaders.
- `--watch` with `--release`, which this task refuses rather than supports.
- The docs. TASK-08 writes them after TASK-07.

## Risks

- A release generate runs `bun build --compile` inside the module child, and the engine kills that child at the input's `timeout_ms`, 10_000 ms by default. In the probe, a whole release generate took about 0.2 s on this Mac, but a cold or busy host can take longer. The new test sets `timeout_ms = 120000` on its module inputs. TASK-07's identity config sets no `timeout_ms`, so TASK-07 should set it on any input it generates with `--release`.
- The first launch of a freshly written Bun script can take seconds on a busy host. In the probe, one start-tree run of the engine test hit the module's 10 s default deadline, and another took 4.4 s where the rest took about 0.3 s. Its inline module's input therefore also sets `timeout_ms = 120000`.
- The Lua refusal carries `reason: "missing_env_ref"` and no `rpc_code`, and the CLI's refusal carries `rpc_code: -32092`. TASK-07 tells the two apart this way, so neither shape may change.
- `method_env_ref_groups` is a new member of the module protocol, and `--release` a new generator option. TASK-08's docs should describe both. The Python example's response stays without the new member, so the byte-for-byte walkthrough TASK-08 plans does not change.
- A release run leaves its binaries in dist/. A later plain generate leaves them in place, and a plain --check then reports Lua drift, because its Lua names the script. Use `--check --release` for a release tree.
- Each compiled binary is about 59 MB. The test removes its temp dirs in `afterEach`.

## Verification posture

Per the Supreme Rule, this task is complete only when each AC is verified against real services: a real isolated Rex 1.0.1 server, the real generator CLI, real network module-run children, the emitted CLI and a real compiled binary as child processes, and a real loopback HTTP server. A criterion whose proof is a stub, a skip, or a mocked process, filesystem or HTTP server is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN log paths, the control logs, and the lines that show the real services ran (the `rex 1.0.1` line, the `AC-1 ...: identity_bind` and `identity_health` lines, the `AC-2 compiled binary health` line). Every RED, GREEN and control log records `git rev-parse HEAD`, `git status --porcelain`, `bun --version` and the first line of `rex version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

**The root run to attach.** After every focused verify passes, run the five AGENTS.md gates once on the clean candidate, from the repository root: `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `REX_AUTOSTART=0 bun test` and `bash scripts/check-workflows.sh`. Attach that log as the root run. Every gate exits 0, and `REX_AUTOSTART=0 bun test` reports `0 fail`. Do not pin its test count: other tasks may land tests first.

## Agent instructions

1. Start from the trunk. Check the base: the `shasum -a 256` record in the contract's `reproduction` fixture prints the five hashes it lists, and `test -f packages/rex-codegen/test/network-module.e2e.test.ts` exits 1. If a hash differs, another change landed in that file: report it under `deviations`, apply instruction 4's change by meaning rather than by line, and keep every check.
2. Write the test first, then the RED logs, on the unchanged production files:
   - Write packages/rex-codegen/test/network-module.e2e.test.ts exactly as instruction 3 gives it, then run `./node_modules/.bin/biome check --write packages/rex-codegen/test/network-module.e2e.test.ts` (it changes nothing).
   - AC-1 RED: `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts -t "AC-1"` exits 1 with 2 fail. The Rex test fails at the identity_bind refusal with `"rpc_code": -32092` received where `"reason": "missing_env_ref"` was expected, after the line `AC-1 device secret unset: identity_bind exit=1 error={"ok":false,"error":"config_refused","rpc_code":-32092} http=0`. The engine test fails with `Unknown property "method_env_ref_groups" is not allowed`.
   - AC-2 RED: `bun test packages/rex-codegen/test/network-module.e2e.test.ts -t "AC-2"` exits 1 with 1 fail, at `AC-2 --release exit=1 ... Unknown option '--release'`.
   - If the candidate is already committed, rebuild the start state in the task worktree for the RED: `git checkout <start commit> -- <the five production files>`, keep the new test file, write the RED logs, then `git checkout HEAD -- <the five production files>` and confirm `git status --porcelain` prints nothing. Never commit the start files.
3. The test file. The planner's probe ran it as is (sha256 `020aee9409de942ad959375e810bebf3f09a90e3732174df80ee76ca1c368ee3`, Biome clean). Each deadline follows TASK-13's rule, which the comment above `afterEach` states: the engine test runs 4 generates (630_000), the Rex test runs `rex version`, 1 generate, `rex config check`, 3 isolated servers, 5 `rex do` calls and 1 module-run (720_000), and the release test runs 6 generates and 2 binary calls (1_050_000). If you add a child process to a test, raise its deadline by that child's cap.

```ts
import { afterEach, expect, test } from "bun:test";
import { chmod, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  cleanupTempDir,
  luaToolSkip,
  makeShortTempDir,
  PACKAGE_ROOT,
  parseLuaActionError,
  REPO_ROOT,
  REX_BIN,
  requireRexBin,
  requireToolVersion,
  runCmd,
  runRexConfigCheck,
  startIsolatedRex,
  unwrapRexStringStdout,
} from "./helpers.ts";

const dirs: string[] = [];
const servers: { stop: (force?: boolean) => unknown }[] = [];
const cli = join(PACKAGE_ROOT, "src/cli.ts");
const networkCli = join(REPO_ROOT, "packages/action-network-client-generator/src/cli.ts");
const identityOpenApi = join(
  REPO_ROOT,
  "packages/action-network-client-generator/test/fixtures/identity.openapi.json",
);
const json = JSON.stringify;
const GENERATE_CAP_MS = 150_000;
const BIND_ARGS = { role: "reviewer", roleVersion: "abcdef0" };

// TASK-14: every test passes its own deadline: the sum of the caps of the child processes it
// awaits one after another (generate 150_000 ms, module-run 120_000 ms, runCmd 60_000 ms, an
// isolated Rex start and stop 60_000 ms, rex do and rex config check 30_000 ms) plus 30_000 ms
// for its in-process work. This hook gets 30_000 ms to stop loopback servers and remove temp dirs.
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
}, 30_000);

/** Loopback HTTP for Identity's routes: GET /health answers {"ok":true}; anything else 401. */
function identityServer() {
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      seen.push(`${request.method} ${pathname}`);
      return pathname === "/health"
        ? Response.json({ ok: true })
        : Response.json({ error: "unauthorized" }, { status: 401 });
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, seen };
}

const IDENTITY_MODULE_CONFIG = (compile: boolean) => ({
  target: "generated",
  dist_dir: "dist",
  compile,
  url: { env: "CHAIN_IDENTITY_URL" },
  source: { kind: "openapi", path: "identity.openapi.json" },
  allow_loopback_http: true,
  operation_auth: {
    bind: { file_env: "IDENTITY_DEVICE_SECRET_FILE" },
    close: { file_env: "IDENTITY_BADGE_FILE" },
    refresh: { file_env: "IDENTITY_REFRESH_TOKEN_FILE" },
  },
  after_success: [
    {
      kind: "write_file_from_field",
      operation: "bind",
      from_field: "badge",
      to_file_env: "IDENTITY_BADGE_FILE",
      mode: "0600",
    },
    {
      kind: "write_file_from_field",
      operation: "bind",
      from_field: "refreshToken",
      to_file_env: "IDENTITY_REFRESH_TOKEN_FILE",
      mode: "0600",
    },
    { kind: "remove_file", operation: "close", file_env: "IDENTITY_BADGE_FILE" },
    { kind: "remove_file", operation: "close", file_env: "IDENTITY_REFRESH_TOKEN_FILE" },
  ],
});

async function identityProject(compile: boolean) {
  const dir = await makeShortTempDir("cg-t14-");
  dirs.push(dir);
  await Bun.write(join(dir, "identity.openapi.json"), Bun.file(identityOpenApi));
  const config = join(dir, "rex-codegen.toml");
  // TOML inline tables and arrays are written as JSON-compatible literals.
  const moduleConfig = Object.entries(IDENTITY_MODULE_CONFIG(compile))
    .map(([key, value]) => `${key} = ${toToml(value)}`)
    .join("\n");
  await Bun.write(
    config,
    `[inputs.identity]
loader = "module"
command = ${json([process.execPath, networkCli, "module-run"])}
timeout_ms = 120000

[inputs.identity.module_config]
${moduleConfig}

[generates."actions.lua"]
preset = "bundle"
`,
  );
  return {
    dir,
    config,
    lua: join(dir, "actions.lua"),
    dist: join(dir, "dist"),
    generate: (args: string[] = []) =>
      runCmd([process.execPath, cli, "generate", "--config", config, ...args], {
        timeoutMs: GENERATE_CAP_MS,
      }),
  };
}

function toToml(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toToml).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{ ${Object.entries(value)
      .map(([key, item]) => `${key} = ${toToml(item)}`)
      .join(", ")} }`;
  }
  return json(value);
}

/** The env groups the generated Lua passes for one action: the literal before its timeout argument. */
function actionGroups(lua: string, method: string): string {
  const start = lua.indexOf(`"${method}", args, {`);
  expect(start, `no run_jsonrpc_action call for ${method}`).toBeGreaterThan(0);
  const line =
    lua
      .slice(start)
      .split("\n")
      .find((text) => text.includes("DEFS[1])")) ?? "";
  const match = /(\{ \{.*\} \}|\{\}), \d+, (?:true|false), DEFS\[1\]\)$/.exec(line);
  expect(match, `no env group literal for ${method}`).not.toBeNull();
  return match?.[1] ?? "";
}

const listDist = async (dist: string) => (await readdir(dist).catch(() => [] as string[])).sort();

test("AC-1 the engine refuses method_env_ref_groups naming an unknown method or an undeclared ref", async () => {
  for (const [label, groups, expected] of [
    [
      "unknown method",
      { nope: [["IDENTITY_TOKEN"]] },
      "method_env_ref_groups names unknown method nope",
    ],
    [
      "undeclared ref",
      { bind: [["UNDECLARED_TOKEN"]] },
      "undeclared environment ref UNDECLARED_TOKEN",
    ],
  ] as const) {
    const dir = await makeShortTempDir("cg-t14-");
    dirs.push(dir);
    await Bun.write(
      join(dir, "doc.json"),
      Bun.file(join(REPO_ROOT, "openrpc/fixtures/identity.openrpc.json")),
    );
    const modulePath = join(dir, "module");
    await Bun.write(
      modulePath,
      `#!${process.execPath} --no-env-file
const request = JSON.parse(await Bun.stdin.text());
await Bun.write(Bun.stdout, JSON.stringify({
  protocol: request.protocol,
  services: [{ service_id: "identity", command: "./cli", argv_prefix: [], openrpc_path: "doc.json", env_ref_groups: [], method_env_ref_groups: ${json(groups)}, watch_paths: [] }],
}) + "\\n");
`,
    );
    await chmod(modulePath, 0o755);
    const config = join(dir, "rex-codegen.toml");
    await Bun.write(
      config,
      `[inputs.identity]
loader = "module"
command = "./module"
timeout_ms = 120000
module_config.auth.env = "IDENTITY_TOKEN"

[generates."actions.lua"]
preset = "bundle"
`,
    );
    for (const args of [[], ["--check"]]) {
      const result = await runCmd(
        [process.execPath, cli, "generate", "--config", config, ...args],
        {
          timeoutMs: GENERATE_CAP_MS,
        },
      );
      console.log(
        `AC-1 ${label} ${args[0] ?? "generate"} exit=${result.exitCode} ${result.stderr.trim()}`,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`identity: ${expected}`);
      expect(await Bun.file(join(dir, "actions.lua")).exists()).toBe(false);
    }
  }
}, 630_000);

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-1 per-method credential groups: bind refuses a missing device secret in Lua, health needs none",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const identity = identityServer();
    const p = await identityProject(false);
    const generated = await p.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);

    const checked = await runRexConfigCheck(p.lua, p.dir);
    expect(checked.exitCode, checked.stderr).toBe(0);
    expect(checked.parsed.diagnostics).toEqual([]);

    const files = {
      IDENTITY_BADGE_FILE: join(p.dir, "badge"),
      IDENTITY_REFRESH_TOKEN_FILE: join(p.dir, "refresh"),
    };
    for (const [label, env] of [
      ["device secret unset", { ...files, IDENTITY_DEVICE_SECRET_FILE: undefined }],
      ["device secret empty", { ...files, IDENTITY_DEVICE_SECRET_FILE: "" }],
      [
        "no credentials",
        {
          IDENTITY_DEVICE_SECRET_FILE: undefined,
          IDENTITY_BADGE_FILE: undefined,
          IDENTITY_REFRESH_TOKEN_FILE: undefined,
        },
      ],
    ] as const) {
      const tempDir = await makeShortTempDir("cg-t14r-");
      dirs.push(tempDir);
      const rex = await startIsolatedRex({
        configPath: p.lua,
        tempDir,
        env: { CHAIN_IDENTITY_URL: identity.url, ...env },
      });
      try {
        if (label !== "no credentials") {
          const before = identity.seen.length;
          const bind = await rex.doAction("identity_bind", BIND_ARGS);
          const refused = parseLuaActionError(bind.stderr);
          console.log(
            `AC-1 ${label}: identity_bind exit=${bind.exitCode} error=${json(refused)} http=${identity.seen.length - before}`,
          );
          expect(bind.exitCode).not.toBe(0);
          expect(refused).toEqual({
            ok: false,
            error: "config_refused",
            reason: "missing_env_ref",
          });
          expect(identity.seen.length).toBe(before);
        }
        const before = identity.seen.length;
        const health = await rex.doAction("identity_health");
        console.log(
          `AC-1 ${label}: identity_health exit=${health.exitCode} stdout=${health.stdout.trim()} http=${json(identity.seen.slice(before))}`,
        );
        expect(health.exitCode, health.stderr).toBe(0);
        expect(JSON.parse(unwrapRexStringStdout(health.stdout))).toEqual({ ok: true });
        expect(identity.seen.slice(before)).toEqual(["GET /health"]);
      } finally {
        await rex.stop();
      }
    }
    const moduleRun = await runCmd([process.execPath, networkCli, "module-run"], {
      cwd: p.dir,
      stdinText: `${json({
        protocol: "clever-girl-module/v1",
        mode: "check",
        input_id: "identity",
        config_dir: p.dir,
        release: false,
        module_config: IDENTITY_MODULE_CONFIG(false),
      })}\n`,
      timeoutMs: 120_000,
    });
    expect(moduleRun.exitCode, moduleRun.stderr).toBe(0);
    const [service] = JSON.parse(moduleRun.stdout).services;
    console.log(
      `AC-1 module-run env_ref_groups=${json(service.env_ref_groups)} method_env_ref_groups=${json(service.method_env_ref_groups)}`,
    );
    expect(service.env_ref_groups).toEqual([["CHAIN_IDENTITY_URL"]]);
    expect(service.method_env_ref_groups).toEqual({
      bind: [
        ["IDENTITY_DEVICE_SECRET_FILE"],
        ["IDENTITY_BADGE_FILE"],
        ["IDENTITY_REFRESH_TOKEN_FILE"],
      ],
      close: [["IDENTITY_BADGE_FILE"], ["IDENTITY_REFRESH_TOKEN_FILE"]],
      refresh: [["IDENTITY_REFRESH_TOKEN_FILE"]],
    });

    const lua = await Bun.file(p.lua).text();
    const groups = Object.fromEntries(
      ["bind", "close", "health", "refresh"].map((method) => [method, actionGroups(lua, method)]),
    );
    console.log(`AC-1 Lua env groups ${json(groups)}`);
    expect(groups).toEqual({
      bind: '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_DEVICE_SECRET_FILE" }, { "IDENTITY_BADGE_FILE" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
      close:
        '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_BADGE_FILE" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
      health: '{ { "CHAIN_IDENTITY_URL" } }',
      refresh: '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
    });
  },
  720_000,
);

test("AC-2 generate --release forwards release: only an explicit release with compile=true writes binaries", async () => {
  const identity = identityServer();
  const p = await identityProject(true);
  const step = async (args: string[], exit: number) => {
    const result = await p.generate(args);
    const lua = await Bun.file(p.lua)
      .text()
      .catch(() => "");
    const command = /command = "([^"]+)"/.exec(lua)?.[1] ?? "";
    console.log(
      `AC-2 ${args.join(" ") || "generate"} exit=${result.exitCode} dist=${json(await listDist(p.dist))} command=${command.replace(p.dir, "<dir>")} ${result.stderr.trim()}`,
    );
    expect(result.exitCode, result.stderr).toBe(exit);
    return command;
  };
  const script = join(p.dir, "generated/cli/index.ts");
  const binary = join(p.dist, "identity");

  expect(await step([], 0)).toBe(script);
  expect(await listDist(p.dist)).toEqual([]);
  expect(await step(["--check"], 0)).toBe(script);
  expect(await listDist(p.dist)).toEqual([]);
  expect(await step(["--release"], 0)).toBe(binary);
  expect(await listDist(p.dist)).toEqual(["identity", "identity.sha256"]);
  const built = await stat(binary);
  expect(built.mode & 0o777).toBe(0o755);
  expect(await step(["--check", "--release"], 0)).toBe(binary);
  expect((await stat(binary)).mtimeMs).toBe(built.mtimeMs);
  expect(await step(["--release", "--watch"], 1)).toBe(binary);

  const discover = await runCmd([binary], {
    env: {},
    stdinText: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
  });
  expect(discover.exitCode, discover.stderr).toBe(0);
  expect(JSON.parse(discover.stdout).result).toEqual(
    await Bun.file(join(p.dir, "generated/identity.openrpc.json")).json(),
  );
  const health = await runCmd([binary], {
    env: { CHAIN_IDENTITY_URL: identity.url },
    stdinText: '{"jsonrpc":"2.0","id":2,"method":"health"}\n',
  });
  console.log(`AC-2 compiled binary health: ${health.stdout.trim()} http=${json(identity.seen)}`);
  expect(JSON.parse(health.stdout).result).toEqual({ ok: true });
  expect(identity.seen).toEqual(["GET /health"]);

  const scriptOnly = await identityProject(false);
  const result = await scriptOnly.generate(["--release"]);
  expect(result.exitCode, result.stderr).toBe(0);
  console.log(`AC-2 compile=false --release dist=${json(await listDist(scriptOnly.dist))}`);
  expect(await listDist(scriptOnly.dist)).toEqual([]);
  expect(await Bun.file(scriptOnly.lua).text()).toContain(
    `command = "${join(scriptOnly.dir, "generated/cli/index.ts")}"`,
  );
}, 1_050_000);
```

4. The production change. The probe applied exactly this diff (69 added and 13 deleted lines in five files, after `biome check --write`), and every check in this task passed on it. Use it unless you find a defect, and report any difference under `deviations`.

```diff
diff --git a/packages/action-network-client-generator/src/network-module.ts b/packages/action-network-client-generator/src/network-module.ts
--- a/packages/action-network-client-generator/src/network-module.ts
+++ b/packages/action-network-client-generator/src/network-module.ts
@@ -75,4 +75,5 @@ export type ModuleServiceEntry = {
   readonly argv_prefix: readonly string[];
   readonly env_ref_groups: readonly (readonly string[])[];
+  readonly method_env_ref_groups: Readonly<Record<string, readonly (readonly string[])[]>>;
   readonly watch_paths: readonly string[];
 };
@@ -198,4 +199,5 @@ const ModuleServiceEntrySchema = z.strictObject({
   argv_prefix: z.array(SafeTokenSchema),
   env_ref_groups: z.array(EnvRefGroupSchema),
+  method_env_ref_groups: z.record(z.string().min(1), z.array(EnvRefGroupSchema)),
   watch_paths: z.array(SafePathSchema),
 });
@@ -896,6 +898,9 @@ function computeServiceEnvRefGroups(
   svc: NormalizedNetworkServiceConfig,
   doc: OpenRpcDocument,
-): readonly (readonly string[])[] {
-  if (doc.methods.length === 0) return [];
+): {
+  readonly service: readonly (readonly string[])[];
+  readonly methods: Record<string, readonly (readonly string[])[]>;
+} {
+  if (doc.methods.length === 0) return { service: [], methods: {} };
 
   const perOpGroups: Array<Map<string, readonly string[]>> = doc.methods.map((method) => {
@@ -937,5 +942,5 @@ function computeServiceEnvRefGroups(
 
   const first = perOpGroups[0];
-  if (first === undefined) return [];
+  if (first === undefined) return { service: [], methods: {} };
 
   const result: (readonly string[])[] = [];
@@ -945,5 +950,13 @@ function computeServiceEnvRefGroups(
     }
   }
-  return result;
+  const shared = new Set(result.map((group) => JSON.stringify(group)));
+  const methods: Record<string, readonly (readonly string[])[]> = {};
+  doc.methods.forEach((method, i) => {
+    const own = [...(perOpGroups[i]?.entries() ?? [])]
+      .filter(([key]) => !shared.has(key))
+      .map(([, group]) => group);
+    if (own.length > 0) methods[method.name] = own;
+  });
+  return { service: result, methods };
 }
 
@@ -1055,5 +1068,6 @@ async function compileCliBinary(
 ): Promise<void> {
   const controller = new AbortController();
-  const proc = Bun.spawn(resolveCompileArgs(entryPath, outfile, compileTarget), {
+  const [, ...compileArgs] = resolveCompileArgs(entryPath, outfile, compileTarget);
+  const proc = Bun.spawn([process.execPath, ...compileArgs], {
     stdout: "pipe",
     stderr: "pipe",
@@ -1171,5 +1185,5 @@ export async function runNetworkModule(rawRequest: unknown): Promise<ModuleRespo
     readonly openrpcPath: string;
     readonly sourcePath: string;
-    readonly envRefGroups: readonly (readonly string[])[];
+    readonly envRefGroups: ReturnType<typeof computeServiceEnvRefGroups>;
     readonly runtimeServiceSpec: JsonRpcServiceSpec;
   }> = [];
@@ -1395,5 +1409,6 @@ export async function runNetworkModule(rawRequest: unknown): Promise<ModuleRespo
     command: commandByServiceId.get(entry.svc.service_id) ?? path.join(cliDir, "index.ts"),
     argv_prefix: config.packaging === "bundled" ? [entry.svc.service_id] : [],
-    env_ref_groups: entry.envRefGroups,
+    env_ref_groups: entry.envRefGroups.service,
+    method_env_ref_groups: entry.envRefGroups.methods,
     watch_paths: [entry.sourcePath],
   }));
diff --git a/packages/rex-codegen/src/module-protocol.ts b/packages/rex-codegen/src/module-protocol.ts
--- a/packages/rex-codegen/src/module-protocol.ts
+++ b/packages/rex-codegen/src/module-protocol.ts
@@ -55,4 +55,5 @@ export const ModuleServiceEntrySchema = z.strictObject({
     .max(1),
   env_ref_groups: z.array(EnvRefGroupSchema),
+  method_env_ref_groups: z.record(z.string().min(1), z.array(EnvRefGroupSchema)).optional(),
   watch_paths: z.array(SafePathSchema),
 });
diff --git a/packages/rex-codegen/src/engine.ts b/packages/rex-codegen/src/engine.ts
--- a/packages/rex-codegen/src/engine.ts
+++ b/packages/rex-codegen/src/engine.ts
@@ -40,4 +40,5 @@ export type GenerationSummary = {
 type RunOptions = {
   check?: boolean;
+  release?: boolean;
   affected?: ReadonlySet<string>;
   cache?: ReadonlyMap<string, LoadedInput>;
@@ -51,5 +52,10 @@ const luaOptions = z.strictObject({
 });
 
-async function loadModule(config: InputConfig, context: LoaderContext, check: boolean) {
+async function loadModule(
+  config: InputConfig,
+  context: LoaderContext,
+  check: boolean,
+  release: boolean,
+) {
   const [executable, ...args] = Array.isArray(config.command) ? config.command : [config.command];
   if (!executable) throw new Error("Expected a module command");
@@ -59,4 +65,5 @@ async function loadModule(config: InputConfig, context: LoaderContext, check: bo
     input_id: context.inputId,
     config_dir: context.configDir,
+    release,
     module_config: {
       ...(config.source && { source: config.source }),
@@ -105,5 +112,8 @@ async function loadModule(config: InputConfig, context: LoaderContext, check: bo
     const path = resolve(context.configDir, service.openrpc_path);
     const command = resolveExecutable(context.configDir, service.command);
-    const undeclared = service.env_ref_groups.flat().find((name) => !names.has(name));
+    const methodGroups = service.method_env_ref_groups ?? {};
+    const undeclared = [service.env_ref_groups, ...Object.values(methodGroups)]
+      .flat(2)
+      .find((name) => !names.has(name));
     if (undeclared !== undefined) {
       throw new Error(`${service.service_id}: undeclared environment ref ${undeclared}`);
@@ -111,4 +121,12 @@ async function loadModule(config: InputConfig, context: LoaderContext, check: bo
     moduleCommands.push(command);
     const document = await readOpenRpcFile(path);
+    const unknown = Object.keys(methodGroups).find(
+      (name) => !document.methods.some((method) => method.name === name),
+    );
+    if (unknown !== undefined) {
+      throw new Error(
+        `${service.service_id}: method_env_ref_groups names unknown method ${unknown}`,
+      );
+    }
     if (check) {
       const report = await runConformance({
@@ -140,5 +158,11 @@ async function loadModule(config: InputConfig, context: LoaderContext, check: bo
       },
     );
-    models.push(openRpcToCliModel(document, { ...options, sourceKind: "module" }));
+    models.push(
+      openRpcToCliModel(document, {
+        ...options,
+        methodEnvRefGroups: methodGroups,
+        sourceKind: "module",
+      }),
+    );
     watchPaths.push(path, ...service.watch_paths.map((item) => resolve(context.configDir, item)));
   }
@@ -284,5 +308,10 @@ export function createGenerator() {
         let moduleCommands: string[] | undefined;
         if (input.loader === "module") {
-          const result = await loadModule(input, context, options.check === true);
+          const result = await loadModule(
+            input,
+            context,
+            options.check === true,
+            options.release === true,
+          );
           models = result.models;
           moduleCommands = result.moduleCommands;
@@ -395,5 +424,5 @@ export function createGenerator() {
     async generate(
       configPath: string,
-      options?: Pick<RunOptions, "check" | "onInput">,
+      options?: Pick<RunOptions, "check" | "release" | "onInput">,
     ): Promise<GenerationSummary> {
       const { summary } = await run(configPath, await readGeneratorConfig(configPath), options);
diff --git a/packages/rex-codegen/src/model.ts b/packages/rex-codegen/src/model.ts
--- a/packages/rex-codegen/src/model.ts
+++ b/packages/rex-codegen/src/model.ts
@@ -238,4 +238,6 @@ export interface OpenRpcToModelOptions {
   readonly argvPrefix?: readonly string[];
   readonly envRefGroups?: readonly EnvRefGroup[];
+  /** Groups a method needs beyond `envRefGroups`, by method name. */
+  readonly methodEnvRefGroups?: Readonly<Record<string, readonly EnvRefGroup[]>>;
   readonly commandStrategy?: CommandStrategy;
   readonly defaultTimeoutMs?: number;
@@ -283,5 +285,10 @@ export function openRpcToCliModel(
       mutating: method["x-rex-mutating"],
       timeoutMs,
-      envRefGroups,
+      envRefGroups: [
+        ...envRefGroups,
+        ...((options.methodEnvRefGroups && Object.hasOwn(options.methodEnvRefGroups, method.name)
+          ? options.methodEnvRefGroups[method.name]
+          : undefined) ?? []),
+      ],
       params,
       resultSchema: method.result.schema,
diff --git a/packages/rex-codegen/src/cli.ts b/packages/rex-codegen/src/cli.ts
--- a/packages/rex-codegen/src/cli.ts
+++ b/packages/rex-codegen/src/cli.ts
@@ -22,7 +22,10 @@ export async function runGeneratorCli(
       check: { type: "boolean" },
       watch: { type: "boolean" },
+      release: { type: "boolean" },
     },
   });
   if (values.check && values.watch) throw new Error("Use either --check or --watch");
+  if (values.release && values.watch)
+    throw new Error("Use --release with generate or --check, not --watch");
   const generator = createGenerator();
   if (!values.watch) {
@@ -30,4 +33,5 @@ export async function runGeneratorCli(
       await generator.generate(values.config, {
         check: values.check === true,
+        release: values.release === true,
         ...(onInput && { onInput }),
       }),
```

   - `method_env_ref_groups` is optional in rex-codegen's schema, because other modules, such as the Python example, do not send it. The network module always sends it, `{}` when no method needs more than `env_ref_groups`.
   - Read a method's entry with `Object.hasOwn`, as the diff does, so a method named like an Object prototype key cannot read an inherited value.
   - Keep the order: the service's groups first, then the method's own, each in the order the module reports them.
5. Controls. Each runs on its own disposable copy of the candidate, never on the branch:

   ```bash
   COPY=$(mktemp -d) && git archive <candidate commit> | tar -x -C "$COPY" && (cd "$COPY" && bun install --frozen-lockfile)
   ```

   Edit only the copy, run the named verify inside it, keep the log, and delete the copy. If your code differs from instruction 4's, make the mutation that has the same meaning.
   - AC-1, per-method groups dropped: in engine.ts change `methodEnvRefGroups: methodGroups,` to `methodEnvRefGroups: {},`. The AC-1 verify exits 1, and identity_bind is refused with `rpc_code: -32092`.
   - AC-1, per-method groups applied service-wide: in engine.ts change `        env_ref_groups: service.env_ref_groups,` to `        env_ref_groups: [...service.env_ref_groups, ...Object.values(methodGroups).flat()],`. The AC-1 verify exits 1, and identity_health is refused (`exit=1`, `http=[]`).
   - AC-2, release not sent: in engine.ts delete the line `    release,` in the module request. The AC-2 verify exits 1 after `AC-2 --release exit=0 dist=[]`.
   - AC-2, compile through PATH: in network-module.ts replace the two lines `const [, ...compileArgs] = resolveCompileArgs(entryPath, outfile, compileTarget);` and `const proc = Bun.spawn([process.execPath, ...compileArgs], {` with `const proc = Bun.spawn(resolveCompileArgs(entryPath, outfile, compileTarget), {`. The AC-2 verify exits 1 at `AC-2 --release exit=1` with `module identity: child exited unsuccessfully or timed out`.
   - AC-2, release always sent: in cli.ts change `release: values.release === true,` to `release: true,`. The AC-2 verify exits 1 after `AC-2 generate exit=0 dist=["identity","identity.sha256"]`.
6. GREEN logs, on the clean candidate commit, each verify run twice, then each once with Bun's default deadline set to 1 ms, so a test or hook still on the default fails: `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/network-module.e2e.test.ts --timeout 1 -t "AC-1"` exits 0 with 2 pass, and `bun test packages/rex-codegen/test/network-module.e2e.test.ts --timeout 1 -t "AC-2"` exits 0 with 1 pass.
7. Regression filters on the clean candidate: `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-2|AC-3"`, `REQUIRE_REX=1 REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts` and `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-2|TASK-12 binary hash"`, each with `0 fail`. Then run the root run of `## Verification posture` last, and attach it.
8. Rex. Every Rex case runs on the installed rex 1.0.1 (`rex version` prints `rex 1.0.1`) under the ask-28 isolation terms: `startIsolatedRex` from helpers.ts gives each server a temp HOME and socket and REX_AUTOSTART=0, and ~/.config/rex is never touched. Rex-backed cases use `luaToolSkip(REX_BIN)` and skip only when CI=true, Rex is absent and REQUIRE_REX is not 1. Do not install, update or reconfigure Rex. If `rex version` prints anything else, stop and report it as a blocker.
9. Do not edit helpers.ts (TASK-07 owns it), any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-07/cycle-1.blocked.json`: blockers 2 and 3 and both `scope_impact` entries, the source of this task.
2. packages/action-network-client-generator/src/network-module.ts [PRIMARY]: `ModuleServiceEntry` (line 71), `ModuleServiceEntrySchema` (line 194), `computeServiceEnvRefGroups` (lines 891-948), `compileCliBinary` (line 1051), the call at line 1248, `useCompiledBinary` (line 1326) and the response at line 1392.
3. packages/rex-codegen/src/engine.ts [PRIMARY]: `loadModule` (lines 53-146: the request at 56-65, the undeclared-ref check at 107, the model options at 127-142), `run` (line 263) and `generate` (line 395).
4. packages/rex-codegen/src/model.ts: `OpenRpcToModelOptions` (line 234) and `openRpcToCliModel` (lines 255-310).
5. packages/rex-codegen/src/module-protocol.ts: `ModuleServiceEntrySchema` (lines 44-58), and packages/rex-codegen/src/cli.ts (lines 13-47).
6. packages/rex-codegen/src/plugins/rex-lua/runners.ts lines 548-550 and preflight.ts lines 937-954, read only: the action validates its args, then runs `R.check_env_groups`, which fails with `{ ok = false, error = "config_refused", reason = "missing_env_ref" }` before `rex.exec`.
7. packages/rex-codegen/src/loaders/openrpc-discover.ts `readChildLine` (line 43, `env: {}`) and packages/action-network-client-generator/src/builder.ts `resolveCompileArgs` (line 71), read only: gap 3.
8. packages/rex-codegen/test/helpers.ts, read only: `luaToolSkip` (line 10), `runCmd` (line 27, 60_000 ms default cap), `startIsolatedRex` (line 152) and `parseLuaActionError` (line 326).
9. packages/rex-codegen/test/inputs.e2e.test.ts lines 455-500 (TASK-04's Lua refusal through an isolated Rex) and engine.e2e.test.ts lines 594-615 (an inline test module, and the check that plain runs send `release: false`).
10. TASK-13.md `## Acceptance Criteria` AC-1: the deadline rule for tests that await child processes.
11. AGENTS.md (root): `## Module CLI contract` and `## Verification gates`.

## Coding standards

- Tests drive the real generator CLI, real module-run children, a real isolated Rex, the real emitted CLI, a real compiled binary and a real loopback server. No mocked process, filesystem or HTTP server. The inline module in the engine test is a real child process that speaks the real protocol, as in TASK-04's AC-3.
- Each test and the `afterEach` hook pass a numeric literal deadline by TASK-13's rule. No bunfig.toml timeout and no `setDefaultTimeout`.
- No new dependency, no new helper in helpers.ts, and no change to builder.ts.
- Error messages name the service and the method or ref, never a value.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

Probed 2026-12-04 on an export of trunk 7c4f2dc (`git archive`), then `bun install --frozen-lockfile`, with Bun 1.4.2 and rex 1.0.1 (commit fd6318a2a8b1) on this Mac.

- **Start state.** `bun packages/rex-codegen/src/cli.ts generate --release` printed `Unknown option '--release'` and exited 1. For a bundle generated from the Identity config of instruction 3, every action's Lua passed `{ { "CHAIN_IDENTITY_URL" } }` as its env groups. In an isolated Rex 1.0.1, `identity_bind` with IDENTITY_DEVICE_SECRET_FILE unset, and again set to "", returned `{"ok":false,"error":"config_refused","rpc_code":-32092}` with 0 HTTP requests. `identity_health` returned `{"ok":true}` with 1 request in each server, and also with no credential ref set.
- **Gap 3.** With `--release` added to cli.ts and engine.ts only, `generate --release` exited 1 in 88 ms with `input identity: module identity: child exited unsuccessfully or timed out`. The same module-run request, run by hand with an empty environment, wrote `Executable not found in $PATH: "bun"` to stderr and exited 1. The same request with the full environment compiled the binary and exited 0.
- **Candidate** (instruction 4's diff). In the AC-2 sequence, plain generate and --check left dist/ empty with Lua naming `generated/cli/index.ts`. `generate --release` wrote `dist/identity` (mode 0755) and `dist/identity.sha256` with Lua naming `dist/identity`. `--check --release` exited 0 with the binary unchanged, and a plain `--check` after it reported `Lua drift`. `--release --watch` exited 1 with the refusal message. With compile = false, `--release` wrote no binary. The binary answered `rpc.discover` with an empty environment, deep-equal to the emitted document, and `health` reached the loopback server once. In Rex, `identity_bind` with the device secret unset or "" returned `{"ok":false,"error":"config_refused","reason":"missing_env_ref"}` with 0 HTTP requests, and `identity_health` returned `{"ok":true}` with one `GET /health` in all three servers.
- **Test file** (instruction 3). On the candidate: 3 pass, 0 fail in about 4.6 s, and the same with `--timeout 1 -t "AC-"`. On the start tree: `-t "AC-1"` gave 2 fail (the Rex test on `"rpc_code": -32092`, the engine test on `Unknown property "method_env_ref_groups"`), and `-t "AC-2"` gave 1 fail at `Unknown option '--release'`. Before its input had `timeout_ms = 120000`, one start-tree run of the engine test failed instead at the module's 10 s default deadline, the first launch of a freshly written script on a busy host.
- **Controls** (instruction 5), each on a disposable copy of the candidate, each exit 1 at the point instruction 5 names: per-method groups dropped (identity_bind `rpc_code: -32092`), applied service-wide (identity_health `exit=1`, `http=[]`), release not sent (`--release exit=0 dist=[]`), compile through PATH (`child exited unsuccessfully or timed out`), and release always sent (plain generate wrote `dist/identity`).
- **Gates.** On the candidate with the production change only: `bun run lint`, `bun run typecheck` and `REX_AUTOSTART=0 bun test` (158 pass, 0 fail, 11 files) all exited 0. With the test file added, all five AGENTS.md gates exited 0: `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `REX_AUTOSTART=0 bun test` (161 pass, 0 fail, 12 files) and `bash scripts/check-workflows.sh`.

## Handoff

```json
{
  "task": "TASK-14",
  "commit_sha": "9b60a9811edbb83fd8d5b29e53e5e8e28a0a18ed",
  "done": "Generated Rex actions check their own method’s credentials before launching the CLI, and explicit release generation compiles enabled network binaries with the module’s Bun executable. For U-TASK-14-1, AC-2 now asserts the exact release/watch diagnostic and compares project entries, file hashes, and metadata before and after the rejected command. Both acceptance checks passed twice and with a 1 ms default timeout. All five repository gates passed with 161 tests and zero failures.",
  "deviations": [
    "The method-group parser preserves every own JSON key so the engine can reject unknown keys. The end-to-end test checks that case in both modes and adds both subprocess caps to its deadline.",
    "An intermediate test fixture encoded the prototype key as a JavaScript object literal and lost it before serialization. The committed fixture parses the JSON text before serializing the response, and the clean candidate and parser control verify the repair.",
    "Cycle 2 changed only the AC-2 test. The original start-state RED receipts are retained, and both acceptance checks have fresh receipts for the new commit."
  ],
  "concerns": [],
  "findings": [
    "The planned Zod record silently discarded the own __proto__ key, and the extra control in implementer-cycle-1/controls/ac-1-drop-prototype-key.log reproduces the generator accepting the invalid response.",
    "The five planned negative controls are in implementer-cycle-1/controls/, the repeat and 1 ms timeout runs and affected regressions are in implementer-cycle-1/green/, and the five repository gates are in implementer-cycle-1/green/root-gates.log.",
    "The frozen install cloned packages from Bun’s install cache as recorded in implementer-cycle-1/setup.log. Release tests compiled fresh binaries in temporary directories.",
    "The diagnostic mutation failed at the exact stderr assertion in implementer-cycle-2/controls/ac-2-watch-message-final.log, and the unexpected-write mutation failed at the project comparison in implementer-cycle-2/controls/ac-2-watch-write.log.",
    "Both focused rechecks, the 1 ms timeout runs, and the fresh five-gate run are recorded under implementer-cycle-2/green/."
  ],
  "scope_impact": [],
  "feedback": []
}
```
