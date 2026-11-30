import { z } from "zod";
import type { ServiceInterfaceKind } from "./contract.ts";

export const DEFAULT_INTERFACE: ServiceInterfaceKind = "trpc";
export const DEFAULT_MAX_RESPONSE_BYTES = 65_536;
export const MAX_ALLOWED_RESPONSE_BYTES = 64 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const MAX_TIMEOUT_MS = 300_000;
export const DEFAULT_USER_AGENT = "action-network-client/0.1.0";

const MAX_AUTH_VALUE_BYTES = 4096;
const MAX_HEADER_VALUE_BYTES = 8192;
const MAX_URL_BYTES = 2048;

const UUID_V4_LOWER_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ENV_VAR_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/;
const SERVICE_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ACTION_PREFIX_PATTERN = /^[a-z0-9][a-z0-9_]{0,63}$/;
const BINARY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const OPERATION_KEY_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const SAFE_FIELD_KEY_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const PATH_DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;
const ENCODED_FORBIDDEN_PATH_PATTERN = /%00|%2f|%5c/i;
const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export type ConfigMode = "bundled" | "unbundled";
export type ConfigValidationTarget = "build" | "runtime";

export type ValueOrRefInput = { readonly value: string } | { readonly ref: string };

export type HeaderValueOrRefInput =
  | { readonly value: string }
  | { readonly ref: string; readonly optional?: boolean };

export type UrlInput = string | ValueOrRefInput;

export type ServiceConfigInput = {
  readonly uuid: string;
  readonly name?: string;
  readonly interface?: ServiceInterfaceKind;
  readonly url?: UrlInput;
  readonly allowLoopbackHttp?: boolean;
  readonly auth?: ValueOrRefInput | null;
  readonly operationAuth?: Readonly<Record<string, ValueOrRefInput | null>>;
  readonly headers?: Readonly<Record<string, HeaderValueOrRefInput>>;
  readonly maxResponseBytes?: number;
  readonly timeoutMs?: number;
  readonly actionPrefix?: string;
  readonly binaryName?: string;
  readonly module?: string;
  readonly exportName?: string;
};

export type CleverGirlConfigInput = {
  readonly mode: ConfigMode;
  readonly interface?: ServiceInterfaceKind;
  readonly url?: UrlInput;
  readonly allowLoopbackHttp?: boolean;
  readonly auth?: ValueOrRefInput | null;
  readonly headers?: Readonly<Record<string, HeaderValueOrRefInput>>;
  readonly allowInlineAuthValues?: boolean;
  readonly maxResponseBytes?: number;
  readonly timeoutMs?: number;
  readonly userAgent?: string;
  readonly binaryName?: string;
  readonly services: readonly ServiceConfigInput[];
};

export type ResolvedValueSource =
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "ref"; readonly ref: string };

export type ResolvedHeaderSource =
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "ref"; readonly ref: string; readonly optional: boolean };

export type ResolvedServiceConfig = {
  readonly uuid: string;
  readonly name?: string;
  readonly interface: ServiceInterfaceKind;
  readonly url: ResolvedValueSource;
  readonly allowLoopbackHttp: boolean;
  readonly auth?: ResolvedValueSource;
  readonly operationAuth?: Readonly<Record<string, ResolvedValueSource | null>>;
  readonly headers: Readonly<Record<string, ResolvedHeaderSource>>;
  readonly maxResponseBytes: number;
  readonly timeoutMs: number;
  readonly actionPrefix?: string;
  readonly binaryName?: string;
  readonly module?: string;
  readonly exportName?: string;
};

export type ResolvedConfig = {
  readonly mode: ConfigMode;
  readonly interface: ServiceInterfaceKind;
  readonly allowLoopbackHttp: boolean;
  readonly allowInlineAuthValues: boolean;
  readonly maxResponseBytes: number;
  readonly timeoutMs: number;
  readonly userAgent: string;
  readonly binaryName?: string;
  readonly services: readonly ResolvedServiceConfig[];
};

