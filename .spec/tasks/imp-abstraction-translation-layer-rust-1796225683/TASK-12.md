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

**Stop rules.** TASK-06 reached its attempt limit because AC-1 and AC-6 gave no closed list of what they checked, so each review found one more case. Each criterion here names exactly what it compares, and ends with a stop rule for what it does not promise.

For the pinned decisions D1-D19 and T6's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Script mode. Check mode also compares each emitted CLI script's mode: a script drifts when its permission bits, `stat(path).mode & 0o7777` (stat follows a symlink, as exec does), are not exactly 0o755. This holds for every planned script (cli/index.ts, or cli/<binary>.ts per service of a multi-service unbundled input), whether release is true or false. A script that drifts by mode is listed once in drifted_files, as a script that drifts by text is, and its mode alone never lists the binary: the binary still drifts only by TASK-06's comparison (c) and this task's AC-2. Check mode never chmods. The test, `TASK-12 script mode:`, runs real module-run child processes on test/fixtures/identity.openapi.json. Unbundled with release=false (target out-dev): the script at 0644, at 0775 and at 0700 each gives drifted_files exactly [<workDir>/out-dev/cli/index.ts], with command naming that script and the mode unchanged after the check, and the script back at 0755 gives []. Two services in one unbundled input (target out-multi, binary_name idm, services alpha and beta): cli/idm-beta.ts at 0644 gives exactly [<workDir>/out-multi/cli/idm-beta.ts]. A release build (release=true, compile=true, target out-rel, dist_dir dist-rel, binary_name id-cli): cli/index.ts at 0644 gives exactly [<workDir>/out-rel/cli/index.ts], with command naming <workDir>/dist-rel/id-cli (F-TASK-06-3). Stop rule: the mode comparison reads only those 12 permission bits of each planned script. It promises nothing about a script's owner, group, file type or symlink target, or about a document's mode; the binary's execute bit stays TASK-06's comparison (c). A finding about any of these is not a finding against this task.
- [ ] AC-2: Binary bytes. When generate compiles a release binary (release=true and compile=true), it then writes <binary>.sha256 beside it, holding exactly one line: the 64 lowercase hex digits of the SHA-256 of the binary's bytes, two spaces, the binary's file name, and a newline (the format `shasum -a 256 -c` reads). In check mode with release=true and compile=true, a binary that passes TASK-06's comparison (c) still drifts when <binary>.sha256 is missing or its text, as Bun.file().text() reads it, differs from that line computed over the binary's current bytes. Check mode reads and hashes the bytes. It never runs the binary, never compiles, and never writes, chmods or touches the binary or its record. The record is not a planned path: it is never listed in drifted_files, and a missing or wrong record is reported as its binary's drift. With release or compile false, check mode reads no binary and no record (TASK-06). The test, `TASK-12 binary hash:`, runs real module-run child processes on the Identity fixture with release=true, compile=true, target out-rel, dist_dir dist-rel and binary_name id-cli. A clean check gives []. With dist-rel/id-cli replaced by a 0755 shell script (`#!/bin/sh`, a `touch` of a marker file, `exit 7`) whose mtime is 60 s in the future, check gives exactly [<workDir>/dist-rel/id-cli] with command naming it, the marker file does not exist afterwards, and the script's text and mtime are unchanged (F-TASK-06-3). The record's text is `<sha256 of the compiled bytes>  id-cli` plus a newline. With the compiled bytes written back (0755, the same future mtime) check gives []. With the record deleted, check gives exactly [<workDir>/dist-rel/id-cli] and the record stays absent. With the record holding 64 zeros, check gives exactly [<workDir>/dist-rel/id-cli] and the record is unchanged. Stop rule: the record is drift detection, not tamper-proofing. It promises nothing about a binary and record replaced together so that they agree, about whether bun build --compile writes the same bytes twice (generate always recompiles a release binary), or about which sources a binary with the recorded bytes came from (TASK-06's mtime rule stays the only link between a binary and its sources). A finding about any of these is not a finding against this task.
- [ ] AC-3: Exact multipleOf. The CLI's inline validator (validateDraft07Value in jsonrpc-cli.ts, inlined into every emitted CLI) decides multipleOf exactly, as TASK-10's isDecimalMultipleOf in packages/rex-codegen/src/conformance.ts does. A value is a multiple when it is 0, or when the digits and exponent Number.prototype.toString prints for its absolute value and for the divisor, scaled to one common exponent as BigInt integers, leave a remainder of 0n. No tolerance, no floating-point division or remainder, and no npm package: the emitted CLI still imports only node:* (TASK-06 AC-2). A refusal is -32602 with data.issues exactly [{field, code: "multiple_of"}] and 0 HTTP requests; a success sends exactly 1 request whose JSON body is {<param>: <value>}. The test, `TASK-12 multipleOf:`, emits an unbundled CLI from an OpenAPI 3.1.0 document with one POST operation, mult, whose optional body params are each {"type":"number","multipleOf":d}: one (d = 1), tenth (0.1), three (3), cent (0.01) and tiny (1e-7). It runs one emitted CLI child process per call against a loopback server that counts requests, and asserts: 1e-13 under 1 refused and 1e21 under 1 sent; 0.3 under 0.1 sent, and 0.31 and 0.30000000000000004 under 0.1 refused; 1e17 under 3 refused; 1.15 under 0.01 sent; and 3e-7 under 1e-7 sent (F-TASK-06-4). Stop rule: the validator decides on the number JSON.parse returns, so number text a double cannot hold exactly stays TASK-06 AC-6's accepted behavior (0.30000000000000000001 parses to 0.3 and is sent). A multipleOf that is not a finite number above 0 never reaches the validator, because T1's reader refuses it. Every other keyword keeps TASK-06 AC-6's rules and keyword table. A finding about any of these is not a finding against this task.
- [ ] AC-4: Nothing else changes. Every TASK-06 test in network-module.test.ts passes unchanged, and the file only gains lines: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports 0 deleted lines. No TASK-12 test or describe name holds "AC-" followed by a digit, so each of TASK-06's verify filters, -t "AC-1" to -t "AC-8", selects the same tests as on the start tree (3, 1, 1, 1, 2, 1, 1 and 1) and each passes, AC-3's conformance runs in both packagings among them. In src, only these change. In jsonrpc-cli.ts: decimalScale and isMultipleOf are replaced by toDecimal and isDecimalMultipleOf, and the multipleOf branch of validateDraft07Value calls isDecimalMultipleOf. In network-module.ts: two new helpers directly above fileMatchesContent (one builds a binary's record line, one compares a file's permission bits), the final return of isCompiledBinaryFresh, the script's drift condition in the check-mode branch of runNetworkModule, and one new line after compileCliBinary in the generate branch that writes the record. Every other line of the two files stays as TASK-06 landed it.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Check mode lists each planned script whose permission bits are not exactly 0755, and only that script, with release true or false. | AC-1 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "TASK-12 script mode"` | [ ] TRUE [ ] FALSE |
| 2 | Generate records each release binary's SHA-256 beside it, and check mode lists a binary whose bytes differ, without running or rebuilding it. | AC-2 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "TASK-12 binary hash"` | [ ] TRUE [ ] FALSE |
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
      "check mode rebuilds or rewrites the binary or its record: the replaced script's text or mtime, or the 64-zero record, is changed after the check"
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
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "a clean release check gives drifted_files `[]`",
        "with the binary replaced by a newer 0755 `#!/bin/sh` script that touches a marker and exits 7, check gives exactly `[<workDir>/dist-rel/id-cli]`, the marker file does not exist, and the script's text and mtime are unchanged",
        "`dist-rel/id-cli.sha256` reads `<sha256 hex of the compiled bytes>  id-cli` plus 1 newline",
        "with the compiled bytes back, check gives `[]`; with the record deleted, and with the record holding 64 zeros, check gives exactly `[<workDir>/dist-rel/id-cli]` each time, and the record stays absent, then unchanged",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"TASK-12 binary hash\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty drifted_files `[]` for the replaced binary (the start state, F-TASK-06-3)",
        "`<workDir>/dist-rel/id-cli.sha256` listed in drifted_files",
        "the marker file present after a check (the binary ran)"
       ]
      }
     }
    ]
   },
   "text": "Binary bytes. When generate compiles a release binary (release=true and compile=true), it then writes <binary>.sha256 beside it, holding exactly one line: the 64 lowercase hex digits of the SHA-256 of the binary's bytes, two spaces, the binary's file name, and a newline (the format `shasum -a 256 -c` reads). In check mode with release=true and compile=true, a binary that passes TASK-06's comparison (c) still drifts when <binary>.sha256 is missing or its text, as Bun.file().text() reads it, differs from that line computed over the binary's current bytes. Check mode reads and hashes the bytes. It never runs the binary, never compiles, and never writes, chmods or touches the binary or its record. The record is not a planned path: it is never listed in drifted_files, and a missing or wrong record is reported as its binary's drift. With release or compile false, check mode reads no binary and no record (TASK-06). The test, `TASK-12 binary hash:`, runs real module-run child processes on the Identity fixture with release=true, compile=true, target out-rel, dist_dir dist-rel and binary_name id-cli. A clean check gives []. With dist-rel/id-cli replaced by a 0755 shell script (`#!/bin/sh`, a `touch` of a marker file, `exit 7`) whose mtime is 60 s in the future, check gives exactly [<workDir>/dist-rel/id-cli] with command naming it, the marker file does not exist afterwards, and the script's text and mtime are unchanged (F-TASK-06-3). The record's text is `<sha256 of the compiled bytes>  id-cli` plus a newline. With the compiled bytes written back (0755, the same future mtime) check gives []. With the record deleted, check gives exactly [<workDir>/dist-rel/id-cli] and the record stays absent. With the record holding 64 zeros, check gives exactly [<workDir>/dist-rel/id-cli] and the record is unchanged. Stop rule: the record is drift detection, not tamper-proofing. It promises nothing about a binary and record replaced together so that they agree, about whether bun build --compile writes the same bytes twice (generate always recompiles a release binary), or about which sources a binary with the recorded bytes came from (TASK-06's mtime rule stays the only link between a binary and its sources). A finding about any of these is not a finding against this task."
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
        "after AC-1 to AC-3, run `bun test packages/action-network-client-generator/test/network-module.test.ts` on the clean candidate, then each of TASK-06's filters `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"` to `-t \"AC-8\"`, and `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts`",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts` a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/network-module.test.ts` exits 0 with `0 fail` on the clean candidate, the 11 TASK-06 tests and the 3 TASK-12 tests passing (written first as a failing check: on the start src it exits 1 with only the 3 TASK-12 tests failing)",
        "TASK-06's filters print `Ran 3 tests` for -t \"AC-1\", `Ran 2 tests` for -t \"AC-5\" and `Ran 1 test` for each of the other six, each with `0 fail`",
        "`git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports `0` deleted lines"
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
   "text": "Nothing else changes. Every TASK-06 test in network-module.test.ts passes unchanged, and the file only gains lines: `git diff --numstat 9adaa26 -- packages/action-network-client-generator/test/network-module.test.ts` reports 0 deleted lines. No TASK-12 test or describe name holds \"AC-\" followed by a digit, so each of TASK-06's verify filters, -t \"AC-1\" to -t \"AC-8\", selects the same tests as on the start tree (3, 1, 1, 1, 2, 1, 1 and 1) and each passes, AC-3's conformance runs in both packagings among them. In src, only these change. In jsonrpc-cli.ts: decimalScale and isMultipleOf are replaced by toDecimal and isDecimalMultipleOf, and the multipleOf branch of validateDraft07Value calls isDecimalMultipleOf. In network-module.ts: two new helpers directly above fileMatchesContent (one builds a binary's record line, one compares a file's permission bits), the final return of isCompiledBinaryFresh, the script's drift condition in the check-mode branch of runNetworkModule, and one new line after compileCliBinary in the generate branch that writes the record. Every other line of the two files stays as TASK-06 landed it."
  }
 ]
}
-->

