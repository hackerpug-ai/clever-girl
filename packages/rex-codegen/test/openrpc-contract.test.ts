import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CLI_OWNED_ERROR_CODE_LIST,
  HTTP_ERROR_STATUS_MAX,
  HTTP_ERROR_STATUS_MIN,
  JSONRPC_SERVER_ERROR_MAX,
  JSONRPC_SERVER_ERROR_MIN,
  MODULE_PROTOCOL_VERSION,
  ModuleProtocolError,
  OpenRpcValidationError,
  openRpcToCliModel,
  PINNED_ERROR_CODE_TABLE,
  parseModuleRequest,
  parseModuleResponse,
  parseOpenRpcDocument,
  parseOpenRpcJson,
  STANDARD_JSONRPC_ERROR_CODES,
} from "../src/index.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");
const LINTER_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "openrpc-linter");
const RULES_PATH = path.join(REPO_ROOT, "openrpc", "rules.yml");
const FIXTURES_DIR = path.join(REPO_ROOT, "openrpc", "fixtures");
const AGENTS_MD_PATH = path.join(REPO_ROOT, "AGENTS.md");

const VALID_FIXTURE_FILES = [
  "identity.openrpc.json",
  "hono.openrpc.json",
  "trpc-router.openrpc.json",
] as const;

interface LinterRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface LinterDiagnostic {
  readonly ruleId?: string;
  readonly rule?: string;
  readonly id?: string;
  readonly severity?: string;
  readonly message?: string;
  readonly path?: string | readonly string[];
}

async function assertLinterBinaryPresent(): Promise<void> {
  const exists = await Bun.file(LINTER_BIN).exists();
  if (!exists) {
    throw new Error(
      `Missing required openrpc-linter binary at ${LINTER_BIN}; linter tests never skip.`,
    );
  }
}

