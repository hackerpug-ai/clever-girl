# TASK-12: Check script mode and binary bytes in --check, and decide multipleOf exactly in the network CLI

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-06 (needs its landed network-module.ts, jsonrpc-cli.ts and network-module.test.ts, which this task changes)
> Files: packages/action-network-client-generator/src/network-module.ts, packages/action-network-client-generator/src/jsonrpc-cli.ts, packages/action-network-client-generator/test/network-module.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T6: the remainder of TASK-06's ask-23 split)

## Context

TASK-06 built the network module's runtime half. In packages/action-network-client-generator/src/network-module.ts, `module-run` either generates or checks. Generate writes each service's OpenRPC document and CLI script, and in a release build compiles each script to a binary. Check writes nothing and lists what is out of date in `drifted_files`. Each CLI script inlines packages/action-network-client-generator/src/jsonrpc-cli.ts, whose pure-TS validator checks params before anything is sent.

TASK-06's review cycle 2 found two defects. ask-23 split them out of TASK-06 into this task, so TASK-06 could land on what it proved (TASK-06.md, `## Amendments`, ask-23). Both defects live in TASK-06's code.

**Defect 1, F-TASK-06-3: check mode misses two broken outputs.**

- Generate writes each CLI script and sets it to 0755. Check mode compares only the script's text. A script that lost its execute bit still checks clean, and Rex then cannot start it (EACCES).
- In a release build, check mode accepts any non-empty, executable regular file at the binary's path that is no older than its sources. A newer 0755 shell script that exits 7, put in place of the binary, checks clean.

**Defect 2, F-TASK-06-4: multipleOf is decided with a tolerance.** The validator's `isMultipleOf` scales both numbers by up to 12 decimal places, and otherwise accepts any quotient within 1e-9 of a whole number. So 1e-13 under multipleOf 1 is sent to the service, and Draft-07 refuses it. TASK-10 fixed the same defect in packages/rex-codegen/src/conformance.ts with exact decimal arithmetic in BigInt (`isDecimalMultipleOf`, completion recorded at c509d18).