const REFUSAL_MESSAGES = {
  invalid_config: "Configuration must be a valid object",
  unknown_field: "Unrecognized configuration field",
  invalid_mode: 'Mode must be "bundled" or "unbundled"',
  invalid_interface: 'Interface must be "trpc" or "openapi"',
  empty_services: "Configuration must declare at least one service",
  invalid_service_uuid: "Service uuid must be a canonical lowercase UUIDv4",
  duplicate_service_uuid: "Service uuid must be unique within the configuration",
  invalid_service_name: "Service name must be a lowercase slug",
  duplicate_service_name: "Service name must be unique within the configuration",
  invalid_action_prefix: "Action prefix must contain only lowercase letters, digits, and _",
  invalid_binary_name: "Binary name must be a plain filename without path separators",
  invalid_module_path: "Module path must be a non-empty string without control characters",
  invalid_export_name: "Export name must be a valid JavaScript identifier",
  missing_service_url: "Service requires a url or a top-level url",
  invalid_url: "URL must be a valid absolute URL without control characters",
  https_required: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
  url_credentials_forbidden: "URL must not contain embedded username or password credentials",
  url_query_or_hash_forbidden: "URL must not contain a query string or fragment",
  url_path_traversal_forbidden: "URL path prefix must not contain dot segments or slashes abuse",
  invalid_value_or_ref: "Field must be either { value } or { ref }",
  ambiguous_value_or_ref: "Field must specify either value or ref, never both",
  invalid_env_var_name: "Environment variable name must match [A-Za-z_][A-Za-z0-9_]*",
  invalid_auth_value: "Bearer auth value must be a non-empty token without whitespace or controls",
  auth_crlf_forbidden: "Bearer auth value must not contain CR or LF characters",
  inline_auth_forbidden:
    "Literal { value } auth is forbidden for builds unless allowInlineAuthValues is true",
  authorization_header_forbidden:
    'Header "authorization" is forbidden in headers; configure bearer credentials via auth',
  invalid_header_name: "Header name must be a valid HTTP header token",
  duplicate_header_name: "Duplicate header name differing only in case is forbidden",
  header_crlf_forbidden: "Header value must not contain CR or LF characters",
  invalid_header_value: "Header value must be non-empty printable ASCII within byte limits",
  invalid_operation_name: "Operation name must be a valid identifier",
  invalid_boolean: "Field must be a boolean",
  invalid_max_response_bytes: "maxResponseBytes must be a positive integer within the allowed cap",
  invalid_timeout_ms: "timeoutMs must be a positive integer within the allowed cap",
  invalid_user_agent: "userAgent must be non-empty printable ASCII without CR or LF",
  missing_env_var: "Referenced environment variable is not set",
  tls_verification_disabled: "Refusing request while NODE_TLS_REJECT_UNAUTHORIZED is 0",
} as const;

export type ConfigRefusalCode = keyof typeof REFUSAL_MESSAGES;

export type ConfigRefusal = {
  readonly code: ConfigRefusalCode;
  readonly field: string;
  readonly message: string;
};

export type ConfigValidationResult =
  | { readonly ok: true; readonly config: ResolvedConfig }
  | { readonly ok: false; readonly issues: readonly ConfigRefusal[] };

export type ValidateConfigOptions = {
  readonly target?: ConfigValidationTarget;
};

export type ResolveServiceRequestOptions = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly operation?: string;
};

export type ResolvedServiceRequest = {
  readonly ok: true;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type ResolvedServiceRequestResult =
  | ResolvedServiceRequest
  | { readonly ok: false; readonly issues: readonly ConfigRefusal[] };

type UrlValidationResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: ConfigRefusalCode; readonly message: string };

type RawValueOrRef = {
  readonly kind: "value" | "ref";
  readonly text: string;
  readonly optional: boolean;
};

type ParsedConfig = {
  readonly mode: ConfigMode;
  readonly interface?: ServiceInterfaceKind;
  readonly url?: UrlInput;
  readonly allowLoopbackHttp?: boolean;
  readonly auth?: ValueOrRefInput | null;
  readonly headers?: Record<string, HeaderValueOrRefInput>;
  readonly allowInlineAuthValues?: boolean;
  readonly maxResponseBytes?: number;
  readonly timeoutMs?: number;
  readonly userAgent?: string;
  readonly binaryName?: string;
  readonly services: readonly ParsedService[];
};