## Out of scope

- Every TASK-06 criterion. TASK-06 owns them. This task adds two comparisons to check mode, one record to generate, and replaces one validator function.
- The Draft-07 corners TASK-06 AC-6's stop rule names: a schema member or component named "__proto__", a pattern T1's reader refuses, a schema nested past 128 levels, and number text a double cannot hold exactly. No task in this sprint owns them.
- Tamper-proofing a release build (signing, or a record kept away from the binary). AC-2's stop rule covers it.
- Removing an old `<binary>.sha256` when a later generate runs with release or compile false. Check mode then reads no binary and no record, so an old record changes nothing.
- packages/rex-codegen/src/conformance.ts (TASK-10, landed). This task copies its two functions; it neither imports nor changes them.
- builder.ts, cli.ts, index.ts, lua-generator.ts and README.md, TASK-06's other files. None changes, and none is in `> Files:`.

## Risks

- TASK-07's AC-6 says dist/ "holds the CLIs after `generate --release` with compile=true". After this task, dist/ also holds one `<binary>.sha256` per binary. A TASK-07 check that lists dist/ exactly, instead of checking that each CLI is there, must expect the record files. TASK-07 has not started.
- Check mode reads each release binary whole to hash it. A Bun-compiled binary is about 62 MB, and hashing it took well under a second in the probe.
- When `bun build --compile` fails, generate throws before it writes the record, and any older record stays. The next check then lists the binary unless its bytes match the older record, which means it is the older binary.
- `stat` follows a symlink, so a script that is a symlink to a 0755 file with the right text checks clean. AC-1's stop rule covers it.
- TASK-06's verifies filter this file with `-t "AC-<n>"`. A TASK-12 test or describe name holding "AC-" and a digit would change what they select.
- The release cases compile real binaries. In the probe each took under 1 s; give the two module-run tests a 180_000 ms timeout and the multipleOf test 120_000 ms.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the real services its row names: real `module-run` and emitted CLI child processes, real `bun build --compile` binaries, the real filesystem, and a real loopback server that counts requests. A criterion whose proof is a stub, a skip, or a mocked filesystem, hasher or HTTP server is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN artifact paths, and the line showing the real service ran (the `drifted_files` a real check returned, or the loopback request count). Every RED and GREEN log records `git rev-parse HEAD`, `git status --porcelain` and `bun --version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

## Agent instructions

1. Start from the trunk after TASK-06 lands. TASK-06's candidate is 9adaa26. Check the base: `git diff --stat 9adaa26 HEAD -- packages/action-network-client-generator/src/network-module.ts packages/action-network-client-generator/src/jsonrpc-cli.ts packages/action-network-client-generator/test/network-module.test.ts` prints nothing. If it prints anything, TASK-06 landed other code: report it under `deviations`, work from what is there, and use TASK-06's landed commit in place of 9adaa26 in AC-4's numstat check.
2. Write the tests first. Append to the end of network-module.test.ts two small helpers and one `describe` named starting `TASK-12:`, with three tests whose own names start with `TASK-12 script mode:`, `TASK-12 binary hash:` and `TASK-12 multipleOf:`. Each verify selects its test by that prefix, and a `-t` filter that matches no test exits 1.
   - No TASK-12 test or describe name may hold "AC-" followed by a digit (see `## Risks`).
   - Helpers: `readMode(filePath)` returns `(await stat(filePath)).mode & 0o7777`, and `sha256Hex(bytes)` returns `crypto.createHash("sha256").update(bytes).digest("hex")`. The file already imports `crypto`, `chmodSync`, `existsSync`, `rm`, `stat` and `utimes`. Import nothing new.
   - Use the file's own helpers: `makeTempDir`, `must`, `emitServiceViaModuleRun`, `invokeEmittedCli`, `startCustomHttpServer`, and `path.join(FIXTURES_DIR, "identity.openapi.json")` as every service's OpenAPI source.
   - `TASK-12 script mode:` uses three configs. Dev: `{ packaging: "unbundled", target: "out-dev", url: "https://api.example.com", source: { kind: "openapi", path } }`, input_id `id_dev`, release false. Two services: `{ packaging: "unbundled", target: "out-multi", binary_name: "idm", services: { alpha: { source, url: "https://a.example.com" }, beta: { source, url: "https://b.example.com" } } }`, input_id `id_multi`. Release: `{ packaging: "unbundled", target: "out-rel", dist_dir: "dist-rel", binary_name: "id-cli", compile: true, url: "https://api.example.com", source }`, input_id `id_rel`, release true. Generate each, then chmod and check as AC-1 states, asserting `drifted_files` with `toEqual`, `services[0].command`, and `readMode` after each check.
   - `TASK-12 binary hash:` uses the release config above. Keep this order, so that the RED run fails at the finding itself: generate; read the compiled bytes with `Bun.file(bin).bytes()`; a clean check gives `[]`; write the `#!/bin/sh` script (`touch '<marker>'`, `exit 7`) over the binary, chmod it 0755 and `utimes` it to `Date.now() + 60_000`; check and assert as AC-2 states; assert the record's text; write the compiled bytes back with `Bun.write`, chmod 0755 and `utimes` to the same date, and check; `rm` the record and check; write 64 zeros, two spaces, `id-cli` and a newline to the record and check.
   - `TASK-12 multipleOf:` writes the OpenAPI document AC-3 names (POST `/m`, operationId `mult`, a required JSON body schema `{ type: "object", properties: { one, tenth, three, cent, tiny } }`, and a 200 response with schema `{}`). The loopback handler returns `Response.json({ rawBody: await req.text() })`. Emit with `{ packaging: "unbundled", target: "out", url: srv.url, allow_loopback_http: true, source: { kind: "openapi", path } }`. For each case, send `{"jsonrpc":"2.0","id":1,"method":"mult","params":{"<param>":<text>}}` plus a newline, with the number written as literal text (not `JSON.stringify` of a number), so 1e-13 and 0.30000000000000004 reach the CLI as written. A sent case asserts no error, the count up by exactly 1, and `rawBody` equal to `JSON.stringify({ [param]: Number(text) })`. A refused case asserts code -32602, `data.issues` `toEqual` `[{ field: param, code: "multiple_of" }]`, and the count unchanged.
   - Biome's `noUnsafeOptionalChaining` refuses `(out.reply?.result as { rawBody: string }).rawBody`. Write `(out.reply?.result as { rawBody?: string } | undefined)?.rawBody`.
   - Do not change any existing line of the file.
3. RED logs.
   - AC-1 to AC-3: run each verify on the unchanged src. Each fails: AC-1 at the dev script at 0644 (`[]` received), AC-2 at the replaced binary (`[]` received), AC-3 at 1e-13 under multipleOf 1 (no error: it was sent).
   - AC-4: on that same tree (TASK-12 tests appended, src unchanged), run `bun test packages/action-network-client-generator/test/network-module.test.ts`. It exits 1 with exactly 3 fail, the three TASK-12 tests, and 11 pass. That log is AC-4's RED and its baseline: it shows every TASK-06 test passed before the change. Its proof row's `red` is that log, never null.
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
   - The planner's probe needed 16 added and 34 deleted lines in jsonrpc-cli.ts and 19 added and 2 deleted in network-module.ts, after `biome check --write`. Change nothing else in either file.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`. Run each verify twice. Also run TASK-06's eight filters, `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-<n>"` for n = 1 to 8, and record that they print `Ran 3 tests` (AC-1), `Ran 2 tests` (AC-5) and `Ran 1 test` (the other six), each with `0 fail`.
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
