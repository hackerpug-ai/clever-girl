import { mkdir } from "node:fs/promises";
import path from "node:path";
import Ajv, { type ErrorObject as AjvErrorObject, str, type ValidateFunction } from "ajv";
import { z } from "zod";
import {
  CLI_OWNED_ERROR_CODE_LIST,
  HTTP_ERROR_STATUS_MAX,
  HTTP_ERROR_STATUS_MIN,
  MAX_JSONRPC_REQUEST_BYTES,
  STANDARD_JSONRPC_ERROR_CODES,
} from "./model.ts";
import {
  parseOpenRpcJson,
  type ResolvedMethodObject,
  type ResolvedOpenRpcDocument,
} from "./openrpc.ts";

const PINNED_FIXED_CODES = new Set<number>([
  ...STANDARD_JSONRPC_ERROR_CODES,
  ...CLI_OWNED_ERROR_CODE_LIST,
]);

const ConformanceCallSpecSchema = z.strictObject({
  name: z.string().min(1).optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
  id: z.union([z.string(), z.number().int()]).optional(),
  expect: z.enum(["ok", "error", "any"]).optional(),
  expectCode: z.number().int().optional(),
  env: z.record(z.string(), z.string()).optional(),
});

const ConformanceCallsFileSchema = z.union([
  z.array(ConformanceCallSpecSchema),
  z.strictObject({
    calls: z.array(ConformanceCallSpecSchema),
  }),
]);

export type ConformanceCallSpec = z.infer<typeof ConformanceCallSpecSchema>;

export type ConformanceProbeResult = {
  readonly id: string;
  readonly ok: boolean;
  readonly detail?: string;
  readonly exitCode: number;
};

export type ConformanceCallResult = {
  readonly name: string;
  readonly method: string;
  readonly ok: boolean;
  readonly outcome: "result" | "error" | "protocol_failure" | "schema_error";
  readonly code?: number;
  readonly undeclared?: boolean;
  readonly detail?: string;
  readonly exitCode: number;
};

export type ConformanceMethodSummary = {
  readonly method: string;
  readonly calls: number;
  readonly ok: number;
  readonly errors: number;
  readonly codes: readonly number[];
  readonly undeclaredCodes: readonly number[];
};

export type ConformanceUndeclaredCode = {
  readonly method: string;
  readonly code: number;
};

export type ConformanceReport = {
  readonly ok: boolean;
  readonly document: string;
  readonly cli: readonly string[];
  readonly probes: readonly ConformanceProbeResult[];
  readonly calls: readonly ConformanceCallResult[];
  readonly methods: readonly ConformanceMethodSummary[];
  readonly undeclared: readonly ConformanceUndeclaredCode[];
  readonly failures: readonly string[];
};

export type ConformanceOptions = {
  readonly documentPath: string;
  readonly cliArgv: readonly string[];
  readonly callsPath?: string;
  readonly reportPath?: string;
  readonly timeoutMs?: number;
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
};

export type ConformanceCliArgs = {
  readonly documentPath: string;
  readonly cliArgv: readonly string[];
  readonly callsPath?: string;
  readonly reportPath?: string;
  readonly timeoutMs?: number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === "number" && typeof b === "number" && a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function defineOwnProp(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Copies a decoded JSON value into a null-prototype plain-object tree so Ajv evaluates
 * property membership (required, properties, dependencies) strictly against own JSON members
 * without changing Ajv's prescribed `{ strict: false, validateFormats: false, allErrors: true }` options.
 */
function toNullProtoJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => toNullProtoJson(item));
  }
  if (isPlainObject(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value)) {
      defineOwnProp(out, key, toNullProtoJson(value[key]));
    }
    return out;
  }
  return value;
}

const SINGLE_CHILD_SCHEMA_KEYS = new Set([
  "additionalItems",
  "contains",
  "additionalProperties",
  "propertyNames",
  "if",
  "then",
  "else",
  "not",
]);

const SCHEMA_LIST_KEYS = new Set(["allOf", "anyOf", "oneOf"]);

function mergePatternEntry(
  patternMap: Record<string, unknown>,
  patternKey: string,
  schema: unknown,
): void {
  if (Object.hasOwn(patternMap, patternKey)) {
    defineOwnProp(patternMap, patternKey, { allOf: [patternMap[patternKey], schema] });
  } else {
    defineOwnProp(patternMap, patternKey, schema);
  }
}

