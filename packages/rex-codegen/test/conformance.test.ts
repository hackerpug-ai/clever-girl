import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as rexCodegenIndex from "../src/index.ts";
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

type ConformanceReportJson = {
  ok: boolean;
  document: string;
  cli: string[];
  probes: Array<{ id: string; ok: boolean; detail?: string }>;
  calls: Array<{
    name: string;
    method: string;
    ok: boolean;
    outcome: string;
    code?: number;
    detail?: string;
  }>;
  undeclared: Array<{ method: string; code: number }>;
  failures: string[];
};

function makeHealthDoc(
  resultSchema: unknown,
  description: string,
  schemas?: Record<string, unknown>,
) {
  return {
    openrpc: "1.4.1",
    info: {
      title: "HealthDraft07Doc",
      description,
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
          description: "Health reply.",
          schema: resultSchema,
        },
      },
    ],
    ...(schemas !== undefined ? { components: { schemas } } : {}),
  };
}

function makePreflightDoc(
  params: Array<{ name: string; schema: unknown; required?: boolean }>,
  receivedSchema: unknown,
  description: string,
  schemas?: Record<string, unknown>,
) {
  return {
    openrpc: "1.4.1",
    info: {
      title: "PreflightDraft07Doc",
      description,
      version: "1.0.0",
    },
    methods: [
      {
        name: "preflight.check",
        summary: "Preflight check",
        description: "Echoes params back under result.received.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: params.map((p) => ({
          name: p.name,
          description: `Param ${p.name}.`,
          required: p.required ?? false,
          schema: p.schema,
        })),
        result: {
          name: "result",
          description: "Echoed payload.",
          schema: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              received: receivedSchema,
            },
            required: ["ok", "received"],
          },
        },
      },
    ],
    ...(schemas !== undefined ? { components: { schemas } } : {}),
  };
}

