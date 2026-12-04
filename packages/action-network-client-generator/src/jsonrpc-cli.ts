import { randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";

/**
 * Self-contained generic JSON-RPC 2.0 stdin/stdout runtime for emitted network-module CLIs.
 *
 * Imports only `node:*` built-ins so emitted CLIs can inline this file verbatim with zero
 * npm dependencies and zero worktree-absolute paths.
 */

export const MAX_JSONRPC_REQUEST_BYTES = 1_048_576;
export const MAX_CREDENTIAL_FILE_BYTES = 8_192;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
export const DEFAULT_USER_AGENT = "action-network-client/0.1.0";

export const JSONRPC_ERROR_CODES = {
  parse_error: -32700,
  invalid_request: -32600,
  method_not_found: -32601,
  invalid_params: -32602,
  internal_error: -32603,
  unavailable: -32090,
  invalid_response: -32091,
  config_refused: -32092,
  hook_failed: -32097,
  unknown_outcome: -32098,
} as const;

export const HTTP_STATUS_MIN = 400;
export const HTTP_STATUS_MAX = 599;

export const TRPC_ERROR_CODE_KEY_LIST = [
  "PARSE_ERROR",
  "BAD_REQUEST",
  "INTERNAL_SERVER_ERROR",
  "NOT_IMPLEMENTED",
  "BAD_GATEWAY",
  "SERVICE_UNAVAILABLE",
  "GATEWAY_TIMEOUT",
  "UNAUTHORIZED",
  "PAYMENT_REQUIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "METHOD_NOT_SUPPORTED",
  "TIMEOUT",
  "CONFLICT",
  "PRECONDITION_FAILED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "UNPROCESSABLE_CONTENT",
  "PRECONDITION_REQUIRED",
  "TOO_MANY_REQUESTS",
  "CLIENT_CLOSED_REQUEST",
] as const;

const TRPC_ERROR_CODE_KEY_SET: ReadonlySet<string> = new Set(TRPC_ERROR_CODE_KEY_LIST);

const MAX_URL_BYTES = 2048;
const MAX_SCHEMA_DEPTH = 128;
const COMPONENT_SCHEMA_PREFIX = "#/components/schemas/";
const SAFE_ISSUE_KEY_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const PATH_DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;
const ENCODED_FORBIDDEN_PATH_PATTERN = /%00|%2f|%5c/i;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const FORBIDDEN_FIELD_SEGMENTS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const ALWAYS_RESERVED_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "accept",
  "content-type",
  "user-agent",
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
]);
const BEFORE_SEND_ERROR_CODES: ReadonlySet<string> = new Set([
  "ConnectionRefused",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_NONAME",
  "EAI_NODATA",
  "EAI_FAIL",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL",
  "FailedToOpenSocket",
]);

export type EmbeddedJsonSchema = Readonly<Record<string, unknown>> | boolean;

export type EmbeddedHttpBinding = {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly protocol: "rest" | "trpc";
};

export type EmbeddedParamDescriptor = {
  readonly name: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly deprecated?: boolean;
  readonly "x-http-in"?: "path" | "query" | "header" | "body";
  readonly schema: EmbeddedJsonSchema;
};

export type EmbeddedResultDescriptor = {
  readonly name: string;
  readonly description: string;
  readonly schema: EmbeddedJsonSchema;
};

export type EmbeddedMethodObject = {
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly paramStructure: "by-name";
  readonly deprecated?: boolean;
  readonly tags?: readonly { readonly name: string }[];
  readonly "x-rex-mutating": boolean;
  readonly "x-rex-keywords"?: readonly string[];
  readonly "x-rex-auth"?: readonly string[];
  readonly "x-rex-category"?: string;
  readonly "x-rex-timeout-ms"?: number;
  readonly "x-http": EmbeddedHttpBinding;
  readonly params: readonly EmbeddedParamDescriptor[];
  readonly result: EmbeddedResultDescriptor;
  readonly errors?: readonly { readonly code: number; readonly message: string }[];
};

export type EmbeddedOpenRpcDocument = {
  readonly openrpc: string;
  readonly info: {
    readonly title: string;
    readonly description: string;
    readonly version: string;
  };
  readonly "x-rex-category"?: string;
  readonly "x-rex-timeout-ms"?: number;
  readonly methods: readonly EmbeddedMethodObject[];
  readonly components?: {
    readonly schemas?: Readonly<Record<string, EmbeddedJsonSchema>>;
  };
};

export type RuntimeEnvRef = {
  readonly env?: string;
  readonly file_env?: string;
};

export type RuntimeHeaderRef = RuntimeEnvRef & {
  readonly optional?: boolean;
};

export type RuntimeAfterSuccessHook =
  | {
      readonly kind: "write_file_from_field";
      readonly operation: string;
      readonly from_field: string;
      readonly to_file_env: string;
      readonly mode: "0600";
      readonly optional_env?: boolean;
    }
  | {
      readonly kind: "remove_file";
      readonly operation: string;
      readonly file_env: string;
      readonly ignore_missing?: boolean;
    };

export type RuntimeUrlSpec = string | { readonly env: string };

export type JsonRpcServiceSpec = {
  readonly service_id: string;
  readonly url: RuntimeUrlSpec;
  readonly allow_loopback_http: boolean;
  readonly timeout_ms: number;
  readonly max_response_bytes: number;
  readonly user_agent: string;
  readonly auth?: RuntimeEnvRef | null;
  readonly operation_auth?: Readonly<Record<string, RuntimeEnvRef | null>>;
  readonly headers: Readonly<Record<string, RuntimeHeaderRef>>;
  readonly after_success: readonly RuntimeAfterSuccessHook[];
  readonly document: EmbeddedOpenRpcDocument;
};

export type RuntimeCliSpec = {
  readonly packaging: "unbundled" | "bundled";
  readonly services: readonly JsonRpcServiceSpec[];
};

export type JsonRpcProcessOutcome = {
  readonly exitCode: number;
  readonly stdout: string;
};

type ParamValidationIssue = {
  readonly field: string;
  readonly code: string;
};

const compiledRegexCache = new Map<string, RegExp>();

function getCompiledRegex(pattern: string): RegExp | null {
  const cached = compiledRegexCache.get(pattern);
  if (cached !== undefined) return cached;
  try {
    const compiled = new RegExp(pattern, "u");
    compiledRegexCache.set(pattern, compiled);
    return compiled;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function hasNulOrCrlf(value: string): boolean {
  return value.includes("\0") || value.includes("\r") || value.includes("\n");
}

function hasAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasUrlControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function hasAuthDisallowedChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code >= 0x7f) return true;
  }
  return false;
}

function isPrintableHeaderValue(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code !== 0x09 && (code < 0x20 || code > 0x7e)) return false;
  }
  return true;
}

function readOwnEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(env, key)) return undefined;
  const val = env[key];
  return typeof val === "string" ? val : undefined;
}

function jsonRpcSuccess(id: string | number, result: unknown): JsonRpcProcessOutcome {
  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`,
  };
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: Readonly<Record<string, unknown>>,
): JsonRpcProcessOutcome {
  const errObj = data !== undefined ? { code, message, data } : { code, message };
  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ jsonrpc: "2.0", id, error: errObj })}\n`,
  };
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

function unescapeJsonPointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function resolveSchemaRef(
  ref: string,
  defs: Readonly<Record<string, EmbeddedJsonSchema>>,
): EmbeddedJsonSchema | undefined {
  if (!ref.startsWith(COMPONENT_SCHEMA_PREFIX)) return undefined;
  const token = ref.slice(COMPONENT_SCHEMA_PREFIX.length);
  if (token.length === 0 || token.includes("/")) return undefined;
  const name = unescapeJsonPointerToken(token);
  if (!Object.hasOwn(defs, name)) return undefined;
  return defs[name];
}

function decimalScale(n: number): number {
  const text = n.toString().toLowerCase();
  const expIdx = text.indexOf("e");
  let mantissa = text;
  let exp = 0;
  if (expIdx >= 0) {
    mantissa = text.slice(0, expIdx);
    exp = Number.parseInt(text.slice(expIdx + 1), 10);
  }
  const dotIdx = mantissa.indexOf(".");
  const fracDigits = dotIdx >= 0 ? mantissa.length - dotIdx - 1 : 0;
  return Math.max(0, fracDigits - exp);
}

function isMultipleOf(value: number, divisor: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(divisor) || divisor <= 0) return false;
  if (Number.isInteger(value) && Number.isInteger(divisor)) {
    return value % divisor === 0;
  }
  const scale = Math.max(decimalScale(value), decimalScale(divisor));
  if (scale <= 12) {
    const factor = 10 ** scale;
    const scaledVal = Math.round(value * factor);
    const scaledDiv = Math.round(divisor * factor);
    if (
      scaledDiv !== 0 &&
      Number.isSafeInteger(scaledVal) &&
      Number.isSafeInteger(scaledDiv) &&
      Math.abs(scaledVal / factor - value) <= 1e-12 &&
      Math.abs(scaledDiv / factor - divisor) <= 1e-12
    ) {
      return scaledVal % scaledDiv === 0;
    }
  }
  const ratio = value / divisor;
  return Math.abs(ratio - Math.round(ratio)) <= 1e-9;
}