/**
 * Ajv 8.20.0's `allSchemaProperties` and `splitDependencies` silently drop the literal key
 * `"__proto__"` from `properties`, `patternProperties`, and `dependencies`. This schema-node
 * pass preserves those Draft-07 assertions as equivalent Ajv-safe constructs (`^__proto__$` in
 * `patternProperties`, `(?:__proto__)` in `patternProperties`, and an `allOf` conditional for
 * `dependencies["__proto__"]`) without altering `$ref`, `$schema`, or data keywords.
 */
function preserveProtoKeywordsInSchema(schema: unknown): unknown {
  if (!isPlainObject(schema)) {
    return schema;
  }
  const out: Record<string, unknown> = {};
  let hoistedProtoProp: { present: boolean; schema: unknown } = {
    present: false,
    schema: undefined,
  };
  let patternMap: Record<string, unknown> | undefined;
  let extraAllOf: unknown[] | undefined;

  for (const key of Object.keys(schema)) {
    const val = schema[key];
    if (SINGLE_CHILD_SCHEMA_KEYS.has(key)) {
      defineOwnProp(out, key, preserveProtoKeywordsInSchema(val));
      continue;
    }
    if (SCHEMA_LIST_KEYS.has(key) && Array.isArray(val)) {
      defineOwnProp(
        out,
        key,
        val.map((entry) => preserveProtoKeywordsInSchema(entry)),
      );
      continue;
    }
    if (key === "items") {
      defineOwnProp(
        out,
        key,
        Array.isArray(val)
          ? val.map((entry) => preserveProtoKeywordsInSchema(entry))
          : preserveProtoKeywordsInSchema(val),
      );
      continue;
    }
    if (key === "properties" && isPlainObject(val)) {
      const propsOut: Record<string, unknown> = {};
      for (const propKey of Object.keys(val)) {
        const normalizedProp = preserveProtoKeywordsInSchema(val[propKey]);
        if (propKey === "__proto__") {
          hoistedProtoProp = { present: true, schema: normalizedProp };
        } else {
          defineOwnProp(propsOut, propKey, normalizedProp);
        }
      }
      defineOwnProp(out, key, propsOut);
      continue;
    }
    if (key === "patternProperties" && isPlainObject(val)) {
      patternMap = {};
      for (const patKey of Object.keys(val)) {
        const normalizedPat = preserveProtoKeywordsInSchema(val[patKey]);
        if (patKey === "__proto__") {
          mergePatternEntry(patternMap, "(?:__proto__)", normalizedPat);
        } else {
          mergePatternEntry(patternMap, patKey, normalizedPat);
        }
      }
      continue;
    }
    if (key === "dependencies" && isPlainObject(val)) {
      const depsOut: Record<string, unknown> = {};
      for (const depKey of Object.keys(val)) {
        const depVal = val[depKey];
        if (depKey === "__proto__") {
          if (Array.isArray(depVal)) {
            if (depVal.length > 0) {
              const cond: Record<string, unknown> = {
                if: { type: "object", required: ["__proto__"] },
              };
              defineOwnProp(cond, "then", { required: [...depVal] });
              extraAllOf = [...(extraAllOf ?? []), cond];
            }
          } else {
            const cond: Record<string, unknown> = {
              if: { type: "object", required: ["__proto__"] },
            };
            defineOwnProp(cond, "then", preserveProtoKeywordsInSchema(depVal));
            extraAllOf = [...(extraAllOf ?? []), cond];
          }
        } else {
          defineOwnProp(
            depsOut,
            depKey,
            Array.isArray(depVal) ? [...depVal] : preserveProtoKeywordsInSchema(depVal),
          );
        }
      }
      defineOwnProp(out, key, depsOut);
      continue;
    }
    defineOwnProp(out, key, val);
  }

  if (hoistedProtoProp.present) {
    patternMap = patternMap ?? {};
    mergePatternEntry(patternMap, "^__proto__$", hoistedProtoProp.schema);
  }
  if (patternMap !== undefined) {
    defineOwnProp(out, "patternProperties", patternMap);
  }
  if (extraAllOf !== undefined) {
    const existing = Array.isArray(out.allOf) ? out.allOf : [];
    defineOwnProp(out, "allOf", [...existing, ...extraAllOf]);
  }
  return out;
}

function normalizeComponentSchemas(
  schemas: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (schemas === undefined) return out;
  for (const name of Object.keys(schemas)) {
    defineOwnProp(out, name, preserveProtoKeywordsInSchema(schemas[name]));
  }
  return out;
}

