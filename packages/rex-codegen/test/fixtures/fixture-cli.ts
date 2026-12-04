#!/usr/bin/env bun
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  type JsonSchema,
  MAX_JSONRPC_REQUEST_BYTES,
  parseComponentRef,
  parseOpenRpcDocument,
  type ResolvedMethodObject,
  type ResolvedOpenRpcDocument,
} from "../../src/index.ts";

const DEFAULT_DOC_PATH = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "openrpc",
  "fixtures",
  "identity.openrpc.json",
);

function incrementCallCount(): void {
  const countFile = process.env.FIXTURE_CALL_COUNT_FILE;
  if (!countFile) return;
  let current = 0;
  try {
    const text = readFileSync(countFile, "utf8").trim();
    const parsed = Number.parseInt(text, 10);
    if (!Number.isNaN(parsed)) current = parsed;
  } catch {
    current = 0;
  }
  writeFileSync(countFile, `${current + 1}\n`, "utf8");
}

async function writeStdoutAndExit(payload: string, exitCode: number): Promise<never> {
  if (payload.length > 0) {
    await Bun.write(Bun.stdout, payload);
  }
  process.exit(exitCode);
}

function writeStderr(text: string): void {
  if (text.length > 0) {
    process.stderr.write(text);
  }
}

async function readStdinBounded(
  maxBytes: number,
): Promise<{ bytes: Uint8Array; oversize: boolean }> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      return { bytes: new Uint8Array(0), oversize: true };
    }
    chunks.push(chunk);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes: combined, oversize: false };
}

async function runArgvMode(): Promise<never> {
  const args = Bun.argv.slice(2);
  incrementCallCount();

  let exitCode = process.env.FIXTURE_ARGV_EXIT
    ? Number.parseInt(process.env.FIXTURE_ARGV_EXIT, 10)
    : 0;
  let sleepMs = process.env.FIXTURE_ARGV_SLEEP_MS
    ? Number.parseInt(process.env.FIXTURE_ARGV_SLEEP_MS, 10)
    : 0;
  let canary = process.env.FIXTURE_CANARY ?? "";

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg.startsWith("--exit-code=")) {
      exitCode = Number.parseInt(arg.slice("--exit-code=".length), 10);
    } else if (arg === "--exit-code" && args[i + 1] !== undefined) {
      exitCode = Number.parseInt(args[i + 1] as string, 10);
    } else if (arg.startsWith("--sleep-ms=")) {
      sleepMs = Number.parseInt(arg.slice("--sleep-ms=".length), 10);
    } else if (arg === "--sleep-ms" && args[i + 1] !== undefined) {
      sleepMs = Number.parseInt(args[i + 1] as string, 10);
    } else if (arg.startsWith("--canary=")) {
      canary = arg.slice("--canary=".length);
    }
  }

  if (sleepMs > 0) {
    await Bun.sleep(sleepMs);
  }
  if (canary.length > 0) {
    writeStderr(`${canary}\n`);
  }
  if (exitCode !== 0) {
    process.exit(exitCode);
  }

  return writeStdoutAndExit(`${JSON.stringify(args)}\n`, 0);
}

type ValidationIssue = { readonly field: string; readonly code: string };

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

function matchesJsonType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "null":
      return value === null;
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        Number.isInteger(value) &&
        Number.isSafeInteger(value)
      );
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
    default:
      return false;
  }
}