function matchesSchemaType(value: unknown, expectedType: string): boolean {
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

function validateDraft07Value(
  value: unknown,
  schema: EmbeddedJsonSchema,
  defs: Readonly<Record<string, EmbeddedJsonSchema>>,
  fieldPath: string,
  issues: ParamValidationIssue[],
  depth = 0,
): boolean {
  if (depth > MAX_SCHEMA_DEPTH) {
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
  if (!isPlainObject(schema)) {
    return true;
  }
  if (Object.hasOwn(schema, "$ref") && typeof schema.$ref === "string") {
    const target = resolveSchemaRef(schema.$ref, defs);
    if (target === undefined) {
      issues.push({ field: fieldPath, code: "unresolved_ref" });
      return false;
    }
    return validateDraft07Value(value, target, defs, fieldPath, issues, depth + 1);
  }

  let ok = true;

  if (Object.hasOwn(schema, "type") && schema.type !== undefined) {
    const allowed = Array.isArray(schema.type)
      ? schema.type.filter((item): item is string => typeof item === "string")
      : typeof schema.type === "string"
        ? [schema.type]
        : [];
    const matched = allowed.some((typeName) => matchesSchemaType(value, typeName));
    if (!matched) {
      if (
        allowed.includes("integer") &&
        typeof value === "number" &&
        Number.isFinite(value) &&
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

  if (
    Object.hasOwn(schema, "enum") &&
    Array.isArray(schema.enum) &&
    !schema.enum.some((entry) => deepEqual(value, entry))
  ) {
    issues.push({ field: fieldPath, code: "enum_mismatch" });
    ok = false;
  }

  if (typeof value === "string") {
    const charLen = [...value].length;
    if (typeof schema.minLength === "number" && charLen < schema.minLength) {
      issues.push({ field: fieldPath, code: "min_length" });
      ok = false;
    }
    if (typeof schema.maxLength === "number" && charLen > schema.maxLength) {
      issues.push({ field: fieldPath, code: "max_length" });
      ok = false;
    }
    if (typeof schema.pattern === "string") {
      const regex = getCompiledRegex(schema.pattern);
      if (regex === null || !regex.test(value)) {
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
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      issues.push({ field: fieldPath, code: "minimum" });
      ok = false;
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      issues.push({ field: fieldPath, code: "maximum" });
      ok = false;
    }
    if (typeof schema.exclusiveMinimum === "number" && value <= schema.exclusiveMinimum) {
      issues.push({ field: fieldPath, code: "exclusive_minimum" });
      ok = false;
    }
    if (typeof schema.exclusiveMaximum === "number" && value >= schema.exclusiveMaximum) {
      issues.push({ field: fieldPath, code: "exclusive_maximum" });
      ok = false;
    }
    if (typeof schema.multipleOf === "number" && schema.multipleOf > 0) {
      if (!isMultipleOf(value, schema.multipleOf)) {
        issues.push({ field: fieldPath, code: "multiple_of" });
        ok = false;
      }
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      issues.push({ field: fieldPath, code: "min_items" });
      ok = false;
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      issues.push({ field: fieldPath, code: "max_items" });
      ok = false;
    }
    if (schema.uniqueItems === true) {
      let duplicateFound = false;
      for (let i = 0; i < value.length && !duplicateFound; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) {
            issues.push({ field: fieldPath, code: "unique_items" });
            ok = false;
            duplicateFound = true;
            break;
          }
        }
      }
    }
    if (Object.hasOwn(schema, "items") && schema.items !== undefined) {
      if (Array.isArray(schema.items)) {
        const tupleList = schema.items as readonly EmbeddedJsonSchema[];
        for (let i = 0; i < value.length; i += 1) {
          const itemSchema = tupleList[i];
          if (itemSchema !== undefined) {
            if (
              !validateDraft07Value(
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
          } else if (
            Object.hasOwn(schema, "additionalItems") &&
            schema.additionalItems !== undefined
          ) {
            if (
              !validateDraft07Value(
                value[i],
                schema.additionalItems as EmbeddedJsonSchema,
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
        const singleItemSchema = schema.items as EmbeddedJsonSchema;
        for (let i = 0; i < value.length; i += 1) {
          if (
            !validateDraft07Value(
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
    if (Object.hasOwn(schema, "contains") && schema.contains !== undefined) {
      const containsSchema = schema.contains as EmbeddedJsonSchema;
      const anyMatched = value.some((entry) =>
        validateDraft07Value(entry, containsSchema, defs, fieldPath, [], depth + 1),
      );
      if (!anyMatched) {
        issues.push({ field: fieldPath, code: "contains" });
        ok = false;
      }
    }
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (typeof schema.minProperties === "number" && keys.length < schema.minProperties) {
      issues.push({ field: fieldPath, code: "min_properties" });
      ok = false;
    }
    if (typeof schema.maxProperties === "number" && keys.length > schema.maxProperties) {
      issues.push({ field: fieldPath, code: "max_properties" });
      ok = false;
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === "string" && !Object.hasOwn(value, reqKey)) {
          issues.push({ field: `${fieldPath}.${reqKey}`, code: "missing_required" });
          ok = false;
        }
      }
    }
    if (Object.hasOwn(schema, "propertyNames") && schema.propertyNames !== undefined) {
      const nameSchema = schema.propertyNames as EmbeddedJsonSchema;
      for (const k of keys) {
        if (!validateDraft07Value(k, nameSchema, defs, fieldPath, [], depth + 1)) {
          issues.push({ field: fieldPath, code: "property_names" });
          ok = false;
          break;
        }
      }
    }
    const props = isPlainObject(schema.properties)
      ? (schema.properties as Readonly<Record<string, EmbeddedJsonSchema>>)
      : {};
    const patternEntries: Array<{ readonly regex: RegExp; readonly schema: EmbeddedJsonSchema }> =
      [];
    if (isPlainObject(schema.patternProperties)) {
      for (const pat of Object.keys(schema.patternProperties)) {
        const regex = getCompiledRegex(pat);
        const sub = schema.patternProperties[pat] as EmbeddedJsonSchema | undefined;
        if (regex !== null && sub !== undefined) {
          patternEntries.push({ regex, schema: sub });
        }
      }
    }

    for (const k of keys) {
      const childPath = SAFE_ISSUE_KEY_PATTERN.test(k) ? `${fieldPath}.${k}` : fieldPath;
      let matchedAny = false;
      if (Object.hasOwn(props, k)) {
        matchedAny = true;
        const propSchema = props[k];
        if (
          propSchema !== undefined &&
          !validateDraft07Value(value[k], propSchema, defs, childPath, issues, depth + 1)
        ) {
          ok = false;
        }
      }
      for (const entry of patternEntries) {
        if (entry.regex.test(k)) {
          matchedAny = true;
          if (!validateDraft07Value(value[k], entry.schema, defs, childPath, issues, depth + 1)) {
            ok = false;
          }
        }
      }
      if (!matchedAny) {
        if (schema.additionalProperties === false) {
          issues.push({ field: childPath, code: "additional_property" });
          ok = false;
        } else if (
          Object.hasOwn(schema, "additionalProperties") &&
          schema.additionalProperties !== undefined &&
          schema.additionalProperties !== true
        ) {
          if (
            !validateDraft07Value(
              value[k],
              schema.additionalProperties as EmbeddedJsonSchema,
              defs,
              childPath,
              issues,
              depth + 1,
            )
          ) {
            ok = false;
          }
        }
      }
    }

    if (isPlainObject(schema.dependencies)) {
      for (const depKey of Object.keys(schema.dependencies)) {
        if (!Object.hasOwn(value, depKey)) continue;
        const dep = schema.dependencies[depKey];
        if (Array.isArray(dep)) {
          for (const reqProp of dep) {
            if (typeof reqProp === "string" && !Object.hasOwn(value, reqProp)) {
              issues.push({ field: `${fieldPath}.${reqProp}`, code: "dependencies" });
              ok = false;
            }
          }
        } else if (dep !== undefined) {
          if (
            !validateDraft07Value(
              value,
              dep as EmbeddedJsonSchema,
              defs,
              fieldPath,
              issues,
              depth + 1,
            )
          ) {
            ok = false;
          }
        }
      }
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      if (
        !validateDraft07Value(value, sub as EmbeddedJsonSchema, defs, fieldPath, issues, depth + 1)
      ) {
        ok = false;
      }
    }
  }
  if (Array.isArray(schema.anyOf)) {
    const anyPassed = schema.anyOf.some((sub) =>
      validateDraft07Value(value, sub as EmbeddedJsonSchema, defs, fieldPath, [], depth + 1),
    );
    if (!anyPassed) {
      issues.push({ field: fieldPath, code: "any_of" });
      ok = false;
    }
  }
  if (Array.isArray(schema.oneOf)) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      if (validateDraft07Value(value, sub as EmbeddedJsonSchema, defs, fieldPath, [], depth + 1)) {
        matches += 1;
      }
    }
    if (matches !== 1) {
      issues.push({ field: fieldPath, code: "one_of" });
      ok = false;
    }
  }
  if (Object.hasOwn(schema, "not") && schema.not !== undefined) {
    if (
      validateDraft07Value(value, schema.not as EmbeddedJsonSchema, defs, fieldPath, [], depth + 1)
    ) {
      issues.push({ field: fieldPath, code: "not" });
      ok = false;
    }
  }
  if (Object.hasOwn(schema, "if") && schema.if !== undefined) {
    const ifMatched = validateDraft07Value(
      value,
      schema.if as EmbeddedJsonSchema,
      defs,
      fieldPath,
      [],
      depth + 1,
    );
    if (ifMatched) {
      if (Object.hasOwn(schema, "then") && schema.then !== undefined) {
        if (
          !validateDraft07Value(
            value,
            schema.then as EmbeddedJsonSchema,
            defs,
            fieldPath,
            issues,
            depth + 1,
          )
        ) {
          ok = false;
        }
      }
    } else if (Object.hasOwn(schema, "else") && schema.else !== undefined) {
      if (
        !validateDraft07Value(
          value,
          schema.else as EmbeddedJsonSchema,
          defs,
          fieldPath,
          issues,
          depth + 1,
        )
      ) {
        ok = false;
      }
    }
  }

  return ok;
}

function validateMethodParams(
  method: EmbeddedMethodObject,
  rawParams: unknown,
  defs: Readonly<Record<string, EmbeddedJsonSchema>>,
):
  | { readonly ok: true; readonly params: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly issues: readonly ParamValidationIssue[] } {
  const issues: ParamValidationIssue[] = [];
  let paramObj: Record<string, unknown>;

  if (rawParams === undefined) {
    paramObj = {};
  } else if (Array.isArray(rawParams)) {
    if (rawParams.length > 0 || method.params.length > 0) {
      return { ok: false, issues: [{ field: "params", code: "invalid_params" }] };
    }
    paramObj = {};
  } else if (isPlainObject(rawParams)) {
    paramObj = rawParams;
  } else {
    return { ok: false, issues: [{ field: "params", code: "invalid_params" }] };
  }

  const declared = new Map<string, EmbeddedParamDescriptor>();
  for (const param of method.params) {
    declared.set(param.name, param);
  }

  for (const key of Object.keys(paramObj)) {
    if (!declared.has(key)) {
      issues.push({
        field: SAFE_ISSUE_KEY_PATTERN.test(key) ? key : "params",
        code: "unknown_param",
      });
    }
  }

  for (const param of method.params) {
    if (!Object.hasOwn(paramObj, param.name)) {
      if (param.required === true) {
        issues.push({ field: param.name, code: "missing_required" });
      }
      continue;
    }
    validateDraft07Value(paramObj[param.name], param.schema, defs, param.name, issues);
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, params: paramObj };
}

function safeDecodeUrlPath(rawPath: string): string | null {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return null;
  }
}

function hasForbiddenUrlPath(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd < 0) return true;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const slashIndex = afterScheme.indexOf("/");
  if (slashIndex < 0) return false;
  const rawPath = afterScheme.slice(slashIndex);
  if (
    rawPath.includes("\\") ||
    rawPath.includes("//") ||
    ENCODED_FORBIDDEN_PATH_PATTERN.test(rawPath) ||
    PATH_DOT_SEGMENT_PATTERN.test(rawPath)
  ) {
    return true;
  }
  const decoded = safeDecodeUrlPath(rawPath);
  if (decoded === null) return true;
  return (
    decoded.includes("\\") ||
    decoded.includes("//") ||
    hasAsciiControl(decoded) ||
    PATH_DOT_SEGMENT_PATTERN.test(decoded)
  );
}

function resolveBaseUrl(
  urlSpec: RuntimeUrlSpec,
  allowLoopbackHttp: boolean,
  env: Readonly<Record<string, string | undefined>>,
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly reason: string } {
  let rawUrl: string;
  if (typeof urlSpec === "string") {
    rawUrl = urlSpec;
  } else {
    const resolved = readOwnEnv(env, urlSpec.env);
    if (resolved === undefined || resolved.length === 0) {
      return { ok: false, reason: "missing_env_ref" };
    }
    rawUrl = resolved;
  }

  if (
    rawUrl.length === 0 ||
    utf8ByteLength(rawUrl) > MAX_URL_BYTES ||
    hasUrlControlOrSpace(rawUrl)
  ) {
    return { ok: false, reason: "invalid_url" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "url_credentials_forbidden" };
  }
  if (parsed.search !== "" || parsed.hash !== "" || rawUrl.includes("?") || rawUrl.includes("#")) {
    return { ok: false, reason: "url_query_or_hash_forbidden" };
  }

  if (parsed.protocol === "https:") {
    // Allowed unconditionally.
  } else if (
    parsed.protocol === "http:" &&
    allowLoopbackHttp &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    // Allowed via explicit loopback opt-in.
  } else {
    return { ok: false, reason: "https_required" };
  }

  if (hasForbiddenUrlPath(rawUrl)) {
    return { ok: false, reason: "url_path_traversal_forbidden" };
  }
  const canonical = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  if (hasForbiddenUrlPath(canonical) || utf8ByteLength(canonical) > MAX_URL_BYTES) {
    return { ok: false, reason: "invalid_url" };
  }
  return { ok: true, url: canonical };
}

function currentEuid(): number | undefined {
  return typeof process.geteuid === "function" ? process.geteuid() : undefined;
}

function readCredentialFile(
  filePath: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string } {
  if (filePath.length === 0 || hasNulOrCrlf(filePath)) {
    return { ok: false, reason: "invalid_credential_file_path" };
  }

  const openFlags = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;
  let fd: number;
  try {
    fd = openSync(filePath, openFlags);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "ELOOP") return { ok: false, reason: "credential_file_symlink" };
    if (code === "ENOENT") return { ok: false, reason: "credential_file_missing" };
    return { ok: false, reason: "credential_file_unreadable" };
  }

  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      return { ok: false, reason: "credential_file_not_regular" };
    }
    const euid = currentEuid();
    if (euid !== undefined && st.uid !== euid) {
      return { ok: false, reason: "credential_file_bad_owner" };
    }
    if ((st.mode & 0o7777) !== 0o600) {
      return { ok: false, reason: "credential_file_bad_mode" };
    }
    if (st.size > MAX_CREDENTIAL_FILE_BYTES) {
      return { ok: false, reason: "credential_file_too_large" };
    }

    const buf = Buffer.allocUnsafe(MAX_CREDENTIAL_FILE_BYTES + 1);
    let offset = 0;
    while (offset < buf.length) {
      const n = readSync(fd, buf, offset, buf.length - offset, null);
      if (n <= 0) break;
      offset += n;
    }
    if (offset > MAX_CREDENTIAL_FILE_BYTES) {
      return { ok: false, reason: "credential_file_too_large" };
    }
    if (offset === 0) {
      return { ok: false, reason: "credential_file_empty" };
    }

    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, offset));
    } catch {
      return { ok: false, reason: "credential_file_invalid_utf8" };
    }
    if (text.length === 0) {
      return { ok: false, reason: "credential_file_empty" };
    }
    if (hasNulOrCrlf(text)) {
      return { ok: false, reason: "credential_file_invalid_chars" };
    }
    return { ok: true, value: text };
  } catch {
    return { ok: false, reason: "credential_file_unreadable" };
  } finally {
    try {
      closeSync(fd);
    } catch {
      // Ignore close error after read.
    }
  }
}

function resolveEnvRefValue(
  ref: RuntimeEnvRef,
  env: Readonly<Record<string, string | undefined>>,
  optional: boolean,
):
  | { readonly ok: true; readonly present: true; readonly value: string }
  | { readonly ok: true; readonly present: false }
  | { readonly ok: false; readonly reason: string } {
  if (ref.file_env !== undefined) {
    const filePath = readOwnEnv(env, ref.file_env);
    if (filePath !== undefined) {
      if (filePath.length === 0) {
        return { ok: false, reason: "empty_credential_file_env" };
      }
      const loaded = readCredentialFile(filePath);
      if (!loaded.ok) return loaded;
      return { ok: true, present: true, value: loaded.value };
    }
  }

  if (ref.env !== undefined) {
    const rawVal = readOwnEnv(env, ref.env);
    if (rawVal !== undefined) {
      if (rawVal.length === 0) {
        return { ok: false, reason: "empty_env_ref" };
      }
      return { ok: true, present: true, value: rawVal };
    }
  }

  if (optional) {
    return { ok: true, present: false };
  }
  return { ok: false, reason: "missing_env_ref" };
}

function validateAuthToken(value: string): string | null {
  if (hasNulOrCrlf(value)) return "auth_crlf_forbidden";
  if (
    value.length === 0 ||
    utf8ByteLength(value) > MAX_CREDENTIAL_FILE_BYTES ||
    hasAuthDisallowedChar(value)
  ) {
    return "invalid_auth_value";
  }
  return null;
}

function validateHeaderValue(value: string): string | null {
  if (hasNulOrCrlf(value)) return "header_crlf_forbidden";
  if (
    value.length === 0 ||
    utf8ByteLength(value) > MAX_CREDENTIAL_FILE_BYTES ||
    !isPrintableHeaderValue(value)
  ) {
    return "invalid_header_value";
  }
  return null;
}

type PreparedHook =
  | {
      readonly kind: "write_file_from_field";
      readonly from_field: string;
      readonly targetPath: string;
    }
  | {
      readonly kind: "remove_file";
      readonly targetPath: string;
      readonly ignore_missing: boolean;
    };

function validateHookPathTarget(
  targetPath: string,
  checkExistingMustBeRegularOwned: boolean,
): string | null {
  if (targetPath.length === 0 || hasNulOrCrlf(targetPath)) {
    return "hook_target_path_invalid";
  }
  const parentDir = path.dirname(targetPath);
  try {
    const parentStat = statSync(parentDir);
    if (!parentStat.isDirectory()) {
      return "hook_parent_dir_missing";
    }
  } catch {
    return "hook_parent_dir_missing";
  }

  try {
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      return "hook_target_is_symlink";
    }
    if (checkExistingMustBeRegularOwned) {
      if (!st.isFile()) {
        return "hook_target_not_regular";
      }
      const euid = currentEuid();
      if (euid !== undefined && st.uid !== euid) {
        return "hook_target_bad_owner";
      }
    }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code !== "ENOENT") {
      return "hook_target_unreadable";
    }
  }
  return null;
}

function prepareOperationHooks(
  service: JsonRpcServiceSpec,
  methodName: string,
  env: Readonly<Record<string, string | undefined>>,
):
  | { readonly ok: true; readonly hooks: readonly PreparedHook[] }
  | { readonly ok: false; readonly reason: string } {
  const prepared: PreparedHook[] = [];
  for (const hook of service.after_success) {
    if (hook.operation !== methodName) continue;
    if (hook.kind === "write_file_from_field") {
      const targetPath = readOwnEnv(env, hook.to_file_env);
      if (targetPath === undefined) {
        if (hook.optional_env === true) continue;
        return { ok: false, reason: "hook_target_env_missing" };
      }
      if (targetPath.length === 0) {
        return { ok: false, reason: "hook_target_env_empty" };
      }
      const pathErr = validateHookPathTarget(targetPath, true);
      if (pathErr !== null) return { ok: false, reason: pathErr };
      prepared.push({
        kind: "write_file_from_field",
        from_field: hook.from_field,
        targetPath,
      });
    } else {
      const targetPath = readOwnEnv(env, hook.file_env);
      if (targetPath === undefined) {
        return { ok: false, reason: "hook_target_env_missing" };
      }
      if (targetPath.length === 0) {
        return { ok: false, reason: "hook_target_env_empty" };
      }
      const pathErr = validateHookPathTarget(targetPath, true);
      if (pathErr !== null) return { ok: false, reason: pathErr };
      prepared.push({
        kind: "remove_file",
        targetPath,
        ignore_missing: hook.ignore_missing === true,
      });
    }
  }
  return { ok: true, hooks: prepared };
}

function extractFieldByDottedPath(
  root: unknown,
  dottedField: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string } {
  const segments = dottedField.split(".");
  if (segments.length === 0) return { ok: false, reason: "hook_invalid_field" };
  let cur: unknown = root;
  for (const seg of segments) {
    if (seg.length === 0 || FORBIDDEN_FIELD_SEGMENTS.has(seg)) {
      return { ok: false, reason: "hook_invalid_field" };
    }
    if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) {
      return { ok: false, reason: "hook_field_missing" };
    }
    cur = cur[seg];
  }
  if (typeof cur !== "string") {
    return { ok: false, reason: "hook_field_not_string" };
  }
  if (cur.length === 0 || utf8ByteLength(cur) > MAX_CREDENTIAL_FILE_BYTES || hasNulOrCrlf(cur)) {
    return { ok: false, reason: "hook_field_invalid_value" };
  }
  return { ok: true, value: cur };
}