/**
 * Recursively walks a JSON value looking for any own `"$ref"` member whose string value
 * holds `'%'` (including data under `const`, `enum`, `default`, and `examples`, failing closed).
 * The OpenRPC reader (openrpc.ts) resolves `$ref` literally without percent-decoding, whereas Ajv
 * percent-decodes URI fragments per RFC 6901 §6, so any `'%'` ref must be refused before Ajv ever
 * sees it.
 */
function findPercentRef(value: unknown, visited = new Set<object>()): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  if (visited.has(value)) {
    return undefined;
  }
  visited.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findPercentRef(item, visited);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (Object.hasOwn(record, "$ref")) {
    const refVal = record.$ref;
    if (typeof refVal === "string" && refVal.includes("%")) {
      return refVal;
    }
  }
  for (const key of Object.keys(record)) {
    const found = findPercentRef(record[key], visited);
    if (found !== undefined) return found;
  }
  return undefined;
}

function toDecimal(n: number): { digits: bigint; exp: number } {
  const [mantissa = "0", expPart = "0"] = Math.abs(n).toString().split("e");
  const [whole = "", frac = ""] = mantissa.split(".");
  return {
    digits: BigInt(whole + frac),
    exp: Number(expPart) - frac.length,
  };
}

function isDecimalMultipleOf(data: number, divisor: number): boolean {
  if (!Number.isFinite(data) || !Number.isFinite(divisor) || divisor <= 0) {
    return false;
  }
  if (data === 0) {
    return true;
  }
  const a = toDecimal(data);
  const b = toDecimal(divisor);
  const minExp = Math.min(a.exp, b.exp);
  const scaledData = a.digits * 10n ** BigInt(a.exp - minExp);
  const scaledDivisor = b.digits * 10n ** BigInt(b.exp - minExp);
  return scaledData % scaledDivisor === 0n;
}

function createDraft07Ajv(): Ajv {
  const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
  // Replace Ajv's fast-deep-equal-backed keywords with own-property/null-prototype-safe
  // Draft-07 deep equality (fast-deep-equal checks `.constructor` and calls `.valueOf()`).
  ajv.removeKeyword("const");
  ajv.addKeyword({
    keyword: "const",
    validate(schema: unknown, data: unknown) {
      return deepEqual(data, schema);
    },
    error: { message: "must be equal to constant" },
  });
  ajv.removeKeyword("enum");
  ajv.addKeyword({
    keyword: "enum",
    schemaType: "array",
    validate(schema: unknown, data: unknown) {
      return Array.isArray(schema) && schema.some((item) => deepEqual(data, item));
    },
    error: { message: "must be equal to one of the allowed values" },
  });
  ajv.removeKeyword("uniqueItems");
  ajv.addKeyword({
    keyword: "uniqueItems",
    type: "array",
    schemaType: "boolean",
    validate(schema: unknown, data: unknown) {
      if (schema !== true || !Array.isArray(data)) return true;
      for (let i = 0; i < data.length; i += 1) {
        for (let j = i + 1; j < data.length; j += 1) {
          if (deepEqual(data[i], data[j])) return false;
        }
      }
      return true;
    },
    error: { message: "must NOT have duplicate items" },
  });
  ajv.removeKeyword("multipleOf");
  ajv.addKeyword({
    keyword: "multipleOf",
    type: "number",
    schemaType: "number",
    validate(schema: unknown, data: unknown) {
      return (
        typeof schema !== "number" || typeof data !== "number" || isDecimalMultipleOf(data, schema)
      );
    },
    error: { message: ({ schemaCode }) => str`must be multiple of ${schemaCode}` },
  });
  return ajv;
}

type CompiledResultValidator =
  | { readonly ok: true; readonly validate: ValidateFunction }
  | { readonly ok: false; readonly detail: string };

function formatAjvErrors(errors: readonly AjvErrorObject[] | null | undefined): string {
  if (!errors || errors.length === 0) {
    return "result failed schema validation";
  }
  return `result failed schema validation: ${errors
    .map((err) => {
      const loc = err.instancePath.length > 0 ? err.instancePath : "<root>";
      const msg = err.message ?? "validation failed";
      return `${loc}: ${msg} (${err.keyword})`;
    })
    .join("; ")}`;
}

function isPinnedCode(code: number): boolean {
  if (PINNED_FIXED_CODES.has(code)) return true;
  return code >= HTTP_ERROR_STATUS_MIN && code <= HTTP_ERROR_STATUS_MAX;
}

type SpawnResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly spawnError?: string;
};