**Defect 3, F-TASK-12-1 (this task's cycle-1 review): a binary name can take another binary's record path.** The `<binary>.sha256` record this task adds is a new file in dist_dir. In an unbundled input with two services, the binary names id-cli and id-cli.sha256 passed TASK-06's duplicate check. In a release build generate exited 0 while the second compile overwrote the first binary's record with a 62 MB executable or, in the other order, the record overwrote the first binary with 73 bytes of text, and an immediate check listed a binary as drifted. Names that differ only in letter case collide the same way on macOS's case-insensitive APFS. ask-25 settled it: validation refuses such names before anything is read or written (AC-2, `## Amendments`).

The planner's probe (2026-12-03), through real `module-run` and emitted CLI child processes, on trunk 9c4e3a2 with TASK-06's candidate 9adaa26 laid over it:

| Case | Start tree | After this task |
|---|---|---|
| unbundled, release=false: the script chmod 0644, then check | `drifted_files` `[]` | `[<workDir>/out-dev/cli/index.ts]` |
| release=true, compile=true: the binary replaced by a newer 0755 script that exits 7, then check | `[]` | `[<workDir>/dist-rel/id-cli]` |
| 1e-13 under `{"type":"number","multipleOf":1}` | sent, 1 HTTP request | -32602 `multiple_of`, 0 requests |
| 0.30000000000000004 under multipleOf 0.1 | sent, 1 request | -32602 `multiple_of`, 0 requests |
| 1e21 under 1; 0.3 under 0.1; 1.15 under 0.01; 3e-7 under 1e-7 | sent | sent |
| 0.31 under 0.1; 1e17 under 3 | -32602, 0 requests | -32602, 0 requests |

**The fix.**

- Script mode: check mode also reads each script's permission bits. A script drifts unless they are exactly 0755.
- Binary bytes: a binary cannot hold its own hash. Neither can its script (compiled into it) nor its document (the committed contract). So right after generate compiles a binary, it writes the binary's SHA-256 to a new file beside it, `<binary>.sha256`, in the line format `shasum -a 256 -c` reads. Check mode hashes the binary's current bytes and compares them with that line. It never runs or rebuilds the binary.
- multipleOf: replace `decimalScale` and `isMultipleOf` with a copy of TASK-10's `toDecimal` and `isDecimalMultipleOf`. The emitted CLI stays node:*-only, because BigInt is part of the language.
- Record collision: validateNetworkModuleConfig refuses two unbundled binary names that differ only by `.sha256`, ignoring letter case, in the block that already refuses duplicate binary names. Generate and check both validate before they touch the disk.

**Stop rules.** TASK-06 reached its attempt limit because AC-1 and AC-6 gave no closed list of what they checked, so each review found one more case. Each criterion here names exactly what it compares, and ends with a stop rule for what it does not promise.

For the pinned decisions D1-D19 and T6's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Script mode. Check mode also compares each emitted CLI script's mode: a script drifts when its permission bits, `stat(path).mode & 0o7777` (stat follows a symlink, as exec does), are not exactly 0o755. This holds for every planned script (cli/index.ts, or cli/<binary>.ts per service of a multi-service unbundled input), whether release is true or false. A script that drifts by mode is listed once in drifted_files, as a script that drifts by text is, and its mode alone never lists the binary: the binary still drifts only by TASK-06's comparison (c) and this task's AC-2. Check mode never chmods. The test, `TASK-12 script mode:`, runs real module-run child processes on test/fixtures/identity.openapi.json. Unbundled with release=false (target out-dev): the script at 0644, at 0775 and at 0700 each gives drifted_files exactly [<workDir>/out-dev/cli/index.ts], with command naming that script and the mode unchanged after the check, and the script back at 0755 gives []. Two services in one unbundled input (target out-multi, binary_name idm, services alpha and beta): cli/idm-beta.ts at 0644 gives exactly [<workDir>/out-multi/cli/idm-beta.ts]. A release build (release=true, compile=true, target out-rel, dist_dir dist-rel, binary_name id-cli): cli/index.ts at 0644 gives exactly [<workDir>/out-rel/cli/index.ts], with command naming <workDir>/dist-rel/id-cli (F-TASK-06-3). Stop rule: the mode comparison reads only those 12 permission bits of each planned script. It promises nothing about a script's owner, group, file type or symlink target, or about a document's mode; the binary's execute bit stays TASK-06's comparison (c). A finding about any of these is not a finding against this task.
- [ ] AC-2: Binary bytes. When generate compiles a release binary (release=true and compile=true), it then writes <binary>.sha256 beside it, holding exactly one line: the 64 lowercase hex digits of the SHA-256 of the binary's bytes, two spaces, the binary's file name, and a newline (the format `shasum -a 256 -c` reads). In check mode with release=true and compile=true, a binary that passes TASK-06's comparison (c) still drifts when <binary>.sha256 is missing or its text, as Bun.file().text() reads it, differs from that line computed over the binary's current bytes. Check mode reads and hashes the bytes. It never runs the binary, never compiles, and never writes, chmods or touches the binary or its record. The record is not a planned path: it is never listed in drifted_files, and a missing or wrong record is reported as its binary's drift. With release or compile false, check mode reads no binary and no record (TASK-06). The test, `TASK-12 binary hash:`, runs real module-run child processes on the Identity fixture with release=true, compile=true, target out-rel, dist_dir dist-rel and binary_name id-cli. A clean check gives []. With dist-rel/id-cli replaced by a 0755 shell script (`#!/bin/sh`, a `touch` of a marker file, `exit 7`) whose mtime is 60 s in the future, check gives exactly [<workDir>/dist-rel/id-cli] with command naming it, the marker file does not exist afterwards, and the script's text and mtime are unchanged (F-TASK-06-3). The record's text is `<sha256 of the compiled bytes>  id-cli` plus a newline. With the compiled bytes written back (0755, the same future mtime) check gives []. With the record deleted, check gives exactly [<workDir>/dist-rel/id-cli] and the record stays absent. With the record holding 64 zeros, check gives exactly [<workDir>/dist-rel/id-cli] and the record is unchanged. No binary name may take another binary's record path (F-TASK-12-1). validateNetworkModuleConfig refuses an unbundled input with 2 or more services in which one service's resolved binary name, lowercased, equals another service's lowercased resolved binary name followed by `.sha256`. The rule sits in the block that holds TASK-06's duplicate_binary_name rule and has the same reach: the same resolved names (the service's binary_name, else `<top-level binary_name>-<service_id>`, else the service_id), the same toLowerCase comparison (BINARY_NAME_PATTERN allows only ASCII), and every such input, whatever compile, release and mode say. The issue is pointer `/module_config/services/<service_id>/binary_name`, code `binary_name_hash_record_collision`, message `Binary name "<name>" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case`, on the later service of the pair in the services object's key order, with <name> that service's resolved name as written. runNetworkModule validates first, so generate and check both refuse before they read a source or write anything: module-run exits 1, stdout is empty, and stderr is exactly `Invalid network module_config:`, a newline, `<pointer>: <message>` and a newline. The test, `TASK-12 binary hash collision:`, runs real module-run child processes with services alpha (url https://a.example.com) and beta (url https://b.example.com), both on the Identity fixture, with target out-col, dist_dir dist-col and compile true. Each of these exits 1 with that exact stderr, naming beta and beta's name, and afterwards neither <workDir>/out-col nor <workDir>/dist-col exists: generate with release=true for id-cli + id-cli.sha256, for id-cli.sha256 + id-cli, and for id-cli + ID-CLI.SHA256; check with release=true for id-cli + id-cli.sha256; and generate with release=false and compile false for id-cli + id-cli.sha256. A near miss is accepted: id-cli + id-cli.sha256.bak, generated with release=true and compile=true into target out-near and dist_dir dist-near, exits 0 with commands [<workDir>/dist-near/id-cli, <workDir>/dist-near/id-cli.sha256.bak], writes each binary's record in the format above, and an immediate check gives []. Stop rule: the record is drift detection, not tamper-proofing. It promises nothing about a binary and record replaced together so that they agree, about whether bun build --compile writes the same bytes twice (generate always recompiles a release binary), or about which sources a binary with the recorded bytes came from (TASK-06's mtime rule stays the only link between a binary and its sources). The collision rule compares only the resolved binary names of one module-run request with each other's `<name>.sha256`. It promises nothing about a binary or record path that meets a document, a script, the target or cli directory, or a file the request does not plan (for example dist_dir set to target, or two inputs sharing one dist_dir). Bundled and single-service inputs plan one binary, so they cannot collide this way and the rule does not run for them. With 3 or more services the input is still refused, but which issues it lists beyond one per later service of a colliding pair is not promised. A finding about any of these is not a finding against this task.
- [ ] AC-3: Exact multipleOf. The CLI's inline validator (validateDraft07Value in jsonrpc-cli.ts, inlined into every emitted CLI) decides multipleOf exactly, as TASK-10's isDecimalMultipleOf in packages/rex-codegen/src/conformance.ts does. A value is a multiple when it is 0, or when the digits and exponent Number.prototype.toString prints for its absolute value and for the divisor, scaled to one common exponent as BigInt integers, leave a remainder of 0n. No tolerance, no floating-point division or remainder, and no npm package: the emitted CLI still imports only node:* (TASK-06 AC-2). A refusal is -32602 with data.issues exactly [{field, code: "multiple_of"}] and 0 HTTP requests; a success sends exactly 1 request whose JSON body is {<param>: <value>}. The test, `TASK-12 multipleOf:`, emits an unbundled CLI from an OpenAPI 3.1.0 document with one POST operation, mult, whose optional body params are each {"type":"number","multipleOf":d}: one (d = 1), tenth (0.1), three (3), cent (0.01) and tiny (1e-7). It runs one emitted CLI child process per call against a loopback server that counts requests, and asserts: 1e-13 under 1 refused and 1e21 under 1 sent; 0.3 under 0.1 sent, and 0.31 and 0.30000000000000004 under 0.1 refused; 1e17 under 3 refused; 1.15 under 0.01 sent; and 3e-7 under 1e-7 sent (F-TASK-06-4). Stop rule: the validator decides on the number JSON.parse returns, so number text a double cannot hold exactly stays TASK-06 AC-6's accepted behavior (0.30000000000000000001 parses to 0.3 and is sent). A multipleOf that is not a finite number above 0 never reaches the validator, because T1's reader refuses it. Every other keyword keeps TASK-06 AC-6's rules and keyword table. A finding about any of these is not a finding against this task.
- [ ] AC-4: Nothing else changes. Every TASK-06 test in network-module.test.ts passes unchanged, and the file only gains lines: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports 0 deleted lines. No TASK-12 test or describe name holds "AC-" followed by a digit, so each of TASK-06's verify filters, -t "AC-1" to -t "AC-8", selects the same tests as on the start tree (3, 1, 1, 1, 2, 1, 1 and 1) and each passes, AC-3's conformance runs in both packagings among them. In src, only these change. In jsonrpc-cli.ts: decimalScale and isMultipleOf are replaced by toDecimal and isDecimalMultipleOf, and the multipleOf branch of validateDraft07Value calls isDecimalMultipleOf. In network-module.ts: two new helpers directly above fileMatchesContent (one builds a binary's record line, one compares a file's permission bits), the final return of isCompiledBinaryFresh, the script's drift condition in the check-mode branch of runNetworkModule, one new line after compileCliBinary in the generate branch that writes the record, and, in validateNetworkModuleConfig, one new `if` directly after the duplicate_binary_name `if`/`else`, inside the same unbundled, 2-or-more-services block, that pushes AC-2's binary_name_hash_record_collision issue and changes no existing line. Every other line of the two files stays as TASK-06 landed it: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/src/network-module.ts` reports 2 deleted lines, the final `return true;` of isCompiledBinaryFresh and the `if (!scriptFresh) {` of the check-mode branch.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Check mode lists each planned script whose permission bits are not exactly 0755, and only that script, with release true or false. | AC-1 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "TASK-12 script mode"` | [ ] TRUE [ ] FALSE |
| 2 | Generate records each release binary's SHA-256 beside it, check mode lists a binary whose bytes differ without running or rebuilding it, and module-run refuses, before writing anything, two unbundled binary names that differ only by `.sha256`. | AC-2 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "TASK-12 binary hash"` | [ ] TRUE [ ] FALSE |
| 3 | The inline validator decides multipleOf exactly on decimal digits: 1e-13, 0.31, 0.30000000000000004 and 1e17 refused with 0 requests; 1e21, 0.3, 1.15 and 3e-7 sent. | AC-3 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "TASK-12 multipleOf"` | [ ] TRUE [ ] FALSE |
| 4 | Every TASK-06 test passes unchanged, network-module.test.ts only gains lines, and TASK-06's eight filters each select the same tests. | AC-4 | `bun test packages/action-network-client-generator/test/network-module.test.ts` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-12",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-06 lands (its candidate 9adaa26; planned on trunk 9c4e3a2 with 9adaa26's eight files laid over it). network-module.ts, jsonrpc-cli.ts and network-module.test.ts are as 9adaa26 left them. Check mode compares a script's text only, and accepts a release binary that is a non-empty executable regular file no older than its sources. The inline validator's isMultipleOf scales by up to 12 decimal places and otherwise accepts a quotient within 1e-9 of a whole number. Through real module-run and emitted CLI child processes, the planner's 2026-12-03 probe saw: an unbundled script chmod 0644 checked clean (drifted_files []); a release binary replaced by a newer 0755 script that exits 7 checked clean ([]); 1e-13 under multipleOf 1 and 0.30000000000000004 under multipleOf 0.1 each sent with 1 HTTP request. 1e21 under 1, 0.3 under 0.1, 1.15 under 0.01 and 3e-7 under 1e-7 were sent, and 0.31 under 0.1 and 1e17 under 3 refused, as Draft-07 needs. No TASK-12 test exists.",
   "seed_method": "cli",
   "records": [
    "`git diff --stat 9adaa26 HEAD -- packages/action-network-client-generator/src/network-module.ts packages/action-network-client-generator/src/jsonrpc-cli.ts packages/action-network-client-generator/test/network-module.test.ts` prints nothing",
    "`grep -c 'TASK-12' packages/action-network-client-generator/test/network-module.test.ts` prints 0 (exit 1)",
    "`grep -c 'sha256' packages/action-network-client-generator/src/network-module.ts` prints 0 (exit 1): generate writes no record beside a binary",
    "`grep -c 'function isMultipleOf' packages/action-network-client-generator/src/jsonrpc-cli.ts` prints 1, and that function ends with `return Math.abs(ratio - Math.round(ratio)) <= 1e-9;`",
    "`bun --version` prints 1.4.2"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/network-module.ts",
   "packages/action-network-client-generator/src/jsonrpc-cli.ts",
   "packages/action-network-client-generator/test/network-module.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"",
   "test_tier": "integration",
   "verification_service": "real module-run child processes (bun packages/action-network-client-generator/src/cli.ts module-run) on the real filesystem (chmod, stat), with bun build --compile 1.4.2 in the release case",
   "scenario": {
    "id": "TASK-12.AC-1",
    "test_tier": "integration",
    "verification_service": "real module-run child processes (bun packages/action-network-client-generator/src/cli.ts module-run) on the real filesystem (chmod, stat), with bun build --compile 1.4.2 in the release case",
    "negative_control": {
     "would_fail_if": [
      "the mode comparison is omitted (check compares script text only, the start state): the script at 0644 checks clean with an empty drifted_files `[]`",
      "mode drift is folded into the binary's cascade: the release case lists both `cli/index.ts` and `dist-rel/id-cli`",
      "check mode repairs the mode instead of reporting it (a chmod in check): the script reads 0755 after the check",
      "the comparison is a stub that returns a hardcoded drifted_files: the 0755 case or the two-service case lists the wrong paths"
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
        "append the `TASK-12 script mode:` test under a new `TASK-12:` describe at the end of network-module.test.ts and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"` on the unchanged src; watch it fail at its first check, the script at 0644, which gives `[]`",
        "make the change in network-module.ts, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"` with real module-run child processes",
        "on a throwaway copy of the candidate, drop the mode comparison from the script's drift condition and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"`: it exits 1; keep that log as the control and never commit the mutation",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "unbundled, release=false: the script at 0644, 0775 and 0700 each gives drifted_files exactly `[<workDir>/out-dev/cli/index.ts]`, and after each check the script's mode is still 0644, 0775 and 0700",
        "the script back at 0755 gives drifted_files `[]`",
        "two services: `cli/idm-beta.ts` at 0644 gives exactly `[<workDir>/out-multi/cli/idm-beta.ts]`",
        "release=true, compile=true: `cli/index.ts` at 0644 gives exactly `[<workDir>/out-rel/cli/index.ts]` with command `<workDir>/dist-rel/id-cli`",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 script mode\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty drifted_files `[]` for a script at 0644 (the start state, F-TASK-06-3)",
        "`<workDir>/dist-rel/id-cli` in drifted_files when only the script's mode changed",
        "`grep -c 'TASK-12 script mode' packages/action-network-client-generator/test/network-module.test.ts` printing 0 (no test was added)"
       ]
      }
     }
    ]
   },
   "text": "Script mode. Check mode also compares each emitted CLI script's mode: a script drifts when its permission bits, `stat(path).mode & 0o7777` (stat follows a symlink, as exec does), are not exactly 0o755. This holds for every planned script (cli/index.ts, or cli/<binary>.ts per service of a multi-service unbundled input), whether release is true or false. A script that drifts by mode is listed once in drifted_files, as a script that drifts by text is, and its mode alone never lists the binary: the binary still drifts only by TASK-06's comparison (c) and this task's AC-2. Check mode never chmods. The test, `TASK-12 script mode:`, runs real module-run child processes on test/fixtures/identity.openapi.json. Unbundled with release=false (target out-dev): the script at 0644, at 0775 and at 0700 each gives drifted_files exactly [<workDir>/out-dev/cli/index.ts], with command naming that script and the mode unchanged after the check, and the script back at 0755 gives []. Two services in one unbundled input (target out-multi, binary_name idm, services alpha and beta): cli/idm-beta.ts at 0644 gives exactly [<workDir>/out-multi/cli/idm-beta.ts]. A release build (release=true, compile=true, target out-rel, dist_dir dist-rel, binary_name id-cli): cli/index.ts at 0644 gives exactly [<workDir>/out-rel/cli/index.ts], with command naming <workDir>/dist-rel/id-cli (F-TASK-06-3). Stop rule: the mode comparison reads only those 12 permission bits of each planned script. It promises nothing about a script's owner, group, file type or symlink target, or about a document's mode; the binary's execute bit stays TASK-06's comparison (c). A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"",
   "test_tier": "integration",
   "verification_service": "real module-run child processes + bun build --compile 1.4.2 + the real filesystem (the replaced binary, its mtime, the record file), with node:crypto SHA-256 in the test",
   "scenario": {
    "id": "TASK-12.AC-2",
    "test_tier": "integration",
    "verification_service": "real module-run child processes + bun build --compile 1.4.2 + the real filesystem (the replaced binary, its mtime, the record file), with node:crypto SHA-256 in the test",
    "negative_control": {
     "would_fail_if": [
      "the hash comparison is omitted (TASK-06's lstat, size, execute-bit and mtime checks only, the start state): the newer 0755 `exit 7` script in place of the binary checks clean with an empty `[]`",
      "generate writes no record (record absent): the clean release check lists `dist-rel/id-cli`",
      "check mode runs the binary to test it: the marker file exists after the check",
      "check mode rebuilds or rewrites the binary or its record: the replaced script's text or mtime, or the 64-zero record, is changed after the check",
      "the collision check is omitted (61948b8, the cycle-1 candidate, F-TASK-12-1): generate of id-cli + id-cli.sha256 exits 0 and overwrites id-cli's record",
      "the comparison is case-sensitive: id-cli + ID-CLI.SHA256 exits 0",
      "only one order is checked (the `.sha256`-stripping half removed): id-cli + id-cli.sha256 exits 0",
      "the check is gated on compile or release, or runs only in generate: the compile-false generate or the check exits 0",
      "the refusal comes after a write (for example in runNetworkModule's generate branch): `<workDir>/out-col` exists after the refused run",
      "the rule is over-broad (any name holding `.sha256` refused): the reversed pair's refusal names alpha instead of beta, or the near miss exits 1"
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
        "append the `TASK-12 binary hash:` test under the `TASK-12:` describe and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` on the unchanged src; watch it fail at the replaced binary, which gives `[]`",
        "make the change in network-module.ts, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` with real module-run child processes and bun build --compile",
        "on a throwaway copy of the candidate, make isCompiledBinaryFresh return true without the hash comparison and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"`: it exits 1; keep that log as the control and never commit the mutation",
        "add the `TASK-12 binary hash collision:` test inside the `TASK-12:` describe, after its last test, and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` on src that has the record but no collision check (61948b8's, the cycle-1 candidate); watch it exit 1 with 1 pass, `TASK-12 binary hash:`, and 1 fail, the collision test at its first case, generate of id-cli + id-cli.sha256, which exits 0",
        "add the collision check in validateNetworkModuleConfig, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` with real module-run child processes and bun build --compile",
        "on throwaway copies of the candidate, make the collision comparison case-sensitive, drop its `.sha256`-stripping half, and gate it on `top.compile`, and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` after each: each exits 1 at the collision test; keep those logs as controls and never commit a mutation",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "a clean release check gives drifted_files `[]`",
        "with the binary replaced by a newer 0755 `#!/bin/sh` script that touches a marker and exits 7, check gives exactly `[<workDir>/dist-rel/id-cli]`, the marker file does not exist, and the script's text and mtime are unchanged",
        "`dist-rel/id-cli.sha256` reads `<sha256 hex of the compiled bytes>  id-cli` plus 1 newline",
        "with the compiled bytes back, check gives `[]`; with the record deleted, and with the record holding 64 zeros, check gives exactly `[<workDir>/dist-rel/id-cli]` each time, and the record stays absent, then unchanged",
        "generate with release=true and compile=true for id-cli + id-cli.sha256, id-cli.sha256 + id-cli and id-cli + ID-CLI.SHA256, check with release=true for id-cli + id-cli.sha256, and generate with release=false and compile false for id-cli + id-cli.sha256 each exit 1 with empty stdout and stderr exactly `Invalid network module_config:\\n/module_config/services/beta/binary_name: Binary name \"<beta's name>\" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case\\n`, and `<workDir>/out-col` and `<workDir>/dist-col` do not exist afterwards",
        "the near miss id-cli + id-cli.sha256.bak (release=true, compile=true) exits 0 with commands `[<workDir>/dist-near/id-cli, <workDir>/dist-near/id-cli.sha256.bak]`, each `<binary>.sha256` reads `<sha256 hex of that binary's bytes>  <binary's file name>` plus 1 newline, and an immediate check gives drifted_files `[]`",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` exits 0 with 2 pass, `TASK-12 binary hash:` and `TASK-12 binary hash collision:` (each written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty drifted_files `[]` for the replaced binary (the start state, F-TASK-06-3)",
        "`<workDir>/dist-rel/id-cli.sha256` listed in drifted_files",
        "the marker file present after a check (the binary ran)",
        "generate exiting 0 for id-cli + id-cli.sha256, or for id-cli.sha256 + id-cli (the start state, F-TASK-12-1)",
        "`<workDir>/out-col` or `<workDir>/dist-col` present after a refused run (something was written before the refusal)"
       ]
      }
     }
    ]
   },
   "text": "Binary bytes. When generate compiles a release binary (release=true and compile=true), it then writes <binary>.sha256 beside it, holding exactly one line: the 64 lowercase hex digits of the SHA-256 of the binary's bytes, two spaces, the binary's file name, and a newline (the format `shasum -a 256 -c` reads). In check mode with release=true and compile=true, a binary that passes TASK-06's comparison (c) still drifts when <binary>.sha256 is missing or its text, as Bun.file().text() reads it, differs from that line computed over the binary's current bytes. Check mode reads and hashes the bytes. It never runs the binary, never compiles, and never writes, chmods or touches the binary or its record. The record is not a planned path: it is never listed in drifted_files, and a missing or wrong record is reported as its binary's drift. With release or compile false, check mode reads no binary and no record (TASK-06). The test, `TASK-12 binary hash:`, runs real module-run child processes on the Identity fixture with release=true, compile=true, target out-rel, dist_dir dist-rel and binary_name id-cli. A clean check gives []. With dist-rel/id-cli replaced by a 0755 shell script (`#!/bin/sh`, a `touch` of a marker file, `exit 7`) whose mtime is 60 s in the future, check gives exactly [<workDir>/dist-rel/id-cli] with command naming it, the marker file does not exist afterwards, and the script's text and mtime are unchanged (F-TASK-06-3). The record's text is `<sha256 of the compiled bytes>  id-cli` plus a newline. With the compiled bytes written back (0755, the same future mtime) check gives []. With the record deleted, check gives exactly [<workDir>/dist-rel/id-cli] and the record stays absent. With the record holding 64 zeros, check gives exactly [<workDir>/dist-rel/id-cli] and the record is unchanged. No binary name may take another binary's record path (F-TASK-12-1). validateNetworkModuleConfig refuses an unbundled input with 2 or more services in which one service's resolved binary name, lowercased, equals another service's lowercased resolved binary name followed by `.sha256`. The rule sits in the block that holds TASK-06's duplicate_binary_name rule and has the same reach: the same resolved names (the service's binary_name, else `<top-level binary_name>-<service_id>`, else the service_id), the same toLowerCase comparison (BINARY_NAME_PATTERN allows only ASCII), and every such input, whatever compile, release and mode say. The issue is pointer `/module_config/services/<service_id>/binary_name`, code `binary_name_hash_record_collision`, message `Binary name \"<name>\" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case`, on the later service of the pair in the services object's key order, with <name> that service's resolved name as written. runNetworkModule validates first, so generate and check both refuse before they read a source or write anything: module-run exits 1, stdout is empty, and stderr is exactly `Invalid network module_config:`, a newline, `<pointer>: <message>` and a newline. The test, `TASK-12 binary hash collision:`, runs real module-run child processes with services alpha (url https://a.example.com) and beta (url https://b.example.com), both on the Identity fixture, with target out-col, dist_dir dist-col and compile true. Each of these exits 1 with that exact stderr, naming beta and beta's name, and afterwards neither <workDir>/out-col nor <workDir>/dist-col exists: generate with release=true for id-cli + id-cli.sha256, for id-cli.sha256 + id-cli, and for id-cli + ID-CLI.SHA256; check with release=true for id-cli + id-cli.sha256; and generate with release=false and compile false for id-cli + id-cli.sha256. A near miss is accepted: id-cli + id-cli.sha256.bak, generated with release=true and compile=true into target out-near and dist_dir dist-near, exits 0 with commands [<workDir>/dist-near/id-cli, <workDir>/dist-near/id-cli.sha256.bak], writes each binary's record in the format above, and an immediate check gives []. Stop rule: the record is drift detection, not tamper-proofing. It promises nothing about a binary and record replaced together so that they agree, about whether bun build --compile writes the same bytes twice (generate always recompiles a release binary), or about which sources a binary with the recorded bytes came from (TASK-06's mtime rule stays the only link between a binary and its sources). The collision rule compares only the resolved binary names of one module-run request with each other's `<name>.sha256`. It promises nothing about a binary or record path that meets a document, a script, the target or cli directory, or a file the request does not plan (for example dist_dir set to target, or two inputs sharing one dist_dir). Bundled and single-service inputs plan one binary, so they cannot collide this way and the rule does not run for them. With 3 or more services the input is still refused, but which issues it lists beyond one per later service of a colliding pair is not promised. A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"",
   "test_tier": "integration",
   "verification_service": "the emitted CLI as a real child process per call + a loopback Bun.serve server counting requests",
   "scenario": {
    "id": "TASK-12.AC-3",
    "test_tier": "integration",
    "verification_service": "the emitted CLI as a real child process per call + a loopback Bun.serve server counting requests",
    "negative_control": {
     "would_fail_if": [
      "the 1e-9 tolerance fallback is kept (the start state): 1e-13 under 1 and 0.30000000000000004 under 0.1 are sent with 1 request each",
      "multipleOf uses the floating-point remainder `value % divisor`: 0.3 under 0.1 is refused",
      "the multipleOf check is omitted or hardcoded to pass: 0.31 under 0.1 and 1e17 under 3 are sent",
      "the loopback server is absent (connection refused): the 4 cases that must be sent return -32090 instead of a result"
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
        "append the `TASK-12 multipleOf:` test under the `TASK-12:` describe and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"` on the unchanged src; watch it fail at 1e-13 under multipleOf 1, which is sent",
        "make the change in jsonrpc-cli.ts, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"` with the emitted CLI as a real child process and the loopback server",
        "on a throwaway copy of the candidate, add the 1e-9 quotient tolerance back as a fallback after the BigInt remainder and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"`: it exits 1; keep that log as the control and never commit the mutation",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "1e-13 under multipleOf 1, 0.31 and 0.30000000000000004 under 0.1, and 1e17 under 3 each return -32602 with data.issues exactly `[{\"field\":<param>,\"code\":\"multiple_of\"}]`, and the server's request count is the same before and after",
        "1e21 under 1, 0.3 under 0.1, 1.15 under 0.01 and 3e-7 under 1e-7 each send exactly 1 request whose body is `{\"<param>\":<value>}`",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 multipleOf\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "1e-13 under multipleOf 1 sent with 1 HTTP request (the start state, F-TASK-06-4)",
        "a request reaching the loopback server for a refused value (a count above 0 across the 4 refusals)",
        "`grep -c 'TASK-12 multipleOf' packages/action-network-client-generator/test/network-module.test.ts` printing 0 (no test was added)"
       ]
      }
     }
    ]
   },
   "text": "Exact multipleOf. The CLI's inline validator (validateDraft07Value in jsonrpc-cli.ts, inlined into every emitted CLI) decides multipleOf exactly, as TASK-10's isDecimalMultipleOf in packages/rex-codegen/src/conformance.ts does. A value is a multiple when it is 0, or when the digits and exponent Number.prototype.toString prints for its absolute value and for the divisor, scaled to one common exponent as BigInt integers, leave a remainder of 0n. No tolerance, no floating-point division or remainder, and no npm package: the emitted CLI still imports only node:* (TASK-06 AC-2). A refusal is -32602 with data.issues exactly [{field, code: \"multiple_of\"}] and 0 HTTP requests; a success sends exactly 1 request whose JSON body is {<param>: <value>}. The test, `TASK-12 multipleOf:`, emits an unbundled CLI from an OpenAPI 3.1.0 document with one POST operation, mult, whose optional body params are each {\"type\":\"number\",\"multipleOf\":d}: one (d = 1), tenth (0.1), three (3), cent (0.01) and tiny (1e-7). It runs one emitted CLI child process per call against a loopback server that counts requests, and asserts: 1e-13 under 1 refused and 1e21 under 1 sent; 0.3 under 0.1 sent, and 0.31 and 0.30000000000000004 under 0.1 refused; 1e17 under 3 refused; 1.15 under 0.01 sent; and 3e-7 under 1e-7 sent (F-TASK-06-4). Stop rule: the validator decides on the number JSON.parse returns, so number text a double cannot hold exactly stays TASK-06 AC-6's accepted behavior (0.30000000000000000001 parses to 0.3 and is sent). A multipleOf that is not a finite number above 0 never reaches the validator, because T1's reader refuses it. Every other keyword keeps TASK-06 AC-6's rules and keyword table. A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts",
   "test_tier": "integration",
   "verification_service": "the committed network-module.test.ts suite: module-run and emitted CLI child processes, loopback Hono and tRPC servers, @trpc/server 11.35.1, Biome 2.6.9, bun build --compile and T2's conformance command",
   "scenario": {
    "id": "TASK-12.AC-4",
    "test_tier": "integration",
    "verification_service": "the committed network-module.test.ts suite: module-run and emitted CLI child processes, loopback Hono and tRPC servers, @trpc/server 11.35.1, Biome 2.6.9, bun build --compile and T2's conformance command",
    "negative_control": {
     "would_fail_if": [
      "an existing TASK-06 test is deleted, skipped or edited (removed) to make the run pass",
      "a TASK-12 test name holds `AC-` and a digit: TASK-06's `-t \"AC-1\"` filter selects 4 tests instead of 3",
      "generate writes no record (record absent): TASK-06's release regression test fails at its clean check",
      "the emitted CLI gains an npm import for decimal arithmetic: TASK-06's AC-2 test fails"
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
        "with the three TASK-12 tests appended and the src unchanged (the tree the RED logs of AC-1 to AC-3 run on), run `bun test packages/action-network-client-generator/test/network-module.test.ts` and watch it fail: exit 1 with exactly 3 fail, the three `TASK-12` tests, and 11 pass, every TASK-06 test (this RED log is also the baseline)",
        "with the `TASK-12 binary hash collision:` test added on the src of 61948b8 (the cycle-1 candidate: record and mode written, no collision check), run `bun test packages/action-network-client-generator/test/network-module.test.ts` and watch it fail: exit 1 with exactly 1 fail, the collision test, and 14 pass",
        "after AC-1 to AC-3 and AC-2's collision check, run `bun test packages/action-network-client-generator/test/network-module.test.ts` on the clean candidate, then each of TASK-06's filters `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"` to `-t \"AC-8\"`, and `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts packages/action-network-client-generator/src/network-module.ts`",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts` a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/network-module.test.ts` exits 0 with `0 fail` on the clean candidate, the 11 TASK-06 tests and the 4 TASK-12 tests passing (written first as a failing check: on the start src it exits 1 with only the 3 TASK-12 tests of cycle 1 failing, and on 61948b8's src with only the collision test failing)",
        "TASK-06's filters print `Ran 3 tests` for -t \"AC-1\", `Ran 2 tests` for -t \"AC-5\" and `Ran 1 test` for each of the other six, each with `0 fail`",
        "`git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports `0` deleted lines",
        "`git diff --numstat 9adaa26 -- packages/action-network-client-generator/src/network-module.ts` reports `2` deleted lines (the collision check deletes none)"
       ],
       "must_not_observe": [
        "a TASK-06 test edited, skipped or deleted (any deleted line in network-module.test.ts)",
        "a changed file outside the three `> Files:` paths",
        "a TASK-06 test failing in the RED run (the start tree was already broken, so the run is no baseline)",
        "`grep -c 'TASK-12' packages/action-network-client-generator/test/network-module.test.ts` printing 0 (no TASK-12 test exists)"
       ]
      }
     }
    ]
   },
   "text": "Nothing else changes. Every TASK-06 test in network-module.test.ts passes unchanged, and the file only gains lines: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports 0 deleted lines. No TASK-12 test or describe name holds \"AC-\" followed by a digit, so each of TASK-06's verify filters, -t \"AC-1\" to -t \"AC-8\", selects the same tests as on the start tree (3, 1, 1, 1, 2, 1, 1 and 1) and each passes, AC-3's conformance runs in both packagings among them. In src, only these change. In jsonrpc-cli.ts: decimalScale and isMultipleOf are replaced by toDecimal and isDecimalMultipleOf, and the multipleOf branch of validateDraft07Value calls isDecimalMultipleOf. In network-module.ts: two new helpers directly above fileMatchesContent (one builds a binary's record line, one compares a file's permission bits), the final return of isCompiledBinaryFresh, the script's drift condition in the check-mode branch of runNetworkModule, one new line after compileCliBinary in the generate branch that writes the record, and, in validateNetworkModuleConfig, one new `if` directly after the duplicate_binary_name `if`/`else`, inside the same unbundled, 2-or-more-services block, that pushes AC-2's binary_name_hash_record_collision issue and changes no existing line. Every other line of the two files stays as TASK-06 landed it: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/src/network-module.ts` reports 2 deleted lines, the final `return true;` of isCompiledBinaryFresh and the `if (!scriptFresh) {` of the check-mode branch."
  }
 ]
}
-->