function validateSchemaValue(
  value: unknown,
  schema: JsonSchema,
  defs: Readonly<Record<string, JsonSchema>>,
  fieldPath: string,
  issues: ValidationIssue[],
  depth = 0,
): boolean {
  if (depth > 128) {
    issues.push({ field: fieldPath, code: "max_depth" });
    return false;
  }
  if (typeof schema === "boolean") {
    if (!schema) {
      issues.push({ field: fieldPath, code: "forbidden_value" });
      return false;
    }
    return true;
  }
  if (schema.$ref !== undefined) {
    const parsedRef = parseComponentRef(schema.$ref);
    if (parsedRef === null || parsedRef.kind !== "schemas") {
      issues.push({ field: fieldPath, code: "unresolved_ref" });
      return false;
    }
    const target = defs[parsedRef.name];
    if (target === undefined) {
      issues.push({ field: fieldPath, code: "unresolved_ref" });
      return false;
    }
    return validateSchemaValue(value, target, defs, fieldPath, issues, depth + 1);
  }

  let ok = true;

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matched = allowed.some((t) => matchesJsonType(value, t));
    if (!matched) {
      if (
        allowed.includes("integer") &&
        typeof value === "number" &&
        Number.isInteger(value) &&
        !Number.isSafeInteger(value)
      ) {
        issues.push({ field: fieldPath, code: "integer_out_of_range" });
      } else {
        issues.push({ field: fieldPath, code: "invalid_type" });
      }
      return false;
    }
  }

  if (Object.hasOwn(schema, "const") && !deepEqual(value, schema.const)) {
    issues.push({ field: fieldPath, code: "const_mismatch" });
    ok = false;
  }

  if (schema.enum !== undefined && !schema.enum.some((entry) => deepEqual(value, entry))) {
    issues.push({ field: fieldPath, code: "enum_mismatch" });
    ok = false;
  }

  if (typeof value === "string") {
    const charLen = [...value].length;
    if (schema.minLength !== undefined && charLen < schema.minLength) {
      issues.push({ field: fieldPath, code: "min_length" });
      ok = false;
    }
    if (schema.maxLength !== undefined && charLen > schema.maxLength) {
      issues.push({ field: fieldPath, code: "max_length" });
      ok = false;
    }
    if (schema.pattern !== undefined) {
      const re = new RegExp(schema.pattern, "u");
      if (!re.test(value)) {
        issues.push({ field: fieldPath, code: "pattern_mismatch" });
        ok = false;
      }
    }
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push({ field: fieldPath, code: "non_finite" });
      ok = false;
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ field: fieldPath, code: "minimum" });
      ok = false;
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ field: fieldPath, code: "maximum" });
      ok = false;
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      issues.push({ field: fieldPath, code: "exclusive_minimum" });
      ok = false;
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      issues.push({ field: fieldPath, code: "exclusive_maximum" });
      ok = false;
    }
    if (schema.multipleOf !== undefined && schema.multipleOf > 0) {
      const ratio = value / schema.multipleOf;
      if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
        issues.push({ field: fieldPath, code: "multiple_of" });
        ok = false;
      }
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ field: fieldPath, code: "min_items" });
      ok = false;
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ field: fieldPath, code: "max_items" });
      ok = false;
    }
    if (schema.uniqueItems) {
      for (let i = 0; i < value.length; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) {
            issues.push({ field: fieldPath, code: "unique_items" });
            ok = false;
            break;
          }
        }
      }
    }
    if (schema.items !== undefined) {
      if (Array.isArray(schema.items)) {
        const tupleList = schema.items as readonly JsonSchema[];
        for (let i = 0; i < value.length; i += 1) {
          const itemSchema = tupleList[i];
          if (itemSchema !== undefined) {
            if (
              !validateSchemaValue(
                value[i],
                itemSchema,
                defs,
                `${fieldPath}[${i}]`,
                issues,
                depth + 1,
              )
            ) {
              ok = false;
            }
          } else if (schema.additionalItems !== undefined) {
            if (
              !validateSchemaValue(
                value[i],
                schema.additionalItems,
                defs,
                `${fieldPath}[${i}]`,
                issues,
                depth + 1,
              )
            ) {
              ok = false;
            }
          }
        }
      } else {
        const singleItemSchema = schema.items as JsonSchema;
        for (let i = 0; i < value.length; i += 1) {
          if (
            !validateSchemaValue(
              value[i],
              singleItemSchema,
              defs,
              `${fieldPath}[${i}]`,
              issues,
              depth + 1,
            )
          ) {
            ok = false;
          }
        }
      }
    }
    if (schema.contains !== undefined) {
      const matched = value.some((item) =>
        validateSchemaValue(item, schema.contains as JsonSchema, defs, fieldPath, [], depth + 1),
      );
      if (!matched) {
        issues.push({ field: fieldPath, code: "contains" });
        ok = false;
      }
    }
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
      issues.push({ field: fieldPath, code: "min_properties" });
      ok = false;
    }
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
      issues.push({ field: fieldPath, code: "max_properties" });
      ok = false;
    }
    if (schema.required !== undefined) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey)) {
          issues.push({ field: `${fieldPath}.${reqKey}`, code: "missing_required" });
          ok = false;
        }
      }
    }
    const props = schema.properties ?? {};
    for (const k of keys) {
      if (Object.hasOwn(props, k)) {
        const propSchema = props[k];
        if (
          propSchema !== undefined &&
          !validateSchemaValue(value[k], propSchema, defs, `${fieldPath}.${k}`, issues, depth + 1)
        ) {
          ok = false;
        }
      } else if (schema.additionalProperties === false) {
        issues.push({ field: `${fieldPath}.${k}`, code: "additional_property" });
        ok = false;
      } else if (
        schema.additionalProperties !== undefined &&
        schema.additionalProperties !== true
      ) {
        if (
          !validateSchemaValue(
            value[k],
            schema.additionalProperties,
            defs,
            `${fieldPath}.${k}`,
            issues,
            depth + 1,
          )
        ) {
          ok = false;
        }
      }
    }
  }

  if (schema.allOf !== undefined) {
    for (const sub of schema.allOf) {
      if (!validateSchemaValue(value, sub, defs, fieldPath, issues, depth + 1)) ok = false;
    }
  }
  if (schema.anyOf !== undefined) {
    const anyPassed = schema.anyOf.some((sub) =>
      validateSchemaValue(value, sub, defs, fieldPath, [], depth + 1),
    );
    if (!anyPassed) {
      issues.push({ field: fieldPath, code: "any_of" });
      ok = false;
    }
  }
  if (schema.oneOf !== undefined) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      if (validateSchemaValue(value, sub, defs, fieldPath, [], depth + 1)) matches += 1;
    }
    if (matches !== 1) {
      issues.push({ field: fieldPath, code: "one_of" });
      ok = false;
    }
  }
  if (schema.not !== undefined) {
    if (validateSchemaValue(value, schema.not, defs, fieldPath, [], depth + 1)) {
      issues.push({ field: fieldPath, code: "not" });
      ok = false;
    }
  }

  return ok;
}