async function invokeCli(
  cliArgv: readonly string[],
  stdinPayload: string,
  options: {
    readonly cwd: string;
    readonly env: Record<string, string>;
    readonly timeoutMs: number;
  },
): Promise<SpawnResult> {
  try {
    const controller = new AbortController();
    const proc = Bun.spawn([...cliArgv], {
      cwd: options.cwd,
      env: options.env,
      stdin: new TextEncoder().encode(stdinPayload),
      stdout: "pipe",
      stderr: "pipe",
      signal: controller.signal,
      timeout: options.timeoutMs,
      killSignal: "SIGKILL",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { exitCode, stdout, stderr };
  } catch (err) {
    return {
      exitCode: -1,
      stdout: "",
      stderr: "",
      spawnError: err instanceof Error ? err.message : String(err),
    };
  }
}

type ParsedReplyCheck =
  | {
      readonly ok: true;
      readonly hasResult: boolean;
      readonly result: unknown;
      readonly error?: { readonly code: number; readonly message: string; readonly data?: unknown };
      readonly id: string | number | null;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function validateSingleJsonRpcReply(
  res: SpawnResult,
  expectedId: string | number | null,
  declaredMethodErrorCodes?: ReadonlySet<number>,
): ParsedReplyCheck {
  if (res.spawnError !== undefined) {
    return { ok: false, reason: `failed to start CLI process: ${res.spawnError}` };
  }
  if (res.exitCode !== 0) {
    return { ok: false, reason: `expected exit 0, got exit ${res.exitCode}` };
  }
  if (!res.stdout.endsWith("\n")) {
    return { ok: false, reason: "stdout must end with a single newline" };
  }
  const line = res.stdout.slice(0, -1);
  if (line.length === 0) {
    return { ok: false, reason: "stdout was empty before trailing newline" };
  }
  if (line.includes("\n")) {
    return { ok: false, reason: "stdout contained more than one line" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { ok: false, reason: "stdout line was not valid JSON" };
  }
  if (Array.isArray(parsed)) {
    return { ok: false, reason: "reply must be a single JSON object, not an array" };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, reason: "reply must be a JSON object" };
  }
  if (!Object.hasOwn(parsed, "jsonrpc") || parsed.jsonrpc !== "2.0") {
    return {
      ok: false,
      reason: `reply jsonrpc must be "2.0", got ${JSON.stringify(parsed.jsonrpc)}`,
    };
  }
  if (!Object.hasOwn(parsed, "id")) {
    return { ok: false, reason: "reply omitted id" };
  }
  const gotId = parsed.id;
  if (typeof gotId !== typeof expectedId || gotId !== expectedId) {
    return {
      ok: false,
      reason: `reply id mismatch: expected ${JSON.stringify(expectedId)} (${typeof expectedId}), got ${JSON.stringify(gotId)} (${typeof gotId})`,
    };
  }
  const hasResult = Object.hasOwn(parsed, "result");
  const hasError = Object.hasOwn(parsed, "error");
  if (hasResult === hasError) {
    return {
      ok: false,
      reason: hasResult
        ? "reply contained both result and error"
        : "reply contained neither result nor error",
    };
  }
  if (hasError) {
    const errObj = parsed.error;
    if (!isPlainObject(errObj)) {
      return { ok: false, reason: "reply error must be an object" };
    }
    const code = errObj.code;
    if (typeof code !== "number" || !Number.isInteger(code)) {
      return { ok: false, reason: `error.code must be an integer, got ${JSON.stringify(code)}` };
    }
    if (typeof errObj.message !== "string") {
      return { ok: false, reason: "error.message must be a string" };
    }
    const allowedCode = isPinnedCode(code) || declaredMethodErrorCodes?.has(code);
    if (!allowedCode) {
      return {
        ok: false,
        reason: `error.code ${code} is neither in the pinned table nor declared in method errors[]`,
      };
    }
    return {
      ok: true,
      hasResult: false,
      result: undefined,
      error: { code, message: errObj.message, data: errObj.data },
      id: gotId as string | number | null,
    };
  }
  return {
    ok: true,
    hasResult: true,
    result: parsed.result,
    id: gotId as string | number | null,
  };
}

function pickAbsentMethodName(doc: ResolvedOpenRpcDocument): string {
  const existing = new Set(doc.methods.map((m) => m.name));
  let candidate = "__conformance_absent_method__";
  let suffix = 1;
  while (existing.has(candidate)) {
    candidate = `__conformance_absent_method_${suffix}__`;
    suffix += 1;
  }
  return candidate;
}

function buildOversizeFrame(): string {
  const prefix = '{"jsonrpc":"2.0","id":1,"method":"rpc.discover","params":{"pad":"';
  const suffix = '"}}\n';
  const needed = MAX_JSONRPC_REQUEST_BYTES + 64 - prefix.length - suffix.length;
  return `${prefix}${"a".repeat(Math.max(1, needed))}${suffix}`;
}

function buildCleanEnv(sourceEnv?: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sourceEnv ?? process.env)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Runs all JSON-RPC 2.0 framing probes and optional `--calls` product checks against a CLI.
 * Writes `--report` BEFORE returning (and the CLI entrypoint writes it before exiting 1).
 */
export async function runConformance(options: ConformanceOptions): Promise<ConformanceReport> {
  const cwd = options.cwd ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const baseEnv = buildCleanEnv(options.env);

  const docText = await Bun.file(options.documentPath).text();
  const rawDocument: unknown = JSON.parse(docText);
  const resolvedDocument = parseOpenRpcJson(docText);
  const absentMethod = pickAbsentMethodName(resolvedDocument);

  const probes: ConformanceProbeResult[] = [];
  const failures: string[] = [];

  const recordProbe = (id: string, ok: boolean, exitCode: number, detail?: string): void => {
    probes.push({ id, ok, exitCode, ...(detail !== undefined ? { detail } : {}) });
    if (!ok) {
      failures.push(`probe ${id}: ${detail ?? "failed"}`);
    }
  };

  type ExpectResultProbe = {
    readonly id: string;
    readonly stdin: string;
    readonly expectedId: string | number;
    readonly expectDiscoverEqual: true;
  };
  type ExpectErrorProbe = {
    readonly id: string;
    readonly stdin: string;
    readonly expectedId: string | number | null;
    readonly expectedCode: number;
  };

  const resultProbes: readonly ExpectResultProbe[] = [
    {
      id: "discover-params-omitted",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
      expectedId: 1,
      expectDiscoverEqual: true,
    },
    {
      id: "discover-params-empty-array",
      stdin: '{"jsonrpc":"2.0","id":2,"method":"rpc.discover","params":[]}\n',
      expectedId: 2,
      expectDiscoverEqual: true,
    },
    {
      id: "discover-params-empty-object",
      stdin: '{"jsonrpc":"2.0","id":3,"method":"rpc.discover","params":{}}\n',
      expectedId: 3,
      expectDiscoverEqual: true,
    },
    {
      id: "id-string-echo",
      stdin: '{"jsonrpc":"2.0","id":"42","method":"rpc.discover"}\n',
      expectedId: "42",
      expectDiscoverEqual: true,
    },
    {
      id: "id-number-echo",
      stdin: '{"jsonrpc":"2.0","id":42,"method":"rpc.discover"}\n',
      expectedId: 42,
      expectDiscoverEqual: true,
    },
  ];

  for (const probe of resultProbes) {
    const res = await invokeCli(options.cliArgv, probe.stdin, { cwd, env: baseEnv, timeoutMs });
    const check = validateSingleJsonRpcReply(res, probe.expectedId);
    if (!check.ok) {
      recordProbe(probe.id, false, res.exitCode, check.reason);
      continue;
    }
    if (!check.hasResult) {
      recordProbe(
        probe.id,
        false,
        res.exitCode,
        `expected result, got error code ${check.error?.code}`,
      );
      continue;
    }
    if (probe.expectDiscoverEqual && !deepEqual(check.result, rawDocument)) {
      recordProbe(
        probe.id,
        false,
        res.exitCode,
        "rpc.discover result did not deep-equal --document",
      );
      continue;
    }
    recordProbe(probe.id, true, res.exitCode);
  }

  // Notification probe: MUST produce empty stdout and exit 2.
  {
    const res = await invokeCli(options.cliArgv, '{"jsonrpc":"2.0","method":"rpc.discover"}\n', {
      cwd,
      env: baseEnv,
      timeoutMs,
    });
    if (res.spawnError !== undefined) {
      recordProbe(
        "notification-no-reply",
        false,
        res.exitCode,
        `failed to start CLI process: ${res.spawnError}`,
      );
    } else if (res.exitCode !== 2 || res.stdout.length !== 0) {
      recordProbe(
        "notification-no-reply",
        false,
        res.exitCode,
        `expected exit 2 and empty stdout, got exit ${res.exitCode} and ${res.stdout.length} stdout bytes`,
      );
    } else {
      recordProbe("notification-no-reply", true, res.exitCode);
    }
  }

  const errorProbes: readonly ExpectErrorProbe[] = [
    {
      id: "id-explicit-null",
      stdin: '{"jsonrpc":"2.0","id":null,"method":"rpc.discover"}\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "id-float",
      stdin: '{"jsonrpc":"2.0","id":1.5,"method":"rpc.discover"}\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "batch-single",
      stdin: '[{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}]\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "batch-empty",
      stdin: "[]\n",
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "two-frames",
      stdin:
        '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n{"jsonrpc":"2.0","id":2,"method":"rpc.discover"}\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "malformed-json",
      stdin: "{\n",
      expectedId: null,
      expectedCode: -32700,
    },
    {
      id: "empty-stdin",
      stdin: "",
      expectedId: null,
      expectedCode: -32700,
    },
    {
      id: "invalid-jsonrpc-version",
      stdin: '{"jsonrpc":"1.0","id":1,"method":"rpc.discover"}\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "invalid-params-string",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover","params":"x"}\n',
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "oversize-frame",
      stdin: buildOversizeFrame(),
      expectedId: null,
      expectedCode: -32600,
    },
    {
      id: "absent-method",
      stdin: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: absentMethod })}\n`,
      expectedId: 1,
      expectedCode: -32601,
    },
    {
      id: "reserved-rpc-nope",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.nope"}\n',
      expectedId: 1,
      expectedCode: -32601,
    },
    {
      id: "reserved-rpc-foo",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.foo"}\n',
      expectedId: 1,
      expectedCode: -32601,
    },
    {
      id: "discover-params-object-nonempty",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover","params":{"x":1}}\n',
      expectedId: 1,
      expectedCode: -32602,
    },
    {
      id: "discover-params-array-nonempty",
      stdin: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover","params":[1]}\n',
      expectedId: 1,
      expectedCode: -32602,
    },
  ];

  for (const probe of errorProbes) {
    const res = await invokeCli(options.cliArgv, probe.stdin, { cwd, env: baseEnv, timeoutMs });
    const check = validateSingleJsonRpcReply(res, probe.expectedId);
    if (!check.ok) {
      recordProbe(probe.id, false, res.exitCode, check.reason);
      continue;
    }
    if (check.hasResult) {
      recordProbe(
        probe.id,
        false,
        res.exitCode,
        `expected error code ${probe.expectedCode}, got result`,
      );
      continue;
    }
    if (check.error?.code !== probe.expectedCode) {
      recordProbe(
        probe.id,
        false,
        res.exitCode,
        `expected error code ${probe.expectedCode}, got ${check.error?.code}`,
      );
      continue;
    }
    recordProbe(probe.id, true, res.exitCode);
  }

  // Optional --calls execution and Ajv Draft-07 result-schema validation.
  const callResults: ConformanceCallResult[] = [];
  const undeclared: ConformanceUndeclaredCode[] = [];
  const methodStats = new Map<
    string,
    { calls: number; ok: number; errors: number; codes: number[]; undeclaredCodes: number[] }
  >();
  const methodsByName = new Map<string, ResolvedMethodObject>(
    resolvedDocument.methods.map((m) => [m.name, m]),
  );
  const ajv = createDraft07Ajv();
  const componentPercentRef = findPercentRef(resolvedDocument.components?.schemas);
  const normalizedComponentSchemas = normalizeComponentSchemas(
    resolvedDocument.components?.schemas,
  );
  const compiledResultValidators = new Map<string, CompiledResultValidator>();

  for (const method of resolvedDocument.methods) {
    methodStats.set(method.name, {
      calls: 0,
      ok: 0,
      errors: 0,
      codes: [],
      undeclaredCodes: [],
    });
  }

  if (options.callsPath !== undefined) {
    const rawCalls: unknown = await Bun.file(options.callsPath).json();
    const parsedCallsFile = ConformanceCallsFileSchema.parse(rawCalls);
    const callList = Array.isArray(parsedCallsFile) ? parsedCallsFile : parsedCallsFile.calls;

    for (let i = 0; i < callList.length; i += 1) {
      const spec = callList[i];
      if (spec === undefined) continue;
      const callName = spec.name ?? `${spec.method}#${i + 1}`;
      const methodDef = methodsByName.get(spec.method);
      if (methodDef === undefined) {
        const detail = `method "${spec.method}" is not declared in --document`;
        callResults.push({
          name: callName,
          method: spec.method,
          ok: false,
          outcome: "protocol_failure",
          detail,
          exitCode: -1,
        });
        failures.push(`call ${callName}: ${detail}`);
        continue;
      }

      const stats = methodStats.get(spec.method);
      if (stats !== undefined) stats.calls += 1;

      const reqId = spec.id ?? i + 1;
      const reqPayload = `${JSON.stringify({
        jsonrpc: "2.0",
        id: reqId,
        method: spec.method,
        params: spec.params ?? {},
      })}\n`;

      const callEnv = spec.env !== undefined ? { ...baseEnv, ...spec.env } : baseEnv;
      const res = await invokeCli(options.cliArgv, reqPayload, { cwd, env: callEnv, timeoutMs });
      const declaredCodes = new Set((methodDef.errors ?? []).map((e) => e.code));
      const check = validateSingleJsonRpcReply(res, reqId, declaredCodes);

      if (!check.ok) {
        callResults.push({
          name: callName,
          method: spec.method,
          ok: false,
          outcome: "protocol_failure",
          detail: check.reason,
          exitCode: res.exitCode,
        });
        failures.push(`call ${callName}: ${check.reason}`);
        continue;
      }

      if (check.hasResult) {
        let validatorEntry = compiledResultValidators.get(spec.method);
        if (validatorEntry === undefined) {
          const percentRef = findPercentRef(methodDef.result.schema) ?? componentPercentRef;
          if (percentRef !== undefined) {
            validatorEntry = {
              ok: false,
              detail: `result schema for method "${spec.method}" cannot be compiled because $ref "${percentRef}" contains '%' (refs are resolved literally)`,
            };
          } else {
            try {
              const validate = ajv.compile({
                allOf: [preserveProtoKeywordsInSchema(methodDef.result.schema)],
                components: {
                  schemas: normalizedComponentSchemas,
                },
              });
              validatorEntry = { ok: true, validate };
            } catch (err) {
              const reason = err instanceof Error ? err.message : String(err);
              validatorEntry = {
                ok: false,
                detail: `result schema compilation failed for method "${spec.method}": ${reason}`,
              };
            }
          }
          compiledResultValidators.set(spec.method, validatorEntry);
        }
        if (!validatorEntry.ok) {
          callResults.push({
            name: callName,
            method: spec.method,
            ok: false,
            outcome: "schema_error",
            detail: validatorEntry.detail,
            exitCode: res.exitCode,
          });
          failures.push(`call ${callName}: ${validatorEntry.detail}`);
          continue;
        }
        const valid = validatorEntry.validate(toNullProtoJson(check.result));
        if (!valid) {
          const detail = formatAjvErrors(validatorEntry.validate.errors);
          callResults.push({
            name: callName,
            method: spec.method,
            ok: false,
            outcome: "result",
            detail,
            exitCode: res.exitCode,
          });
          failures.push(`call ${callName}: ${detail}`);
          continue;
        }
        if (spec.expect === "error") {
          const detail = "expected error reply, got result";
          callResults.push({
            name: callName,
            method: spec.method,
            ok: false,
            outcome: "result",
            detail,
            exitCode: res.exitCode,
          });
          failures.push(`call ${callName}: ${detail}`);
          continue;
        }
        if (stats !== undefined) stats.ok += 1;
        callResults.push({
          name: callName,
          method: spec.method,
          ok: true,
          outcome: "result",
          exitCode: res.exitCode,
        });
      } else {
        const code = check.error?.code ?? 0;
        const isHttp = code >= HTTP_ERROR_STATUS_MIN && code <= HTTP_ERROR_STATUS_MAX;
        const isUndeclared = isHttp && !declaredCodes.has(code);
        if (isUndeclared) {
          undeclared.push({ method: spec.method, code });
          if (stats !== undefined && !stats.undeclaredCodes.includes(code)) {
            stats.undeclaredCodes.push(code);
          }
        }
        if (stats !== undefined) {
          stats.errors += 1;
          stats.codes.push(code);
        }
        if (spec.expect === "ok") {
          const detail = `expected ok result, got error code ${code}`;
          callResults.push({
            name: callName,
            method: spec.method,
            ok: false,
            outcome: "error",
            code,
            undeclared: isUndeclared,
            detail,
            exitCode: res.exitCode,
          });
          failures.push(`call ${callName}: ${detail}`);
          continue;
        }
        if (spec.expectCode !== undefined && code !== spec.expectCode) {
          const detail = `expected error code ${spec.expectCode}, got ${code}`;
          callResults.push({
            name: callName,
            method: spec.method,
            ok: false,
            outcome: "error",
            code,
            undeclared: isUndeclared,
            detail,
            exitCode: res.exitCode,
          });
          failures.push(`call ${callName}: ${detail}`);
          continue;
        }
        callResults.push({
          name: callName,
          method: spec.method,
          ok: true,
          outcome: "error",
          code,
          ...(isUndeclared ? { undeclared: true } : {}),
          exitCode: res.exitCode,
        });
      }
    }
  }

  const methods: ConformanceMethodSummary[] = [...methodStats.entries()].map(([method, st]) => ({
    method,
    calls: st.calls,
    ok: st.ok,
    errors: st.errors,
    codes: st.codes,
    undeclaredCodes: st.undeclaredCodes,
  }));

  const report: ConformanceReport = {
    ok: failures.length === 0,
    document: options.documentPath,
    cli: [...options.cliArgv],
    probes,
    calls: callResults,
    methods,
    undeclared,
    failures,
  };

  if (options.reportPath !== undefined) {
    await writeReportFile(options.reportPath, report);
  }

  return report;
}