async function runConformanceWithDoc(
  tmp: string,
  label: string,
  doc: unknown,
  calls: Array<{ name: string; method: string; params?: Record<string, unknown>; expect?: string }>,
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
  reportPath: string;
  reportText: string;
  report: ConformanceReportJson;
}> {
  const docPath = path.join(tmp, `${label}.openrpc.json`);
  const callsPath = path.join(tmp, `${label}-calls.json`);
  const reportPath = path.join(tmp, `${label}-report.json`);
  await writeFile(docPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  await writeFile(callsPath, `${JSON.stringify({ calls }, null, 2)}\n`, "utf8");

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
  expect(await Bun.file(reportPath).exists()).toBe(true);
  const reportText = await Bun.file(reportPath).text();
  const report = JSON.parse(reportText) as ConformanceReportJson;
  return {
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
    reportPath,
    reportText,
    report,
  };
}

describe("AC-7: Conformance checker CLI, framing probes, --report, and all 9 FIXTURE_MISBEHAVE negative controls", () => {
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

    const report = (await Bun.file(reportPath).json()) as ConformanceReportJson;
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
      const report = (await Bun.file(reportPath).json()) as ConformanceReportJson;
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
    const report = (await Bun.file(reportPath).json()) as ConformanceReportJson;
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

  test("refuses empty and omitted --document with distinct CLI errors", async () => {
    const emptyDocument = await runCmd([
      "bun",
      CONFORMANCE_BIN,
      "--document",
      "",
      "--",
      "bun",
      FIXTURE_CLI_PATH,
    ]);
    expect(emptyDocument.exitCode).not.toBe(0);
    expect(emptyDocument.exitCode).toBe(1);
    expect(emptyDocument.stdout).toBe("");
    expect(emptyDocument.stderr.trim()).toBe("Missing value for --document");

    // Bun consumes a single `--` immediately after the script path, so pass `--` once for Bun
    // and once as the conformance CLI's own `-- <cli>` separator.
    const omittedDocument = await runCmd([
      "bun",
      CONFORMANCE_BIN,
      "--",
      "--",
      "bun",
      FIXTURE_CLI_PATH,
    ]);
    expect(omittedDocument.exitCode).not.toBe(0);
    expect(omittedDocument.exitCode).toBe(1);
    expect(omittedDocument.stdout).toBe("");
    expect(omittedDocument.stderr.trim()).toBe("Missing required --document <doc.json>");
  });
});

describe("AC-8: Draft-07 result validation for --calls via Ajv 8.20.0", () => {
  test("validates --calls (including tuples, integers, null unions, undeclared HTTP statuses) and writes report before failing exit", async () => {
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
              params: { role: "worker", roleVersion: "abcdef1", project: "missing-project" },
              expect: "error",
              expectCode: 404,
            },
            {
              name: "bind-undeclared-418",
              method: "bind",
              params: { role: "worker", roleVersion: "abcdef1", project: "undeclared-project" },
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

    const report = (await Bun.file(reportPath).json()) as ConformanceReportJson;
    expect(report.ok).toBe(true);
    expect(report.calls.length).toBe(6);
    expect(report.undeclared).toEqual([{ method: "bind", code: 418 }]);

    // Draft-07 tuple, integer, and null union result validation via Ajv:
    // verify BOTH passing valid responses (with null and string union arms) AND a float-as-int
    // schema failure (with --report written before exit 1).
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

    const okTuple = await runConformanceWithDoc(tmp, "ok-tuple", tupleDoc, [
      { name: "tuple-with-null", method: "tuple.sample", params: { mode: "valid" }, expect: "ok" },
      {
        name: "tuple-with-str",
        method: "tuple.sample",
        params: { mode: "valid-str" },
        expect: "ok",
      },
    ]);
    expect(okTuple.exitCode).toBe(0);
    expect(okTuple.report.ok).toBe(true);
    expect(okTuple.report.probes.length).toBe(21);

    const badTuple = await runConformanceWithDoc(tmp, "bad-tuple", tupleDoc, [
      { name: "bad-tuple-float", method: "tuple.sample", params: { mode: "invalid-float" } },
    ]);
    expect(badTuple.exitCode).toBe(1);
    expect(badTuple.report.ok).toBe(false);
    expect(badTuple.report.calls[0]?.ok).toBe(false);
    expect(badTuple.report.calls[0]?.detail).toContain("/1");
    expect(badTuple.report.failures.some((f) => f.includes("bad-tuple-float"))).toBe(true);

    console.log(
      "AC-8 tuple/identity observation: identity 6/6 ok (undeclared 418 recorded), tuple null+string passed (exit=0), float-as-int rejected (exit=1)",
    );
  }, 60_000);

  test("preserves literal $schema and $ref property names in result schemas during --calls (F-TASK-02-6)", async () => {
    const tmp = await createTempDir("rcg-conf-litprop-");

    for (const literalProp of ["$schema", "$ref"] as const) {
      const doc = makeHealthDoc(
        {
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          properties: {
            ok: { type: "boolean" },
            [literalProp]: { type: "string" },
          },
          required: ["ok", literalProp],
        },
        `Requires literal ${literalProp} member.`,
      );
      const run = await runConformanceWithDoc(tmp, `literal-${literalProp.slice(1)}`, doc, [
        { name: "health-check", method: "health", params: {}, expect: "ok" },
      ]);

      expect(run.exitCode).toBe(1);
      expect(run.report.ok).toBe(false);
      expect(run.report.probes.length).toBe(21);
      expect(run.report.calls.length).toBe(1);
      expect(run.report.calls[0]?.ok).toBe(false);
      expect(run.report.calls[0]?.detail).toContain(literalProp);
    }

    console.log(
      "AC-8 literal-property observation: missing required $schema and $ref result properties rejected (exit=1)",
    );
  }, 30_000);

  test("preserves RFC 6901 escaping in component $ref pointers during --calls (F-TASK-02-7)", async () => {
    const tmp = await createTempDir("rcg-conf-escref-");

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
      const doc = makeHealthDoc({ $ref: tc.refPointer }, `References ${tc.refPointer}.`, {
        [tc.schemaName]: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
        },
      });
      const run = await runConformanceWithDoc(tmp, `escaped-${tc.label}`, doc, [
        { name: "health-escaped-ref", method: "health", params: {}, expect: "ok" },
      ]);

      expect(run.exitCode).toBe(0);
      expect(run.report.ok).toBe(true);
      expect(run.report.probes.length).toBe(21);
      expect(run.report.calls).toEqual([
        expect.objectContaining({ name: "health-escaped-ref", ok: true }),
      ]);
    }

    console.log(
      "AC-8 escaped-ref observation: #/components/schemas/Health~1Reply and Health~01~1Reply~00 validated through real child (exit=0)",
    );
  }, 30_000);

  test("enforces Draft-07 dependencies (array and schema forms) on health --calls", async () => {
    const tmp = await createTempDir("rcg-conf-d07-deps-");
    const healthCall = [{ name: "health-check", method: "health", params: {}, expect: "ok" }];

    // 1. dependencies array form failing: {"ok": ["extra"]} against {"ok": true}
    const depsArrayFail = await runConformanceWithDoc(
      tmp,
      "deps-array-fail",
      makeHealthDoc(
        {
          type: "object",
          properties: { ok: { type: "boolean" }, extra: { type: "integer" } },
          dependencies: { ok: ["extra"] },
        },
        "Array dependencies missing extra.",
      ),
      healthCall,
    );
    expect(depsArrayFail.exitCode).toBe(1);
    expect(depsArrayFail.report.ok).toBe(false);
    expect(depsArrayFail.report.probes.length).toBe(21);
    expect(depsArrayFail.report.calls.length).toBe(1);
    expect(depsArrayFail.report.calls[0]?.ok).toBe(false);
    expect(depsArrayFail.report.calls[0]?.outcome).toBe("result");
    expect(depsArrayFail.report.calls[0]?.detail).toContain("<root>");
    expect(depsArrayFail.report.calls[0]?.detail).toContain("dependencies");

    // 2. dependencies array form passing: {"ok": ["ok"]} against {"ok": true}
    const depsArrayPass = await runConformanceWithDoc(
      tmp,
      "deps-array-pass",
      makeHealthDoc(
        {
          type: "object",
          properties: { ok: { type: "boolean" }, extra: { type: "integer" } },
          dependencies: { ok: ["ok"] },
        },
        "Array dependencies satisfied.",
      ),
      healthCall,
    );
    expect(depsArrayPass.exitCode).toBe(0);
    expect(depsArrayPass.report.ok).toBe(true);
    expect(depsArrayPass.report.probes.length).toBe(21);
    expect(depsArrayPass.report.calls[0]?.ok).toBe(true);

    // 3. dependencies schema form failing: {"ok": {"required": ["extra"]}} against {"ok": true}
    const depsSchemaFail = await runConformanceWithDoc(
      tmp,
      "deps-schema-fail",
      makeHealthDoc(
        {
          type: "object",
          properties: { ok: { type: "boolean" }, extra: { type: "string" } },
          dependencies: { ok: { required: ["extra"] } },
        },
        "Schema dependencies missing extra.",
      ),
      healthCall,
    );
    expect(depsSchemaFail.exitCode).toBe(1);
    expect(depsSchemaFail.report.ok).toBe(false);
    expect(depsSchemaFail.report.probes.length).toBe(21);
    expect(depsSchemaFail.report.calls[0]?.ok).toBe(false);

    console.log(
      "AC-8 dependencies observation: array-missing=exit(1,detail=dependencies) array-satisfied=exit(0) schema-missing=exit(1) probes=21/21",
    );
  }, 60_000);

  test("enforces Draft-07 if/then/else, not, and typeless schemas on health --calls", async () => {
    const tmp = await createTempDir("rcg-conf-d07-cond-");
    const healthCall = [{ name: "health-check", method: "health", params: {}, expect: "ok" }];

    // 1. if/then satisfied: if {"required":["ok"]} then {"required":["ok"]} -> exit 0, 21 probes
    const ifThenPass = await runConformanceWithDoc(
      tmp,
      "if-then-pass",
      makeHealthDoc(
        JSON.parse(
          '{"type":"object","properties":{"ok":{"type":"boolean"}},"if":{"required":["ok"]},"then":{"required":["ok"]}}',
        ),
        "Conditional if/then satisfied.",
      ),
      healthCall,
    );
    expect(ifThenPass.exitCode).toBe(0);
    expect(ifThenPass.report.ok).toBe(true);
    expect(ifThenPass.report.probes.length).toBe(21);
    expect(ifThenPass.report.calls.length).toBe(1);
    expect(ifThenPass.report.calls[0]?.ok).toBe(true);

    // 2. if/then violated and if/else violated -> exit 1 with all 21 probes recorded
    const ifThenFail = await runConformanceWithDoc(
      tmp,
      "if-then-fail",
      makeHealthDoc(
        JSON.parse(
          '{"type":"object","properties":{"ok":{"type":"boolean"},"extra":{"type":"string"}},"if":{"required":["ok"]},"then":{"required":["extra"]}}',
        ),
        "Conditional if/then violated.",
      ),
      healthCall,
    );
    expect(ifThenFail.exitCode).toBe(1);
    expect(ifThenFail.report.probes.length).toBe(21);
    expect(ifThenFail.report.calls[0]?.ok).toBe(false);

    const ifElseFail = await runConformanceWithDoc(
      tmp,
      "if-else-fail",
      makeHealthDoc(
        JSON.parse(
          '{"type":"object","properties":{"ok":{"type":"boolean"}},"if":{"required":["absent"]},"then":{"required":["ok"]},"else":{"required":["mustExist"]}}',
        ),
        "Conditional if/else violated.",
      ),
      healthCall,
    );
    expect(ifElseFail.exitCode).toBe(1);
    expect(ifElseFail.report.probes.length).toBe(21);
    expect(ifElseFail.report.calls[0]?.ok).toBe(false);

    // 3. not violated: {"type":"object","not":{"required":["ok"]}} -> exit 1
    const notFail = await runConformanceWithDoc(
      tmp,
      "not-fail",
      makeHealthDoc(
        {
          type: "object",
          not: { required: ["ok"] },
        },
        "Negated schema fails health reply.",
      ),
      healthCall,
    );
    expect(notFail.exitCode).toBe(1);
    expect(notFail.report.probes.length).toBe(21);
    expect(notFail.report.calls[0]?.ok).toBe(false);

    // 4. schema with no type: {"properties":{"ok":{"type":"string"}},"required":["ok"]} -> exit 1
    const typelessFail = await runConformanceWithDoc(
      tmp,
      "typeless-fail",
      makeHealthDoc(
        {
          properties: { ok: { type: "string" } },
          required: ["ok"],
        },
        "Typeless schema fails boolean ok.",
      ),
      healthCall,
    );
    expect(typelessFail.exitCode).toBe(1);
    expect(typelessFail.report.probes.length).toBe(21);
    expect(typelessFail.report.calls[0]?.ok).toBe(false);
    expect(typelessFail.report.calls[0]?.detail).toContain("/ok");

    console.log(
      "AC-8 conditional/not/typeless observation: if/then(pass=0,fail=1) if/else(fail=1) not(fail=1) typeless(fail=1) probes=21/21",
    );
  }, 60_000);

  test("enforces remaining Draft-07 keywords (required absent from properties, patternProperties+additionalProperties, const/enum objects/arrays, u-flag pattern, recursive $ref) and ignores annotations (default, format)", async () => {
    const tmp = await createTempDir("rcg-conf-d07-more-");
    const healthCall = [{ name: "health-check", method: "health", params: {}, expect: "ok" }];

    // 1. required naming a member absent from properties -> exit 1
    const reqAbsent = await runConformanceWithDoc(
      tmp,
      "req-absent",
      makeHealthDoc(
        {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok", "undeclaredMember"],
        },
        "Required member absent from properties.",
      ),
      healthCall,
    );
    expect(reqAbsent.exitCode).toBe(1);
    expect(reqAbsent.report.calls[0]?.ok).toBe(false);
    expect(reqAbsent.report.calls[0]?.detail).toContain("undeclaredMember");

    // 2. default annotation never stands in for a missing required member -> exit 1
    const defaultNoFill = await runConformanceWithDoc(
      tmp,
      "default-no-fill",
      makeHealthDoc(
        {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            extra: { type: "string", default: "fallback" },
          },
          required: ["ok", "extra"],
        },
        "Default must not satisfy missing required member.",
      ),
      healthCall,
    );
    expect(defaultNoFill.exitCode).toBe(1);
    expect(defaultNoFill.report.calls[0]?.ok).toBe(false);
    expect(defaultNoFill.report.calls[0]?.detail).toContain("extra");

    // 3. format annotation is not asserted (email, uri-reference) -> exit 0
    const formatDoc = makePreflightDoc(
      [
        { name: "mail", schema: { type: "string" }, required: true },
        { name: "ref", schema: { type: "string" }, required: true },
      ],
      {
        type: "object",
        properties: {
          mail: { type: "string", format: "email" },
          ref: { type: "string", format: "uri-reference" },
        },
        required: ["mail", "ref"],
      },
      "Format annotations are not asserted.",
    );
    const formatRun = await runConformanceWithDoc(tmp, "format-not-asserted", formatDoc, [
      {
        name: "format-ignored",
        method: "preflight.check",
        params: { mail: "not-an-email", ref: "not a valid uri :///" },
        expect: "ok",
      },
    ]);
    expect(formatRun.exitCode).toBe(0);
    expect(formatRun.report.calls[0]?.ok).toBe(true);

    // 4. patternProperties beside an additionalProperties schema
    const patternPropsDoc = makePreflightDoc(
      [{ name: "bag", schema: { type: "object" }, required: true }],
      {
        type: "object",
        properties: {
          bag: {
            type: "object",
            patternProperties: { "^x-": { type: "integer" } },
            additionalProperties: { type: "string" },
          },
        },
        required: ["bag"],
      },
      "patternProperties beside additionalProperties schema.",
    );
    const ppPass = await runConformanceWithDoc(tmp, "pp-pass", patternPropsDoc, [
      {
        name: "pp-ok",
        method: "preflight.check",
        params: { bag: { "x-count": 7, note: "hello" } },
        expect: "ok",
      },
    ]);
    expect(ppPass.exitCode).toBe(0);
    const ppFailPattern = await runConformanceWithDoc(tmp, "pp-fail-pattern", patternPropsDoc, [
      {
        name: "pp-bad-int",
        method: "preflight.check",
        params: { bag: { "x-count": "not-int", note: "hello" } },
        expect: "ok",
      },
    ]);
    expect(ppFailPattern.exitCode).toBe(1);
    expect(ppFailPattern.report.calls[0]?.ok).toBe(false);
    const ppFailAdditional = await runConformanceWithDoc(
      tmp,
      "pp-fail-additional",
      patternPropsDoc,
      [
        {
          name: "pp-bad-additional",
          method: "preflight.check",
          params: { bag: { "x-count": 7, note: 123 } },
          expect: "ok",
        },
      ],
    );
    expect(ppFailAdditional.exitCode).toBe(1);
    expect(ppFailAdditional.report.calls[0]?.ok).toBe(false);

    // 5. const and enum holding objects or arrays
    const constEnumDoc = makePreflightDoc(
      [
        { name: "obj", schema: {}, required: true },
        { name: "choice", schema: {}, required: true },
      ],
      {
        type: "object",
        properties: {
          obj: { const: { a: 1, b: [2, 3] } },
          choice: { enum: [[1, 2], { k: "v" }] },
        },
        required: ["obj", "choice"],
      },
      "const and enum holding objects and arrays.",
    );
    const cePass = await runConformanceWithDoc(tmp, "ce-pass", constEnumDoc, [
      {
        name: "ce-ok",
        method: "preflight.check",
        params: { obj: { b: [2, 3], a: 1 }, choice: { k: "v" } },
        expect: "ok",
      },
    ]);
    expect(cePass.exitCode).toBe(0);
    const ceFail = await runConformanceWithDoc(tmp, "ce-fail", constEnumDoc, [
      {
        name: "ce-bad",
        method: "preflight.check",
        params: { obj: { a: 1, b: [2, 4] }, choice: [1, 3] },
        expect: "ok",
      },
    ]);
    expect(ceFail.exitCode).toBe(1);
    expect(ceFail.report.calls[0]?.ok).toBe(false);

    // 6. pattern with the u flag (Unicode category \p{L})
    const unicodePatternDoc = makePreflightDoc(
      [{ name: "word", schema: { type: "string" }, required: true }],
      {
        type: "object",
        properties: {
          word: { type: "string", pattern: "^\\p{L}+$" },
        },
        required: ["word"],
      },
      "pattern compiled with u flag.",
    );
    const uPass = await runConformanceWithDoc(tmp, "u-pass", unicodePatternDoc, [
      {
        name: "u-ok",
        method: "preflight.check",
        params: { word: "café" },
        expect: "ok",
      },
    ]);
    expect(uPass.exitCode).toBe(0);
    const uFail = await runConformanceWithDoc(tmp, "u-fail", unicodePatternDoc, [
      {
        name: "u-bad",
        method: "preflight.check",
        params: { word: "abc123" },
        expect: "ok",
      },
    ]);
    expect(uFail.exitCode).toBe(1);
    expect(uFail.report.calls[0]?.ok).toBe(false);

    // 7. recursive $ref resolved directly via #/components/schemas/TreeNode
    const recursiveDoc = makePreflightDoc(
      [{ name: "tree", schema: {}, required: true }],
      {
        type: "object",
        properties: {
          tree: { $ref: "#/components/schemas/TreeNode" },
        },
        required: ["tree"],
      },
      "Recursive component schema ref.",
      {
        TreeNode: {
          type: "object",
          properties: {
            label: { type: "string" },
            next: { $ref: "#/components/schemas/TreeNode" },
          },
          required: ["label"],
          additionalProperties: false,
        },
      },
    );
    const recPass = await runConformanceWithDoc(tmp, "rec-pass", recursiveDoc, [
      {
        name: "rec-ok",
        method: "preflight.check",
        params: { tree: { label: "r", next: { label: "c1", next: { label: "c2" } } } },
        expect: "ok",
      },
    ]);
    expect(recPass.exitCode).toBe(0);
    const recFail = await runConformanceWithDoc(tmp, "rec-fail", recursiveDoc, [
      {
        name: "rec-bad",
        method: "preflight.check",
        params: { tree: { label: "r", next: { label: "c1", next: { label: 42 } } } },
        expect: "ok",
      },
    ]);
    expect(recFail.exitCode).toBe(1);
    expect(recFail.report.calls[0]?.ok).toBe(false);
    expect(recFail.report.calls[0]?.detail).toContain("/received/tree/next/next/label");

    console.log(
      "AC-8 extended Draft-07 observation: required-absent=1 default-no-fill=1 format-ignored=0 patternProperties+additionalProperties=enforced const/enum-deep=enforced pattern-u=enforced recursive-ref=enforced",
    );
  }, 90_000);

  test("never leaks a failing reply canary value into --report, stdout, or stderr during --calls", async () => {
    const tmp = await createTempDir("rcg-conf-canary-");
    const canary = "CANARY_AC8_SECRET_9f3c7e1a";

    const doc = makePreflightDoc(
      [
        { name: "badType", schema: { type: "string" }, required: true },
        { name: "badPattern", schema: { type: "string" }, required: true },
        { name: "badConst", schema: { type: "string" }, required: true },
        { name: "badEnum", schema: { type: "string" }, required: true },
        { name: "badMinLen", schema: { type: "string" }, required: true },
      ],
      {
        type: "object",
        properties: {
          badType: { type: "integer" },
          badPattern: { type: "string", pattern: "^[0-9]+$" },
          badConst: { const: "expected-const" },
          badEnum: { enum: ["alpha", "beta"] },
          badMinLen: { type: "string", minLength: 128 },
        },
        required: ["badType", "badPattern", "badConst", "badEnum", "badMinLen"],
      },
      "Canary non-leak check across failing result schema keywords.",
    );

    const run = await runConformanceWithDoc(tmp, "canary-check", doc, [
      {
        name: "canary-echo",
        method: "preflight.check",
        params: {
          badType: canary,
          badPattern: canary,
          badConst: canary,
          badEnum: canary,
          badMinLen: canary,
        },
        expect: "ok",
      },
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.report.ok).toBe(false);
    expect(run.report.probes.length).toBe(21);
    expect(run.report.calls.length).toBe(1);
    expect(run.report.calls[0]?.ok).toBe(false);
    expect(run.report.calls[0]?.detail).toContain("/received/badType");
    expect(run.report.calls[0]?.detail).toContain("/received/badPattern");
    expect(run.report.calls[0]?.detail).toContain("/received/badConst");
    expect(run.report.calls[0]?.detail).toContain("/received/badEnum");
    expect(run.report.calls[0]?.detail).toContain("/received/badMinLen");

    expect(run.reportText).not.toContain(canary);
    expect(run.stdout).not.toContain(canary);
    expect(run.stderr).not.toContain(canary);

    console.log(
      `AC-8 canary observation: failing preflight.check reply exit=1 canary-in-report=0 canary-in-stdout=0 canary-in-stderr=0 report-bytes=${run.reportText.length}`,
    );
  }, 30_000);

  test("validates required, properties, and dependencies against own JSON properties only, rejecting inherited Object.prototype members (F-TASK-02-9)", async () => {
    const tmp = await createTempDir("rcg-conf-ownprop-");
    const healthCall = [{ name: "health-check", method: "health", params: {}, expect: "ok" }];

    // 1. required: ["toString"] MUST fail on {"ok": true} (inherited Object.prototype.toString is absent from JSON).
    const reqToString = await runConformanceWithDoc(
      tmp,
      "req-toString",
      makeHealthDoc(
        {
          type: "object",
          required: ["toString"],
        },
        "Requires own toString JSON member.",
      ),
      healthCall,
    );
    expect(reqToString.exitCode).toBe(1);
    expect(reqToString.report.ok).toBe(false);
    expect(reqToString.report.probes.length).toBe(21);
    expect(reqToString.report.calls.length).toBe(1);
    expect(reqToString.report.calls[0]?.ok).toBe(false);
    expect(reqToString.report.calls[0]?.detail).toContain("<root>");
    expect(reqToString.report.calls[0]?.detail).toContain("toString");

    // 2. required with constructor, valueOf, hasOwnProperty, __proto__ MUST fail on {"ok": true}.
    const reqProtoNames = await runConformanceWithDoc(
      tmp,
      "req-proto-names",
      makeHealthDoc(
        {
          type: "object",
          required: ["constructor", "valueOf", "hasOwnProperty", "__proto__"],
        },
        "Requires own prototype-named JSON members.",
      ),
      healthCall,
    );
    expect(reqProtoNames.exitCode).toBe(1);
    expect(reqProtoNames.report.calls[0]?.ok).toBe(false);
    expect(reqProtoNames.report.calls[0]?.detail).toContain("constructor");
    expect(reqProtoNames.report.calls[0]?.detail).toContain("valueOf");
    expect(reqProtoNames.report.calls[0]?.detail).toContain("hasOwnProperty");
    expect(reqProtoNames.report.calls[0]?.detail).toContain("__proto__");

    // 3. dependencies requiring inherited member name MUST fail on {"ok": true}.
    const depsToString = await runConformanceWithDoc(
      tmp,
      "deps-toString",
      makeHealthDoc(
        {
          type: "object",
          dependencies: { ok: ["toString"] },
        },
        "Dependency requires own toString.",
      ),
      healthCall,
    );
    expect(depsToString.exitCode).toBe(1);
    expect(depsToString.report.calls[0]?.ok).toBe(false);
    expect(depsToString.report.calls[0]?.detail).toContain("dependencies");
    expect(depsToString.report.calls[0]?.detail).toContain("toString");

    // 4. Optional properties/dependencies mentioning inherited names MUST NOT trigger when absent.
    const absentOptionalProto = await runConformanceWithDoc(
      tmp,
      "absent-opt-proto",
      makeHealthDoc(
        {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            toString: { type: "string" },
          },
          dependencies: { toString: ["extra"] },
        },
        "Absent toString property and dependency must not see Object.prototype.toString.",
      ),
      healthCall,
    );
    expect(absentOptionalProto.exitCode).toBe(0);
    expect(absentOptionalProto.report.calls[0]?.ok).toBe(true);

    // 5. Own JSON member named "toString" satisfies required: ["toString"].
    const ownToStringDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      {
        type: "object",
        properties: {
          obj: {
            type: "object",
            properties: { toString: { type: "string" } },
            required: ["toString"],
          },
        },
        required: ["obj"],
      },
      "Own toString JSON member passes required and properties.",
    );
    const ownToStringPass = await runConformanceWithDoc(tmp, "own-toString-pass", ownToStringDoc, [
      {
        name: "own-toString",
        method: "preflight.check",
        params: { obj: { toString: "literal-string" } },
        expect: "ok",
      },
    ]);
    expect(ownToStringPass.exitCode).toBe(0);
    expect(ownToStringPass.report.calls[0]?.ok).toBe(true);

    console.log(
      "AC-8 own-properties observation: required(toString/constructor/valueOf/hasOwnProperty/__proto__)=exit(1) dependencies(toString)=exit(1) absent-optional(toString)=exit(0) own-toString=exit(0)",
    );
  }, 60_000);

  test("preserves literal __proto__ assertions in properties, component refs, dependencies, additionalProperties, const, and uniqueItems (F-TASK-02-10)", async () => {
    const tmp = await createTempDir("rcg-conf-proto-prop-");

    // 1. Exact reviewer trigger (no additionalProperties): own __proto__ string value under integer schema MUST fail alongside ordinary control key.
    const protoOpenDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      JSON.parse(
        '{"type":"object","properties":{"obj":{"type":"object","properties":{"__proto__":{"type":"integer"},"control":{"type":"integer"}}}},"required":["obj"]}',
      ),
      "Literal __proto__ and control integer properties without additionalProperties.",
    );
    const protoOpenFail = await runConformanceWithDoc(tmp, "proto-open-fail", protoOpenDoc, [
      {
        name: "literal-key",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":"text"}}') as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "control-key",
        method: "preflight.check",
        params: { obj: { control: "text" } },
        expect: "ok",
      },
    ]);
    expect(protoOpenFail.exitCode).toBe(1);
    expect(protoOpenFail.report.ok).toBe(false);
    expect(protoOpenFail.report.probes.length).toBe(21);
    expect(protoOpenFail.report.calls.length).toBe(2);
    expect(protoOpenFail.report.calls[0]?.name).toBe("literal-key");
    expect(protoOpenFail.report.calls[0]?.ok).toBe(false);
    expect(protoOpenFail.report.calls[0]?.detail).toContain("/received/obj/__proto__");
    expect(protoOpenFail.report.calls[0]?.detail).toContain("integer");
    expect(protoOpenFail.report.calls[1]?.name).toBe("control-key");
    expect(protoOpenFail.report.calls[1]?.ok).toBe(false);
    expect(protoOpenFail.report.calls[1]?.detail).toContain("/received/obj/control");

    // 2. With additionalProperties: false, valid own __proto__ integer passes and invalid string fails with type error (not additionalProperties).
    const protoPropDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      JSON.parse(
        '{"type":"object","properties":{"obj":{"type":"object","properties":{"__proto__":{"type":"integer"},"control":{"type":"integer"}},"additionalProperties":false}},"required":["obj"]}',
      ),
      "Literal __proto__ and control integer properties with additionalProperties=false.",
    );
    const protoClosedFail = await runConformanceWithDoc(tmp, "proto-prop-fail", protoPropDoc, [
      {
        name: "literal-key",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":"text"}}') as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "control-key",
        method: "preflight.check",
        params: { obj: { control: "text" } },
        expect: "ok",
      },
    ]);
    expect(protoClosedFail.exitCode).toBe(1);
    expect(protoClosedFail.report.calls[0]?.ok).toBe(false);
    expect(protoClosedFail.report.calls[0]?.detail).toContain("/received/obj/__proto__");
    expect(protoClosedFail.report.calls[0]?.detail).toContain("integer");
    expect(protoClosedFail.report.calls[1]?.ok).toBe(false);
    expect(protoClosedFail.report.calls[1]?.detail).toContain("/received/obj/control");

    const protoPassRun = await runConformanceWithDoc(tmp, "proto-prop-pass", protoPropDoc, [
      {
        name: "literal-key-valid",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":7}}') as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "control-key-valid",
        method: "preflight.check",
        params: { obj: { control: 7 } },
        expect: "ok",
      },
    ]);
    expect(protoPassRun.exitCode).toBe(0);
    expect(protoPassRun.report.ok).toBe(true);

    // 3. Literal __proto__ property inside a referenced component schema (#/components/schemas/ProtoHolder).
    const protoRefDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      {
        type: "object",
        properties: {
          obj: { $ref: "#/components/schemas/ProtoHolder" },
        },
        required: ["obj"],
      },
      "Component schema holding literal __proto__ property.",
      {
        ProtoHolder: JSON.parse(
          '{"type":"object","properties":{"__proto__":{"type":"integer"}},"additionalProperties":false}',
        ),
      },
    );
    const protoRefFail = await runConformanceWithDoc(tmp, "proto-ref-fail", protoRefDoc, [
      {
        name: "ref-proto-bad",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":"bad"}}') as Record<string, unknown>,
        expect: "ok",
      },
    ]);
    expect(protoRefFail.exitCode).toBe(1);
    expect(protoRefFail.report.calls[0]?.ok).toBe(false);
    expect(protoRefFail.report.calls[0]?.detail).toContain("/received/obj/__proto__");

    // 4. Literal __proto__ key in dependencies (array form) + valueOf in const + __proto__ in uniqueItems.
    const protoDepsDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      {
        type: "object",
        properties: {
          obj: JSON.parse('{"type":"object","dependencies":{"__proto__":["extra"]}}'),
        },
        required: ["obj"],
      },
      "Dependencies keyed by literal __proto__.",
    );
    const protoDepsFail = await runConformanceWithDoc(tmp, "proto-deps-fail", protoDepsDoc, [
      {
        name: "proto-dep-missing",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":1}}') as Record<string, unknown>,
        expect: "ok",
      },
    ]);
    expect(protoDepsFail.exitCode).toBe(1);
    expect(protoDepsFail.report.calls[0]?.ok).toBe(false);

    const protoDepsPass = await runConformanceWithDoc(tmp, "proto-deps-pass", protoDepsDoc, [
      {
        name: "proto-dep-satisfied",
        method: "preflight.check",
        params: JSON.parse('{"obj":{"__proto__":1,"extra":true}}') as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "proto-dep-absent",
        method: "preflight.check",
        params: { obj: { other: 1 } },
        expect: "ok",
      },
    ]);
    expect(protoDepsPass.exitCode).toBe(0);

    const specialEqualDoc = makePreflightDoc(
      [
        { name: "val", schema: {}, required: true },
        { name: "tags", schema: { type: "array" }, required: true },
      ],
      {
        type: "object",
        properties: {
          val: { const: { valueOf: 42 } },
          tags: { type: "array", items: { type: "string" }, uniqueItems: true },
        },
        required: ["val", "tags"],
      },
      "const with valueOf key and uniqueItems with __proto__ entries.",
    );
    const specialPass = await runConformanceWithDoc(tmp, "special-eq-pass", specialEqualDoc, [
      {
        name: "special-ok",
        method: "preflight.check",
        params: { val: { valueOf: 42 }, tags: ["__proto__", "other"] },
        expect: "ok",
      },
    ]);
    expect(specialPass.exitCode).toBe(0);

    const specialFail = await runConformanceWithDoc(tmp, "special-eq-fail", specialEqualDoc, [
      {
        name: "special-dupe-proto",
        method: "preflight.check",
        params: { val: { valueOf: 42 }, tags: ["__proto__", "__proto__"] },
        expect: "ok",
      },
    ]);
    expect(specialFail.exitCode).toBe(1);
    expect(specialFail.report.calls[0]?.ok).toBe(false);

    console.log(
      "AC-8 literal-__proto__ observation: literal-key+control-key=both-fail(exit=1) valid-__proto__+additionalProperties=exit(0) ref-__proto__=exit(1) dependencies-__proto__=enforced const(valueOf)+uniqueItems(__proto__)=enforced",
    );
  }, 60_000);

  test("pins ajv 8.20.0 in package.json and removes z.fromJSONSchema and Zod rewriter from conformance.ts and index.ts", async () => {
    const pkg = (await Bun.file(path.join(PACKAGE_ROOT, "package.json")).json()) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.ajv).toBe("8.20.0");
    expect(pkg.dependencies?.zod).toBeDefined();

    const conformanceSrc = await Bun.file(CONFORMANCE_BIN).text();
    expect(conformanceSrc).not.toContain("z.fromJSONSchema");
    expect(conformanceSrc).not.toContain("compileOpenRpcSchemaToZod");
    expect(conformanceSrc).not.toContain("rewriteSchemaNodeForZod");
    expect(conformanceSrc).not.toContain("escapeJsonPointerSegment");

    expect(Object.hasOwn(rexCodegenIndex, "compileOpenRpcSchemaToZod")).toBe(false);

    console.log(
      `AC-8 dependency observation: packages/rex-codegen/package.json dependencies.ajv=${pkg.dependencies?.ajv} dependencies.zod=${pkg.dependencies?.zod} z.fromJSONSchema-refs=0`,
    );
  });

  test("refuses unresolved percent-encoded $ref via T1 reader before probes run (ask-18)", async () => {
    const tmp = await createTempDir("rcg-conf-pct-unresolved-");
    const doc = makeHealthDoc(
      { $ref: "#/components/schemas/Health%52eply" },
      "Unresolved percent-encoded ref against plain HealthReply.",
      {
        HealthReply: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
        },
      },
    );
    const run = await runConformanceWithDoc(tmp, "pct-unresolved", doc, [
      { name: "health-pct", method: "health", params: {}, expect: "ok" },
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.report.ok).toBe(false);
    expect(run.report.probes).toEqual([]);
    expect(run.report.calls).toEqual([]);
    expect(run.stderr).toContain("unresolved_ref");
    expect(run.stderr).toContain("#/components/schemas/Health%52eply");
    expect(
      run.report.failures.some(
        (f) => f.includes("unresolved_ref") && f.includes("#/components/schemas/Health%52eply"),
      ),
    ).toBe(true);

    console.log(
      `AC-8 percent-ref unresolved observation: exit=${run.exitCode} probes=${run.report.probes.length} calls=${run.report.calls.length} failure=unresolved_ref`,
    );
  }, 30_000);

  test("refuses direct literal-% component $ref as schema_error before Ajv compiles, even beside decoded HealthReply (ask-18)", async () => {
    const tmp = await createTempDir("rcg-conf-pct-direct-");
    const doc = makeHealthDoc(
      { $ref: "#/components/schemas/Health%52eply" },
      "Direct literal-% component ref beside decoded HealthReply.",
      {
        "Health%52eply": {
          type: "object",
          properties: { ok: { type: "string" } },
          required: ["ok"],
        },
        HealthReply: {},
      },
    );
    const run = await runConformanceWithDoc(tmp, "pct-direct", doc, [
      { name: "health-pct", method: "health", params: {}, expect: "ok" },
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.report.ok).toBe(false);
    expect(run.report.probes.length).toBe(21);
    expect(run.report.probes.every((p) => p.ok)).toBe(true);
    expect(run.report.calls.length).toBe(1);
    expect(run.report.calls[0]?.name).toBe("health-pct");
    expect(run.report.calls[0]?.method).toBe("health");
    expect(run.report.calls[0]?.ok).toBe(false);
    expect(run.report.calls[0]?.outcome).toBe("schema_error");
    expect(run.report.calls[0]?.detail).toContain("health");
    expect(run.report.calls[0]?.detail).toContain("#/components/schemas/Health%52eply");

    console.log(
      `AC-8 percent-ref direct observation: exit=${run.exitCode} probes=${run.report.probes.length}/21 outcome=${run.report.calls[0]?.outcome}`,
    );
  }, 30_000);

  test("refuses transitive Wrap literal-% component $ref and data-keyword $ref as schema_error while recording all probes and other calls (ask-18)", async () => {
    const tmp = await createTempDir("rcg-conf-pct-wrap-");

    // 1. Transitive ref: result -> Wrap -> Health%52eply beside HealthReply: {}.
    const wrapDoc = makeHealthDoc(
      { $ref: "#/components/schemas/Wrap" },
      "Transitive literal-% component ref via Wrap beside decoded HealthReply.",
      {
        Wrap: { $ref: "#/components/schemas/Health%52eply" },
        "Health%52eply": {
          type: "object",
          properties: { ok: { type: "string" } },
          required: ["ok"],
        },
        HealthReply: {},
      },
    );
    const wrapRun = await runConformanceWithDoc(tmp, "pct-wrap", wrapDoc, [
      { name: "health-pct", method: "health", params: {}, expect: "ok" },
    ]);

    expect(wrapRun.exitCode).toBe(1);
    expect(wrapRun.report.ok).toBe(false);
    expect(wrapRun.report.probes.length).toBe(21);
    expect(wrapRun.report.probes.every((p) => p.ok)).toBe(true);
    expect(wrapRun.report.calls.length).toBe(1);
    expect(wrapRun.report.calls[0]?.name).toBe("health-pct");
    expect(wrapRun.report.calls[0]?.method).toBe("health");
    expect(wrapRun.report.calls[0]?.ok).toBe(false);
    expect(wrapRun.report.calls[0]?.outcome).toBe("schema_error");
    expect(wrapRun.report.calls[0]?.detail).toContain("health");
    expect(wrapRun.report.calls[0]?.detail).toContain("#/components/schemas/Health%52eply");

    // 2. Multi-call isolation: when health holds a direct '%' ref and a sibling method does not,
    // all 21 probes and both calls are recorded, the sibling passes, and health gets schema_error.
    const multiDoc = {
      openrpc: "1.4.1",
      info: {
        title: "MultiCallPercentDoc",
        description: "One method with direct literal-% ref beside one plain method.",
        version: "1.0.0",
      },
      methods: [
        {
          name: "health",
          summary: "Health",
          description: "Health with literal-% ref.",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: {
            name: "result",
            description: "Health reply.",
            schema: { $ref: "#/components/schemas/Health%52eply" },
          },
        },
        {
          name: "preflight.check",
          summary: "Preflight check",
          description: "Plain echo method.",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: {
            name: "result",
            description: "Echo reply.",
            schema: {
              type: "object",
              properties: { ok: { type: "boolean" }, received: { type: "object" } },
              required: ["ok", "received"],
            },
          },
        },
      ],
      components: {
        schemas: {
          "Health%52eply": {
            type: "object",
            properties: { ok: { type: "string" } },
            required: ["ok"],
          },
          HealthReply: {},
        },
      },
    };
    const multiRun = await runConformanceWithDoc(tmp, "pct-multi", multiDoc, [
      { name: "health-pct", method: "health", params: {}, expect: "ok" },
      { name: "sibling-ok", method: "preflight.check", params: {}, expect: "ok" },
    ]);

    expect(multiRun.exitCode).toBe(1);
    expect(multiRun.report.ok).toBe(false);
    expect(multiRun.report.probes.length).toBe(21);
    expect(multiRun.report.calls.length).toBe(2);
    expect(multiRun.report.calls[0]?.ok).toBe(false);
    expect(multiRun.report.calls[0]?.outcome).toBe("schema_error");
    expect(multiRun.report.calls[0]?.detail).toContain("health");
    expect(multiRun.report.calls[0]?.detail).toContain("#/components/schemas/Health%52eply");
    expect(multiRun.report.calls[1]?.name).toBe("sibling-ok");
    expect(multiRun.report.calls[1]?.ok).toBe(true);
    expect(multiRun.report.calls[1]?.outcome).toBe("result");

    // 3. Fail-closed data keyword check: a string "$ref" holding '%' under const/default is refused
    // as schema_error without copying any reply canary value.
    const canary = "CANARY_PCT_SCHEMA_ERR_7a2e";
    const constRefDoc = makePreflightDoc(
      [{ name: "secret", schema: { type: "string" }, required: true }],
      {
        type: "object",
        properties: {
          secret: { type: "string" },
          meta: { const: { $ref: "100%" } },
        },
        required: ["secret"],
      },
      "Fail-closed $ref string holding % inside const data.",
    );
    const constRefRun = await runConformanceWithDoc(tmp, "pct-const-data", constRefDoc, [
      {
        name: "const-pct-ref",
        method: "preflight.check",
        params: { secret: canary },
        expect: "ok",
      },
    ]);

    expect(constRefRun.exitCode).toBe(1);
    expect(constRefRun.report.ok).toBe(false);
    expect(constRefRun.report.probes.length).toBe(21);
    expect(constRefRun.report.calls.length).toBe(1);
    expect(constRefRun.report.calls[0]?.ok).toBe(false);
    expect(constRefRun.report.calls[0]?.outcome).toBe("schema_error");
    expect(constRefRun.report.calls[0]?.detail).toContain("preflight.check");
    expect(constRefRun.report.calls[0]?.detail).toContain("100%");
    expect(constRefRun.reportText).not.toContain(canary);
    expect(constRefRun.stdout).not.toContain(canary);
    expect(constRefRun.stderr).not.toContain(canary);

    console.log(
      `AC-8 percent-ref wrap/multi/const observation: wrap=schema_error(probes=21) multi=[schema_error,ok] const-data=schema_error(canary=0)`,
    );
  }, 60_000);
});