function validateMethodParams(
  method: ResolvedMethodObject,
  rawParams: unknown,
  defs: Readonly<Record<string, JsonSchema>>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let paramObj: Record<string, unknown>;
  if (rawParams === undefined) {
    paramObj = {};
  } else if (Array.isArray(rawParams)) {
    if (rawParams.length > 0 || method.params.length > 0) {
      issues.push({ field: "params", code: "invalid_params" });
      return issues;
    }
    paramObj = {};
  } else if (isPlainObject(rawParams)) {
    paramObj = rawParams;
  } else {
    issues.push({ field: "params", code: "invalid_params" });
    return issues;
  }

  const declared = new Map(method.params.map((p) => [p.name, p]));
  for (const key of Object.keys(paramObj)) {
    if (!declared.has(key)) {
      issues.push({ field: key, code: "unknown_param" });
    }
  }
  for (const param of method.params) {
    if (!Object.hasOwn(paramObj, param.name)) {
      if (param.required === true) {
        issues.push({ field: param.name, code: "missing_required" });
      }
      continue;
    }
    validateSchemaValue(paramObj[param.name], param.schema, defs, param.name, issues);
  }
  return issues;
}

function loadDocument(): { raw: unknown; resolved: ResolvedOpenRpcDocument } {
  const docPath = process.env.FIXTURE_DOC ?? DEFAULT_DOC_PATH;
  const raw: unknown = JSON.parse(readFileSync(docPath, "utf8"));
  const resolved = parseOpenRpcDocument(raw);
  return { raw, resolved };
}