type ParsedService = {
  readonly uuid: string;
  readonly name?: string;
  readonly interface?: ServiceInterfaceKind;
  readonly url?: UrlInput;
  readonly allowLoopbackHttp?: boolean;
  readonly auth?: ValueOrRefInput | null;
  readonly operationAuth?: Record<string, ValueOrRefInput | null>;
  readonly headers?: Record<string, HeaderValueOrRefInput>;
  readonly maxResponseBytes?: number;
  readonly timeoutMs?: number;
  readonly actionPrefix?: string;
  readonly binaryName?: string;
  readonly module?: string;
  readonly exportName?: string;
};

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function hasCrlf(value: string): boolean {
  return value.includes("\r") || value.includes("\n");
}

function hasAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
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

function hasUrlControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRefusalCode(value: string): value is ConfigRefusalCode {
  return Object.hasOwn(REFUSAL_MESSAGES, value);
}

function refusal(code: ConfigRefusalCode, field: string): ConfigRefusal {
  return { code, field, message: REFUSAL_MESSAGES[code] };
}

function sanitizeFieldSegment(segment: string): string {
  return SAFE_FIELD_KEY_PATTERN.test(segment) ? segment : "<invalid_key>";
}

function formatFieldPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "$";
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else {
      const text = typeof segment === "string" ? segment : String(segment);
      out += out.length === 0 ? text : `.${text}`;
    }
  }
  return out;
}

function addCodeIssue(
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  code: ConfigRefusalCode,
): void {
  ctx.addIssue({
    code: "custom",
    path: [...path],
    message: code,
  });
}

function safeDecodeSegment(rawPath: string): string | null {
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
  const decoded = safeDecodeSegment(rawPath);
  if (decoded === null) return true;
  return (
    decoded.includes("\\") ||
    decoded.includes("//") ||
    hasAsciiControl(decoded) ||
    PATH_DOT_SEGMENT_PATTERN.test(decoded)
  );
}

/**
 * Validates a pinned, credential-free HTTPS destination URL with optional clean
 * path prefix (e.g. `/trpc`) and explicit opt-in for loopback HTTP.
 */