function writeSecretFileAtomic(targetPath: string, value: string): string | null {
  const preErr = validateHookPathTarget(targetPath, true);
  if (preErr !== null) return preErr;

  const parentDir = path.dirname(targetPath);
  const baseName = path.basename(targetPath);
  const tmpPath = path.join(parentDir, `.${baseName}.tmp-${randomBytes(16).toString("hex")}`);
  const payload = Buffer.from(value, "utf8");
  const createFlags =
    fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW;

  let fd: number | undefined;
  let created = false;
  try {
    fd = openSync(tmpPath, createFlags, 0o600);
    created = true;
    fchmodSync(fd, 0o600);
    let written = 0;
    while (written < payload.length) {
      written += writeSync(fd, payload, written, payload.length - written);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;

    const recheckErr = validateHookPathTarget(targetPath, true);
    if (recheckErr !== null) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup.
      }
      created = false;
      return recheckErr;
    }

    renameSync(tmpPath, targetPath);
    created = false;
    return null;
  } catch {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Best-effort cleanup.
      }
    }
    if (created) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup.
      }
    }
    return "hook_write_failed";
  }
}

function removeRegularOwnedFile(targetPath: string, ignoreMissing: boolean): string | null {
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(targetPath);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "ENOENT") {
      return ignoreMissing ? null : "hook_file_missing";
    }
    return "hook_remove_failed";
  }
  if (st.isSymbolicLink()) return "hook_target_is_symlink";
  if (!st.isFile()) return "hook_target_not_regular";
  const euid = currentEuid();
  if (euid !== undefined && st.uid !== euid) return "hook_target_bad_owner";
  try {
    unlinkSync(targetPath);
    return null;
  } catch {
    return "hook_remove_failed";
  }
}

