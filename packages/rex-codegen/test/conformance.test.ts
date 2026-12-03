import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cleanupTempDir,
  FIXTURE_CLI_PATH,
  makeShortTempDir,
  PACKAGE_ROOT,
  REPO_ROOT,
  readCallCount,
  runCmd,
} from "./helpers.ts";

const CONFORMANCE_BIN = path.join(PACKAGE_ROOT, "src", "conformance.ts");
const IDENTITY_DOC_PATH = path.join(REPO_ROOT, "openrpc", "fixtures", "identity.openrpc.json");

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await cleanupTempDir(dir);
  }
});

async function createTempDir(prefix: string): Promise<string> {
  const dir = await makeShortTempDir(prefix);
  tempDirs.push(dir);
  return dir;
}

describe("AC-7: Conformance checker CLI, --calls, --report, and all 9 FIXTURE_MISBEHAVE negative controls", () => {
  test("passes framing probes on fixture-cli without running any product method and writes report", async () => {
    const tmp = await createTempDir("rcg-conf-ok-");
    const reportPath = path.join(tmp, "report.json");
    const countFile = path.join(tmp, "count.txt");

    const res = await runCmd(
      [
        "bun",
        CONFORMANCE_BIN,
        "--document",
        IDENTITY_DOC_PATH,
        "--report",
        reportPath,
        "--",
        "bun",
        FIXTURE_CLI_PATH,
      ],
      {
        env: { ...process.env, FIXTURE_CALL_COUNT_FILE: countFile },
      },
    );

    expect(res.exitCode).toBe(0);
    // Framing probes must NEVER run any product method!
    expect(await readCallCount(countFile)).toBe(0);

    const report = (await Bun.file(reportPath).json()) as {
      ok: boolean;
      probes: Array<{ id: string; ok: boolean }>;
      failures: string[];
    };
    expect(report.ok).toBe(true);
    expect(report.failures).toEqual([]);
    expect(report.probes.length).toBeGreaterThanOrEqual(20);
    for (const probe of report.probes) {
      expect(probe.ok).toBe(true);
    }

    console.log(
      `AC-7 framing observation: conformance.ts exit=0 probes=${report.probes.length}/${report.probes.length} product-calls=0`,
    );
  }, 60_000);

  test("validates --calls with z.fromJSONSchema (including tuples, integers, null unions, undeclared HTTP statuses) and writes report before failing exit", async () => {
    const tmp = await createTempDir("rcg-conf-calls-");
    const callsPath = path.join(tmp, "calls.json");
    const reportPath = path.join(tmp, "report.json");
    const countFile = path.join(tmp, "count.txt");

    await writeFile(
      callsPath,
      JSON.stringify(
        {
          calls: [
            { name: "health-ok", method: "health", params: {}, expect: "ok" },
            {
              name: "bind-ok",
              method: "bind",
              params: { role: "worker", roleVersion: "abcdef1" },
              expect: "ok",
            },
            {
              name: "bind-404",
              method: "bind",
              params: { role: "worker", roleVersion: "abcdef1", project: "__missing__" },
              expect: "error",
              expectCode: 404,
            },
            {
              name: "bind-undeclared-418",
              method: "bind",
              params: { role: "worker", roleVersion: "abcdef1", project: "__undeclared__" },
              expect: "error",
              expectCode: 418,
            },
            { name: "refresh-ok", method: "refresh", params: {}, expect: "ok" },
            { name: "close-204-null", method: "close", params: {}, expect: "ok" },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    const res = await runCmd(
      [
        "bun",
        CONFORMANCE_BIN,
        "--document",
        IDENTITY_DOC_PATH,
        "--calls",
        callsPath,
        "--report",
        reportPath,
        "--",
        "bun",
        FIXTURE_CLI_PATH,
      ],
      {
        env: { ...process.env, FIXTURE_CALL_COUNT_FILE: countFile },
      },
    );

    expect(res.exitCode).toBe(0);
    expect(await readCallCount(countFile)).toBe(6);

    const report = (await Bun.file(reportPath).json()) as {
      ok: boolean;
      calls: Array<{ name: string; ok: boolean }>;
      undeclared: Array<{ method: string; code: number }>;
    };
    expect(report.ok).toBe(true);
    expect(report.calls.length).toBe(6);
    expect(report.undeclared).toEqual([{ method: "bind", code: 418 }]);

    // Draft-07 tuple, integer, and null union result validation via z.fromJSONSchema:
    // verify BOTH passing valid responses (with null and string union arms) AND a float-as-int
    // schema failure (with --report written before exit 1).
    const tupleDocPath = path.join(tmp, "tuple.openrpc.json");
    const tupleDoc = {
      openrpc: "1.4.1",
      info: { title: "TupleDoc", description: "Tuple and null union schema.", version: "1.0.0" },
      methods: [
        {
          name: "tuple.sample",
          summary: "Tuple check",
          description: "Returns a 3-element tuple [string, integer, string|null].",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [
            {
              name: "mode",
              description: "Tuple result mode.",
              required: false,
              schema: { type: "string" },
            },
          ],
          result: {
            name: "result",
            description: "Tuple with integer and null union.",
            schema: {
              type: "array",
              items: [{ type: "string" }, { type: "integer" }, { type: ["string", "null"] }],
              additionalItems: false,
            },
          },
        },
      ],
    };
    await writeFile(tupleDocPath, JSON.stringify(tupleDoc, null, 2), "utf8");

    const okTupleCallsPath = path.join(tmp, "ok-tuple-calls.json");
    const okTupleReportPath = path.join(tmp, "ok-tuple-report.json");
    await writeFile(
      okTupleCallsPath,
      JSON.stringify({
        calls: [
          {
            name: "tuple-with-null",
            method: "tuple.sample",
            params: { mode: "valid" },
            expect: "ok",
          },
          {
            name: "tuple-with-str",
            method: "tuple.sample",
            params: { mode: "valid-str" },
            expect: "ok",
          },
        ],
      }),
      "utf8",
    );
    const okTupleRes = await runCmd(
      [
        "bun",
        CONFORMANCE_BIN,
        "--document",
        tupleDocPath,
        "--calls",
        okTupleCallsPath,
        "--report",
        okTupleReportPath,
        "--",
        "bun",
        FIXTURE_CLI_PATH,
      ],
      {
        env: { ...process.env, FIXTURE_DOC: tupleDocPath },
      },
    );
    expect(okTupleRes.exitCode).toBe(0);

    const badCallsPath = path.join(tmp, "bad-calls.json");
    const failReportPath = path.join(tmp, "fail-report.json");
    await writeFile(
      badCallsPath,
      JSON.stringify({
        calls: [
          { name: "bad-tuple-float", method: "tuple.sample", params: { mode: "invalid-float" } },
        ],
      }),
      "utf8",
    );

    const failRes = await runCmd(
      [
        "bun",
        CONFORMANCE_BIN,
        "--document",
        tupleDocPath,
        "--calls",
        badCallsPath,
        "--report",
        failReportPath,
        "--",
        "bun",
        FIXTURE_CLI_PATH,
      ],
      {
        env: { ...process.env, FIXTURE_DOC: tupleDocPath },
      },
    );
    expect(failRes.exitCode).toBe(1);
    expect(await Bun.file(failReportPath).exists()).toBe(true);
    const failReport = (await Bun.file(failReportPath).json()) as {
      ok: boolean;
      failures: string[];
    };
    expect(failReport.ok).toBe(false);
    expect(failReport.failures.some((f) => f.includes("bad-tuple-float"))).toBe(true);
  }, 60_000);

  test("exits 1 naming the failing probe and writes report on every FIXTURE_MISBEHAVE mode", async () => {
    const tmp = await createTempDir("rcg-conf-misbehave-");
    const misbehaveCases: Array<{
      mode: string;
      expectedProbeSubstring: string;
      expectedReasonSubstring: string;
    }> = [
      {
        mode: "answers-notification",
        expectedProbeSubstring: "notification-no-reply",
        expectedReasonSubstring: "expected exit 2 and empty stdout",
      },
      {
        mode: "batch-array",
        expectedProbeSubstring: "batch-single",
        expectedReasonSubstring: "not an array",
      },
      {
        mode: "string-id-as-number",
        expectedProbeSubstring: "id-string-echo",
        expectedReasonSubstring: "reply id mismatch",
      },
      {
        mode: "two-lines",
        expectedProbeSubstring: "discover-params-omitted",
        expectedReasonSubstring: "more than one line",
      },
      {
        mode: "exit-1-after-reply",
        expectedProbeSubstring: "discover-params-omitted",
        expectedReasonSubstring: "expected exit 0, got exit 1",
      },
      {
        mode: "omit-jsonrpc",
        expectedProbeSubstring: "discover-params-omitted",
        expectedReasonSubstring: 'reply jsonrpc must be "2.0"',
      },
      {
        mode: "both-result-and-error",
        expectedProbeSubstring: "discover-params-omitted",
        expectedReasonSubstring: "both result and error",
      },
      {
        mode: "different-discover-doc",
        expectedProbeSubstring: "discover-params-omitted",
        expectedReasonSubstring: "did not deep-equal --document",
      },
      {
        mode: "accepts-rpc-foo",
        expectedProbeSubstring: "reserved-rpc-foo",
        expectedReasonSubstring: "expected error code -32601",
      },
    ];

    for (const tc of misbehaveCases) {
      const reportPath = path.join(tmp, `report-${tc.mode}.json`);
      const res = await runCmd(
        [
          "bun",
          CONFORMANCE_BIN,
          "--document",
          IDENTITY_DOC_PATH,
          "--report",
          reportPath,
          "--",
          "bun",
          FIXTURE_CLI_PATH,
        ],
        {
          env: { ...process.env, FIXTURE_MISBEHAVE: tc.mode },
        },
      );
      expect(res.exitCode).toBe(1);
      const combinedOutput = `${res.stdout}\n${res.stderr}`;
      expect(combinedOutput).toContain(tc.expectedProbeSubstring);
      expect(combinedOutput).toContain(tc.expectedReasonSubstring);
      expect(await Bun.file(reportPath).exists()).toBe(true);
      const report = (await Bun.file(reportPath).json()) as {
        ok: boolean;
        failures: string[];
      };
      expect(report.ok).toBe(false);
      expect(
        report.failures.some(
          (f) => f.includes(tc.expectedProbeSubstring) && f.includes(tc.expectedReasonSubstring),
        ),
      ).toBe(true);
    }

    console.log(
      `AC-7 negative-control observation: all ${misbehaveCases.length}/${misbehaveCases.length} FIXTURE_MISBEHAVE modes exited 1 naming their failing probe and wrote --report before exit`,
    );
  }, 90_000);

  test("writes --report before exiting 1 when the child executable does not exist (F-TASK-02-4)", async () => {
    const tmp = await createTempDir("rcg-conf-enoent-");
    const reportPath = path.join(tmp, "enoent-report.json");
    const missingBin = "/nonexistent/rex-codegen-missing-conformance-cli";

    const res = await runCmd([
      "bun",
      CONFORMANCE_BIN,
      "--document",
      IDENTITY_DOC_PATH,
      "--report",
      reportPath,
      "--",
      missingBin,
    ]);

    expect(res.exitCode).toBe(1);
    expect(await Bun.file(reportPath).exists()).toBe(true);
    const report = (await Bun.file(reportPath).json()) as {
      ok: boolean;
      cli: string[];
      probes: Array<{ id: string; ok: boolean; detail?: string }>;
      failures: string[];
    };
    expect(report.ok).toBe(false);
    expect(report.cli).toEqual([missingBin]);
    expect(report.probes.length).toBeGreaterThan(0);
    expect(report.probes[0]?.ok).toBe(false);
    expect(
      report.failures.some(
        (f) => f.includes("discover-params-omitted") && /start|ENOENT|spawn|executable/i.test(f),
      ),
    ).toBe(true);

    console.log(
      `AC-7 missing-executable observation: conformance.ts exit=1 report-written=true failures=${report.failures.length}`,
    );
  }, 30_000);

  test("preserves literal $schema and $ref property names in result schemas during --calls (F-TASK-02-6)", async () => {
    const tmp = await createTempDir("rcg-conf-litprop-");
    const callsPath = path.join(tmp, "health-calls.json");
    await writeFile(
      callsPath,
      JSON.stringify({
        calls: [{ name: "health-check", method: "health", params: {}, expect: "ok" }],
      }),
      "utf8",
    );

    for (const literalProp of ["$schema", "$ref"] as const) {
      const docPath = path.join(tmp, `literal-${literalProp.slice(1)}.openrpc.json`);
      const reportPath = path.join(tmp, `literal-${literalProp.slice(1)}-report.json`);
      const doc = {
        openrpc: "1.4.1",
        info: {
          title: "LiteralPropertyDoc",
          description: `Requires literal ${literalProp} member.`,
          version: "1.0.0",
        },
        methods: [
          {
            name: "health",
            summary: "Health",
            description: "Liveness check.",
            paramStructure: "by-name",
            "x-rex-mutating": false,
            params: [],
            result: {
              name: "result",
              description: "Reply requiring literal keyword-named property.",
              schema: {
                $schema: "http://json-schema.org/draft-07/schema#",
                type: "object",
                properties: {
                  ok: { type: "boolean" },
                  [literalProp]: { type: "string" },
                },
                required: ["ok", literalProp],
              },
            },
          },
        ],
      };
      await writeFile(docPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");

      const res = await runCmd(
        [
          "bun",
          CONFORMANCE_BIN,
          "--document",
          docPath,
          "--calls",
          callsPath,
          "--report",
          reportPath,
          "--",
          "bun",
          FIXTURE_CLI_PATH,
        ],
        {
          env: { ...process.env, FIXTURE_DOC: docPath },
        },
      );

      expect(res.exitCode).toBe(1);
      expect(await Bun.file(reportPath).exists()).toBe(true);
      const report = (await Bun.file(reportPath).json()) as {
        ok: boolean;
        calls: Array<{ name: string; ok: boolean; detail?: string }>;
        failures: string[];
      };
      expect(report.ok).toBe(false);
      expect(report.calls.length).toBe(1);
      expect(report.calls[0]?.ok).toBe(false);
      expect(report.calls[0]?.detail).toContain(literalProp);
    }

    console.log(
      "AC-7 literal-property observation: missing required $schema and $ref result properties rejected (exit=1)",
    );
  }, 30_000);

  test("preserves RFC 6901 escaping in rewritten component $ref pointers during --calls (F-TASK-02-7)", async () => {
    const tmp = await createTempDir("rcg-conf-escref-");
    const callsPath = path.join(tmp, "health-calls.json");
    await writeFile(
      callsPath,
      JSON.stringify({
        calls: [{ name: "health-escaped-ref", method: "health", params: {}, expect: "ok" }],
      }),
      "utf8",
    );

    const cases: Array<{ schemaName: string; refPointer: string; label: string }> = [
      {
        schemaName: "Health/Reply",
        refPointer: "#/components/schemas/Health~1Reply",
        label: "slash",
      },
      {
        schemaName: "Health~1/Reply~0",
        refPointer: "#/components/schemas/Health~01~1Reply~00",
        label: "tilde-and-slash",
      },
    ];

    for (const tc of cases) {
      const docPath = path.join(tmp, `escaped-${tc.label}.openrpc.json`);
      const reportPath = path.join(tmp, `escaped-${tc.label}-report.json`);
      const doc = {
        openrpc: "1.4.1",
        info: {
          title: "EscapedRefDoc",
          description: `References ${tc.refPointer}.`,
          version: "1.0.0",
        },
        methods: [
          {
            name: "health",
            summary: "Health",
            description: "Liveness check.",
            paramStructure: "by-name",
            "x-rex-mutating": false,
            params: [],
            result: {
              name: "result",
              description: "Escaped component ref reply.",
              schema: {
                $ref: tc.refPointer,
              },
            },
          },
        ],
        components: {
          schemas: {
            [tc.schemaName]: {
              type: "object",
              properties: { ok: { type: "boolean" } },
              required: ["ok"],
            },
          },
        },
      };
      await writeFile(docPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");

      const res = await runCmd(
        [
          "bun",
          CONFORMANCE_BIN,
          "--document",
          docPath,
          "--calls",
          callsPath,
          "--report",
          reportPath,
          "--",
          "bun",
          FIXTURE_CLI_PATH,
        ],
        {
          env: { ...process.env, FIXTURE_DOC: docPath },
        },
      );

      expect(res.exitCode).toBe(0);
      expect(await Bun.file(reportPath).exists()).toBe(true);
      const report = (await Bun.file(reportPath).json()) as {
        ok: boolean;
        calls: Array<{ name: string; ok: boolean }>;
      };
      expect(report.ok).toBe(true);
      expect(report.calls).toEqual([
        expect.objectContaining({ name: "health-escaped-ref", ok: true }),
      ]);
    }

    console.log(
      "AC-7 escaped-ref observation: #/components/schemas/Health~1Reply and Health~01~1Reply~00 validated through real child (exit=0)",
    );
  }, 30_000);
});