async function runLinter(args: readonly string[]): Promise<LinterRunResult> {
  await assertLinterBinaryPresent();
  const proc = Bun.spawn([LINTER_BIN, ...args], {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

function parseLintDiagnostics(stdout: string): LinterDiagnostic[] {
  const trimmed = stdout.trim();
  const parsed: unknown = JSON.parse(trimmed);
  const list: unknown = parsed ?? [];
  if (!Array.isArray(list)) {
    throw new Error(`Expected openrpc-linter JSON array or null, got: ${trimmed}`);
  }
  return list as LinterDiagnostic[];
}

function diagnosticRuleId(diagnostic: LinterDiagnostic): string | undefined {
  return diagnostic.ruleId ?? diagnostic.rule ?? diagnostic.id;
}

async function withTempJsonFile<T>(
  prefix: string,
  document: unknown,
  fn: (filePath: string) => Promise<T>,
): Promise<T> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const filePath = path.join(tempDir, "doc.openrpc.json");
  try {
    await writeFile(filePath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
    return await fn(filePath);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

interface ValidateFailureCase {
  readonly id: string;
  readonly group: string;
  readonly description: string;
  readonly owner: "validate";
  readonly expectedValidateExit: number;
  readonly expectedLintExit?: number;
  readonly readerExpects: "reject" | "accept";
  readonly expectedPointer: string;
  readonly document: unknown;
}

interface LintFailureCase {
  readonly id: string;
  readonly group: string;
  readonly description: string;
  readonly owner: "lint";
  readonly expectedValidateExit: number;
  readonly expectedLintExit: number;
  readonly expectedRuleId: string;
  readonly readerExpects: "reject" | "accept";
  readonly expectedPointer?: string;
  readonly document: unknown;
}

interface ReaderOnlyFailureCase {
  readonly id: string;
  readonly description: string;
  readonly expectedPointer: string;
  readonly document: unknown;
}

interface NegativeCasesFixture {
  readonly description: string;
  readonly validate_failures: readonly ValidateFailureCase[];
  readonly lint_failures: readonly LintFailureCase[];
  readonly reader_only_failures: readonly ReaderOnlyFailureCase[];
}

async function loadNegativeCases(): Promise<NegativeCasesFixture> {
  return (await Bun.file(
    path.join(FIXTURES_DIR, "negative-cases.json"),
  ).json()) as NegativeCasesFixture;
}

function expectReaderRejects(document: unknown, expectedPointer?: string): OpenRpcValidationError {
  try {
    parseOpenRpcDocument(document);
  } catch (error) {
    expect(error).toBeInstanceOf(OpenRpcValidationError);
    const validationError = error as OpenRpcValidationError;
    expect(validationError.issues.length).toBeGreaterThan(0);
    for (const issue of validationError.issues) {
      expect(issue.pointer.startsWith("/")).toBe(true);
    }
    if (expectedPointer !== undefined) {
      const pointers = validationError.issues.map((issue) => issue.pointer);
      expect(pointers).toContain(expectedPointer);
    }
    return validationError;
  }
  throw new Error(
    `Expected parseOpenRpcDocument to reject document${expectedPointer ? ` at ${expectedPointer}` : ""}, but it succeeded`,
  );
}

function expectJsonReaderRejects(
  jsonText: string,
  expectedPointer?: string,
): OpenRpcValidationError {
  try {
    parseOpenRpcJson(jsonText);
  } catch (error) {
    expect(error).toBeInstanceOf(OpenRpcValidationError);
    const validationError = error as OpenRpcValidationError;
    expect(validationError.issues.length).toBeGreaterThan(0);
    for (const issue of validationError.issues) {
      expect(issue.pointer.startsWith("/")).toBe(true);
    }
    if (expectedPointer !== undefined) {
      const pointers = validationError.issues.map((issue) => issue.pointer);
      expect(pointers).toContain(expectedPointer);
    }
    return validationError;
  }
  throw new Error(
    `Expected parseOpenRpcJson to reject document${expectedPointer ? ` at ${expectedPointer}` : ""}, but it succeeded`,
  );
}

describe("AC-1: workspace manifest, lockfile and linter binary", () => {
  test("root package.json, bun.lock, and openrpc-linter binary match pinned 0.0.30 contract", async () => {
    const rootPkg = (await Bun.file(path.join(REPO_ROOT, "package.json")).json()) as {
      workspaces?: string[];
      devDependencies?: Record<string, string>;
    };
    expect(rootPkg.workspaces).toEqual([
      "packages/action-network-client-generator",
      "packages/rex-codegen",
    ]);
    expect(rootPkg.devDependencies?.["@open-rpc/openrpc-linter"]).toBe("0.0.30");

    const lockText = await Bun.file(path.join(REPO_ROOT, "bun.lock")).text();
    expect(lockText).toContain("@open-rpc/openrpc-linter@0.0.30");
    expect(lockText).toContain("@open-rpc/openrpc-linter-linux-x64@0.0.30");
    expect(lockText).toContain("@open-rpc/openrpc-linter-darwin-arm64@0.0.30");

    await assertLinterBinaryPresent();
  });
});

describe("AC-2: openrpc/rules.yml policy and clean fixtures", () => {
  test("openrpc/rules.yml encodes extends, commented ignores, RE2-safe rex-method-contract, and clean fixtures", async () => {
    const rulesText = await Bun.file(RULES_PATH).text();
    expect(rulesText).toMatch(/extends:\s*\n\s*-\s*recommended/);

    // Must not use Perl lookaround syntax (incompatible with Go RE2).
    expect(rulesText).not.toMatch(/\(\?[=!<]/);

    const ignoredRules = [
      "schema-title",
      "schema-description",
      "method-examples",
      "method-examples-min",
      "info-license",
      "param-count-limit",
    ];
    for (const ruleId of ignoredRules) {
      const commentedIgnorePattern = new RegExp(
        `#[^\\n]+\\n\\s*${ruleId}:\\s*\\n\\s*severity:\\s*ignore`,
      );
      expect(rulesText).toMatch(commentedIgnorePattern);
    }
    expect(rulesText).toMatch(/by-name[\s\S]*Identity's bind has 6[\s\S]*param-count-limit:/i);
    expect(rulesText).toContain("rex-method-contract:");
    expect(rulesText).toContain("given: $.methods[*]");
    expect(rulesText).toContain("function: schema");

    let validateCalls = 0;
    let lintCalls = 0;

    for (const fixtureName of VALID_FIXTURE_FILES) {
      const fixturePath = path.join(FIXTURES_DIR, fixtureName);
      const valRes = await runLinter(["validate", fixturePath]);
      validateCalls += 1;
      expect(valRes.exitCode).toBe(0);

      const lintRes = await runLinter(["lint", fixturePath, "-r", RULES_PATH, "--format", "json"]);
      lintCalls += 1;
      expect(lintRes.exitCode).toBe(0);
      expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
    }

    // Identity bind has 6 params and passes both with default flags and with x-rex-mutating: false everywhere.
    const identityDoc = (await Bun.file(
      path.join(FIXTURES_DIR, "identity.openrpc.json"),
    ).json()) as {
      methods: Array<Record<string, unknown>>;
    };
    const bindMethod = identityDoc.methods.find((method) => method.name === "bind");
    expect(bindMethod).toBeDefined();
    expect(Array.isArray(bindMethod?.params) ? bindMethod.params.length : 0).toBe(6);

    const allReadOnlyIdentity = structuredClone(identityDoc);
    for (const method of allReadOnlyIdentity.methods) {
      method["x-rex-mutating"] = false;
    }

    await withTempJsonFile("rex-openrpc-ac2-", allReadOnlyIdentity, async (tmpPath) => {
      const valRes = await runLinter(["validate", tmpPath]);
      validateCalls += 1;
      expect(valRes.exitCode).toBe(0);

      const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
      lintCalls += 1;
      expect(lintRes.exitCode).toBe(0);
      expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
    });

    // Reserved-prefix exclusion: renaming Identity's first method to rpc.bind must pass validate
    // and fail lint with exactly one rex-method-contract diagnostic at $['methods'][0].
    const reservedPrefixIdentity = structuredClone(identityDoc);
    const firstMethod = reservedPrefixIdentity.methods[0];
    expect(firstMethod).toBeDefined();
    if (firstMethod !== undefined) {
      firstMethod.name = "rpc.bind";
    }

    await withTempJsonFile("rex-openrpc-ac2-rpc-bind-", reservedPrefixIdentity, async (tmpPath) => {
      const valRes = await runLinter(["validate", tmpPath]);
      expect(valRes.exitCode).toBe(0);

      const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
      expect(lintRes.exitCode).toBe(1);

      const diagnostics = parseLintDiagnostics(lintRes.stdout);
      expect(diagnostics.length).toBe(1);
      const firstDiag = diagnostics[0] as LinterDiagnostic;
      expect(diagnosticRuleId(firstDiag)).toBe("rex-method-contract");
      const diagPath = firstDiag.path;
      const paths = Array.isArray(diagPath) ? diagPath : diagPath !== undefined ? [diagPath] : [];
      expect(paths).toEqual(["$['methods'][0]"]);
    });

    console.log(
      `AC-2 observation: @open-rpc/openrpc-linter@0.0.30 (${LINTER_BIN}) validate=${validateCalls} lint=${lintCalls} diagnostics=0; rpc.bind validate=0 lint=1 diagnostics=1 ruleId=rex-method-contract path=$['methods'][0]`,
    );
  }, 60_000);
});

describe("AC-3: negative-cases.json verified against openrpc-linter 0.0.30", () => {
  test("group (a): every validate-owned negative case exits 1 on openrpc-linter validate", async () => {
    const fixture = await loadNegativeCases();
    const expectedGroupAIds = [
      "error-object-x-extension",
      "root-paths-key",
      "method-responses-key",
      "ref-sibling-key",
      "openrpc-1.5.0",
    ];
    const groupACases = fixture.validate_failures.filter((c) => c.group === "a");
    expect(groupACases.map((c) => c.id)).toEqual(expectedGroupAIds);

    for (const testCase of fixture.validate_failures) {
      await withTempJsonFile(`rex-ac3-val-${testCase.id}-`, testCase.document, async (tmpPath) => {
        const res = await runLinter(["validate", tmpPath]);
        expect(res.exitCode).toBe(1);
      });
    }
    console.log(
      `AC-3a observation: @open-rpc/openrpc-linter@0.0.30 validate exited 1 on ${fixture.validate_failures.length}/${fixture.validate_failures.length} validate-owned negative cases (${groupACases.length} group a)`,
    );
  }, 60_000);

  test("groups (b) and (c): every lint-owned negative case exits 0 on validate and exits 1 on lint naming the exact rule id", async () => {
    const fixture = await loadNegativeCases();
    const expectedLintSpecs: [string, string][] = [
      ["missing-result", "rex-method-contract"],
      ["paramStructure-by-position", "rex-method-contract"],
      ["paramStructure-either", "rex-method-contract"],
      ["method-rpc-foo", "rex-method-contract"],
      ["missing-x-rex-mutating", "rex-method-contract"],
      ["string-x-rex-mutating", "rex-method-contract"],
      ["duplicate-error-code", "unique-error-codes-per-method"],
      ["duplicate-param-name", "unique-param-names-per-method"],
      ["duplicate-method-name", "unique-method-names"],
      ["six-params-by-position", "rex-method-contract"],
    ];

    expect(fixture.lint_failures.map((c) => [c.id, c.expectedRuleId])).toEqual(expectedLintSpecs);

    for (const testCase of fixture.lint_failures) {
      await withTempJsonFile(`rex-ac3-lint-${testCase.id}-`, testCase.document, async (tmpPath) => {
        const valRes = await runLinter(["validate", tmpPath]);
        expect(valRes.exitCode).toBe(0);

        const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
        expect(lintRes.exitCode).toBe(1);

        const diagnostics = parseLintDiagnostics(lintRes.stdout);
        const errorRuleIds = diagnostics
          .filter((d) => d.severity === "error" || d.severity === undefined)
          .map(diagnosticRuleId)
          .filter((id): id is string => id !== undefined);
        expect(errorRuleIds.length).toBeGreaterThan(0);
        expect(errorRuleIds).toContain(testCase.expectedRuleId);
        expect(new Set(errorRuleIds)).toEqual(new Set([testCase.expectedRuleId]));
      });
    }
    console.log(
      `AC-3bc observation: @open-rpc/openrpc-linter@0.0.30 validate=0 lint=1 matched exact ruleIds on ${fixture.lint_failures.length}/${fixture.lint_failures.length} negative cases`,
    );
  }, 60_000);
});

describe("AC-4: strict OpenRPC 1.4.x reader and differential verification", () => {
  test("accepts the three fixtures, any openrpc 1.4.x, paramStructure by-name/either/omitted, Draft-07 $schema, RFC 6901 refs, and schema recursion", async () => {
    for (const fixtureName of VALID_FIXTURE_FILES) {
      const doc: unknown = await Bun.file(path.join(FIXTURES_DIR, fixtureName)).json();
      const resolved = parseOpenRpcDocument(doc);
      expect(resolved.openrpc).toBe("1.4.1");
      expect(resolved.methods.length).toBeGreaterThan(0);

      const model = openRpcToCliModel(resolved, {
        inputId: fixtureName.replace(".openrpc.json", ""),
        command: "./cli/index.ts",
      });
      expect(model.actions.length).toBe(resolved.methods.length);
    }

    const baseDoc = (await Bun.file(
      path.join(FIXTURES_DIR, "identity.openrpc.json"),
    ).json()) as Record<string, unknown>;

    // Any 1.4.x minor patch is accepted.
    for (const version of ["1.4.0", "1.4.1", "1.4.99"]) {
      const parsed = parseOpenRpcDocument({ ...structuredClone(baseDoc), openrpc: version });
      expect(parsed.openrpc).toBe(version);
    }

    // paramStructure by-name, either, and omitted are all accepted by the reader.
    for (const paramStructure of ["by-name", "either", undefined] as const) {
      const candidate = structuredClone(baseDoc) as { methods: Array<Record<string, unknown>> };
      if (paramStructure === undefined) {
        delete candidate.methods[0]?.paramStructure;
      } else if (candidate.methods[0] !== undefined) {
        candidate.methods[0].paramStructure = paramStructure;
      }
      const parsed = parseOpenRpcDocument(candidate);
      expect(parsed.methods[0]?.paramStructure).toBe(paramStructure);
    }

    // Draft-07 $schema URI, RFC 6901 escaped component name, and recursive components.schemas are allowed.
    const recursiveDoc = {
      openrpc: "1.4.1",
      info: { title: "Recursive", description: "Recursive schema test.", version: "1.0.0" },
      methods: [
        {
          name: "tree.get",
          summary: "Get tree node",
          description: "Return a recursive tree node.",
          "x-rex-mutating": false,
          params: [{ $ref: "#/components/contentDescriptors/root~1id~0key" }],
          result: {
            name: "result",
            description: "Recursive tree root.",
            schema: {
              $schema: "http://json-schema.org/draft-07/schema#",
              $ref: "#/components/schemas/TreeNode",
            },
          },
        },
      ],
      components: {
        contentDescriptors: {
          "root/id~key": {
            name: "rootId",
            description: "Tree root identifier.",
            required: true,
            schema: {
              $schema: "http://json-schema.org/draft-07/schema#",
              type: "string",
              minLength: 1,
            },
          },
        },
        schemas: {
          TreeNode: {
            type: "object",
            required: ["label"],
            properties: {
              label: { type: "string" },
              next: { $ref: "#/components/schemas/TreeNode" },
            },
          },
        },
      },
    };
    // Note: result.schema above intentionally has $schema sibling with $ref — verify that fails, while clean $ref passes!
    expectReaderRejects(recursiveDoc, "/methods/0/result/schema/$schema");

    const validRecursiveDoc = structuredClone(recursiveDoc);
    (
      validRecursiveDoc.methods[0] as { result: { schema: Record<string, unknown> } }
    ).result.schema = {
      $ref: "#/components/schemas/TreeNode",
    };
    const parsedRecursive = parseOpenRpcDocument(validRecursiveDoc);
    expect(parsedRecursive.methods[0]?.params[0]?.name).toBe("rootId");
    expect(parsedRecursive.components?.schemas?.TreeNode).toBeDefined();

    // Valid RE2 + JS RegExp (u-flag) patterns (including the 1000-unit P2 boundary controls
    // and zero-repeat nested controls) and valid Draft-07 value shapes pass validate, lint, and reader.
    const flat1000 = `^${"a".repeat(998)}$`;
    const tallest1000 = `${"(a".repeat(250)}${")+".repeat(250)}`;
    const largest1000 = `(?:${"a".repeat(990)}){1000}`;
    for (const boundaryPat of [flat1000, tallest1000, largest1000]) {
      expect(boundaryPat.length).toBe(1000);
    }

    const validResultPatterns = [
      "^\\d+$",
      "^\\p{L}+$",
      "^\\P{L}+$",
      "^[\\p{L}]+$",
      "^\\p{Any}+$",
      "^a{1000}$",
      "^a{0,1000}$",
      "^a{1000,}$",
      "^(a{500}){2}$",
      "^((a{1000}){0}b){2}$",
      "^((a{1000}){0,0}b){2}$",
      "^[a{1001}]+$",
      "^a\\{1001\\}$",
      "\\(?!abc\\)",
      "[(?!=<]a",
      flat1000,
      tallest1000,
      largest1000,
    ];

    const unexpectedPositiveRefusals: string[] = [];
    for (const validPattern of validResultPatterns) {
      const patternDoc = structuredClone(baseDoc) as {
        methods: Array<{ result: { schema: Record<string, unknown> } }>;
      };
      if (patternDoc.methods[0] !== undefined) {
        patternDoc.methods[0].result.schema = {
          type: "string",
          pattern: validPattern,
          title: "Patterned string",
          description: "Valid Draft-07 string annotations.",
          $comment: "RE2 and JS u-flag compatible",
          format: "uri-reference",
          readOnly: true,
          writeOnly: false,
          examples: ["sample"],
          contentMediaType: "text/plain",
          contentEncoding: "utf-8",
        };
      }
      await withTempJsonFile("rex-ac4-valid-pat-", patternDoc, async (tmpPath) => {
        const valRes = await runLinter(["validate", tmpPath]);
        expect(valRes.exitCode).toBe(0);
        const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
        expect(lintRes.exitCode).toBe(0);
        expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
      });
      try {
        expect(parseOpenRpcDocument(patternDoc).methods.length).toBeGreaterThan(0);
      } catch (error) {
        unexpectedPositiveRefusals.push(
          `result.schema.pattern ${validPattern}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // Valid patternProperties keys at the RE2 repeat ceiling (^a{1000}$), short Unicode class (^\p{L}+$),
    // zero-repeat control (^((a{1000}){0}b){2}$), and all three 1000-unit P2 boundary controls pass validate, lint, and reader.
    const validPatternPropKeys = [
      "^a{1000}$",
      "^\\p{L}+$",
      "^((a{1000}){0}b){2}$",
      flat1000,
      tallest1000,
      largest1000,
    ];
    for (const patternPropKey of validPatternPropKeys) {
      const validPatternPropsDoc = structuredClone(baseDoc) as {
        methods: Array<{ result: { schema: Record<string, unknown> } }>;
      };
      if (validPatternPropsDoc.methods[0] !== undefined) {
        validPatternPropsDoc.methods[0].result.schema = {
          type: "object",
          patternProperties: {
            [patternPropKey]: { type: "string" },
          },
        };
      }
      await withTempJsonFile("rex-ac4-valid-patprops-", validPatternPropsDoc, async (tmpPath) => {
        const valRes = await runLinter(["validate", tmpPath]);
        expect(valRes.exitCode).toBe(0);
        const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
        expect(lintRes.exitCode).toBe(0);
        expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
      });
      try {
        expect(parseOpenRpcDocument(validPatternPropsDoc).methods.length).toBeGreaterThan(0);
      } catch (error) {
        unexpectedPositiveRefusals.push(
          `result.schema.patternProperties ${patternPropKey}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    expect(unexpectedPositiveRefusals).toEqual([]);

    console.log(
      `AC-4 positive observation: @open-rpc/openrpc-linter@0.0.30 validate=0 lint=0 (0 diagnostics) and strict reader accepted ${validResultPatterns.length} result-schema patterns and ${validPatternPropKeys.length} patternProperties keys (including 3x 1000-unit P2 controls and zero-repeat controls)`,
    );
  }, 60_000);

  test("refuses every reader-only negative case (including definitions, 1001-unit pattern, and schema __proto__ keyword) that passes BOTH linter commands, naming the JSON pointer", async () => {
    const fixture = await loadNegativeCases();
    expect(fixture.reader_only_failures.length).toBeGreaterThanOrEqual(34);
    const readerOnlyIds = fixture.reader_only_failures.map((c) => c.id);
    expect(readerOnlyIds).toContain("schema-keyword-definitions");
    expect(readerOnlyIds).toContain("pattern-length-over-1000");
    expect(readerOnlyIds).toContain("schema-keyword-proto");

    for (const testCase of fixture.reader_only_failures) {
      await withTempJsonFile(
        `rex-ac4-reader-${testCase.id}-`,
        testCase.document,
        async (tmpPath) => {
          const valRes = await runLinter(["validate", tmpPath]);
          expect(valRes.exitCode).toBe(0);

          const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
          expect(lintRes.exitCode).toBe(0);
          expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
        },
      );

      const err = expectReaderRejects(testCase.document, testCase.expectedPointer);
      if (testCase.id === "schema-keyword-definitions") {
        expect(err.issues.some((i) => i.code === "forbidden_schema_keyword")).toBe(true);
      }
      if (testCase.id === "pattern-length-over-1000") {
        expect(err.issues.some((i) => i.code === "invalid_schema_pattern")).toBe(true);
      }
      if (testCase.id === "schema-keyword-proto") {
        expect(err.issues.some((i) => i.code === "unsupported_schema_keyword")).toBe(true);
        const jsonErr = expectJsonReaderRejects(
          JSON.stringify(testCase.document),
          testCase.expectedPointer,
        );
        expect(jsonErr.issues.some((i) => i.code === "unsupported_schema_keyword")).toBe(true);
      }
    }
    console.log(
      `AC-4 observation: @open-rpc/openrpc-linter@0.0.30 passed (0 diagnostics) and strict reader refused ${fixture.reader_only_failures.length}/${fixture.reader_only_failures.length} reader-only cases`,
    );
  }, 60_000);

  test("refuses all 24 Draft-07 value-shape and RE2 pattern cases owned by validate, naming each keyword pointer", async () => {
    const fixture = await loadNegativeCases();
    const expectedValueShapeIds = [
      "value-shape-uniqueItems",
      "value-shape-readOnly",
      "value-shape-writeOnly",
      "value-shape-examples",
      "value-shape-format",
      "value-shape-title",
      "value-shape-description",
      "value-shape-$comment",
      "value-shape-contentMediaType",
      "value-shape-contentEncoding",
      "value-shape-required-duplicate",
      "value-shape-enum-duplicate",
      "value-shape-dependencies-duplicate",
      "value-shape-items-empty",
      "value-shape-pattern-open-paren",
      "value-shape-pattern-unclosed-class",
      "value-shape-pattern-bad-quantifier",
      "value-shape-pattern-possessive",
      "value-shape-pattern-lookahead",
      "value-shape-pattern-lookbehind",
      "value-shape-pattern-backref",
      "value-shape-patternProperties-key",
      "value-shape-component-schema-prop-uniqueItems",
      "value-shape-param-schema-readOnly",
    ];
    const valueShapeCases = fixture.validate_failures.filter((c) => c.group === "ac4-value-shape");
    expect(valueShapeCases.map((c) => c.id)).toEqual(expectedValueShapeIds);

    for (const testCase of valueShapeCases) {
      await withTempJsonFile(
        `rex-ac4-shape-${testCase.id}-`,
        testCase.document,
        async (tmpPath) => {
          const valRes = await runLinter(["validate", tmpPath]);
          expect(valRes.exitCode).toBe(1);

          const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
          expect(lintRes.exitCode).toBe(0);
          expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
        },
      );

      expectReaderRejects(testCase.document, testCase.expectedPointer);
    }

    // Additional nested / deep-equality / RE2 pattern edge checks.
    const extraChecks: Array<{ schema: Record<string, unknown>; pointer: string }> = [
      {
        schema: { type: "string", pattern: "a(?=b)" },
        pointer: "/methods/0/result/schema/pattern",
      },
      {
        schema: { type: "string", pattern: "(?<!a)b" },
        pointer: "/methods/0/result/schema/pattern",
      },
      {
        schema: { type: "string", pattern: "(?<x>a)\\k<x>" },
        pointer: "/methods/0/result/schema/pattern",
      },
      {
        schema: {
          type: "object",
          enum: [
            { a: 1, b: 2 },
            { b: 2, a: 1 },
          ],
        },
        pointer: "/methods/0/result/schema/enum",
      },
    ];
    for (const check of extraChecks) {
      const doc = {
        openrpc: "1.4.1",
        info: { title: "Edge", version: "1.0.0" },
        methods: [
          {
            name: "ping",
            summary: "Ping",
            description: "Ping service.",
            "x-rex-mutating": false,
            params: [],
            result: { name: "result", schema: check.schema },
          },
        ],
      };
      expectReaderRejects(doc, check.pointer);
    }

    console.log(
      `AC-4 value-shape observation: @open-rpc/openrpc-linter@0.0.30 validate=1 lint=0 (0 diagnostics) and strict reader refused ${valueShapeCases.length}/${valueShapeCases.length} value-shape cases`,
    );
  }, 60_000);

  test("refuses all Go RE2 incompatible regex cases (repeat > 1000, non-RE2 Unicode classes, escapes, named groups, and P2 height cases) in pattern and patternProperties", async () => {
    const fixture = await loadNegativeCases();
    const expectedRe2Ids = [
      "re2-repeat-over-1000",
      "re2-repeat-max-over-1000",
      "re2-repeat-unbounded-over-1000",
      "re2-patternProperties-repeat-over-1000",
      "re2-unicode-property-long-name",
      "re2-unicode-property-negated-long-name",
      "re2-unicode-property-binary-ascii",
      "re2-unicode-property-script-kv",
      "re2-unicode-property-in-charclass",
      "re2-patternProperties-unicode-long-name",
      "re2-escape-unicode-hex",
      "re2-escape-control",
      "re2-empty-charclass",
      "re2-backspace-in-charclass",
      "re2-named-group-non-ascii",
      "re2-height-999-a-plus-pattern",
      "re2-height-999-a-plus-patternProperties",
      "re2-height-998-ab-plus-pattern",
      "re2-height-998-a-or-b-plus-pattern",
    ];
    const re2Cases = fixture.validate_failures.filter((c) => c.group === "ac4-re2-regex");
    expect(re2Cases.map((c) => c.id)).toEqual(expectedRe2Ids);

    const unexpectedAccepts: string[] = [];
    for (const testCase of re2Cases) {
      await withTempJsonFile(`rex-ac4-re2-${testCase.id}-`, testCase.document, async (tmpPath) => {
        const valRes = await runLinter(["validate", tmpPath]);
        expect(valRes.exitCode).toBe(1);

        const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
        expect(lintRes.exitCode).toBe(0);
        expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
      });

      try {
        const err = expectReaderRejects(testCase.document, testCase.expectedPointer);
        expect(err.issues.some((i) => i.code === "invalid_schema_pattern")).toBe(true);
      } catch (error) {
        unexpectedAccepts.push(
          `${testCase.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    expect(unexpectedAccepts).toEqual([]);

    // Sibling P2-P4 rejections: Cn/LC categories, Unicode named group, length > 1000.
    const siblingRe2Patterns = [
      "^\\p{Cn}+$",
      "^\\p{LC}+$",
      "^(?<α>a)$",
      `${"(".repeat(1000)}a${")".repeat(1000)}`,
    ];
    for (const badPattern of siblingRe2Patterns) {
      const doc = {
        openrpc: "1.4.1",
        info: { title: "RE2 Edge", version: "1.0.0" },
        methods: [
          {
            name: "ping",
            summary: "Ping",
            description: "Ping service.",
            "x-rex-mutating": false,
            params: [],
            result: { name: "result", schema: { type: "string", pattern: badPattern } },
          },
        ],
      };
      const err = expectReaderRejects(doc, "/methods/0/result/schema/pattern");
      expect(err.issues.some((i) => i.code === "invalid_schema_pattern")).toBe(true);
    }

    console.log(
      `AC-4 RE2 regex observation: @open-rpc/openrpc-linter@0.0.30 validate=1 lint=0 (0 diagnostics) and strict reader refused ${re2Cases.length}/${re2Cases.length} RE2 regex cases + ${siblingRe2Patterns.length} siblings`,
    );
  }, 60_000);

  test("accepts the three ac4-validate-only nested-repeat cases (validate=1, lint=0 with 0 diagnostics, reader accepts under P1-P5)", async () => {
    const fixture = await loadNegativeCases();
    const expectedValidateOnlyIds = [
      "re2-nested-repeat-over-1000",
      "re2-nested-repeat-triple-over-1000",
      "re2-nested-repeat-zero-unbounded-over-1000",
    ];
    const validateOnlyCases = fixture.validate_failures.filter(
      (c) => c.group === "ac4-validate-only",
    );
    expect(validateOnlyCases.map((c) => c.id)).toEqual(expectedValidateOnlyIds);

    const unexpectedRefusals: string[] = [];
    for (const testCase of validateOnlyCases) {
      expect(testCase.owner).toBe("validate");
      expect(testCase.readerExpects).toBe("accept");

      await withTempJsonFile(
        `rex-ac4-valonly-${testCase.id}-`,
        testCase.document,
        async (tmpPath) => {
          const valRes = await runLinter(["validate", tmpPath]);
          expect(valRes.exitCode).toBe(1);

          const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
          expect(lintRes.exitCode).toBe(0);
          expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
        },
      );

      try {
        const parsed = parseOpenRpcDocument(testCase.document);
        expect(parsed.methods.length).toBeGreaterThan(0);
      } catch (error) {
        unexpectedRefusals.push(
          `${testCase.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    expect(unexpectedRefusals).toEqual([]);

    console.log(
      `AC-4 validate-only observation: @open-rpc/openrpc-linter@0.0.30 validate=1 lint=0 (0 diagnostics) and strict reader accepted ${validateOnlyCases.length}/${validateOnlyCases.length} ac4-validate-only nested-repeat cases`,
    );
  }, 60_000);

  test("preserves and validates own __proto__ keys through parseOpenRpcJson across closed objects, component maps, and schemas", async () => {
    const fixture = await loadNegativeCases();
    const expectedOwnKeyIds = [
      "own-key-method-proto",
      "own-key-root-proto",
      "own-key-component-schema-proto-uniqueItems",
      "own-key-component-error-proto-extension",
      "own-key-schema-properties-proto-uniqueItems",
      "own-key-server-variables-proto-default",
    ];
    const ownKeyCases = fixture.validate_failures.filter((c) => c.group === "ac4-own-key-closure");
    expect(ownKeyCases.map((c) => c.id)).toEqual(expectedOwnKeyIds);

    const unexpectedAccepts: string[] = [];
    for (const testCase of ownKeyCases) {
      const rawJson = `${JSON.stringify(testCase.document, null, 2)}\n`;
      await withTempJsonFile(
        `rex-ac4-ownkey-${testCase.id}-`,
        testCase.document,
        async (tmpPath) => {
          const valRes = await runLinter(["validate", tmpPath]);
          expect(valRes.exitCode).toBe(1);

          const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
          expect(lintRes.exitCode).toBe(0);
          expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
        },
      );

      try {
        expectJsonReaderRejects(rawJson, testCase.expectedPointer);
      } catch (error) {
        unexpectedAccepts.push(
          `${testCase.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    expect(unexpectedAccepts).toEqual([]);

    // Own __proto__ sibling on a $ref schema object and on a non-schema $ref object must be refused.
    const schemaRefProtoSiblingJson = JSON.stringify({
      openrpc: "1.4.1",
      info: { title: "Ref Sibling", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [],
          result: {
            name: "result",
            schema: JSON.parse('{"$ref":"#/components/schemas/Payload","__proto__":1}'),
          },
        },
      ],
      components: {
        schemas: {
          Payload: { type: "string" },
        },
      },
    });
    const schemaRefErr = expectJsonReaderRejects(
      schemaRefProtoSiblingJson,
      "/methods/0/result/schema/__proto__",
    );
    expect(schemaRefErr.issues.some((i) => i.code === "ref_sibling_key")).toBe(true);

    const paramRefProtoSiblingJson = JSON.stringify({
      openrpc: "1.4.1",
      info: { title: "Param Ref Sibling", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [JSON.parse('{"$ref":"#/components/contentDescriptors/Id","__proto__":1}')],
          result: { name: "result", schema: { type: "string" } },
        },
      ],
      components: {
        contentDescriptors: {
          Id: { name: "id", schema: { type: "string" } },
        },
      },
    });
    const paramRefErr = expectJsonReaderRejects(
      paramRefProtoSiblingJson,
      "/methods/0/params/0/__proto__",
    );
    expect(paramRefErr.issues.some((i) => i.code === "ref_sibling_key")).toBe(true);

    // Positive controls: valid component schema named "__proto__" (referenced via $ref) and valid
    // schema property named "__proto__" pass validate, lint (0 diagnostics), and parseOpenRpcJson
    // while preserving the own "__proto__" key without mutating prototypes.
    const validProtoComponentJson = `{
      "openrpc": "1.4.1",
      "info": {
        "title": "Proto Component",
        "description": "Valid component schema and property named __proto__.",
        "version": "1.0.0"
      },
      "methods": [
        {
          "name": "ping",
          "summary": "Ping service",
          "description": "Return pong.",
          "paramStructure": "by-name",
          "x-rex-mutating": false,
          "params": [],
          "result": {
            "name": "result",
            "description": "Pong payload.",
            "schema": { "$ref": "#/components/schemas/__proto__" }
          },
          "errors": [{ "code": 500, "message": "Internal error" }]
        }
      ],
      "components": {
        "schemas": {
          "__proto__": {
            "type": "object",
            "properties": {
              "__proto__": { "type": "string" }
            }
          }
        }
      }
    }`;
    const validProtoDoc: unknown = JSON.parse(validProtoComponentJson);
    await withTempJsonFile("rex-ac4-valid-proto-", validProtoDoc, async (tmpPath) => {
      const valRes = await runLinter(["validate", tmpPath]);
      expect(valRes.exitCode).toBe(0);
      const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
      expect(lintRes.exitCode).toBe(0);
      expect(parseLintDiagnostics(lintRes.stdout).length).toBe(0);
    });

    const parsedProto = parseOpenRpcJson(validProtoComponentJson);
    const schemasMap = parsedProto.components?.schemas as Record<string, unknown> | undefined;
    expect(schemasMap).toBeDefined();
    expect(Object.hasOwn(schemasMap ?? {}, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(schemasMap)).toBe(Object.prototype);
    const protoSchema =
      schemasMap !== undefined
        ? (Object.getOwnPropertyDescriptor(schemasMap, "__proto__")?.value as
            | Record<string, unknown>
            | undefined)
        : undefined;
    const protoProps = protoSchema?.properties as Record<string, unknown> | undefined;
    expect(Object.hasOwn(protoProps ?? {}, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(protoProps)).toBe(Object.prototype);

    console.log(
      `AC-4 own-key observation: @open-rpc/openrpc-linter@0.0.30 validate=1 lint=0 (0 diagnostics) and parseOpenRpcJson refused ${ownKeyCases.length}/${ownKeyCases.length} own-__proto__ cases + 2 $ref siblings and preserved valid __proto__ component/property maps`,
    );
  }, 60_000);

  test("re-runs checks on the resolved document (duplicates via $ref, wrong ref kind, bad RFC 6901 escape, non-schema cycles)", () => {
    // Duplicate error code introduced only after resolving $refs.
    const dupErrorViaRef = {
      openrpc: "1.4.1",
      info: { title: "Resolved Checks", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", schema: { type: "string" } },
          errors: [
            { $ref: "#/components/errors/BadReqA" },
            { $ref: "#/components/errors/BadReqB" },
          ],
        },
      ],
      components: {
        errors: {
          BadReqA: { code: 400, message: "Bad request A" },
          BadReqB: { code: 400, message: "Bad request B" },
        },
      },
    };
    expectReaderRejects(dupErrorViaRef, "/methods/0/errors/1/code");

    // Duplicate param name introduced only after resolving $refs.
    const dupParamViaRef = {
      openrpc: "1.4.1",
      info: { title: "Resolved Checks", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [
            { $ref: "#/components/contentDescriptors/IdOne" },
            { $ref: "#/components/contentDescriptors/IdTwo" },
          ],
          result: { name: "result", schema: { type: "string" } },
        },
      ],
      components: {
        contentDescriptors: {
          IdOne: { name: "id", schema: { type: "string" } },
          IdTwo: { name: "id", schema: { type: "integer" } },
        },
      },
    };
    expectReaderRejects(dupParamViaRef, "/methods/0/params/1/name");

    // Bad RFC 6901 escape sequence (~2) and wrong component kind in schema $ref.
    const badEscapeRef = {
      openrpc: "1.4.1",
      info: { title: "Bad Escape", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", schema: { $ref: "#/components/schemas/bad~2name" } },
        },
      ],
    };
    expectReaderRejects(badEscapeRef, "/methods/0/result/schema/$ref");

    const wrongKindRef = {
      openrpc: "1.4.1",
      info: { title: "Wrong Kind", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", schema: { $ref: "#/components/errors/NotASchema" } },
        },
      ],
      components: {
        errors: { NotASchema: { code: 400, message: "Bad request" } },
      },
    };
    expectReaderRejects(wrongKindRef, "/methods/0/result/schema/$ref");

    // Direct non-schema component $ref cycles in contentDescriptors and errors are refused with cyclic_component_ref.
    const directDescriptorCycle = {
      openrpc: "1.4.1",
      info: { title: "Descriptor Cycle", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [{ $ref: "#/components/contentDescriptors/LoopA" }],
          result: { name: "result", schema: { type: "string" } },
        },
      ],
      components: {
        contentDescriptors: {
          LoopA: { $ref: "#/components/contentDescriptors/LoopB" },
          LoopB: { $ref: "#/components/contentDescriptors/LoopA" },
        },
      },
    };
    const descCycleErr = expectReaderRejects(
      directDescriptorCycle,
      "/components/contentDescriptors/LoopB/$ref",
    );
    expect(descCycleErr.issues.some((i) => i.code === "cyclic_component_ref")).toBe(true);

    const directErrorCycle = {
      openrpc: "1.4.1",
      info: { title: "Error Cycle", version: "1.0.0" },
      methods: [
        {
          name: "ping",
          summary: "Ping",
          description: "Ping service.",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", schema: { type: "string" } },
          errors: [{ $ref: "#/components/errors/ErrA" }],
        },
      ],
      components: {
        errors: {
          ErrA: { $ref: "#/components/errors/ErrB" },
          ErrB: { $ref: "#/components/errors/ErrA" },
        },
      },
    };
    const errCycleErr = expectReaderRejects(directErrorCycle, "/components/errors/ErrB/$ref");
    expect(errCycleErr.issues.some((i) => i.code === "cyclic_component_ref")).toBe(true);

    // Negative and string x-rex-timeout-ms values are also rejected at their exact JSON pointer.
    for (const badTimeout of [-100, "5000", null]) {
      const badTimeoutDoc = {
        openrpc: "1.4.1",
        info: { title: "Bad Timeout", version: "1.0.0" },
        methods: [
          {
            name: "ping",
            summary: "Ping",
            description: "Ping service.",
            "x-rex-mutating": false,
            "x-rex-timeout-ms": badTimeout,
            params: [],
            result: { name: "result", schema: { type: "string" } },
          },
        ],
      };
      expectReaderRejects(badTimeoutDoc, "/methods/0/x-rex-timeout-ms");
    }
  });

  test("differential check: whenever openrpc-linter validate or lint fails a case, the strict reader refuses it too (except paramStructure-either and the 3 ac4-validate-only nested-repeat cases)", async () => {
    const fixture = await loadNegativeCases();
    const expectedAcceptedIds = new Set([
      "paramStructure-either",
      "re2-nested-repeat-over-1000",
      "re2-nested-repeat-triple-over-1000",
      "re2-nested-repeat-zero-unbounded-over-1000",
    ]);
    const allCases = [
      ...fixture.validate_failures.map((c) => ({
        id: c.id,
        document: c.document,
        readerExpects: c.readerExpects,
        expectedPointer: c.expectedPointer,
      })),
      ...fixture.lint_failures.map((c) => ({
        id: c.id,
        document: c.document,
        readerExpects: c.readerExpects,
        expectedPointer: c.expectedPointer,
      })),
    ];

    const observedAcceptedIds = new Set<string>();
    const unexpectedMismatches: string[] = [];
    for (const item of allCases) {
      await withTempJsonFile(`rex-ac4-diff-${item.id}-`, item.document, async (tmpPath) => {
        const valRes = await runLinter(["validate", tmpPath]);
        const lintRes = await runLinter(["lint", tmpPath, "-r", RULES_PATH, "--format", "json"]);
        const linterFailed = valRes.exitCode !== 0 || lintRes.exitCode !== 0;
        expect(linterFailed).toBe(true);

        if (item.readerExpects === "accept") {
          expect(expectedAcceptedIds.has(item.id)).toBe(true);
          observedAcceptedIds.add(item.id);
          try {
            const parsed = parseOpenRpcDocument(item.document);
            if (item.id === "paramStructure-either") {
              expect(parsed.methods[0]?.paramStructure).toBe("either");
            } else {
              expect(parsed.methods.length).toBeGreaterThan(0);
            }
          } catch (error) {
            unexpectedMismatches.push(
              `${item.id} (expected accept): ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        } else {
          expect(expectedAcceptedIds.has(item.id)).toBe(false);
          try {
            expectReaderRejects(item.document, item.expectedPointer);
          } catch (error) {
            unexpectedMismatches.push(
              `${item.id} (expected reject): ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      });
    }
    expect(observedAcceptedIds).toEqual(expectedAcceptedIds);
    expect(unexpectedMismatches).toEqual([]);

    console.log(
      `AC-4 differential observation: @open-rpc/openrpc-linter@0.0.30 failed all ${allCases.length}/${allCases.length} corpus cases; strict reader accepted ${observedAcceptedIds.size} pinned exceptions and refused ${allCases.length - observedAcceptedIds.size}/${allCases.length - observedAcceptedIds.size} remaining cases`,
    );
  }, 60_000);
});

interface ParsedMarkdownTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

function parseSingleMarkdownTable(sectionText: string): ParsedMarkdownTable {
  const lines = sectionText.split(/\r?\n/);
  const tables: ParsedMarkdownTable[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]?.trim() ?? "";
    if (line.startsWith("|") && line.endsWith("|")) {
      const tableLines: string[] = [];
      while (i < lines.length) {
        const cur = lines[i]?.trim() ?? "";
        if (!cur.startsWith("|") || !cur.endsWith("|")) break;
        tableLines.push(cur);
        i += 1;
      }
      if (tableLines.length >= 2) {
        const splitRow = (row: string) =>
          row
            .slice(1, -1)
            .split("|")
            .map((cell) => cell.trim());
        const headers = splitRow(tableLines[0] ?? "");
        const rows = tableLines.slice(2).map(splitRow);
        tables.push({ headers, rows });
      }
      continue;
    }
    i += 1;
  }

  expect(tables.length).toBe(1);
  return tables[0] as ParsedMarkdownTable;
}

function normalizeCell(value: string): string {
  return value.replace(/`/g, "").replace(/\s+/g, " ").trim();
}

const PINNED_AGENTS_TABLE_ROWS = [
  { code: "-32700", name: "parse_error", executed: "no", luaError: "rpc_error" },
  { code: "-32600", name: "invalid_request", executed: "no", luaError: "rpc_error" },
  { code: "-32601", name: "method_not_found", executed: "no", luaError: "rpc_error" },
  { code: "-32602", name: "invalid_params", executed: "no", luaError: "rpc_error" },
  { code: "-32603", name: "internal_error", executed: "no", luaError: "rpc_error" },
  {
    code: "-32090",
    name: "unavailable",
    executed: "state-changing: no; read-only: unknown",
    luaError: "service_unavailable (retryable=true)",
  },
  {
    code: "-32091",
    name: "invalid_response",
    executed: "yes (read-only)",
    luaError: "invalid_response",
  },
  { code: "-32092", name: "config_refused", executed: "no", luaError: "config_refused" },
  {
    code: "-32097",
    name: "hook_failed",
    executed: "yes",
    luaError: "hook_failed (retryable=false)",
  },
  {
    code: "-32098",
    name: "unknown_outcome",
    executed: "unknown",
    luaError: "unknown_outcome (retryable=false)",
  },
  {
    code: "400-599",
    name: "http_status",
    executed: "yes",
    luaError: "rpc_error (rpc_code, status)",
  },
] as const;

const EXECUTED_COLUMN_DEFINITION =
  "no = nothing was sent; yes = the service received the request and answered; unknown = it may have been received and no trustworthy answer came back.";

describe("AC-5: AGENTS.md Module CLI contract and clever-girl-module/v1 schemas", () => {
  test("AGENTS.md Module CLI contract section pins framing rules and exact error code table", async () => {
    const agentsMd = await Bun.file(AGENTS_MD_PATH).text();
    const sectionMatch = /## Module CLI contract\n([\s\S]*?)(?:\n## |\s*$)/.exec(agentsMd);
    expect(sectionMatch).not.toBeNull();
    const section = sectionMatch?.[1] ?? "";

    // Split framing rules and table preamble cleanly.
    const framingMatch = /### Framing rules\n([\s\S]*?)(?:\n### |\s*$)/.exec(section);
    expect(framingMatch).not.toBeNull();
    const framingSection = framingMatch?.[1] ?? "";

    // Verify framing rules from T6 AC-3 are explicitly present and never contain "unless".
    expect(framingSection).toContain("1 MiB");
    expect(framingSection).toContain("EOF");
    expect(framingSection).toContain("exit `2`");
    expect(framingSection).toContain("exits `0`");
    expect(framingSection).toContain("`id: null`");
    expect(framingSection).toContain("`-32600`");
    expect(framingSection).toContain("`-32700`");
    expect(framingSection).toContain('"bad_selector"');
    expect(framingSection).toContain("`rpc.discover`");
    expect(framingSection).toContain("`-32601`");
    expect(framingSection).toContain("`-32602`");
    expect(framingSection.toLowerCase()).not.toContain("unless");

    // One line above the table defines the executed column.
    const tableStartIdx = section.indexOf("| code |");
    expect(tableStartIdx).toBeGreaterThan(0);
    const beforeTableLines = section
      .slice(0, tableStartIdx)
      .split(/\r?\n/)
      .map((line) => normalizeCell(line))
      .filter((line) => line.length > 0);
    const definitionLine = beforeTableLines[beforeTableLines.length - 1] ?? "";
    expect(definitionLine).toContain(EXECUTED_COLUMN_DEFINITION);

    const table = parseSingleMarkdownTable(section);
    expect(table.headers).toEqual(["code", "name", "when", "executed", "Lua error"]);
    expect(table.rows.length).toBe(PINNED_AGENTS_TABLE_ROWS.length);
    expect(PINNED_ERROR_CODE_TABLE.length).toBe(PINNED_AGENTS_TABLE_ROWS.length);

    const rawCodes: string[] = [];
    const standardCodes: number[] = [];
    const cliOwnedCodes: number[] = [];
    const httpRanges: string[] = [];

    for (let idx = 0; idx < table.rows.length; idx += 1) {
      const row = table.rows[idx] as readonly string[];
      const expected = PINNED_AGENTS_TABLE_ROWS[idx];
      const modelEntry = PINNED_ERROR_CODE_TABLE[idx];
      expect(expected).toBeDefined();
      expect(modelEntry).toBeDefined();
      if (expected === undefined || modelEntry === undefined) continue;

      const codeText = normalizeCell(row[0] ?? "");
      const nameText = normalizeCell(row[1] ?? "");
      const whenText = normalizeCell(row[2] ?? "");
      const executedText = normalizeCell(row[3] ?? "");
      const luaErrorText = normalizeCell(row[4] ?? "");

      rawCodes.push(codeText);
      expect(codeText).toBe(expected.code);
      expect(nameText).toBe(expected.name);
      expect(whenText.length).toBeGreaterThan(0);
      expect(executedText).toBe(expected.executed);
      expect(luaErrorText).toBe(expected.luaError);

      // Verify model.ts constants stay aligned with the pinned contract.
      expect(String(modelEntry.code)).toBe(expected.code);
      expect(modelEntry.name).toBe(expected.name);
      expect(modelEntry.executed).toBe(expected.executed);

      if (codeText === "-32700") {
        expect(whenText).toContain("Reply id is null.");
        expect(modelEntry.when).toContain("Reply id is null.");
      }
      if (codeText === "-32600") {
        expect(whenText).toContain("Reply id is null.");
        expect(whenText.endsWith("Reply id is null.")).toBe(true);
        expect(row.join(" ").toLowerCase()).not.toContain("unless");
        expect(modelEntry.when).toContain("Reply id is null.");
        expect(modelEntry.when.toLowerCase()).not.toContain("unless");
      }

      if (/^-?\d+$/.test(codeText)) {
        const numeric = Number(codeText);
        if (numeric >= JSONRPC_SERVER_ERROR_MIN && numeric <= JSONRPC_SERVER_ERROR_MAX) {
          cliOwnedCodes.push(numeric);
        } else {
          standardCodes.push(numeric);
        }
      } else {
        httpRanges.push(codeText);
      }
    }

    // Codes are unique.
    expect(new Set(rawCodes).size).toBe(rawCodes.length);

    // Exactly 5 standard JSON-RPC 2.0 codes.
    expect(standardCodes).toEqual([...STANDARD_JSONRPC_ERROR_CODES]);
    expect(standardCodes.length).toBe(5);

    // CLI-owned codes are exactly -32090, -32091, -32092, -32097, -32098,
    // all inside -32099..-32000 and disjoint from 400..599.
    expect([...cliOwnedCodes].sort((a, b) => a - b)).toEqual(
      [...CLI_OWNED_ERROR_CODE_LIST].sort((a, b) => a - b),
    );
    expect(cliOwnedCodes).toEqual([-32090, -32091, -32092, -32097, -32098]);
    for (const code of cliOwnedCodes) {
      expect(code).toBeGreaterThanOrEqual(JSONRPC_SERVER_ERROR_MIN);
      expect(code).toBeLessThanOrEqual(JSONRPC_SERVER_ERROR_MAX);
      expect(code < HTTP_ERROR_STATUS_MIN || code > HTTP_ERROR_STATUS_MAX).toBe(true);
    }

    expect(httpRanges).toEqual(["400-599"]);
    console.log(
      `AC-5 observation: parsed ${AGENTS_MD_PATH} Module CLI contract table rows=${table.rows.length} standard=${standardCodes.length} cli_owned=${cliOwnedCodes.join(",")} http_range=${httpRanges.join(",")}`,
    );
  });

  test("module-protocol.ts enforces closed clever-girl-module/v1 request and response schemas for unbundled and bundled outputs", () => {
    const req = parseModuleRequest({
      protocol: MODULE_PROTOCOL_VERSION,
      mode: "generate",
      input_id: "identity",
      config_dir: "/tmp/project",
      module_config: { packaging: "unbundled" },
    });
    expect(req.protocol).toBe("clever-girl-module/v1");
    expect(req.release).toBe(false);

    // Unbundled 1-service response.
    const unbundled = parseModuleResponse({
      protocol: MODULE_PROTOCOL_VERSION,
      services: [
        {
          service_id: "identity",
          openrpc_path: "generated/identity.openrpc.json",
          command: "generated/cli/index.ts",
          argv_prefix: [],
          env_ref_groups: [["IDENTITY_BADGE_FILE", "IDENTITY_BADGE"]],
          watch_paths: ["src/contracts.ts"],
        },
      ],
    });
    expect(unbundled.services.length).toBe(1);
    expect(unbundled.drifted_files).toEqual([]);

    // Bundled N-service response sharing one router command with per-service selectors.
    const bundled = parseModuleResponse({
      protocol: MODULE_PROTOCOL_VERSION,
      services: [
        {
          service_id: "identity",
          openrpc_path: "generated/identity.openrpc.json",
          command: "generated/cli/router.ts",
          argv_prefix: ["identity"],
          env_ref_groups: [["IDENTITY_DEVICE_SECRET_FILE"]],
          watch_paths: ["src/identity.openapi.json"],
        },
        {
          service_id: "agent_content",
          openrpc_path: "generated/agent-content.openrpc.json",
          command: "generated/cli/router.ts",
          argv_prefix: ["agent_content"],
          env_ref_groups: [["AGENT_CONTENT_TOKEN"]],
          watch_paths: ["src/trpc-router.ts"],
        },
      ],
      drifted_files: ["generated/identity.openrpc.json"],
    });
    expect(bundled.services.length).toBe(2);
    expect(bundled.drifted_files).toEqual(["generated/identity.openrpc.json"]);

    // Closed-object refusals and safety guards.
    expect(() =>
      parseModuleRequest({
        protocol: MODULE_PROTOCOL_VERSION,
        mode: "generate",
        input_id: "identity",
        config_dir: "/tmp/project",
        module_config: {},
        unexpected: true,
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: "wrong/v2",
        services: [],
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: MODULE_PROTOCOL_VERSION,
        services: [
          {
            service_id: "identity",
            openrpc_path: "generated/identity.openrpc.json",
            command: "-evil",
            argv_prefix: [],
            env_ref_groups: [],
            watch_paths: [],
          },
        ],
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: MODULE_PROTOCOL_VERSION,
        services: [
          {
            service_id: "identity",
            openrpc_path: "generated/identity.openrpc.json",
            command: "cli/index.ts",
            argv_prefix: ["../escape"],
            env_ref_groups: [],
            watch_paths: [],
          },
        ],
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: MODULE_PROTOCOL_VERSION,
        services: [
          {
            service_id: "identity",
            openrpc_path: "generated/identity.openrpc.json",
            command: "cli/index.ts",
            argv_prefix: [],
            env_ref_groups: [["bad_lowercase_env"]],
            watch_paths: [],
          },
        ],
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: MODULE_PROTOCOL_VERSION,
        services: [
          {
            service_id: "svc_a",
            openrpc_path: "a.openrpc.json",
            command: "cli/router.ts",
            argv_prefix: [],
            env_ref_groups: [],
            watch_paths: [],
          },
          {
            service_id: "svc_b",
            openrpc_path: "b.openrpc.json",
            command: "cli/router.ts",
            argv_prefix: ["svc_b"],
            env_ref_groups: [],
            watch_paths: [],
          },
        ],
      }),
    ).toThrow(ModuleProtocolError);

    expect(() =>
      parseModuleResponse({
        protocol: MODULE_PROTOCOL_VERSION,
        services: [
          {
            service_id: "svc_a",
            openrpc_path: "a.openrpc.json",
            command: "cli/a.ts",
            argv_prefix: [],
            env_ref_groups: [],
            watch_paths: [],
            extraField: 123,
          },
        ],
      }),
    ).toThrow(ModuleProtocolError);
  });
});