export function validateDestinationUrl(
  rawUrl: string,
  options: { readonly allowLoopbackHttp?: boolean } = {},
): UrlValidationResult {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    utf8ByteLength(rawUrl) > MAX_URL_BYTES ||
    hasUrlControlOrSpace(rawUrl)
  ) {
    return { ok: false, code: "invalid_url", message: REFUSAL_MESSAGES.invalid_url };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: "invalid_url", message: REFUSAL_MESSAGES.invalid_url };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      code: "url_credentials_forbidden",
      message: REFUSAL_MESSAGES.url_credentials_forbidden,
    };
  }

  if (parsed.search !== "" || parsed.hash !== "" || rawUrl.includes("?") || rawUrl.includes("#")) {
    return {
      ok: false,
      code: "url_query_or_hash_forbidden",
      message: REFUSAL_MESSAGES.url_query_or_hash_forbidden,
    };
  }

  const isHttps = parsed.protocol === "https:";
  const isAllowedLoopback =
    parsed.protocol === "http:" &&
    options.allowLoopbackHttp === true &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isAllowedLoopback) {
    return { ok: false, code: "https_required", message: REFUSAL_MESSAGES.https_required };
  }

  if (hasForbiddenUrlPath(rawUrl)) {
    return {
      ok: false,
      code: "url_path_traversal_forbidden",
      message: REFUSAL_MESSAGES.url_path_traversal_forbidden,
    };
  }

  const strippedPath = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${parsed.origin}${strippedPath}` };
}

function validateAuthTokenString(value: string): ConfigRefusalCode | null {
  if (hasCrlf(value)) return "auth_crlf_forbidden";
  if (
    value.length === 0 ||
    utf8ByteLength(value) > MAX_AUTH_VALUE_BYTES ||
    hasAuthDisallowedChar(value)
  ) {
    return "invalid_auth_value";
  }
  return null;
}

function validateHeaderValueString(value: string): ConfigRefusalCode | null {
  if (hasCrlf(value)) return "header_crlf_forbidden";
  if (
    value.length === 0 ||
    utf8ByteLength(value) > MAX_HEADER_VALUE_BYTES ||
    !isPrintableHeaderValue(value)
  ) {
    return "invalid_header_value";
  }
  return null;
}

function inspectValueOrRef(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  allowOptional: boolean,
): RawValueOrRef | null {
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }

  const hasValue = Object.hasOwn(raw, "value");
  const hasRef = Object.hasOwn(raw, "ref");

  if (hasValue && hasRef) {
    addCodeIssue(ctx, path, "ambiguous_value_or_ref");
    return null;
  }
  if (!hasValue && !hasRef) {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }

  let hasInvalidKey = false;
  for (const key of Object.keys(raw)) {
    if (key === "value" || key === "ref") continue;
    if (allowOptional && hasRef && key === "optional") continue;
    addCodeIssue(ctx, [...path, sanitizeFieldSegment(key)], "unknown_field");
    hasInvalidKey = true;
  }
  if (hasInvalidKey) return null;

  if (hasRef) {
    const refVal = raw.ref;
    if (typeof refVal !== "string" || !ENV_VAR_NAME_PATTERN.test(refVal)) {
      addCodeIssue(ctx, path, "invalid_env_var_name");
      return null;
    }
    const optVal = raw.optional;
    if (optVal !== undefined && typeof optVal !== "boolean") {
      addCodeIssue(ctx, [...path, "optional"], "invalid_boolean");
      return null;
    }
    return { kind: "ref", text: refVal, optional: optVal === true };
  }

  const val = raw.value;
  if (typeof val !== "string") {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }
  return { kind: "value", text: val, optional: false };
}

function validateAuthInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  target: ConfigValidationTarget,
  allowInlineAuthValues: boolean,
): void {
  if (raw === undefined || raw === null) return;
  const parsed = inspectValueOrRef(raw, ctx, path, false);
  if (parsed === null || parsed.kind !== "value") return;

  const tokenError = validateAuthTokenString(parsed.text);
  if (tokenError !== null) {
    addCodeIssue(ctx, path, tokenError);
  }
  if (target === "build" && !allowInlineAuthValues) {
    addCodeIssue(ctx, path, "inline_auth_forbidden");
  }
}

function validateHeadersInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  basePath: readonly (string | number)[],
): void {
  if (raw === undefined) return;
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, basePath, "invalid_config");
    return;
  }

  const seenLower = new Set<string>();
  for (const key of Object.keys(raw)) {
    const trimmedLower = key.trim().toLowerCase();
    if (trimmedLower === "authorization") {
      addCodeIssue(ctx, [...basePath, "authorization"], "authorization_header_forbidden");
      continue;
    }
    if (!HEADER_NAME_PATTERN.test(key) || FORBIDDEN_RECORD_KEYS.has(key)) {
      addCodeIssue(ctx, basePath, "invalid_header_name");
      continue;
    }
    const lower = key.toLowerCase();
    if (seenLower.has(lower)) {
      addCodeIssue(ctx, [...basePath, key], "duplicate_header_name");
      continue;
    }
    seenLower.add(lower);

    const parsed = inspectValueOrRef(raw[key], ctx, [...basePath, key], true);
    if (parsed !== null && parsed.kind === "value") {
      const valueError = validateHeaderValueString(parsed.text);
      if (valueError !== null) {
        addCodeIssue(ctx, [...basePath, key], valueError);
      }
    }
  }
}

function validateUrlInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  allowLoopbackHttp: boolean,
): void {
  if (raw === undefined) return;
  if (typeof raw === "string") {
    const check = validateDestinationUrl(raw, { allowLoopbackHttp });
    if (!check.ok) addCodeIssue(ctx, path, check.code);
    return;
  }
  const parsed = inspectValueOrRef(raw, ctx, path, false);
  if (parsed === null || parsed.kind !== "value") return;
  const check = validateDestinationUrl(parsed.text, { allowLoopbackHttp });
  if (!check.ok) addCodeIssue(ctx, path, check.code);
}

function validateOperationAuthInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  basePath: readonly (string | number)[],
  target: ConfigValidationTarget,
  allowInlineAuthValues: boolean,
): void {
  if (raw === undefined) return;
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, basePath, "invalid_config");
    return;
  }
  for (const opKey of Object.keys(raw)) {
    if (!OPERATION_KEY_PATTERN.test(opKey) || FORBIDDEN_RECORD_KEYS.has(opKey)) {
      addCodeIssue(ctx, basePath, "invalid_operation_name");
      continue;
    }
    validateAuthInput(raw[opKey], ctx, [...basePath, opKey], target, allowInlineAuthValues);
  }
}

const ConfigModeSchema = z.enum(["bundled", "unbundled"], {
  error: "invalid_mode",
});

const ServiceInterfaceSchema = z.enum(["trpc", "openapi"], {
  error: "invalid_interface",
});

const StrictBooleanSchema = z.boolean({ error: "invalid_boolean" });

const MaxResponseBytesSchema = z
  .number({ error: "invalid_max_response_bytes" })
  .int({ error: "invalid_max_response_bytes" })
  .min(1, { error: "invalid_max_response_bytes" })
  .max(MAX_ALLOWED_RESPONSE_BYTES, { error: "invalid_max_response_bytes" });

const TimeoutMsSchema = z
  .number({ error: "invalid_timeout_ms" })
  .int({ error: "invalid_timeout_ms" })
  .min(1, { error: "invalid_timeout_ms" })
  .max(MAX_TIMEOUT_MS, { error: "invalid_timeout_ms" });

const ServiceInputSchema = z
  .object({
    uuid: z
      .string({ error: "invalid_service_uuid" })
      .regex(UUID_V4_LOWER_PATTERN, { error: "invalid_service_uuid" }),
    name: z
      .string({ error: "invalid_service_name" })
      .regex(SERVICE_NAME_PATTERN, { error: "invalid_service_name" })
      .optional(),
    interface: ServiceInterfaceSchema.optional(),
    url: z.unknown().optional(),
    allowLoopbackHttp: StrictBooleanSchema.optional(),
    auth: z.unknown().optional(),
    operationAuth: z.unknown().optional(),
    headers: z.unknown().optional(),
    maxResponseBytes: MaxResponseBytesSchema.optional(),
    timeoutMs: TimeoutMsSchema.optional(),
    actionPrefix: z
      .string({ error: "invalid_action_prefix" })
      .regex(ACTION_PREFIX_PATTERN, { error: "invalid_action_prefix" })
      .optional(),
    binaryName: z
      .string({ error: "invalid_binary_name" })
      .regex(BINARY_NAME_PATTERN, { error: "invalid_binary_name" })
      .optional(),
    module: z
      .string({ error: "invalid_module_path" })
      .min(1, { error: "invalid_module_path" })
      .max(512, { error: "invalid_module_path" })
      .refine((v) => !hasAsciiControl(v), { error: "invalid_module_path" })
      .optional(),
    exportName: z
      .string({ error: "invalid_export_name" })
      .regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/, { error: "invalid_export_name" })
      .optional(),
  })
  .strict();

export const ConfigInputSchema = z
  .object({
    mode: ConfigModeSchema,
    interface: ServiceInterfaceSchema.optional(),
    url: z.unknown().optional(),
    allowLoopbackHttp: StrictBooleanSchema.optional(),
    auth: z.unknown().optional(),
    headers: z.unknown().optional(),
    allowInlineAuthValues: StrictBooleanSchema.optional(),
    maxResponseBytes: MaxResponseBytesSchema.optional(),
    timeoutMs: TimeoutMsSchema.optional(),
    userAgent: z
      .string({ error: "invalid_user_agent" })
      .min(1, { error: "invalid_user_agent" })
      .max(256, { error: "invalid_user_agent" })
      .refine((v) => !hasCrlf(v) && isPrintableHeaderValue(v), {
        error: "invalid_user_agent",
      })
      .optional(),
    binaryName: z
      .string({ error: "invalid_binary_name" })
      .regex(BINARY_NAME_PATTERN, { error: "invalid_binary_name" })
      .optional(),
    services: z
      .array(ServiceInputSchema, { error: "empty_services" })
      .min(1, { error: "empty_services" }),
  })
  .strict();

function createConfigValidatorSchema(target: ConfigValidationTarget) {
  return ConfigInputSchema.superRefine((data, ctx) => {
    const allowInline = data.allowInlineAuthValues === true;
    const topLoopback = data.allowLoopbackHttp === true;

    validateUrlInput(data.url, ctx, ["url"], topLoopback);
    validateAuthInput(data.auth, ctx, ["auth"], target, allowInline);
    validateHeadersInput(data.headers, ctx, ["headers"]);

    const seenUuids = new Set<string>();
    const seenNames = new Set<string>();

    for (let i = 0; i < data.services.length; i += 1) {
      const service = data.services[i];
      if (service === undefined) continue;

      if (seenUuids.has(service.uuid)) {
        addCodeIssue(ctx, ["services", i, "uuid"], "duplicate_service_uuid");
      } else {
        seenUuids.add(service.uuid);
      }

      if (service.name !== undefined) {
        if (seenNames.has(service.name)) {
          addCodeIssue(ctx, ["services", i, "name"], "duplicate_service_name");
        } else {
          seenNames.add(service.name);
        }
      }

      const effectiveLoopback = service.allowLoopbackHttp ?? topLoopback;
      if (service.url !== undefined) {
        validateUrlInput(service.url, ctx, ["services", i, "url"], effectiveLoopback);
      } else if (data.url === undefined) {
        addCodeIssue(ctx, ["services", i, "url"], "missing_service_url");
      } else if (service.allowLoopbackHttp === false && topLoopback) {
        validateUrlInput(data.url, ctx, ["services", i, "url"], false);
      }

      validateAuthInput(service.auth, ctx, ["services", i, "auth"], target, allowInline);
      validateOperationAuthInput(
        service.operationAuth,
        ctx,
        ["services", i, "operationAuth"],
        target,
        allowInline,
      );
      validateHeadersInput(service.headers, ctx, ["services", i, "headers"]);
    }
  });
}

function toConfigRefusals(zodError: z.ZodError): ConfigRefusal[] {
  const out: ConfigRefusal[] = [];
  for (const issue of zodError.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        out.push(
          refusal("unknown_field", formatFieldPath([...issue.path, sanitizeFieldSegment(key)])),
        );
      }
      continue;
    }

    const code: ConfigRefusalCode = isRefusalCode(issue.message) ? issue.message : "invalid_config";
    out.push(refusal(code, formatFieldPath(issue.path)));
  }
  return out;
}

function normalizeUrlSource(input: UrlInput, allowLoopbackHttp: boolean): ResolvedValueSource {
  if (typeof input === "string") {
    const validated = validateDestinationUrl(input, { allowLoopbackHttp });
    return { kind: "value", value: validated.ok ? validated.url : input };
  }
  if ("ref" in input) {
    return { kind: "ref", ref: input.ref };
  }
  const validated = validateDestinationUrl(input.value, { allowLoopbackHttp });
  return { kind: "value", value: validated.ok ? validated.url : input.value };
}

function normalizeAuthSource(
  input: ValueOrRefInput | null | undefined,
): ResolvedValueSource | undefined {
  if (input === undefined || input === null) return undefined;
  return "ref" in input ? { kind: "ref", ref: input.ref } : { kind: "value", value: input.value };
}

function normalizeHeaderSource(input: HeaderValueOrRefInput): ResolvedHeaderSource {
  if ("ref" in input) {
    return { kind: "ref", ref: input.ref, optional: input.optional === true };
  }
  return { kind: "value", value: input.value };
}

function mergeHeaders(
  general: Readonly<Record<string, HeaderValueOrRefInput>> | undefined,
  perService: Readonly<Record<string, HeaderValueOrRefInput>> | undefined,
): Readonly<Record<string, ResolvedHeaderSource>> {
  const byLower = new Map<
    string,
    { readonly name: string; readonly source: ResolvedHeaderSource }
  >();
  if (general !== undefined) {
    for (const [name, source] of Object.entries(general)) {
      byLower.set(name.toLowerCase(), { name, source: normalizeHeaderSource(source) });
    }
  }
  if (perService !== undefined) {
    for (const [name, source] of Object.entries(perService)) {
      byLower.set(name.toLowerCase(), { name, source: normalizeHeaderSource(source) });
    }
  }
  const merged: Record<string, ResolvedHeaderSource> = {};
  for (const entry of byLower.values()) {
    merged[entry.name] = entry.source;
  }
  return merged;
}

function normalizeOperationAuth(
  raw: Readonly<Record<string, ValueOrRefInput | null>> | undefined,
): Readonly<Record<string, ResolvedValueSource | null>> | undefined {
  if (raw === undefined) return undefined;
  const out: Record<string, ResolvedValueSource | null> = {};
  for (const [opName, source] of Object.entries(raw)) {
    out[opName] = source === null ? null : (normalizeAuthSource(source) ?? null);
  }
  return out;
}

function normalizeConfig(parsed: ParsedConfig): ResolvedConfig {
  const topInterface = parsed.interface ?? DEFAULT_INTERFACE;
  const topLoopback = parsed.allowLoopbackHttp === true;
  const topMaxResponseBytes = parsed.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const topTimeoutMs = parsed.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const topAuth = normalizeAuthSource(parsed.auth);

  const services: ResolvedServiceConfig[] = parsed.services.map((service) => {
    const allowLoopbackHttp = service.allowLoopbackHttp ?? topLoopback;
    const rawUrl = (service.url ?? parsed.url) as UrlInput;
    const effectiveAuth =
      service.auth === null
        ? undefined
        : service.auth !== undefined
          ? normalizeAuthSource(service.auth)
          : topAuth;
    const operationAuth = normalizeOperationAuth(service.operationAuth);

    return {
      uuid: service.uuid,
      ...(service.name !== undefined ? { name: service.name } : {}),
      interface: service.interface ?? topInterface,
      url: normalizeUrlSource(rawUrl, allowLoopbackHttp),
      allowLoopbackHttp,
      ...(effectiveAuth !== undefined ? { auth: effectiveAuth } : {}),
      ...(operationAuth !== undefined ? { operationAuth } : {}),
      headers: mergeHeaders(parsed.headers, service.headers),
      maxResponseBytes: service.maxResponseBytes ?? topMaxResponseBytes,
      timeoutMs: service.timeoutMs ?? topTimeoutMs,
      ...(service.actionPrefix !== undefined ? { actionPrefix: service.actionPrefix } : {}),
      ...(service.binaryName !== undefined ? { binaryName: service.binaryName } : {}),
      ...(service.module !== undefined ? { module: service.module } : {}),
      ...(service.exportName !== undefined ? { exportName: service.exportName } : {}),
    };
  });

  return {
    mode: parsed.mode,
    interface: topInterface,
    allowLoopbackHttp: topLoopback,
    allowInlineAuthValues: parsed.allowInlineAuthValues === true,
    maxResponseBytes: topMaxResponseBytes,
    timeoutMs: topTimeoutMs,
    userAgent: parsed.userAgent ?? DEFAULT_USER_AGENT,
    ...(parsed.binaryName !== undefined ? { binaryName: parsed.binaryName } : {}),
    services,
  };
}

/** Type-checking identity helper for TypeScript configuration files. */
export function defineConfig(config: CleverGirlConfigInput): CleverGirlConfigInput {
  return config;
}

/**
 * Validates and normalizes a clever-girl build or runtime configuration using Zod v4.
 * Defaults to `target: "build"`, which refuses literal `{ value }` auth unless
 * `allowInlineAuthValues: true`. Refusals return short codes and field names only,
 * never echoing offending values.
 */
export function validateConfig(
  input: unknown,
  options: ValidateConfigOptions = {},
): ConfigValidationResult {
  const target: ConfigValidationTarget = options.target ?? "build";
  const parsed = createConfigValidatorSchema(target).safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: toConfigRefusals(parsed.error) };
  }
  return { ok: true, config: normalizeConfig(parsed.data as ParsedConfig) };
}

/**
 * Verifies that a resolved configuration is safe to bake into a compiled client binary
 * or generated Lua actions (refusing inline `{ value }` auth unless explicitly allowed).
 */
export function assertConfigSafeForBuild(
  config: ResolvedConfig,
): { readonly ok: true } | { readonly ok: false; readonly issues: readonly ConfigRefusal[] } {
  if (config.allowInlineAuthValues) return { ok: true };

  const issues: ConfigRefusal[] = [];
  for (let i = 0; i < config.services.length; i += 1) {
    const service = config.services[i];
    if (service === undefined) continue;
    if (service.auth?.kind === "value") {
      issues.push(refusal("inline_auth_forbidden", `services[${i}].auth`));
    }
    if (service.operationAuth !== undefined) {
      for (const [opName, source] of Object.entries(service.operationAuth)) {
        if (source?.kind === "value") {
          issues.push(refusal("inline_auth_forbidden", `services[${i}].operationAuth.${opName}`));
        }
      }
    }
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

function resolveServiceAuthSource(
  service: ResolvedServiceConfig,
  operation: string | undefined,
): ResolvedValueSource | undefined {
  if (
    operation !== undefined &&
    service.operationAuth !== undefined &&
    Object.hasOwn(service.operationAuth, operation)
  ) {
    const opOverride = service.operationAuth[operation];
    return opOverride === null || opOverride === undefined ? undefined : opOverride;
  }
  return service.auth;
}

/**
 * Resolves a validated service configuration against runtime environment variables,
 * re-enforcing URL pinning, header CRLF/Authorization prohibitions, and TLS checks.
 */
export function resolveServiceRequestConfig(
  service: ResolvedServiceConfig,
  options: ResolveServiceRequestOptions = {},
): ResolvedServiceRequestResult {
  const env = options.env ?? process.env;
  const issues: ConfigRefusal[] = [];

  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    issues.push(refusal("tls_verification_disabled", "env.NODE_TLS_REJECT_UNAUTHORIZED"));
  }

  let resolvedUrl = "";
  if (service.url.kind === "value") {
    const check = validateDestinationUrl(service.url.value, {
      allowLoopbackHttp: service.allowLoopbackHttp,
    });
    if (check.ok) {
      resolvedUrl = check.url;
    } else {
      issues.push(refusal(check.code, "url"));
    }
  } else {
    const rawEnvUrl = env[service.url.ref];
    if (rawEnvUrl === undefined || rawEnvUrl.length === 0) {
      issues.push(refusal("missing_env_var", "url"));
    } else {
      const check = validateDestinationUrl(rawEnvUrl, {
        allowLoopbackHttp: service.allowLoopbackHttp,
      });
      if (check.ok) {
        resolvedUrl = check.url;
      } else {
        issues.push(refusal(check.code, "url"));
      }
    }
  }

  const headers: Record<string, string> = {};
  for (const [name, source] of Object.entries(service.headers)) {
    if (name.trim().toLowerCase() === "authorization") {
      issues.push(refusal("authorization_header_forbidden", "headers.authorization"));
      continue;
    }
    if (!HEADER_NAME_PATTERN.test(name) || FORBIDDEN_RECORD_KEYS.has(name)) {
      issues.push(refusal("invalid_header_name", "headers"));
      continue;
    }

    if (source.kind === "value") {
      const err = validateHeaderValueString(source.value);
      if (err !== null) {
        issues.push(refusal(err, `headers.${name}`));
      } else {
        headers[name] = source.value;
      }
    } else {
      const rawVal = env[source.ref];
      if (rawVal === undefined || rawVal.length === 0) {
        if (!source.optional) {
          issues.push(refusal("missing_env_var", `headers.${name}`));
        }
      } else {
        const err = validateHeaderValueString(rawVal);
        if (err !== null) {
          issues.push(refusal(err, `headers.${name}`));
        } else {
          headers[name] = rawVal;
        }
      }
    }
  }

  const authSource = resolveServiceAuthSource(service, options.operation);
  if (authSource !== undefined) {
    if (authSource.kind === "value") {
      const err = validateAuthTokenString(authSource.value);
      if (err !== null) {
        issues.push(refusal(err, "auth"));
      } else {
        headers.Authorization = `Bearer ${authSource.value}`;
      }
    } else {
      const rawToken = env[authSource.ref];
      if (rawToken === undefined || rawToken.length === 0) {
        issues.push(refusal("missing_env_var", "auth"));
      } else {
        const err = validateAuthTokenString(rawToken);
        if (err !== null) {
          issues.push(refusal(err, "auth"));
        } else {
          headers.Authorization = `Bearer ${rawToken}`;
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, url: resolvedUrl, headers };
}