function runAfterSuccessHooks(hooks: readonly PreparedHook[], resultValue: unknown): string | null {
  for (const hook of hooks) {
    if (hook.kind === "write_file_from_field") {
      const extracted = extractFieldByDottedPath(resultValue, hook.from_field);
      if (!extracted.ok) return extracted.reason;
      const writeErr = writeSecretFileAtomic(hook.targetPath, extracted.value);
      if (writeErr !== null) return writeErr;
    } else {
      const removeErr = removeRegularOwnedFile(hook.targetPath, hook.ignore_missing);
      if (removeErr !== null) return removeErr;
    }
  }
  return null;
}

type PreparedHttpRequest = {
  readonly url: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
};

function encodeQueryValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function buildHttpRequest(
  baseUrl: string,
  methodDef: EmbeddedMethodObject,
  paramsObj: Readonly<Record<string, unknown>>,
  moduleHeaders: Readonly<Record<string, string>>,
  reservedHeaderLower: ReadonlySet<string>,
  userAgent: string,
):
  | { readonly ok: true; readonly request: PreparedHttpRequest }
  | { readonly ok: false; readonly issues: readonly ParamValidationIssue[] } {
  const binding = methodDef["x-http"];
  const pathParams: EmbeddedParamDescriptor[] = [];
  const queryParams: EmbeddedParamDescriptor[] = [];
  const headerParams: EmbeddedParamDescriptor[] = [];
  const bodyParams: EmbeddedParamDescriptor[] = [];

  for (const param of methodDef.params) {
    const loc = param["x-http-in"];
    if (loc === "path") pathParams.push(param);
    else if (loc === "query") queryParams.push(param);
    else if (loc === "header") headerParams.push(param);
    else if (loc === "body") bodyParams.push(param);
  }

  let routePath = binding.path;
  for (const p of pathParams) {
    if (!Object.hasOwn(paramsObj, p.name)) continue;
    const raw = paramsObj[p.name];
    const encoded = encodeURIComponent(
      typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
        ? String(raw)
        : JSON.stringify(raw),
    );
    routePath = routePath.replace(`{${p.name}}`, encoded);
  }

  const finalHeaders: Record<string, string> = {};

  // Non-reserved parameter headers first (reserved names stripped in ANY case).
  for (const p of headerParams) {
    if (reservedHeaderLower.has(p.name.toLowerCase())) continue;
    if (!Object.hasOwn(paramsObj, p.name)) continue;
    const rawVal = paramsObj[p.name];
    const strVal = encodeQueryValue(rawVal);
    if (hasNulOrCrlf(strVal) || !isPrintableHeaderValue(strVal)) {
      return { ok: false, issues: [{ field: p.name, code: "invalid_value" }] };
    }
    finalHeaders[p.name] = strVal;
  }

  // Module-managed headers and Authorization always take precedence.
  for (const [k, v] of Object.entries(moduleHeaders)) {
    finalHeaders[k] = v;
  }
  finalHeaders["user-agent"] = userAgent;
  finalHeaders.accept = "application/json";

  let queryString = "";
  let body: string | undefined;

  if (binding.protocol === "trpc") {
    if (binding.method === "GET") {
      if (queryParams.length === 1 && queryParams[0]?.name === "input") {
        if (Object.hasOwn(paramsObj, "input")) {
          queryString = `?input=${encodeURIComponent(JSON.stringify(paramsObj.input))}`;
        }
      } else if (queryParams.length > 0) {
        const inputObj = Object.create(null) as Record<string, unknown>;
        for (const p of queryParams) {
          if (Object.hasOwn(paramsObj, p.name)) {
            inputObj[p.name] = paramsObj[p.name];
          }
        }
        queryString = `?input=${encodeURIComponent(JSON.stringify(inputObj))}`;
      }
    } else {
      if (bodyParams.length === 0) {
        body = "{}";
      } else if (
        bodyParams.length === 1 &&
        (bodyParams[0]?.name === "input" || bodyParams[0]?.name === "body")
      ) {
        const singleName = bodyParams[0].name;
        body = Object.hasOwn(paramsObj, singleName) ? JSON.stringify(paramsObj[singleName]) : "{}";
      } else {
        const bodyObj = Object.create(null) as Record<string, unknown>;
        for (const p of bodyParams) {
          if (Object.hasOwn(paramsObj, p.name)) {
            bodyObj[p.name] = paramsObj[p.name];
          }
        }
        body = JSON.stringify(bodyObj);
      }
      finalHeaders["content-type"] = "application/json";
    }
  } else {
    const search = new URLSearchParams();
    for (const p of queryParams) {
      if (!Object.hasOwn(paramsObj, p.name)) continue;
      search.set(p.name, encodeQueryValue(paramsObj[p.name]));
    }
    if (search.size > 0) {
      queryString = `?${search.toString()}`;
    }

    if (bodyParams.length === 1 && bodyParams[0]?.name === "body") {
      if (Object.hasOwn(paramsObj, "body")) {
        body = JSON.stringify(paramsObj.body);
        finalHeaders["content-type"] = "application/json";
      }
    } else if (bodyParams.length > 0) {
      const bodyObj = Object.create(null) as Record<string, unknown>;
      let hasAnyBodyProp = false;
      for (const p of bodyParams) {
        if (Object.hasOwn(paramsObj, p.name)) {
          bodyObj[p.name] = paramsObj[p.name];
          hasAnyBodyProp = true;
        }
      }
      if (
        hasAnyBodyProp ||
        binding.method === "POST" ||
        binding.method === "PUT" ||
        binding.method === "PATCH"
      ) {
        body = JSON.stringify(bodyObj);
        finalHeaders["content-type"] = "application/json";
      }
    }
  }

  return {
    ok: true,
    request: {
      url: `${baseUrl}${routePath}${queryString}`,
      method: binding.method,
      headers: finalHeaders,
      ...(body !== undefined ? { body } : {}),
    },
  };
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.cause?.code === "string") return candidate.cause.code;
  return undefined;
}

function isTimeoutOrAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function isBeforeSendNetworkError(error: unknown): boolean {
  const code = errorCodeOf(error);
  if (code !== undefined && BEFORE_SEND_ERROR_CODES.has(code)) {
    return true;
  }
  return false;
}

async function readBoundedResponseBody(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly reason: "response_too_large" | "read_failed";
      readonly error?: unknown;
    }
> {
  if (stream === null) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return { ok: true, bytes: combined };
      }
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "response_too_large" };
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    return { ok: false, reason: "read_failed", error };
  }
}

function extractTrpcErrorCodeKey(bytes: Uint8Array): string | undefined {
  if (bytes.byteLength === 0) return undefined;
  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isPlainObject(parsed) || !Object.hasOwn(parsed, "error")) return undefined;
  const errObj = parsed.error;
  if (!isPlainObject(errObj)) return undefined;
  if (typeof errObj.code !== "number") return undefined;
  if (!Object.hasOwn(errObj, "data") || !isPlainObject(errObj.data)) return undefined;
  const codeKey = errObj.data.code;
  if (typeof codeKey !== "string") return undefined;
  return TRPC_ERROR_CODE_KEY_SET.has(codeKey) ? codeKey : undefined;
}

function badBodyOutcome(
  id: string | number,
  mutating: boolean,
  reason: string,
  status?: number,
): JsonRpcProcessOutcome {
  if (mutating) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.unknown_outcome, "Unknown outcome", {
      reason,
      ...(status !== undefined ? { status } : {}),
      retryable: false,
    });
  }
  return jsonRpcError(id, JSONRPC_ERROR_CODES.invalid_response, "Invalid response", {
    reason,
    ...(status !== undefined ? { status } : {}),
  });
}