function formatJsonRpcResponse(
  id: string | number | null,
  body: { readonly result?: unknown; readonly error?: unknown },
  misbehave: string,
): { payload: string; exitCode: number } {
  let outId: unknown = id;
  if (misbehave === "string-id-as-number" && typeof id === "string" && /^-?\d+$/.test(id)) {
    outId = Number(id);
  }

  const envelope: Record<string, unknown> = {};
  if (misbehave !== "omit-jsonrpc") {
    envelope.jsonrpc = "2.0";
  }
  envelope.id = outId;

  if (misbehave === "both-result-and-error") {
    envelope.result = body.result !== undefined ? body.result : { ok: true };
    envelope.error = body.error !== undefined ? body.error : { code: -32603, message: "both" };
  } else if (Object.hasOwn(body, "error") && body.error !== undefined) {
    envelope.error = body.error;
  } else {
    envelope.result = body.result;
  }

  const line = `${JSON.stringify(envelope)}\n`;
  if (misbehave === "two-lines") {
    return { payload: `${line}${line}`, exitCode: 0 };
  }
  if (misbehave === "exit-1-after-reply") {
    return { payload: line, exitCode: 1 };
  }
  return { payload: line, exitCode: 0 };
}

async function handleDriveMode(id: string | number, mode: string, canary: string): Promise<never> {
  const msgCanary = canary.length > 0 ? canary : "fixture-msg";
  switch (mode) {
    case "ok":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, result: { status: "ok" } })}\n`,
        0,
      );
    case "http-400":
    case "http-404":
    case "http-500":
    case "http-599": {
      const code = Number.parseInt(mode.slice("http-".length), 10);
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message: `HTTP ${code}` } })}\n`,
        0,
      );
    }
    case "err--32700-id-null":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
        0,
      );
    case "err--32700-id-1":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32700, message: "Parse error" } })}\n`,
        0,
      );
    case "err--32600-id-null":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } })}\n`,
        0,
      );
    case "err--32600-id-1":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } })}\n`,
        0,
      );
    case "err--32601":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } })}\n`,
        0,
      );
    case "err--32602":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: "Invalid params",
            data: { issues: [{ field: "mode", code: "invalid_value" }] },
          },
        })}\n`,
        0,
      );
    case "err--32603":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "Internal error" } })}\n`,
        0,
      );
    case "err--32090":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32090, message: "Unavailable", data: { reason: "connection_refused" } },
        })}\n`,
        0,
      );
    case "err--32091":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32091, message: "Invalid response", data: { reason: "bad_response" } },
        })}\n`,
        0,
      );
    case "err--32092":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32092, message: "Config refused", data: { reason: "missing_env_ref" } },
        })}\n`,
        0,
      );
    case "err--32097":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32097,
            message: "Hook failed",
            data: { reason: "hook_write_failed", retryable: false },
          },
        })}\n`,
        0,
      );
    case "err--32098":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32098,
            message: "Unknown outcome",
            data: { reason: "gateway_error", status: 504, retryable: false },
          },
        })}\n`,
        0,
      );
    case "err-unknown-code":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32001, message: "Unpinned tRPC code" } })}\n`,
        0,
      );
    case "err-unknown-code-999":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: 999, message: "Out of range" } })}\n`,
        0,
      );
    case "corrupt-no-newline":
      return writeStdoutAndExit(JSON.stringify({ jsonrpc: "2.0", id, result: { ok: true } }), 0);
    case "corrupt-two-lines": {
      const line = `${JSON.stringify({ jsonrpc: "2.0", id, result: { ok: true } })}\n`;
      return writeStdoutAndExit(`${line}${line}`, 0);
    }
    case "corrupt-not-json":
      return writeStdoutAndExit("not-json-at-all\n", 0);
    case "corrupt-array":
      return writeStdoutAndExit(`${JSON.stringify([{ jsonrpc: "2.0", id, result: true }])}\n`, 0);
    case "corrupt-bad-jsonrpc":
      return writeStdoutAndExit(`${JSON.stringify({ jsonrpc: "1.0", id, result: true })}\n`, 0);
    case "corrupt-missing-jsonrpc":
      return writeStdoutAndExit(`${JSON.stringify({ id, result: true })}\n`, 0);
    case "corrupt-both-result-error":
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: true,
          error: { code: -32600, message: "both" },
        })}\n`,
        0,
      );
    case "corrupt-neither-result-error":
      return writeStdoutAndExit(`${JSON.stringify({ jsonrpc: "2.0", id })}\n`, 0);
    case "corrupt-wrong-id":
      return writeStdoutAndExit(`${JSON.stringify({ jsonrpc: "2.0", id: 2, result: true })}\n`, 0);
    case "corrupt-string-id":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: "1", result: true })}\n`,
        0,
      );
    case "corrupt-id-null-with-32601":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32601, message: "nope" } })}\n`,
        0,
      );
    case "corrupt-id-null-with-result":
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, result: true })}\n`,
        0,
      );
    case "empty-stdout":
      return writeStdoutAndExit("", 0);
    case "nonzero-exit":
      writeStderr(`stderr canary: ${msgCanary}\n`);
      process.exit(7);
      return undefined as never;
    case "signal":
      writeStderr(`signal canary: ${msgCanary}\n`);
      process.kill(process.pid, "SIGTERM");
      await Bun.sleep(5_000);
      process.exit(1);
      return undefined as never;
    case "timeout":
      await Bun.sleep(15_000);
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id, result: { late: true } })}\n`,
        0,
      );
    case "canary-500":
      writeStderr(`stderr-leak:${msgCanary}\n`);
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: 500,
            message: `msg-leak:${msgCanary}`,
            data: {
              body: `body-leak:${msgCanary}`,
              reason: `reason-leak:${msgCanary}`,
              secret: msgCanary,
            },
          },
        })}\n`,
        0,
      );
    case "canary-32602":
      writeStderr(`stderr-leak:${msgCanary}\n`);
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: `msg-leak:${msgCanary}`,
            data: {
              body: `body-leak:${msgCanary}`,
              issues: [
                { field: "mode", code: "invalid_value", value: msgCanary, message: msgCanary },
                { field: msgCanary, code: "invalid_value" },
                { field: `mode.${msgCanary}`, code: "invalid_value" },
                { field: `mode[${msgCanary}]`, code: "invalid_value" },
                { field: `params.${msgCanary}`, code: "invalid_value" },
                { field: "nested.known", code: "invalid_type" },
                { field: `nested.${msgCanary}`, code: "additional_property" },
                { field: "mode", code: msgCanary.toLowerCase() },
              ],
            },
          },
        })}\n`,
        0,
      );
    case "canary-32098":
      writeStderr(`stderr-leak:${msgCanary}\n`);
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32098,
            message: `msg-leak:${msgCanary}`,
            data: {
              body: `body-leak:${msgCanary}`,
              reason: `reason-leak:${msgCanary}`,
              retryable: false,
            },
          },
        })}\n`,
        0,
      );
    case "canary-32092":
      writeStderr(`stderr-leak:${msgCanary}\n`);
      return writeStdoutAndExit(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32092,
            message: `msg-leak:${msgCanary}`,
            data: {
              body: `body-leak:${msgCanary}`,
              reason: `reason-leak:${msgCanary}`,
              path: `/tmp/${msgCanary}`,
            },
          },
        })}\n`,
        0,
      );
    default:
      return writeStdoutAndExit(`${JSON.stringify({ jsonrpc: "2.0", id, result: { mode } })}\n`, 0);
  }
}