## Out of scope

- Every TASK-06 criterion. TASK-06 owns them. This task adds two comparisons to check mode, one record to generate, one binary-name rule to validation, and replaces one validator function.
- The Draft-07 corners TASK-06 AC-6's stop rule names: a schema member or component named "__proto__", a pattern T1's reader refuses, a schema nested past 128 levels, and number text a double cannot hold exactly. No task in this sprint owns them.
- Tamper-proofing a release build (signing, or a record kept away from the binary). AC-2's stop rule covers it.
- Path overlaps other than a binary name against another binary's `<name>.sha256`: a binary or record that meets a document, a script, or the target or cli directory (for example dist_dir set to target), or two module inputs that share one dist_dir. AC-2's stop rule covers them; TASK-06's path layout owns them.
- Removing an old `<binary>.sha256` when a later generate runs with release or compile false. Check mode then reads no binary and no record, so an old record changes nothing.
- packages/rex-codegen/src/conformance.ts (TASK-10, landed). This task copies its two functions; it neither imports nor changes them.
- builder.ts, cli.ts, index.ts, lua-generator.ts and README.md, TASK-06's other files. None changes, and none is in `> Files:`.

## Risks

- TASK-07's AC-6 says dist/ "holds the CLIs after `generate --release` with compile=true". After this task, dist/ also holds one `<binary>.sha256` per binary. A TASK-07 check that lists dist/ exactly, instead of checking that each CLI is there, must expect the record files. TASK-07 has not started.
- An unbundled module_config whose binary names differ only by `.sha256` was accepted before this task and is refused now, in every mode, with compile true or false. No test, fixture or config in the repository uses such names: the planner's probe ran the root suite with the rule in place, 133 pass, 0 fail.
- Check mode reads each release binary whole to hash it. A Bun-compiled binary is about 62 MB, and hashing it took well under a second in the probe.
- When `bun build --compile` fails, generate throws before it writes the record, and any older record stays. The next check then lists the binary unless its bytes match the older record, which means it is the older binary.
- `stat` follows a symlink, so a script that is a symlink to a 0755 file with the right text checks clean. AC-1's stop rule covers it.
- TASK-06's verifies filter this file with `-t "AC-<n>"`. A TASK-12 test or describe name holding "AC-" and a digit would change what they select.
- The release cases compile real binaries. In the probe each took under 1 s; give the two module-run tests a 180_000 ms timeout and the multipleOf test 120_000 ms.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the real services its row names: real `module-run` and emitted CLI child processes, real `bun build --compile` binaries, the real filesystem, and a real loopback server that counts requests. A criterion whose proof is a stub, a skip, or a mocked filesystem, hasher or HTTP server is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN artifact paths, and the line showing the real service ran (the `drifted_files` a real check returned, or the loopback request count). Every RED and GREEN log records `git rev-parse HEAD`, `git status --porcelain` and `bun --version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

## Agent instructions

1. Start from the trunk after TASK-06 lands. TASK-06's candidate is 9adaa26. Check the base: `git diff --stat 9adaa26 HEAD -- packages/action-network-client-generator/src/network-module.ts packages/action-network-client-generator/src/jsonrpc-cli.ts packages/action-network-client-generator/test/network-module.test.ts` prints nothing. If it prints anything, TASK-06 landed other code: report it under `deviations`, work from what is there, and use TASK-06's landed commit in place of 9adaa26 in AC-4's numstat check.
   - Cycle 3 and later (ask-25): this task's branch holds the cycle-1 candidate 61948b8. Its review passed AC-1, AC-3, AC-4 and AC-2's single-service case; F-TASK-12-1 is the only open finding. Keep 61948b8's commits. This cycle adds only the collision test (instruction 2), its RED (instruction 3) and the collision check (instruction 4). Check the base: `git diff --stat 61948b8 HEAD -- packages/action-network-client-generator/src/network-module.ts packages/action-network-client-generator/src/jsonrpc-cli.ts packages/action-network-client-generator/test/network-module.test.ts` prints nothing. If the branch does not hold 61948b8, do every instruction below from the trunk.
2. Write the tests first. Append to the end of network-module.test.ts two small helpers and one `describe` named starting `TASK-12:`, with four tests whose own names start with `TASK-12 script mode:`, `TASK-12 binary hash:`, `TASK-12 multipleOf:` and `TASK-12 binary hash collision:`. Each verify selects its tests by prefix: AC-2's `-t "TASK-12 binary hash"` selects both binary hash tests. A `-t` filter that matches no test exits 1.
   - No TASK-12 test or describe name may hold "AC-" followed by a digit (see `## Risks`).
   - Helpers: `readMode(filePath)` returns `(await stat(filePath)).mode & 0o7777`, and `sha256Hex(bytes)` returns `crypto.createHash("sha256").update(bytes).digest("hex")`. The file already imports `crypto`, `chmodSync`, `existsSync`, `rm`, `stat` and `utimes`. Import nothing new.
   - Use the file's own helpers: `makeTempDir`, `must`, `emitServiceViaModuleRun`, `invokeEmittedCli`, `startCustomHttpServer`, and `path.join(FIXTURES_DIR, "identity.openapi.json")` as every service's OpenAPI source.
   - `TASK-12 script mode:` uses three configs. Dev: `{ packaging: "unbundled", target: "out-dev", url: "https://api.example.com", source: { kind: "openapi", path } }`, input_id `id_dev`, release false. Two services: `{ packaging: "unbundled", target: "out-multi", binary_name: "idm", services: { alpha: { source, url: "https://a.example.com" }, beta: { source, url: "https://b.example.com" } } }`, input_id `id_multi`. Release: `{ packaging: "unbundled", target: "out-rel", dist_dir: "dist-rel", binary_name: "id-cli", compile: true, url: "https://api.example.com", source }`, input_id `id_rel`, release true. Generate each, then chmod and check as AC-1 states, asserting `drifted_files` with `toEqual`, `services[0].command`, and `readMode` after each check.
   - `TASK-12 binary hash:` uses the release config above. Keep this order, so that the RED run fails at the finding itself: generate; read the compiled bytes with `Bun.file(bin).bytes()`; a clean check gives `[]`; write the `#!/bin/sh` script (`touch '<marker>'`, `exit 7`) over the binary, chmod it 0755 and `utimes` it to `Date.now() + 60_000`; check and assert as AC-2 states; assert the record's text; write the compiled bytes back with `Bun.write`, chmod 0755 and `utimes` to the same date, and check; `rm` the record and check; write 64 zeros, two spaces, `id-cli` and a newline to the record and check.
   - `TASK-12 multipleOf:` writes the OpenAPI document AC-3 names (POST `/m`, operationId `mult`, a required JSON body schema `{ type: "object", properties: { one, tenth, three, cent, tiny } }`, and a 200 response with schema `{}`). The loopback handler returns `Response.json({ rawBody: await req.text() })`. Emit with `{ packaging: "unbundled", target: "out", url: srv.url, allow_loopback_http: true, source: { kind: "openapi", path } }`. For each case, send `{"jsonrpc":"2.0","id":1,"method":"mult","params":{"<param>":<text>}}` plus a newline, with the number written as literal text (not `JSON.stringify` of a number), so 1e-13 and 0.30000000000000004 reach the CLI as written. A sent case asserts no error, the count up by exactly 1, and `rawBody` equal to `JSON.stringify({ [param]: Number(text) })`. A refused case asserts code -32602, `data.issues` `toEqual` `[{ field: param, code: "multiple_of" }]`, and the count unchanged.
   - `TASK-12 binary hash collision:` goes inside the `TASK-12:` describe, after its last test, with a 180_000 ms timeout. Each config is `{ packaging: "unbundled", target, dist_dir, compile, services: { alpha: { source, url: "https://a.example.com", binary_name: <alpha> }, beta: { source, url: "https://b.example.com", binary_name: <beta> } } }`. Run the five refused cases of AC-2 through `invokeModuleRun` (protocol `clever-girl-module/v1`, input_id `id_col`, config_dir the workDir, target out-col, dist_dir dist-col) and assert `res.exitCode` 1, `res.stdout` `""`, `res.stderr` `toBe` the exact text AC-2 gives (with beta's name as written), and `existsSync` false for out-col and dist-col after each. Then generate and check the near miss with `emitServiceViaModuleRun` (input_id `id_near`, target out-near, dist_dir dist-near, release true, compile true), asserting the two commands with `toEqual`, each record's text against `sha256Hex(await Bun.file(bin).bytes())` and the file name, and the check's `drifted_files` `[]`. Refused cases compile nothing, so they are fast.
   - Biome's `noUnsafeOptionalChaining` refuses `(out.reply?.result as { rawBody: string }).rawBody`. Write `(out.reply?.result as { rawBody?: string } | undefined)?.rawBody`.
   - Do not change any existing line of the file.
3. RED logs.
   - AC-1 to AC-3: run each verify on the unchanged src. Each fails: AC-1 at the dev script at 0644 (`[]` received), AC-2 at the replaced binary (`[]` received), AC-3 at 1e-13 under multipleOf 1 (no error: it was sent).
   - AC-4: on that same tree (TASK-12 tests appended, src unchanged), run `bun test packages/action-network-client-generator/test/network-module.test.ts`. It exits 1 with exactly 3 fail, the three TASK-12 tests, and 11 pass. That log is AC-4's RED and its baseline: it shows every TASK-06 test passed before the change. Its proof row's `red` is that log, never null.
   - The collision test: add it on the src of 61948b8 and run AC-2's verify. It exits 1 with 1 pass (`TASK-12 binary hash:`) and 1 fail, the collision test at its first case (generate of id-cli + id-cli.sha256 exits 0, expected 1). On that same tree, `bun test packages/action-network-client-generator/test/network-module.test.ts` exits 1 with 14 pass and 1 fail, the collision test. Keep both logs: the first is AC-2's RED for the collision rule, the second AC-4's. The cycle-1 RED logs stay valid for everything else.
   - Take the mutation controls each scenario names on throwaway copies, and never commit a mutation.
4. Make the change.
   - In jsonrpc-cli.ts, replace everything from `function decimalScale(` up to `function matchesSchemaType(` with:

     ```ts
     function toDecimal(n: number): { digits: bigint; exp: number } {
       const [mantissa = "0", expPart = "0"] = Math.abs(n).toString().split("e");
       const [whole = "", frac = ""] = mantissa.split(".");
       return {
         digits: BigInt(whole + frac),
         exp: Number(expPart) - frac.length,
       };
     }

     function isDecimalMultipleOf(value: number, divisor: number): boolean {
       if (!Number.isFinite(value) || !Number.isFinite(divisor) || divisor <= 0) return false;
       if (value === 0) return true;
       const a = toDecimal(value);
       const b = toDecimal(divisor);
       const minExp = Math.min(a.exp, b.exp);
       const scaledValue = a.digits * 10n ** BigInt(a.exp - minExp);
       const scaledDivisor = b.digits * 10n ** BigInt(b.exp - minExp);
       return scaledValue % scaledDivisor === 0n;
     }
     ```

     Then in validateDraft07Value's multipleOf branch, call `isDecimalMultipleOf(value, schema.multipleOf)` in place of `isMultipleOf(value, schema.multipleOf)`.
   - In network-module.ts, add directly above `fileMatchesContent`:

     ```ts
     /** The SHA-256 record generate writes beside a compiled binary: `<hex>  <name>\n` (shasum -c format). */
     async function binaryHashRecord(binaryPath: string): Promise<string> {
       const hex = new Bun.CryptoHasher("sha256")
         .update(await Bun.file(binaryPath).bytes())
         .digest("hex");
       return `${hex}  ${path.basename(binaryPath)}\n`;
     }

     async function hasMode(filePath: string, mode: number): Promise<boolean> {
       try {
         return ((await stat(filePath)).mode & 0o7777) === mode;
       } catch {
         return false;
       }
     }
     ```

   - Replace the final `return true;` of `isCompiledBinaryFresh` with `` return fileMatchesContent(`${binaryPath}.sha256`, await binaryHashRecord(binaryPath)); ``. The hash runs only after the lstat, size, execute-bit and mtime checks pass.
   - In the check-mode branch of `runNetworkModule`, change `if (!scriptFresh) {` to `if (!scriptFresh || !(await hasMode(cli.scriptPath, 0o755))) {`. Keep passing `scriptFresh` (the text comparison only) to `isCompiledBinaryFresh`, so a script's mode never lists its binary.
   - In the generate branch, directly after `await compileCliBinary(cli.scriptPath, cli.binaryPath, config.compile_target);`, add `` await Bun.write(`${cli.binaryPath}.sha256`, await binaryHashRecord(cli.binaryPath)); ``.
   - In `validateNetworkModuleConfig`, directly after the `if (seenBinaryLower.has(binKey)) { … } else { seenBinaryLower.add(binKey); }` that pushes `duplicate_binary_name`, still inside `if (top.packaging === "unbundled" && normalizedServices.length > 1) {`, add:

     ```ts
     if (
       seenBinaryLower.has(`${binKey}.sha256`) ||
       (binKey.endsWith(".sha256") && seenBinaryLower.has(binKey.slice(0, -".sha256".length)))
     ) {
       issues.push({
         pointer: formatPointer(["module_config", "services", svc.service_id, "binary_name"]),
         code: "binary_name_hash_record_collision",
         message: `Binary name "${resolvedBinName}" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case`,
       });
     }
     ```

     The two halves catch the two orders: the first fires when an earlier name is this name plus `.sha256`, the second when this name is an earlier name plus `.sha256`. It is a pure insertion; change no existing line of the loop.
   - The planner's probes needed 16 added and 34 deleted lines in jsonrpc-cli.ts and, against 9adaa26, 29 added and 2 deleted in network-module.ts (19 and 2 for the record and the mode, 10 and 0 for the collision check), after `biome check --write`. Change nothing else in either file.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`. Run each verify twice: AC-2's verify runs 2 tests and AC-4's 15. Also run TASK-06's eight filters, `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-<n>"` for n = 1 to 8, and record that they print `Ran 3 tests` (AC-1), `Ran 2 tests` (AC-5) and `Ran 1 test` (the other six), each with `0 fail`.
6. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit, with `REX_AUTOSTART=0` set for `bun test`. Every gate exits 0 and `bun test` reports `0 fail`. Do not pin the root test count: other tasks may land tests first.
7. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. TASK-06.md: AC-1, AC-2 and AC-6, and the `## Amendments` entry for ask-23, which names this task and holds the planner's check-mode and keyword tables.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-06/triage-1.json`, and findings F-TASK-06-3 and F-TASK-06-4 in `cycle-2.verdict.json` beside it. The reviewer's reproduction is in `TASK-06/evidence/reviewer-cycle-2-r0/live-probes-async.log`.
3. packages/action-network-client-generator/src/network-module.ts at 9adaa26: `compileCliBinary` (line 1041), `fileMatchesContent` (line 1066), `isCompiledBinaryFresh` (lines 1072-1109), and `runNetworkModule`'s check-mode and generate branches (lines 1305-1355).
4. packages/action-network-client-generator/src/jsonrpc-cli.ts at 9adaa26: `decimalScale` (line 347), `isMultipleOf` (lines 361-383), and the multipleOf branch of `validateDraft07Value` (lines 521-526).
5. packages/rex-codegen/src/conformance.ts on the trunk [PRIMARY PATTERN]: `toDecimal` and `isDecimalMultipleOf` (lines 344-366), TASK-10's exact rule. Read only.
6. packages/action-network-client-generator/test/network-module.test.ts at 9adaa26: the helpers (lines 28-267), the AC-1 release regression test (lines 485-592), and the AC-6 test (lines 2276-2462).
7. AGENTS.md (root): `## Module CLI contract` (the -32602 row) and `## Verification gates`.
8. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-12/cycle-1.verdict.json` (finding F-TASK-12-1) and `cycle-2.blocked.json` beside it. The reviewer's reproduction is `TASK-12/evidence/reviewer-cycle-1-r0/collision.log`; the implementer's is `TASK-12/evidence/implementer-cycle-2/red/f-task-12-1-repro.log`.
9. packages/action-network-client-generator/src/network-module.ts at 9adaa26: `validateNetworkModuleConfig`'s uniqueness loop (lines 819-849), where `duplicate_binary_name` is pushed (lines 839-847). The collision check goes directly after it.

## Coding standards

- Tests drive real `module-run` and emitted CLI child processes, the real filesystem, real `bun build --compile` binaries and a loopback server that counts requests. No mocked filesystem, hasher or HTTP.
- The emitted CLI stays node:*-only in inline mode. Copy TASK-10's two functions; do not import from rex-codegen. No new dependency anywhere.
- Append the TASK-12 tests. No existing line of network-module.test.ts changes.
- Keep the diff minimal. Biome 2.6.9 clean.

## Planner probe

Probed 2026-12-03 on an export of trunk 9c4e3a2 (`git archive`) with the eight files of TASK-06's candidate 9adaa26 laid over it, then `bun install --frozen-lockfile`, with Bun 1.4.2. The trunk has not touched packages/action-network-client-generator since 2deaf91, 9adaa26's base.

- **Start state.** The three tests in agent instruction 2 ran on the unchanged src, and each failed for its own finding: the dev script at 0644 gave `[]`, the replaced binary gave `[]`, and 1e-13 under multipleOf 1 was sent. The whole file gave 11 pass and 3 fail, only the TASK-12 tests failing. A separate run of all eight multipleOf cases matched the table in `## Context`.
- **With the change in agent instruction 4** (jsonrpc-cli.ts +16 -34, network-module.ts +19 -2): the three tests passed. The whole file gave 14 pass, 0 fail. TASK-06's filters `-t "AC-1"` to `-t "AC-8"` ran 3, 1, 1, 1, 2, 1, 1 and 1 tests, all passing. The test file gained 256 lines and lost 0.
- **Negative controls.** Each ran on the candidate with one mutation, against the three TASK-12 tests and TASK-06's AC-1 filter:
  - The mode comparison dropped: only the script mode test fails.
  - The mode folded into the binary's cascade (`scriptFresh` includes the mode): only the script mode test fails, at the release case.
  - The hash comparison dropped (`isCompiledBinaryFresh` returns true after the mtime checks): only the binary hash test fails.
  - Generate writes no record: the script mode and binary hash tests fail, and so does TASK-06's AC-1 release regression test, at its clean check.
  - The 1e-9 quotient tolerance added back as a fallback: only the multipleOf test fails.
  - multipleOf by the floating-point remainder `value % divisor`: only the multipleOf test fails.
- **Gates.** `bun install --frozen-lockfile`, `bun run lint` (56 files, after one `noUnsafeOptionalChaining` fix in the draft test), `bun run typecheck` and `bash scripts/check-workflows.sh` exited 0. Root `REX_AUTOSTART=0 bun test` gave 132 pass, 0 fail.
- **ask-25 probe (collision rule).** On an export of the cycle-1 candidate 61948b8 (`git archive`, `bun install --frozen-lockfile`, Bun 1.4.2), with the test and check of agent instructions 2 and 4:
  - RED, 61948b8's src: AC-2's verify exited 1 with 1 pass and 1 fail, the collision test at its first case (generate of id-cli + id-cli.sha256 exited 0, expected 1).
  - GREEN: AC-2's verify exited 0 with 2 pass, twice. All five refused runs left out-col and dist-col absent. The near miss gave commands `dist-near/id-cli` and `dist-near/id-cli.sha256.bak` and an immediate check `[]`.
  - Negative controls, each exiting 1 at the collision test: case-sensitive comparison (fails at id-cli + ID-CLI.SHA256); the `.sha256`-stripping half dropped (fails at id-cli + id-cli.sha256); the check gated on `top.compile` (fails at the compile-false generate); a refusal moved into the generate branch after the scripts are written, with the exact same stderr (fails at `existsSync(out-col)`); any name holding `.sha256` refused (fails at the reversed pair, whose refusal names alpha).
  - The whole file gave 15 pass, 0 fail. TASK-06's filters `-t "AC-1"` to `-t "AC-8"` ran 3, 1, 1, 1, 2, 1, 1 and 1 tests, all passing. Against 9adaa26 the test file gained 419 lines and lost 0, and network-module.ts gained 29 and lost 2.
  - Gates: `bun install --frozen-lockfile`, `bun run lint` (56 files), `bun run typecheck` and `bash scripts/check-workflows.sh` exited 0. Root `REX_AUTOSTART=0 bun test` gave 133 pass, 0 fail.

## Amendments

### 2026-12-03: refuse binary names that differ only by `.sha256` (ask-25, review finding F-TASK-12-1)

Authorized by ask-25 (kind revise), from TASK-12's cycle-2 blocked report (`cycle-2.blocked.json`, sha256 `ae7f3ff563632f509b978651106c0b13e1a0f4c80bfd19331721b0c1e05c290c`), its decision (`blocked-decision-c2.json`, sha256 `fba6d170f73aa00c1d5a70f30f9ec2767fc47f5b0f84fbe9bbccdefb2e1fd192`) and the cycle-1 review (`cycle-1.verdict.json`, sha256 `8f657b03f880381cd7083336b97a3bccc26aea15973be1f08dfd5191be557989`). The review passed AC-1, AC-3 and AC-4 on candidate 61948b8. It failed AC-2 on F-TASK-12-1: in an unbundled release with two services named id-cli and id-cli.sha256 (either order, or with the case folded), generate exits 0 while one service's binary and the other's checksum record overwrite each other, and an immediate check reports drift. The fix belongs in validation, which AC-4's closed list of edits did not allow, so the implementer correctly stopped.

**Which way: AC-4 yields, by one named insertion.** AC-2 now requires validateNetworkModuleConfig to refuse such names. AC-4's closed list gains one location: a new `if` in validateNetworkModuleConfig, directly after the `duplicate_binary_name` `if`/`else`, which changes no existing line.

**Why not exclude the collision from AC-2.** The `.sha256` record is this task's own addition. Before it, id-cli and id-cli.sha256 were two harmless names. Excluding the case would ship a regression this task created. Generate would exit 0 while it replaced a 62 MB executable with 73 bytes of text, and the next check would report drift that no generate can clear. Refusing the names costs one 10-line insertion and no changed line. Validation is the one place that both generate and check pass through before they read a source or write a file, and it already holds the same kind of rule, with the same reach.

**The closed rule.**

| Question | Answer |
|---|---|
| Configurations | `packaging: "unbundled"` with 2 or more services, the exact block of `duplicate_binary_name`. Every such input is refused, whatever `compile`, `release` and `mode` say. Bundled and single-service inputs plan one binary and cannot collide this way. |
| Comparison | Resolved binary names (as `duplicate_binary_name` resolves them), lowercased with `toLowerCase`. BINARY_NAME_PATTERN allows only ASCII, so this is plain ASCII case folding. A pair collides when one name equals the other plus `.sha256`, in either order. |
| Check mode | Refuses too, because runNetworkModule validates before it branches on mode. |
| Issue | Pointer `/module_config/services/<later service_id>/binary_name`, code `binary_name_hash_record_collision`, message `Binary name "<name>" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case`. |
| Observable | module-run exits 1, stdout is empty, and stderr is exactly `Invalid network module_config:\n<pointer>: <message>\n`. Neither the target nor the dist_dir exists afterwards. |
| Proof | `TASK-12 binary hash collision:`, run by real module-run child processes and selected by AC-2's unchanged verify, `-t "TASK-12 binary hash"`. It covers 5 refused runs (exact, reversed and case-folded generate, a check, and a compile-false generate) and 1 accepted near miss (id-cli + id-cli.sha256.bak, a real two-binary release whose immediate check gives `[]`). |
| Stop rule | Only names in one request, compared with each other's `<name>.sha256`. Other path overlaps (a binary or record against a document, a script or a directory, dist_dir set to target, two inputs sharing one dist_dir) and the issue list for 3 or more services are not promised. |

What changed:

- **AC-2.** The collision rule, its test and its stop rule are added before the existing stop rule, which now also covers what the collision rule does not promise. The scenario gains six negative controls, three steps (RED on 61948b8, the change, the mutation controls), two must_observe items and two must_not_observe items. Its pass count becomes 2. The verify, the verification_service and every assertion 61948b8 already passes are unchanged.
- **AC-4.** The src list gains the validation insertion, and the claim "every other line stays" becomes checkable: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/src/network-module.ts` reports 2 deleted lines. The test-file rule (0 deleted lines), TASK-06's eight filter counts and the verify are unchanged. The scenario's full-file count becomes 11 TASK-06 tests plus 4 TASK-12 tests, and it gains a RED step on 61948b8.
- **Context, test criterion 2, out of scope, risks, agent instructions 1 to 5, reading list items 8 and 9, and the planner probe** describe the rule, the resume point (61948b8) and the probe.
- **Unchanged:** AC-1, AC-3, every verify command, `write_allowed`, the `> Files:` line, the `AGENT` line and the dependencies. No other task, SPRINT.md or human-flows.json changes, and no flow is owned by this task.

## Handoff

```json
{
  "task": "TASK-12",
  "commit_sha": "a7608250286acdaaeee96fbf0f0ad1e573dae761",
  "done": "Completed TASK-12 including the ask-25 amendment resolving review finding F-TASK-12-1 on top of cycle-1 commit 61948b8 and trunk merge ad664a2. Appended the real-process 'TASK-12 binary hash collision:' test to packages/action-network-client-generator/test/network-module.test.ts (3227-3353), captured its RED logs on 61948b8's unchanged src (implementer-cycle-3/red/ac-2.log, implementer-cycle-3/red/ac-4.log), inserted the 10-line ASCII case-folded binary-vs-'.sha256' collision check in validateNetworkModuleConfig (packages/action-network-client-generator/src/network-module.ts:848-857) directly after duplicate_binary_name without altering any existing line (+29/-2 vs 9adaa26; jsonrpc-cli.ts +16/-34; network-module.test.ts +466/-0), verified all three negative-control mutations on throwaway archive copies (case-sensitive, no-strip-half, gate-compile) exit 1 at their targeted assertions, and captured fresh deterministic GREEN receipts (two runs each) for AC-1 through AC-4, all eight TASK-06 filters, and all five AGENTS.md workspace gates (133 pass, 0 fail) on clean commit a7608250286acdaaeee96fbf0f0ad1e573dae761.",
  "deviations": [
    "Unchanged AC-1 and AC-3 retain their verified cycle-1 start-state RED logs (implementer-cycle-1/red/ac-1.log, implementer-cycle-1/red/ac-3.log) while AC-2 and AC-4 carry fresh cycle-3 collision RED logs on 61948b8's src (implementer-cycle-3/red/ac-2.log, implementer-cycle-3/red/ac-4.log) beside cycle-1's baseline RED logs; all four GREEN logs and workspace gates were re-run fresh on clean commit a7608250286acdaaeee96fbf0f0ad1e573dae761.",
    "In implementer-cycle-3/green/ac-4.log (retained alongside implementer-cycle-3/recovery-note.md), both full-suite runs passed 15/15 and seven of eight TASK-06 filters passed, while TASK-06 FILTER AC-4 hit a transient 5000ms timeout (5002.06ms on first invokeEmittedCli at network-module.test.ts:1336 under macOS first-execve() scanning); attempt 2 in implementer-cycle-3/green/ac-4-run2.log passed cleanly across both 15/15 full runs, all eight TASK-06 filters (AC-4 in 580ms), and numstat."
  ],
  "concerns": [
    "Dependent TASK-07 checks on dist/ after release+compile generate must account for the sibling <binary>.sha256 record file written by packages/action-network-client-generator/src/network-module.ts:1379 beside each compiled binary.",
    "Under concurrent macOS host load, first-execve() provenance scanning on freshly written 0755 scripts can occasionally push TASK-06's unmodified AC-4 test over Bun's default 5000ms timeout (observed once in implementer-cycle-3/green/ac-4.log:149-191 and passed in 580ms in implementer-cycle-3/green/ac-4-run2.log:149-166)."
  ],
  "findings": [
    "packages/action-network-client-generator/src/network-module.ts:848-857 inserts the 10-line ASCII case-folded .sha256 collision check directly after duplicate_binary_name inside the unbundled multi-service block (git diff --numstat 9adaa26 reports +29/-2 on network-module.ts, matching AC-4's exact two deleted lines).",
    "packages/action-network-client-generator/src/jsonrpc-cli.ts:347-365,504 retains exact BigInt decimal toDecimal/isDecimalMultipleOf (+16/-34 vs 9adaa26), keeping emitted CLIs node:*-only with zero npm imports.",
    "packages/action-network-client-generator/test/network-module.test.ts:3227-3353 appends TASK-12 binary hash collision: inside the TASK-12: describe block (git diff --numstat 9adaa26 reports +466/-0, keeping all 11 TASK-06 tests untouched and TASK-06 filter counts at 3, 1, 1, 1, 2, 1, 1, 1).",
    "Cycle-3 RED runs on 61948b8's unchanged src (implementer-cycle-3/red/ac-2.log, implementer-cycle-3/red/ac-4.log) exited 1 with only TASK-12 binary hash collision: failing at its first case (exact id-cli + id-cli.sha256 exited 0 instead of 1), and all three cycle-3 negative-control mutations on throwaway archive copies of a7608250286acdaaeee96fbf0f0ad1e573dae761 (ac-2-mutation-case-sensitive.log, ac-2-mutation-no-strip-half.log, ac-2-mutation-gate-compile.log) exited 1 at case-folded, exact, and compile-false respectively.",
    "All four AC verifies passed twice deterministically on clean commit a7608250286acdaaeee96fbf0f0ad1e573dae761 (implementer-cycle-3/green/ac-{1,2,3}.log, ac-4-run2.log), and all five AGENTS.md workspace gates exited 0 on a7608250286acdaaeee96fbf0f0ad1e573dae761 (implementer-cycle-3/green/gates.log: bun install --frozen-lockfile, Biome 2.6.9 Checked 56 files, bun run typecheck, REX_AUTOSTART=0 bun test 133 pass / 0 fail across 9 files, and bash scripts/check-workflows.sh).",
    "review_rules.py list on AGENTS.md governing packages/action-network-client-generator/src/network-module.ts, packages/action-network-client-generator/src/jsonrpc-cli.ts, and packages/action-network-client-generator/test/network-module.test.ts returned status no-section and 0 rules."
  ],
  "scope_impact": [],
  "feedback": []
}
```