function postSendTransportOutcome(
  id: string | number,
  mutating: boolean,
  reason: string,
): JsonRpcProcessOutcome {
  if (mutating) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.unknown_outcome, "Unknown outcome", {
      reason,
      retryable: false,
    });
  }
  return jsonRpcError(id, JSONRPC_ERROR_CODES.unavailable, "Service unavailable", {
    reason,
    retryable: true,
  });
}

/**
 * Processes one single-frame JSON-RPC 2.0 request against a network-module `RuntimeCliSpec`.
 */
export async function handleJsonRpcRequest(
  spec: RuntimeCliSpec,
  args: readonly string[],
  stdinBytes: Uint8Array,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<JsonRpcProcessOutcome> {
  if (stdinBytes.byteLength > MAX_JSONRPC_REQUEST_BYTES) {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.invalid_request, "Request exceeds 1 MiB limit");
  }
  if (stdinBytes.byteLength === 0) {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.parse_error, "Empty stdin");
  }

  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(stdinBytes);
  } catch {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.parse_error, "Invalid UTF-8");
  }

  const trimmedLine = rawText.endsWith("\n") ? rawText.slice(0, -1) : rawText;
  if (trimmedLine.length === 0) {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.parse_error, "Empty request frame");
  }
  if (trimmedLine.includes("\n")) {
    return jsonRpcError(
      null,
      JSONRPC_ERROR_CODES.invalid_request,
      "Multiple frames are not allowed",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedLine);
  } catch {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.parse_error, "Parse error");
  }

  if (Array.isArray(parsed)) {
    return jsonRpcError(
      null,
      JSONRPC_ERROR_CODES.invalid_request,
      "Batch requests are not supported",
    );
  }
  if (!isPlainObject(parsed)) {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.invalid_request, "Request must be an object");
  }
  if (!Object.hasOwn(parsed, "jsonrpc") || parsed.jsonrpc !== "2.0") {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.invalid_request, 'jsonrpc must be "2.0"');
  }
  if (!Object.hasOwn(parsed, "method") || typeof parsed.method !== "string") {
    return jsonRpcError(null, JSONRPC_ERROR_CODES.invalid_request, "method must be a string");
  }
  if (
    Object.hasOwn(parsed, "params") &&
    !isPlainObject(parsed.params) &&
    !Array.isArray(parsed.params)
  ) {
    return jsonRpcError(
      null,
      JSONRPC_ERROR_CODES.invalid_request,
      "params must be an object or array",
    );
  }

  // Notification: valid request object with NO id member -> no stdout, exit 2, execute nothing.
  if (!Object.hasOwn(parsed, "id")) {
    return { exitCode: 2, stdout: "" };
  }

  const rawId = parsed.id;
  if (
    rawId === null ||
    !(typeof rawId === "string" || (typeof rawId === "number" && Number.isSafeInteger(rawId)))
  ) {
    return jsonRpcError(
      null,
      JSONRPC_ERROR_CODES.invalid_request,
      "id must be a string or safe integer",
    );
  }
  const id: string | number = rawId;

  // Selector check BEFORE rpc.discover or any operation lookup.
  let selectedService: JsonRpcServiceSpec | undefined;
  if (spec.packaging === "unbundled") {
    if (args.length === 0 && spec.services.length === 1) {
      selectedService = spec.services[0];
    }
  } else if (args.length === 1) {
    const targetId = args[0];
    selectedService = spec.services.find((svc) => svc.service_id === targetId);
  }
  if (selectedService === undefined) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.method_not_found, "Bad service selector", {
      reason: "bad_selector",
    });
  }

  const method = parsed.method;
  const rawParams = Object.hasOwn(parsed, "params") ? parsed.params : undefined;

  if (method === "rpc.discover") {
    const validDiscoverParams =
      rawParams === undefined ||
      (Array.isArray(rawParams) && rawParams.length === 0) ||
      (isPlainObject(rawParams) && Object.keys(rawParams).length === 0);
    if (!validDiscoverParams) {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.invalid_params, "Invalid params", {
        issues: [{ field: "params", code: "invalid_params" }],
      });
    }
    return jsonRpcSuccess(id, selectedService.document);
  }

  if (method.startsWith("rpc.")) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.method_not_found, "Method not found");
  }

  const methodDef = selectedService.document.methods.find((m) => m.name === method);
  if (methodDef === undefined) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.method_not_found, "Method not found");
  }

  const defs = selectedService.document.components?.schemas ?? {};
  const validatedParams = validateMethodParams(methodDef, rawParams, defs);
  if (!validatedParams.ok) {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.invalid_params, "Invalid params", {
      issues: validatedParams.issues,
    });
  }

  // Pre-send configuration, credential, and hook validation (all failures -> -32092 before send).
  let preparedHttp: PreparedHttpRequest;
  let preparedHooks: readonly PreparedHook[];
  try {
    if (readOwnEnv(env, "NODE_TLS_REJECT_UNAUTHORIZED") === "0") {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
        reason: "tls_verification_disabled",
      });
    }

    const baseUrlRes = resolveBaseUrl(
      selectedService.url,
      selectedService.allow_loopback_http,
      env,
    );
    if (!baseUrlRes.ok) {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
        reason: baseUrlRes.reason,
      });
    }

    const moduleHeaders: Record<string, string> = {};
    const reservedHeaderLower = new Set<string>(ALWAYS_RESERVED_HEADERS);
    for (const headerName of Object.getOwnPropertyNames(selectedService.headers)) {
      reservedHeaderLower.add(headerName.toLowerCase());
      const headerRef = selectedService.headers[headerName];
      if (headerRef === undefined) continue;
      if (headerName.trim().toLowerCase() === "authorization") {
        return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
          reason: "authorization_header_forbidden",
        });
      }
      const resolved = resolveEnvRefValue(headerRef, env, headerRef.optional === true);
      if (!resolved.ok) {
        return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
          reason: resolved.reason,
        });
      }
      if (resolved.present) {
        const valErr = validateHeaderValue(resolved.value);
        if (valErr !== null) {
          return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
            reason: valErr,
          });
        }
        moduleHeaders[headerName] = resolved.value;
      }
    }

    const effectiveAuth: RuntimeEnvRef | null | undefined =
      selectedService.operation_auth !== undefined &&
      Object.hasOwn(selectedService.operation_auth, method)
        ? selectedService.operation_auth[method]
        : selectedService.auth;

    if (effectiveAuth !== undefined && effectiveAuth !== null) {
      const authRes = resolveEnvRefValue(effectiveAuth, env, false);
      if (!authRes.ok) {
        return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
          reason: authRes.reason,
        });
      }
      if (authRes.present) {
        const tokenErr = validateAuthToken(authRes.value);
        if (tokenErr !== null) {
          return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
            reason: tokenErr,
          });
        }
        moduleHeaders.Authorization = `Bearer ${authRes.value}`;
      }
    }

    const hooksPrep = prepareOperationHooks(selectedService, method, env);
    if (!hooksPrep.ok) {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.config_refused, "Config refused", {
        reason: hooksPrep.reason,
      });
    }
    preparedHooks = hooksPrep.hooks;

    const reqBuilt = buildHttpRequest(
      baseUrlRes.url,
      methodDef,
      validatedParams.params,
      moduleHeaders,
      reservedHeaderLower,
      selectedService.user_agent || DEFAULT_USER_AGENT,
    );
    if (!reqBuilt.ok) {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.invalid_params, "Invalid params", {
        issues: reqBuilt.issues,
      });
    }
    preparedHttp = reqBuilt.request;
  } catch {
    return jsonRpcError(id, JSONRPC_ERROR_CODES.internal_error, "Internal error");
  }

  // HTTP send phase: -32603 MUST NEVER be emitted from this point onward.
  const mutating = methodDef["x-rex-mutating"];
  const effectiveTimeoutMs =
    methodDef["x-rex-timeout-ms"] ??
    selectedService.document["x-rex-timeout-ms"] ??
    selectedService.timeout_ms ??
    DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = selectedService.max_response_bytes || DEFAULT_MAX_RESPONSE_BYTES;

  let response: Response;
  try {
    response = await fetch(preparedHttp.url, {
      method: preparedHttp.method,
      headers: preparedHttp.headers,
      ...(preparedHttp.body !== undefined ? { body: preparedHttp.body } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(effectiveTimeoutMs),
    });
  } catch (error) {
    if (isBeforeSendNetworkError(error)) {
      return jsonRpcError(id, JSONRPC_ERROR_CODES.unavailable, "Service unavailable", {
        reason: "connect_failed",
        retryable: true,
      });
    }
    const reason = isTimeoutOrAbortError(error) ? "timeout" : "connection_dropped";
    return postSendTransportOutcome(id, mutating, reason);
  }

  try {
    const status = response.status;

    // Redirects are never followed (redirect: "manual").
    if (status >= 300 && status < 400) {
      void response.body?.cancel().catch(() => {});
      return badBodyOutcome(id, mutating, "redirect_refused", status);
    }

    // HTTP 400..599 errors.
    if (status >= HTTP_STATUS_MIN && status <= HTTP_STATUS_MAX) {
      if (mutating && (status === 502 || status === 504)) {
        void response.body?.cancel().catch(() => {});
        return jsonRpcError(id, JSONRPC_ERROR_CODES.unknown_outcome, "Unknown outcome", {
          reason: "gateway_error",
          status,
          retryable: false,
        });
      }
      let trpcCode: string | undefined;
      if (methodDef["x-http"].protocol === "trpc") {
        const errBody = await readBoundedResponseBody(response.body, maxResponseBytes);
        if (errBody.ok) {
          trpcCode = extractTrpcErrorCodeKey(errBody.bytes);
        }
      } else {
        void response.body?.cancel().catch(() => {});
      }
      return jsonRpcError(id, status, `HTTP ${status}`, {
        status,
        ...(trpcCode !== undefined ? { trpcCode } : {}),
      });
    }

    // Any status outside 2xx is a protocol failure.
    if (status < 200 || status >= 300) {
      void response.body?.cancel().catch(() => {});
      return badBodyOutcome(id, mutating, "unexpected_status", status);
    }

    // 2xx response handling.
    const bodyRead = await readBoundedResponseBody(response.body, maxResponseBytes);
    if (!bodyRead.ok) {
      if (bodyRead.reason === "read_failed") {
        const reason = isTimeoutOrAbortError(bodyRead.error) ? "timeout" : "connection_dropped";
        return postSendTransportOutcome(id, mutating, reason);
      }
      return badBodyOutcome(id, mutating, "response_too_large", status);
    }

    let resultValue: unknown;
    if (methodDef["x-http"].protocol === "rest" && status === 204) {
      resultValue = null;
    } else {
      let parsedBody: unknown;
      try {
        const bodyText = new TextDecoder("utf-8", { fatal: true }).decode(bodyRead.bytes);
        parsedBody = JSON.parse(bodyText);
      } catch {
        return badBodyOutcome(id, mutating, "invalid_json", status);
      }

      if (methodDef["x-http"].protocol === "trpc") {
        if (
          !isPlainObject(parsedBody) ||
          Object.hasOwn(parsedBody, "error") ||
          !Object.hasOwn(parsedBody, "result") ||
          !isPlainObject(parsedBody.result)
        ) {
          return badBodyOutcome(id, mutating, "invalid_trpc_envelope", status);
        }
        const resEnvelope = parsedBody.result;
        if (Object.hasOwn(resEnvelope, "data")) {
          resultValue = resEnvelope.data;
        } else if (Object.keys(resEnvelope).length === 0) {
          resultValue = null;
        } else {
          return badBodyOutcome(id, mutating, "invalid_trpc_envelope", status);
        }
      } else {
        resultValue = parsedBody;
      }
    }

    // Validate result against advertised OpenRPC Draft-07 result schema.
    const resultIssues: ParamValidationIssue[] = [];
    if (!validateDraft07Value(resultValue, methodDef.result.schema, defs, "result", resultIssues)) {
      return badBodyOutcome(id, mutating, "invalid_response_schema", status);
    }

    // Post-2xx after_success hooks (remote change already happened -> -32097 retryable=false).
    if (preparedHooks.length > 0) {
      const hookErr = runAfterSuccessHooks(preparedHooks, resultValue);
      if (hookErr !== null) {
        return jsonRpcError(id, JSONRPC_ERROR_CODES.hook_failed, "Hook failed", {
          reason: hookErr,
          retryable: false,
        });
      }
    }

    return jsonRpcSuccess(id, resultValue);
  } catch {
    return postSendTransportOutcome(id, mutating, "post_send_error");
  }
}

async function readStdinBounded(
  maxBytes: number,
): Promise<{ readonly bytes: Uint8Array; readonly oversize: boolean }> {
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

/**
 * Entry point for an emitted network-module JSON-RPC 2.0 CLI process.
 */
export async function runJsonRpcCli(spec: RuntimeCliSpec): Promise<never> {
  const { bytes, oversize } = await readStdinBounded(MAX_JSONRPC_REQUEST_BYTES);
  const outcome = oversize
    ? jsonRpcError(null, JSONRPC_ERROR_CODES.invalid_request, "Request exceeds 1 MiB limit")
    : await handleJsonRpcRequest(spec, Bun.argv.slice(2), bytes, process.env);
  if (outcome.stdout.length > 0) {
    await Bun.write(Bun.stdout, outcome.stdout);
  }
  process.exit(outcome.exitCode);
}