async function runJsonRpcMode(): Promise<never> {
  const misbehave = process.env.FIXTURE_MISBEHAVE ?? "";
  const cliArgs = Bun.argv.slice(2);
  const expectedServiceId = process.env.FIXTURE_SERVICE_ID;

  // Selector check BEFORE executing anything (per AGENTS.md).
  const selectorValid =
    expectedServiceId !== undefined
      ? cliArgs.length === 1 && cliArgs[0] === expectedServiceId
      : cliArgs.length === 0;

  const { bytes, oversize } = await readStdinBounded(MAX_JSONRPC_REQUEST_BYTES);
  if (oversize) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "Request exceeds 1 MiB limit" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }
  if (bytes.byteLength === 0) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32700, message: "Empty stdin" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32700, message: "Invalid UTF-8" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const trimmedLine = rawText.endsWith("\n") ? rawText.slice(0, -1) : rawText;
  if (trimmedLine.length === 0) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32700, message: "Empty frame" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }
  if (trimmedLine.includes("\n")) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "Multiple frames not allowed" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedLine);
  } catch {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32700, message: "Parse error" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (Array.isArray(parsed)) {
    if (misbehave === "batch-array") {
      return writeStdoutAndExit(
        `${JSON.stringify([{ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch not supported" } }])}\n`,
        0,
      );
    }
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "Batch requests are not supported" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (!isPlainObject(parsed)) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "Request must be an object" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (parsed.jsonrpc !== "2.0") {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: 'jsonrpc must be "2.0"' } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (typeof parsed.method !== "string") {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "method must be a string" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (
    Object.hasOwn(parsed, "params") &&
    parsed.params !== undefined &&
    !isPlainObject(parsed.params) &&
    !Array.isArray(parsed.params)
  ) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "params must be an object or array" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (!Object.hasOwn(parsed, "id")) {
    // Notification: write nothing to stdout, exit 2, execute nothing.
    if (misbehave === "answers-notification") {
      return writeStdoutAndExit(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, result: { answered: true } })}\n`,
        0,
      );
    }
    return writeStdoutAndExit("", 2);
  }

  const rawId = parsed.id;
  if (
    rawId === null ||
    !(typeof rawId === "string" || (typeof rawId === "number" && Number.isSafeInteger(rawId)))
  ) {
    const out = formatJsonRpcResponse(
      null,
      { error: { code: -32600, message: "id must be a string or safe integer" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const id: string | number = rawId;

  if (!selectorValid) {
    const out = formatJsonRpcResponse(
      id,
      { error: { code: -32601, message: "Bad selector", data: { reason: "bad_selector" } } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const { raw: rawDoc, resolved: resolvedDoc } = loadDocument();
  const method = parsed.method;

  if (method === "rpc.discover") {
    const rawParams = Object.hasOwn(parsed, "params") ? parsed.params : undefined;
    const validDiscoverParams =
      rawParams === undefined ||
      (Array.isArray(rawParams) && rawParams.length === 0) ||
      (isPlainObject(rawParams) && Object.keys(rawParams).length === 0);
    if (!validDiscoverParams) {
      const out = formatJsonRpcResponse(
        id,
        {
          error: {
            code: -32602,
            message: "Invalid params for rpc.discover",
            data: { issues: [{ field: "params", code: "invalid_params" }] },
          },
        },
        misbehave,
      );
      return writeStdoutAndExit(out.payload, out.exitCode);
    }
    let discoverResult = rawDoc;
    if (misbehave === "different-discover-doc" && isPlainObject(rawDoc)) {
      const copy = structuredClone(rawDoc) as Record<string, unknown>;
      if (isPlainObject(copy.info)) {
        copy.info.version = "9.9.9-drifted";
      }
      discoverResult = copy;
    }
    const out = formatJsonRpcResponse(id, { result: discoverResult }, misbehave);
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (method === "rpc.foo" && misbehave === "accepts-rpc-foo") {
    const out = formatJsonRpcResponse(id, { result: { accepted: true } }, misbehave);
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  if (method.startsWith("rpc.")) {
    const out = formatJsonRpcResponse(
      id,
      { error: { code: -32601, message: "Method not found" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const methodDef = resolvedDoc.methods.find((m) => m.name === method);
  if (methodDef === undefined) {
    const out = formatJsonRpcResponse(
      id,
      { error: { code: -32601, message: "Method not found" } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const defs = resolvedDoc.components?.schemas ?? {};
  const paramIssues = validateMethodParams(
    methodDef,
    Object.hasOwn(parsed, "params") ? parsed.params : undefined,
    defs,
  );
  if (paramIssues.length > 0) {
    const out = formatJsonRpcResponse(
      id,
      {
        error: {
          code: -32602,
          message: "Invalid params",
          data: { issues: paramIssues },
        },
      },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  // Only reached when a real product method executes!
  incrementCallCount();

  const paramsObj: Record<string, unknown> = isPlainObject(parsed.params) ? parsed.params : {};

  // Verbatim result methods (AC-1).
  if (method === "verbatim.null" || method === "verbatim.noContent204" || method === "close") {
    return writeStdoutAndExit(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":null}\n`, 0);
  }
  if (method === "verbatim.emptyArray") {
    return writeStdoutAndExit(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":[]}\n`, 0);
  }
  if (method === "verbatim.emptyObject") {
    return writeStdoutAndExit(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":{}}\n`, 0);
  }
  if (method === "verbatim.keyOrder") {
    // Deliberately emit non-alphabetical envelope and result key order verbatim.
    return writeStdoutAndExit(
      `{"result":{"z":1,"a":2,"m":[null,{},[]]},"id":${JSON.stringify(id)},"jsonrpc":"2.0"}\n`,
      0,
    );
  }

  // Echo request methods (AC-2).
  if (method === "echo.request" || method === "echo.zeroParams") {
    const out = formatJsonRpcResponse(
      id,
      { result: { rawStdin: rawText, argv: cliArgs } },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  // Tuple fixture method (AC-7 z.fromJSONSchema tuple + integer + null union test).
  if (method === "tuple.sample") {
    const mode = typeof paramsObj.mode === "string" ? paramsObj.mode : "valid";
    const result =
      mode === "valid"
        ? ["label", 7, null]
        : mode === "valid-str"
          ? ["label", 7, "non-null"]
          : ["label", 7.5, null];
    const out = formatJsonRpcResponse(id, { result }, misbehave);
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  // Response / error driver methods (AC-3, AC-4).
  if (method === "drive.readonly" || method === "drive.mutating") {
    const mode = typeof paramsObj.mode === "string" ? paramsObj.mode : "ok";
    const canary = typeof paramsObj.canary === "string" ? paramsObj.canary : "";
    return handleDriveMode(id, mode, canary);
  }

  // Preflight check method (AC-5).
  if (method === "preflight.check") {
    const out = formatJsonRpcResponse(id, { result: { ok: true, received: paramsObj } }, misbehave);
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  // Default identity.openrpc.json methods (AC-7 --calls).
  if (method === "health") {
    const out = formatJsonRpcResponse(id, { result: { ok: true } }, misbehave);
    return writeStdoutAndExit(out.payload, out.exitCode);
  }
  if (method === "bind") {
    if (paramsObj.project === "missing-project" || paramsObj.project === "__missing__") {
      const out = formatJsonRpcResponse(
        id,
        { error: { code: 404, message: "Project not found" } },
        misbehave,
      );
      return writeStdoutAndExit(out.payload, out.exitCode);
    }
    if (paramsObj.project === "undeclared-project" || paramsObj.project === "__undeclared__") {
      const out = formatJsonRpcResponse(
        id,
        { error: { code: 418, message: "Undeclared HTTP status" } },
        misbehave,
      );
      return writeStdoutAndExit(out.payload, out.exitCode);
    }
    const out = formatJsonRpcResponse(
      id,
      {
        result: {
          ok: true,
          badge: "badge-token-fixture",
          refreshToken: "refresh-token-fixture",
          actor: `agent:${String(paramsObj.role ?? "worker")}`,
          instanceId: "12345678-1234-4234-8234-1234567890ab",
          expiresAt: 1893456000,
        },
      },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }
  if (method === "refresh") {
    const out = formatJsonRpcResponse(
      id,
      {
        result: {
          ok: true,
          actor: "agent:worker",
          expiresAt: 1893459600,
        },
      },
      misbehave,
    );
    return writeStdoutAndExit(out.payload, out.exitCode);
  }

  const out = formatJsonRpcResponse(id, { result: { ok: true } }, misbehave);
  return writeStdoutAndExit(out.payload, out.exitCode);
}

if (process.env.FIXTURE_MODE === "argv") {
  await runArgvMode();
} else {
  await runJsonRpcMode();
}
