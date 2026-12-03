import { mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  CLI_OWNED_ERROR_CODE_LIST,
  HTTP_ERROR_STATUS_MAX,
  HTTP_ERROR_STATUS_MIN,
  MAX_JSONRPC_REQUEST_BYTES,
  STANDARD_JSONRPC_ERROR_CODES,
} from "./model.ts";
import {
  type JsonSchema,
  parseComponentRef,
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
  readonly outcome: "result" | "error" | "protocol_failure";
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

const SINGLE_SCHEMA_KEYWORDS = new Set([
  "additionalItems",
  "contains",
  "additionalProperties",
  "propertyNames",
  "if",
  "then",
  "else",
  "not",
]);

const SCHEMA_ARRAY_KEYWORDS = new Set(["allOf", "anyOf", "oneOf"]);

const SCHEMA_MAP_KEYWORDS = new Set(["properties", "patternProperties"]);

function defineOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function escapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function rewriteSchemaNodeForZod(schema: unknown): unknown {
  if (!isPlainObject(schema)) {
    return schema;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(schema)) {
    if (key === "$schema") continue;
    if (key === "$ref" && typeof val === "string") {
      const parsed = parseComponentRef(val);
      if (parsed !== null && parsed.kind === "schemas") {
        defineOwnProperty(out, "$ref", `#/$defs/${escapeJsonPointerSegment(parsed.name)}`);
        continue;
      }
    }
    if (SINGLE_SCHEMA_KEYWORDS.has(key)) {
      defineOwnProperty(out, key, rewriteSchemaNodeForZod(val));
      continue;
    }
    if (SCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(val)) {
      defineOwnProperty(
        out,
        key,
        val.map((entry) => rewriteSchemaNodeForZod(entry)),
      );
      continue;
    }
    if (key === "items") {
      defineOwnProperty(
        out,
        key,
        Array.isArray(val)
          ? val.map((entry) => rewriteSchemaNodeForZod(entry))
          : rewriteSchemaNodeForZod(val),
      );
      continue;
    }
    if (SCHEMA_MAP_KEYWORDS.has(key) && isPlainObject(val)) {
      const mapOut: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(val)) {
        defineOwnProperty(mapOut, propKey, rewriteSchemaNodeForZod(propSchema));
      }
      defineOwnProperty(out, key, mapOut);
      continue;
    }
    if (key === "dependencies" && isPlainObject(val)) {
      const depsOut: Record<string, unknown> = {};
      for (const [depKey, depVal] of Object.entries(val)) {
        defineOwnProperty(
          depsOut,
          depKey,
          Array.isArray(depVal) ? [...depVal] : rewriteSchemaNodeForZod(depVal),
        );
      }
      defineOwnProperty(out, key, depsOut);
      continue;
    }
    defineOwnProperty(out, key, val);
  }
  return out;
}

/**
 * Compiles a Draft-07 OpenRPC schema (with `#/components/schemas/<name>` refs) into a
 * runtime Zod validator using `z.fromJSONSchema`.
 */
export function compileOpenRpcSchemaToZod(
  schema: JsonSchema,
  componentsSchemas: Readonly<Record<string, JsonSchema>> = {},
): z.ZodType {
  if (typeof schema === "boolean") {
    return schema ? z.any() : z.never();
  }
  const rewritten = rewriteSchemaNodeForZod(schema) as Record<string, unknown>;
  const defsEntries = Object.entries(componentsSchemas);
  if (defsEntries.length > 0) {
    const defs: Record<string, unknown> = {};
    for (const [name, defSchema] of defsEntries) {
      defineOwnProperty(defs, name, rewriteSchemaNodeForZod(defSchema));
    }
    defineOwnProperty(rewritten, "$defs", defs);
  }
  return z.fromJSONSchema(rewritten as Parameters<typeof z.fromJSONSchema>[0]);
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

  // Optional --calls execution and Zod result-schema validation.
  const callResults: ConformanceCallResult[] = [];
  const undeclared: ConformanceUndeclaredCode[] = [];
  const methodStats = new Map<
    string,
    { calls: number; ok: number; errors: number; codes: number[]; undeclaredCodes: number[] }
  >();
  const methodsByName = new Map<string, ResolvedMethodObject>(
    resolvedDocument.methods.map((m) => [m.name, m]),
  );
  const compiledResultValidators = new Map<string, z.ZodType>();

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
        let validator = compiledResultValidators.get(spec.method);
        if (validator === undefined) {
          validator = compileOpenRpcSchemaToZod(
            methodDef.result.schema,
            resolvedDocument.components?.schemas ?? {},
          );
          compiledResultValidators.set(spec.method, validator);
        }
        const validated = validator.safeParse(check.result);
        if (!validated.success) {
          const detail = `result failed schema validation: ${validated.error.issues
            .map((iss) => `${iss.path.join(".") || "<root>"}: ${iss.message}`)
            .join("; ")}`;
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

  for (let i = 0; i < flagTokens.length; i += 1) {
    const token = flagTokens[i];
    if (token === "--document") {
      documentPath = flagTokens[++i];
    } else if (token === "--calls") {
      callsPath = flagTokens[++i];
    } else if (token === "--report") {
      reportPath = flagTokens[++i];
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