describe("TASK-10: Exact decimal multipleOf and closed Ajv override list for conformance --calls", () => {
  test("TASK-10 AC-1: checks multipleOf on exact decimals directly and via $ref with Ajv's own message", async () => {
    const tmp = await createTempDir("rcg-conf-multof-");

    const cases: ReadonlyArray<{
      label: string;
      divisor: number;
      xSchema: unknown;
      schemas?: Record<string, unknown>;
      passValues: readonly number[];
      failValue: number;
    }> = [
      {
        label: "multof-0_1",
        divisor: 0.1,
        xSchema: { type: "number", multipleOf: 0.1 },
        passValues: [0.3, 0.7, -0.3, 0],
        failValue: 0.31,
      },
      {
        label: "multof-1",
        divisor: 1,
        xSchema: { type: "number", multipleOf: 1 },
        passValues: [1e21, 3],
        failValue: 2.5,
      },
      {
        label: "multof-3",
        divisor: 3,
        xSchema: { type: "number", multipleOf: 3 },
        passValues: [9e15],
        failValue: 1e17,
      },
      {
        label: "multof-0_01",
        divisor: 0.01,
        xSchema: { type: "number", multipleOf: 0.01 },
        passValues: [1.15],
        failValue: 0.115,
      },
      {
        label: "multof-1e-7",
        divisor: 1e-7,
        xSchema: { type: "number", multipleOf: 1e-7 },
        passValues: [3e-7],
        failValue: 1.5e-7,
      },
      {
        label: "multof-ref-tenth",
        divisor: 0.1,
        xSchema: { $ref: "#/components/schemas/Tenth" },
        schemas: { Tenth: { type: "number", multipleOf: 0.1 } },
        passValues: [0.3],
        failValue: 0.31,
      },
    ];

    for (const c of cases) {
      const doc = makePreflightDoc(
        [{ name: "x", schema: { type: "number" }, required: true }],
        {
          type: "object",
          properties: { x: c.xSchema },
          required: ["x"],
        },
        `Exact multipleOf ${c.divisor} (${c.label}).`,
        c.schemas,
      );
      const calls = [...c.passValues, c.failValue].map((x) => ({
        name: `x=${String(x)}`,
        method: "preflight.check",
        params: { x },
        expect: "ok",
      }));

      const run = await runConformanceWithDoc(tmp, c.label, doc, calls);
      expect(run.exitCode).toBe(1);
      expect(run.report.ok).toBe(false);
      expect(run.report.probes.length).toBe(21);
      expect(run.report.probes.every((p) => p.ok)).toBe(true);
      expect(run.report.calls.length).toBe(c.passValues.length + 1);

      for (let i = 0; i < c.passValues.length; i += 1) {
        const call = run.report.calls[i];
        expect({
          name: call?.name,
          ok: call?.ok,
          outcome: call?.outcome,
          detail: call?.detail,
        }).toEqual({
          name: `x=${String(c.passValues[i])}`,
          ok: true,
          outcome: "result",
          detail: undefined,
        });
      }

      const failCall = run.report.calls[c.passValues.length];
      expect({
        name: failCall?.name,
        ok: failCall?.ok,
        outcome: failCall?.outcome,
      }).toEqual({
        name: `x=${String(c.failValue)}`,
        ok: false,
        outcome: "result",
      });
      expect(failCall?.detail).toBe(
        `result failed schema validation: /received/x: must be multiple of ${c.divisor} (multipleOf)`,
      );
    }

    const passOnlyDoc = makePreflightDoc(
      [{ name: "x", schema: { type: "number" }, required: true }],
      {
        type: "object",
        properties: { x: { type: "number", multipleOf: 0.1 } },
        required: ["x"],
      },
      "Exact multipleOf 0.1 pass-only.",
    );
    const passOnly = await runConformanceWithDoc(tmp, "multof-pass-only", passOnlyDoc, [
      {
        name: "x=0.3",
        method: "preflight.check",
        params: { x: 0.3 },
        expect: "ok",
      },
    ]);
    expect(passOnly.exitCode).toBe(0);
    expect(passOnly.report.ok).toBe(true);
    expect(passOnly.report.probes.length).toBe(21);
    expect(passOnly.report.probes.every((p) => p.ok)).toBe(true);
    expect(passOnly.report.calls.length).toBe(1);
    expect(passOnly.report.calls[0]?.name).toBe("x=0.3");
    expect(passOnly.report.calls[0]?.ok).toBe(true);
    expect(passOnly.report.calls[0]?.outcome).toBe("result");
    expect(passOnly.report.failures).toEqual([]);

    console.log(
      `TASK-10 AC-1 observation: 6 mixed runs exit=1 (probes=21/21 each; 0.1,1,3,0.01,1e-7,$ref Tenth) pass-only(0.3/0.1) exit=${passOnly.exitCode} probes=${passOnly.report.probes.length}/21 ok=${passOnly.report.ok}`,
    );
  }, 60_000);

  test("TASK-10 AC-2: closes the Ajv override list to four keywords and three options and verifies all four overrides together", async () => {
    const conformanceSrc = await Bun.file(CONFORMANCE_BIN).text();
    const removedKeywords = [...conformanceSrc.matchAll(/ajv\.removeKeyword\("([A-Za-z$]+)"\)/g)]
      .map((m) => m[1])
      .sort();
    const addedKeywords = [
      ...conformanceSrc.matchAll(/ajv\.addKeyword\(\{\s*keyword: "([A-Za-z$]+)"/g),
    ]
      .map((m) => m[1])
      .sort();
    expect(removedKeywords).toEqual(["const", "enum", "multipleOf", "uniqueItems"]);
    expect(addedKeywords).toEqual(["const", "enum", "multipleOf", "uniqueItems"]);
    expect(conformanceSrc.match(/ajv\.removeKeyword\(/g)?.length).toBe(4);
    expect(conformanceSrc.match(/ajv\.addKeyword\(/g)?.length).toBe(4);

    const ajvCalls = [...conformanceSrc.matchAll(/new Ajv\(([^)]*)\)/g)];
    expect(conformanceSrc.match(/new Ajv\(/g)?.length).toBe(1);
    expect(ajvCalls.length).toBe(1);
    expect(ajvCalls[0]?.[1]?.replace(/\s+/g, " ").trim()).toBe(
      "{ strict: false, validateFormats: false, allErrors: true }",
    );
    expect(conformanceSrc).not.toContain("multipleOfPrecision");
    expect(conformanceSrc).toMatch(/from "ajv";/);
    expect(conformanceSrc).not.toContain("ajv/dist/2019");
    expect(conformanceSrc).not.toContain("ajv/dist/2020");

    const pkg = (await Bun.file(path.join(PACKAGE_ROOT, "package.json")).json()) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.ajv).toBe("8.20.0");

    const tmp = await createTempDir("rcg-conf-overrides-");
    const combinedDoc = makePreflightDoc(
      [{ name: "obj", schema: { type: "object" }, required: true }],
      JSON.parse(
        '{"type":"object","properties":{"obj":{"type":"object","required":["x","constructor"],"properties":{"x":{"type":"number","multipleOf":0.1},"pair":{"const":{"k":"v"}},"tags":{"type":"array","uniqueItems":true},"__proto__":{"type":"integer"}}}},"required":["obj"]}',
      ),
      "Combined verification of all four pinned Ajv overrides.",
    );

    const run = await runConformanceWithDoc(tmp, "all-four-overrides", combinedDoc, [
      {
        name: "all-hold",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.3,"constructor":1,"pair":{"k":"v"},"tags":[{"a":1},{"a":2}],"__proto__":7}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "own-member",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.3,"pair":{"k":"v"},"tags":[{"a":1},{"a":2}],"__proto__":7}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "const",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.3,"constructor":1,"pair":{"k":"w"},"tags":[{"a":1},{"a":2}],"__proto__":7}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "unique",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.3,"constructor":1,"pair":{"k":"v"},"tags":[{"a":1},{"a":1}],"__proto__":7}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "proto",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.3,"constructor":1,"pair":{"k":"v"},"tags":[{"a":1},{"a":2}],"__proto__":"text"}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
      {
        name: "multiple",
        method: "preflight.check",
        params: JSON.parse(
          '{"obj":{"x":0.31,"constructor":1,"pair":{"k":"v"},"tags":[{"a":1},{"a":2}],"__proto__":7}}',
        ) as Record<string, unknown>,
        expect: "ok",
      },
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.report.ok).toBe(false);
    expect(run.report.probes.length).toBe(21);
    expect(run.report.probes.every((p) => p.ok)).toBe(true);
    expect(run.report.calls.length).toBe(6);

    expect({
      name: run.report.calls[0]?.name,
      ok: run.report.calls[0]?.ok,
      outcome: run.report.calls[0]?.outcome,
      detail: run.report.calls[0]?.detail,
    }).toEqual({
      name: "all-hold",
      ok: true,
      outcome: "result",
      detail: undefined,
    });

    const expectedFailures: ReadonlyArray<{ name: string; token: string }> = [
      { name: "own-member", token: "constructor" },
      { name: "const", token: "/received/obj/pair" },
      { name: "unique", token: "/received/obj/tags" },
      { name: "proto", token: "/received/obj/__proto__" },
      { name: "multiple", token: "/received/obj/x" },
    ];
    for (let i = 0; i < expectedFailures.length; i += 1) {
      const expected = expectedFailures[i];
      const actual = run.report.calls[i + 1];
      expect(actual?.name).toBe(expected?.name);
      expect(actual?.ok).toBe(false);
      expect(actual?.outcome).toBe("result");
      expect(actual?.detail).toContain(expected?.token ?? "");
    }

    console.log(
      `TASK-10 AC-2 observation: ajv=${pkg.dependencies?.ajv} keywords=[${addedKeywords.join(",")}] exit=${run.exitCode} probes=${run.report.probes.length}/21 calls=${run.report.calls.length} all-hold=ok failures=5`,
    );
  }, 30_000);
});