export function parseConformanceCliArgs(argv: readonly string[]): ConformanceCliArgs {
  const dashDashIndex = argv.indexOf("--");
  if (dashDashIndex === -1) {
    throw new Error(
      "Usage: bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>",
    );
  }
  const flagTokens = argv.slice(0, dashDashIndex);
  const cliArgv = argv.slice(dashDashIndex + 1);
  if (cliArgv.length === 0) {
    throw new Error("Missing <cli argv...> after --");
  }

  let documentPath: string | undefined;
  let callsPath: string | undefined;
  let reportPath: string | undefined;
  let timeoutMs: number | undefined;

  const requireFileOperand = (option: string, value: string | undefined): string => {
    if (value === undefined || value.length === 0 || value.startsWith("--")) {
      throw new Error(`Missing value for ${option}`);
    }
    return value;
  };

  for (let i = 0; i < flagTokens.length; i += 1) {
    const token = flagTokens[i];
    if (token === "--document") {
      documentPath = requireFileOperand(token, flagTokens[++i]);
    } else if (token === "--calls") {
      callsPath = requireFileOperand(token, flagTokens[++i]);
    } else if (token === "--report") {
      reportPath = requireFileOperand(token, flagTokens[++i]);
    } else if (token === "--timeout-ms") {
      const raw = flagTokens[++i];
      if (raw === undefined) throw new Error("Missing value for --timeout-ms");
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout-ms value: ${raw}`);
      }
      timeoutMs = parsed;
    } else {
      throw new Error(`Unknown conformance option: ${token}`);
    }
  }

  if (documentPath === undefined || documentPath.length === 0) {
    throw new Error("Missing required --document <doc.json>");
  }

  return {
    documentPath,
    cliArgv,
    ...(callsPath !== undefined ? { callsPath } : {}),
    ...(reportPath !== undefined ? { reportPath } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

async function writeReportFile(reportPath: string, report: ConformanceReport): Promise<void> {
  const dir = path.dirname(reportPath);
  if (dir.length > 0 && dir !== ".") {
    await mkdir(dir, { recursive: true });
  }
  await Bun.write(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

if (import.meta.main) {
  let parsedCli: ConformanceCliArgs | undefined;
  try {
    parsedCli = parseConformanceCliArgs(Bun.argv.slice(2));
    const report = await runConformance({
      documentPath: parsedCli.documentPath,
      cliArgv: parsedCli.cliArgv,
      callsPath: parsedCli.callsPath,
      reportPath: parsedCli.reportPath,
      timeoutMs: parsedCli.timeoutMs,
    });

    const passedProbes = report.probes.filter((p) => p.ok).length;
    const passedCalls = report.calls.filter((c) => c.ok).length;
    console.log(
      `CONFORMANCE document=${report.document} cli=${JSON.stringify(report.cli)} probes=${passedProbes}/${report.probes.length} calls=${passedCalls}/${report.calls.length} undeclared=${report.undeclared.length} ok=${report.ok}`,
    );

    if (!report.ok) {
      for (const failure of report.failures) {
        console.error(`FAIL ${failure}`);
      }
      process.exit(1);
    }
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (parsedCli?.reportPath !== undefined) {
      try {
        await writeReportFile(parsedCli.reportPath, {
          ok: false,
          document: parsedCli.documentPath,
          cli: [...parsedCli.cliArgv],
          probes: [],
          calls: [],
          methods: [],
          undeclared: [],
          failures: [message],
        });
      } catch {
        // Report destination unwritable; still surface the primary failure below.
      }
    }
    console.error(message);
    process.exit(1);
  }
}
