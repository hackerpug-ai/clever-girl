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
  duplicate_binary_name:
    "Program name must be unique across unbundled services, ignoring letter case",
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

/** HTTPS is always permitted; loopback HTTP needs an own `allowLoopbackHttp: true`. */
type UrlTransport = "https" | "loopback_http";

type ParsedDestinationUrl =
  | { readonly ok: true; readonly url: string; readonly transport: UrlTransport }
  | { readonly ok: false; readonly code: ConfigRefusalCode };

type UrlSourceInput =
  | { readonly kind: "value"; readonly value: string; readonly transport: UrlTransport }
  | { readonly kind: "ref"; readonly ref: string };

type HeaderNameRefusal = { readonly code: ConfigRefusalCode; readonly segment?: string };

type RawValueOrRef =
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "ref"; readonly ref: string; readonly optional: boolean };

type EnvLookupResult =
  | { readonly state: "missing" }
  | { readonly state: "present"; readonly value: string }
  | { readonly state: "non_string" };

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

function readOwnProperty(obj: unknown, key: string): unknown {
  if (!isPlainObject(obj) || !Object.hasOwn(obj, key)) return undefined;
  return obj[key];
}

function readOwnBooleanProperty(obj: unknown, key: string): boolean | undefined {
  const value = readOwnProperty(obj, key);
  return typeof value === "boolean" ? value : undefined;
}

function readOwnTrueFlag(obj: unknown, key: string): boolean {
  return readOwnProperty(obj, key) === true;
}

function copyOwnObject(raw: Record<string, unknown>): Record<string, unknown> {
  const copy = Object.create(null) as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(raw)) {
    copy[key] = raw[key];
  }
  return copy;
}

function sanitizeResolvedServiceInput(input: unknown): unknown {
  if (!isPlainObject(input)) return input;
  return copyOwnObject(input);
}

function sanitizeConfigInput(input: unknown): unknown {
  if (!isPlainObject(input)) return input;
  const rootCopy = copyOwnObject(input);
  if (Object.hasOwn(rootCopy, "services") && Array.isArray(rootCopy.services)) {
    const rawServices = rootCopy.services;
    const sanitizedServices: unknown[] = [];
    for (let i = 0; i < rawServices.length; i += 1) {
      if (!Object.hasOwn(rawServices, i)) {
        sanitizedServices.push(undefined);
        continue;
      }
      const entry: unknown = rawServices[i];
      sanitizedServices.push(isPlainObject(entry) ? copyOwnObject(entry) : entry);
    }
    rootCopy.services = sanitizedServices;
  }
  return rootCopy;
}

function isRefusalCode(value: string): value is ConfigRefusalCode {
  return Object.hasOwn(REFUSAL_MESSAGES, value);
}

export function refusal(code: ConfigRefusalCode, field: string): ConfigRefusal {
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
 * The single parse and normalization step for every destination URL: config
 * values (shared or per service), runtime literals and resolved environment
 * references. Both the raw input and the canonical URL it produces must fit the
 * 2048-byte cap. Returns the canonical URL with its transport; loopback
 * permission is applied per consumer by `transportRefusal`.
 */
function parseDestinationUrl(rawUrl: unknown): ParsedDestinationUrl {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    utf8ByteLength(rawUrl) > MAX_URL_BYTES ||
    hasUrlControlOrSpace(rawUrl)
  ) {
    return { ok: false, code: "invalid_url" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: "invalid_url" };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, code: "url_credentials_forbidden" };
  }
  if (parsed.search !== "" || parsed.hash !== "" || rawUrl.includes("?") || rawUrl.includes("#")) {
    return { ok: false, code: "url_query_or_hash_forbidden" };
  }

  let transport: UrlTransport;
  if (parsed.protocol === "https:") {
    transport = "https";
  } else if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    transport = "loopback_http";
  } else {
    return { ok: false, code: "https_required" };
  }

  if (hasForbiddenUrlPath(rawUrl)) {
    return { ok: false, code: "url_path_traversal_forbidden" };
  }

  const canonical = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  if (hasForbiddenUrlPath(canonical)) {
    return { ok: false, code: "url_path_traversal_forbidden" };
  }
  if (utf8ByteLength(canonical) > MAX_URL_BYTES) {
    return { ok: false, code: "invalid_url" };
  }
  return { ok: true, url: canonical, transport };
}

function transportRefusal(
  transport: UrlTransport,
  allowLoopbackHttp: boolean,
): ConfigRefusalCode | null {
  return transport === "loopback_http" && !allowLoopbackHttp ? "https_required" : null;
}

/**
 * Validates a pinned, credential-free HTTPS destination URL with optional clean
 * path prefix (e.g. `/trpc`) and explicit opt-in for loopback HTTP.
 */
export function validateDestinationUrl(
  rawUrl: string,
  options: { readonly allowLoopbackHttp?: boolean } = {},
): UrlValidationResult {
  const parsed = parseDestinationUrl(rawUrl);
  if (!parsed.ok) {
    return { ok: false, code: parsed.code, message: REFUSAL_MESSAGES[parsed.code] };
  }
  const code = transportRefusal(parsed.transport, readOwnTrueFlag(options, "allowLoopbackHttp"));
  if (code !== null) return { ok: false, code, message: REFUSAL_MESSAGES[code] };
  return { ok: true, url: parsed.url };
}

/**
 * Name-only header rules shared by raw config validation and the runtime
 * resolver. Callers run it on every own string name before reading the value.
 */
function refuseHeaderName(name: string, seenLower: Set<string>): HeaderNameRefusal | null {
  if (name.trim().toLowerCase() === "authorization") {
    return { code: "authorization_header_forbidden", segment: "authorization" };
  }
  if (!HEADER_NAME_PATTERN.test(name) || FORBIDDEN_RECORD_KEYS.has(name)) {
    return { code: "invalid_header_name" };
  }
  const lower = name.toLowerCase();
  if (seenLower.has(lower)) return { code: "duplicate_header_name", segment: name };
  seenLower.add(lower);
  return null;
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
  for (const key of Object.getOwnPropertyNames(raw)) {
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
    const optVal = Object.hasOwn(raw, "optional") ? raw.optional : undefined;
    if (optVal !== undefined && typeof optVal !== "boolean") {
      addCodeIssue(ctx, [...path, "optional"], "invalid_boolean");
      return null;
    }
    return { kind: "ref", ref: refVal, optional: optVal === true };
  }

  const val = raw.value;
  if (typeof val !== "string") {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }
  return { kind: "value", value: val };
}

function validateAndNormalizeAuthInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  target: ConfigValidationTarget,
  allowInlineAuthValues: boolean,
): ResolvedValueSource | undefined {
  if (raw === undefined || raw === null) return undefined;
  const parsed = inspectValueOrRef(raw, ctx, path, false);
  if (parsed === null) return undefined;
  if (parsed.kind === "ref") {
    return { kind: "ref", ref: parsed.ref };
  }

  const tokenError = validateAuthTokenString(parsed.value);
  if (tokenError !== null) {
    addCodeIssue(ctx, path, tokenError);
  }
  if (target === "build" && !allowInlineAuthValues) {
    addCodeIssue(ctx, path, "inline_auth_forbidden");
  }
  return { kind: "value", value: parsed.value };
}

function validateAndNormalizeHeadersInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  basePath: readonly (string | number)[],
): Readonly<Record<string, ResolvedHeaderSource>> {
  const normalized: Record<string, ResolvedHeaderSource> = {};
  if (raw === undefined) return normalized;
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, basePath, "invalid_config");
    return normalized;
  }

  const seenLower = new Set<string>();
  for (const key of Object.getOwnPropertyNames(raw)) {
    const nameRefusal = refuseHeaderName(key, seenLower);
    if (nameRefusal !== null) {
      const { code, segment } = nameRefusal;
      addCodeIssue(ctx, segment === undefined ? basePath : [...basePath, segment], code);
      continue;
    }

    const parsed = inspectValueOrRef(raw[key], ctx, [...basePath, key], true);
    if (parsed === null) continue;
    if (parsed.kind === "ref") {
      normalized[key] = { kind: "ref", ref: parsed.ref, optional: parsed.optional };
      continue;
    }
    const valueError = validateHeaderValueString(parsed.value);
    if (valueError !== null) {
      addCodeIssue(ctx, [...basePath, key], valueError);
      continue;
    }
    normalized[key] = { kind: "value", value: parsed.value };
  }
  return normalized;
}

/** Parses a config `url` (string, `{ value }` or `{ ref }`) once, before any permission check. */
function inspectUrlInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
): UrlSourceInput | undefined {
  if (raw === undefined) return undefined;
  let literal: unknown = raw;
  if (typeof raw !== "string") {
    const parsed = inspectValueOrRef(raw, ctx, path, false);
    if (parsed === null) return undefined;
    if (parsed.kind === "ref") return { kind: "ref", ref: parsed.ref };
    literal = parsed.value;
  }
  const check = parseDestinationUrl(literal);
  if (!check.ok) {
    addCodeIssue(ctx, path, check.code);
    return undefined;
  }
  return { kind: "value", value: check.url, transport: check.transport };
}

/** Applies one consumer's effective loopback permission to an already parsed URL. */
function permitUrlForConsumer(
  source: UrlSourceInput | undefined,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  allowLoopbackHttp: boolean,
): ResolvedValueSource | undefined {
  if (source === undefined || source.kind === "ref") return source;
  const code = transportRefusal(source.transport, allowLoopbackHttp);
  if (code !== null) {
    addCodeIssue(ctx, path, code);
    return undefined;
  }
  return { kind: "value", value: source.value };
}

function validateAndNormalizeOperationAuthInput(
  raw: unknown,
  ctx: z.RefinementCtx,
  basePath: readonly (string | number)[],
  target: ConfigValidationTarget,
  allowInlineAuthValues: boolean,
): Readonly<Record<string, ResolvedValueSource | null>> | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, basePath, "invalid_config");
    return undefined;
  }
  const normalized: Record<string, ResolvedValueSource | null> = {};
  for (const opKey of Object.getOwnPropertyNames(raw)) {
    if (!OPERATION_KEY_PATTERN.test(opKey) || FORBIDDEN_RECORD_KEYS.has(opKey)) {
      addCodeIssue(ctx, basePath, "invalid_operation_name");
      continue;
    }
    const entry = raw[opKey];
    if (entry === null) {
      normalized[opKey] = null;
      continue;
    }
    const resolved = validateAndNormalizeAuthInput(
      entry,
      ctx,
      [...basePath, opKey],
      target,
      allowInlineAuthValues,
    );
    normalized[opKey] = resolved ?? null;
  }
  return normalized;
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

const ServiceUuidSchema = z
  .string({ error: "invalid_service_uuid" })
  .regex(UUID_V4_LOWER_PATTERN, { error: "invalid_service_uuid" });

const ServiceNameSchema = z
  .string({ error: "invalid_service_name" })
  .regex(SERVICE_NAME_PATTERN, { error: "invalid_service_name" });

const ActionPrefixSchema = z
  .string({ error: "invalid_action_prefix" })
  .regex(ACTION_PREFIX_PATTERN, { error: "invalid_action_prefix" });

const BinaryNameSchema = z
  .string({ error: "invalid_binary_name" })
  .regex(BINARY_NAME_PATTERN, { error: "invalid_binary_name" });

const ModulePathSchema = z
  .string({ error: "invalid_module_path" })
  .min(1, { error: "invalid_module_path" })
  .max(512, { error: "invalid_module_path" })
  .refine((v) => !hasAsciiControl(v), { error: "invalid_module_path" });

const ExportNameSchema = z
  .string({ error: "invalid_export_name" })
  .regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/, { error: "invalid_export_name" });

const ServiceInputSchema = z
  .object({
    uuid: ServiceUuidSchema,
    name: ServiceNameSchema.optional(),
    interface: ServiceInterfaceSchema.optional(),
    url: z.unknown().optional(),
    allowLoopbackHttp: StrictBooleanSchema.optional(),
    auth: z.unknown().optional(),
    operationAuth: z.unknown().optional(),
    headers: z.unknown().optional(),
    maxResponseBytes: MaxResponseBytesSchema.optional(),
    timeoutMs: TimeoutMsSchema.optional(),
    actionPrefix: ActionPrefixSchema.optional(),
    binaryName: BinaryNameSchema.optional(),
    module: ModulePathSchema.optional(),
    exportName: ExportNameSchema.optional(),
  })
  .strict();

const ConfigInputSchema = z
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
    binaryName: BinaryNameSchema.optional(),
    services: z
      .array(ServiceInputSchema, { error: "empty_services" })
      .min(1, { error: "empty_services" }),
  })
  .strict();

function inspectResolvedSource(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  options: {
    readonly allowOptional: boolean;
    readonly invalidLiteralValueCode: ConfigRefusalCode;
  },
): RawValueOrRef | null {
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }

  const kind = Object.hasOwn(raw, "kind") ? raw.kind : undefined;
  if (kind !== "value" && kind !== "ref") {
    addCodeIssue(ctx, path, "invalid_value_or_ref");
    return null;
  }

  const hasValue = Object.hasOwn(raw, "value");
  const hasRef = Object.hasOwn(raw, "ref");
  if (hasValue && hasRef) {
    addCodeIssue(ctx, path, "ambiguous_value_or_ref");
    return null;
  }

  let hasInvalidKey = false;
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (key === "kind") continue;
    if (kind === "value" && key === "value") continue;
    if (kind === "ref" && (key === "ref" || (options.allowOptional && key === "optional"))) {
      continue;
    }
    addCodeIssue(ctx, [...path, sanitizeFieldSegment(key)], "unknown_field");
    hasInvalidKey = true;
  }
  if (hasInvalidKey) return null;

  if (kind === "ref") {
    const refVal = hasRef ? raw.ref : undefined;
    if (typeof refVal !== "string" || !ENV_VAR_NAME_PATTERN.test(refVal)) {
      addCodeIssue(ctx, path, "invalid_env_var_name");
      return null;
    }
    if (options.allowOptional) {
      const optVal = Object.hasOwn(raw, "optional") ? raw.optional : undefined;
      if (typeof optVal !== "boolean") {
        addCodeIssue(ctx, [...path, "optional"], "invalid_boolean");
        return null;
      }
      return { kind: "ref", ref: refVal, optional: optVal };
    }
    return { kind: "ref", ref: refVal, optional: false };
  }

  const val = hasValue ? raw.value : undefined;
  if (typeof val !== "string") {
    addCodeIssue(ctx, path, options.invalidLiteralValueCode);
    return null;
  }
  return { kind: "value", value: val };
}

function inspectResolvedUrlSource(
  raw: unknown,
  ctx: z.RefinementCtx,
  allowLoopbackHttp: boolean,
): ResolvedValueSource | undefined {
  if (raw === undefined) {
    addCodeIssue(ctx, ["url"], "missing_service_url");
    return undefined;
  }
  const parsed = inspectResolvedSource(raw, ctx, ["url"], {
    allowOptional: false,
    invalidLiteralValueCode: "invalid_url",
  });
  if (parsed === null) return undefined;
  if (parsed.kind === "ref") {
    return { kind: "ref", ref: parsed.ref };
  }
  const check = parseDestinationUrl(parsed.value);
  if (!check.ok) {
    addCodeIssue(ctx, ["url"], check.code);
    return undefined;
  }
  const transportErr = transportRefusal(check.transport, allowLoopbackHttp);
  if (transportErr !== null) {
    addCodeIssue(ctx, ["url"], transportErr);
    return undefined;
  }
  return { kind: "value", value: check.url };
}

function inspectResolvedAuthSource(
  raw: unknown,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
): ResolvedValueSource | undefined {
  if (raw === undefined) return undefined;
  const parsed = inspectResolvedSource(raw, ctx, path, {
    allowOptional: false,
    invalidLiteralValueCode: "invalid_value_or_ref",
  });
  if (parsed === null) return undefined;
  if (parsed.kind === "ref") {
    return { kind: "ref", ref: parsed.ref };
  }
  const err = validateAuthTokenString(parsed.value);
  if (err !== null) {
    addCodeIssue(ctx, path, err);
    return undefined;
  }
  return { kind: "value", value: parsed.value };
}

function inspectResolvedOperationAuth(
  raw: unknown,
  ctx: z.RefinementCtx,
): Readonly<Record<string, ResolvedValueSource | null>> | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, ["operationAuth"], "invalid_config");
    return undefined;
  }
  const normalized: Record<string, ResolvedValueSource | null> = {};
  for (const opKey of Object.getOwnPropertyNames(raw)) {
    if (!OPERATION_KEY_PATTERN.test(opKey) || FORBIDDEN_RECORD_KEYS.has(opKey)) {
      addCodeIssue(ctx, ["operationAuth"], "invalid_operation_name");
      continue;
    }
    const entry = raw[opKey];
    if (entry === null) {
      normalized[opKey] = null;
      continue;
    }
    if (entry === undefined) {
      addCodeIssue(ctx, ["operationAuth", opKey], "invalid_value_or_ref");
      continue;
    }
    const resolved = inspectResolvedAuthSource(entry, ctx, ["operationAuth", opKey]);
    if (resolved !== undefined) {
      normalized[opKey] = resolved;
    }
  }
  return normalized;
}

function inspectResolvedHeaders(
  raw: unknown,
  ctx: z.RefinementCtx,
): Readonly<Record<string, ResolvedHeaderSource>> {
  const normalized: Record<string, ResolvedHeaderSource> = {};
  if (!isPlainObject(raw)) {
    addCodeIssue(ctx, ["headers"], "invalid_config");
    return normalized;
  }
  const names = Object.getOwnPropertyNames(raw);
  const seenLower = new Set<string>();
  let hasNameRefusal = false;
  for (const name of names) {
    const nameRefusal = refuseHeaderName(name, seenLower);
    if (nameRefusal !== null) {
      const { code, segment } = nameRefusal;
      addCodeIssue(ctx, segment === undefined ? ["headers"] : ["headers", segment], code);
      hasNameRefusal = true;
    }
  }
  if (hasNameRefusal) return normalized;

  for (const name of names) {
    const parsed = inspectResolvedSource(raw[name], ctx, ["headers", name], {
      allowOptional: true,
      invalidLiteralValueCode: "invalid_value_or_ref",
    });
    if (parsed === null) continue;
    if (parsed.kind === "ref") {
      normalized[name] = { kind: "ref", ref: parsed.ref, optional: parsed.optional };
      continue;
    }
    const valueError = validateHeaderValueString(parsed.value);
    if (valueError !== null) {
      addCodeIssue(ctx, ["headers", name], valueError);
      continue;
    }
    normalized[name] = { kind: "value", value: parsed.value };
  }
  return normalized;
}

const ResolvedServiceBaseSchema = z
  .object({
    uuid: ServiceUuidSchema,
    name: ServiceNameSchema.optional(),
    interface: ServiceInterfaceSchema,
    url: z.unknown(),
    allowLoopbackHttp: StrictBooleanSchema.optional(),
    auth: z.unknown().optional(),
    operationAuth: z.unknown().optional(),
    headers: z.unknown(),
    maxResponseBytes: MaxResponseBytesSchema,
    timeoutMs: TimeoutMsSchema,
    actionPrefix: ActionPrefixSchema.optional(),
    binaryName: BinaryNameSchema.optional(),
    module: ModulePathSchema.optional(),
    exportName: ExportNameSchema.optional(),
  })
  .strict();

const ResolvedServiceSchema = ResolvedServiceBaseSchema.transform(
  (data, ctx): ResolvedServiceConfig => {
    const allowLoopbackHttp = data.allowLoopbackHttp === true;
    const url = inspectResolvedUrlSource(data.url, ctx, allowLoopbackHttp);
    const headers = inspectResolvedHeaders(data.headers, ctx);
    const auth = inspectResolvedAuthSource(data.auth, ctx, ["auth"]);
    const operationAuth = inspectResolvedOperationAuth(data.operationAuth, ctx);

    return {
      uuid: data.uuid,
      ...(data.name !== undefined ? { name: data.name } : {}),
      interface: data.interface,
      url: url ?? { kind: "value", value: "" },
      allowLoopbackHttp,
      ...(auth !== undefined ? { auth } : {}),
      ...(operationAuth !== undefined ? { operationAuth } : {}),
      headers,
      maxResponseBytes: data.maxResponseBytes,
      timeoutMs: data.timeoutMs,
      ...(data.actionPrefix !== undefined ? { actionPrefix: data.actionPrefix } : {}),
      ...(data.binaryName !== undefined ? { binaryName: data.binaryName } : {}),
      ...(data.module !== undefined ? { module: data.module } : {}),
      ...(data.exportName !== undefined ? { exportName: data.exportName } : {}),
    };
  },
);

function mergeResolvedHeaders(
  general: Readonly<Record<string, ResolvedHeaderSource>>,
  perService: Readonly<Record<string, ResolvedHeaderSource>>,
): Readonly<Record<string, ResolvedHeaderSource>> {
  const byLower = new Map<
    string,
    { readonly name: string; readonly source: ResolvedHeaderSource }
  >();
  for (const [name, source] of Object.entries(general)) {
    byLower.set(name.toLowerCase(), { name, source });
  }
  for (const [name, source] of Object.entries(perService)) {
    byLower.set(name.toLowerCase(), { name, source });
  }
  const merged: Record<string, ResolvedHeaderSource> = {};
  for (const entry of byLower.values()) {
    merged[entry.name] = entry.source;
  }
  return merged;
}

function createConfigValidatorSchema(target: ConfigValidationTarget) {
  return ConfigInputSchema.transform((data, ctx): ResolvedConfig => {
    const topInterface = data.interface ?? DEFAULT_INTERFACE;
    const allowInline = readOwnBooleanProperty(data, "allowInlineAuthValues") === true;
    const topLoopback = readOwnBooleanProperty(data, "allowLoopbackHttp") === true;
    const topMaxResponseBytes = data.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const topTimeoutMs = data.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const hasOptedInSharedUrlConsumer =
      data.url !== undefined &&
      data.services.some(
        (service) =>
          service !== undefined &&
          service.url === undefined &&
          readOwnBooleanProperty(service, "allowLoopbackHttp") === true,
      );

    // A shared URL is parsed once. When no consumer may use its transport, it is
    // refused on `url`; otherwise each consumer's own permission is checked below.
    const parsedTopUrl = inspectUrlInput(data.url, ctx, ["url"]);
    const anyConsumerMayUse = topLoopback || hasOptedInSharedUrlConsumer;
    const rootPermitted = permitUrlForConsumer(parsedTopUrl, ctx, ["url"], anyConsumerMayUse);
    const sharedUrl = rootPermitted === undefined ? undefined : parsedTopUrl;
    const topAuth = validateAndNormalizeAuthInput(data.auth, ctx, ["auth"], target, allowInline);
    const topHeaders = validateAndNormalizeHeadersInput(data.headers, ctx, ["headers"]);

    const seenUuids = new Set<string>();
    const seenNames = new Set<string>();
    const resolvedServices: ResolvedServiceConfig[] = [];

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

      const serviceLoopback = readOwnBooleanProperty(service, "allowLoopbackHttp");
      const effectiveLoopback = serviceLoopback ?? topLoopback;
      if (service.url === undefined && data.url === undefined) {
        addCodeIssue(ctx, ["services", i, "url"], "missing_service_url");
      }
      const resolvedUrl = permitUrlForConsumer(
        service.url !== undefined
          ? inspectUrlInput(service.url, ctx, ["services", i, "url"])
          : sharedUrl,
        ctx,
        ["services", i, "url"],
        effectiveLoopback,
      );

      const serviceAuth = validateAndNormalizeAuthInput(
        service.auth,
        ctx,
        ["services", i, "auth"],
        target,
        allowInline,
      );
      const effectiveAuth =
        service.auth === null ? undefined : service.auth !== undefined ? serviceAuth : topAuth;

      const operationAuth = validateAndNormalizeOperationAuthInput(
        service.operationAuth,
        ctx,
        ["services", i, "operationAuth"],
        target,
        allowInline,
      );
      const serviceHeaders = validateAndNormalizeHeadersInput(service.headers, ctx, [
        "services",
        i,
        "headers",
      ]);

      resolvedServices.push({
        uuid: service.uuid,
        ...(service.name !== undefined ? { name: service.name } : {}),
        interface: service.interface ?? topInterface,
        url: resolvedUrl ?? { kind: "value", value: "" },
        allowLoopbackHttp: effectiveLoopback,
        ...(effectiveAuth !== undefined ? { auth: effectiveAuth } : {}),
        ...(operationAuth !== undefined ? { operationAuth } : {}),
        headers: mergeResolvedHeaders(topHeaders, serviceHeaders),
        maxResponseBytes: service.maxResponseBytes ?? topMaxResponseBytes,
        timeoutMs: service.timeoutMs ?? topTimeoutMs,
        ...(service.actionPrefix !== undefined ? { actionPrefix: service.actionPrefix } : {}),
        ...(service.binaryName !== undefined ? { binaryName: service.binaryName } : {}),
        ...(service.module !== undefined ? { module: service.module } : {}),
        ...(service.exportName !== undefined ? { exportName: service.exportName } : {}),
      });
    }

    return {
      mode: data.mode,
      interface: topInterface,
      allowLoopbackHttp: topLoopback,
      allowInlineAuthValues: allowInline,
      maxResponseBytes: topMaxResponseBytes,
      timeoutMs: topTimeoutMs,
      userAgent: data.userAgent ?? DEFAULT_USER_AGENT,
      ...(data.binaryName !== undefined ? { binaryName: data.binaryName } : {}),
      services: resolvedServices,
    };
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
  const rawTarget = readOwnProperty(options, "target");
  const target: ConfigValidationTarget = rawTarget === "runtime" ? "runtime" : "build";
  const sanitizedInput = sanitizeConfigInput(input);
  const parsed = createConfigValidatorSchema(target).safeParse(sanitizedInput);
  if (!parsed.success) {
    return { ok: false, issues: toConfigRefusals(parsed.error) };
  }
  return { ok: true, config: parsed.data };
}

/**
 * Verifies that a resolved configuration is safe to bake into a compiled client binary
 * or generated Lua actions (refusing inline `{ value }` auth unless explicitly allowed).
 */
export function assertConfigSafeForBuild(
  config: ResolvedConfig,
): { readonly ok: true } | { readonly ok: false; readonly issues: readonly ConfigRefusal[] } {
  if (readOwnTrueFlag(config, "allowInlineAuthValues")) return { ok: true };

  const issues: ConfigRefusal[] = [];
  for (let i = 0; i < config.services.length; i += 1) {
    const service = config.services[i];
    if (service === undefined) continue;
    if (service.auth?.kind === "value") {
      issues.push(refusal("inline_auth_forbidden", `services[${i}].auth`));
    }
    if (isPlainObject(service.operationAuth)) {
      for (const opName of Object.getOwnPropertyNames(service.operationAuth)) {
        const source = service.operationAuth[opName];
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

function readOwnEnvEntry(env: Readonly<Record<string, unknown>>, name: string): EnvLookupResult {
  if (!Object.hasOwn(env, name)) return { state: "missing" };
  const raw = env[name];
  if (raw === undefined || raw === "") return { state: "missing" };
  if (typeof raw !== "string") return { state: "non_string" };
  return { state: "present", value: raw };
}

/**
 * Re-checks a validated service against the private strict validated-service
 * schema before any environment lookup, URL building or header handling, then
 * resolves runtime environment references and enforces TLS checks.
 */
export function resolveServiceRequestConfig(
  service: ResolvedServiceConfig,
  options: ResolveServiceRequestOptions = {},
): ResolvedServiceRequestResult {
  // No field of a validated service has a symbol key, so every own symbol key is
  // unknown. Check before the strict schema copy, which lists string keys only,
  // and before any environment read.
  if (isPlainObject(service) && Object.getOwnPropertySymbols(service).length > 0) {
    return { ok: false, issues: [refusal("unknown_field", "<invalid_key>")] };
  }
  const parsedService = ResolvedServiceSchema.safeParse(sanitizeResolvedServiceInput(service));
  if (!parsedService.success) {
    return { ok: false, issues: toConfigRefusals(parsedService.error) };
  }
  const validatedService = parsedService.data;

  const rawEnv = readOwnProperty(options, "env");
  const env: Readonly<Record<string, unknown>> = isPlainObject(rawEnv) ? rawEnv : process.env;
  const rawOperation = readOwnProperty(options, "operation");
  const operation = typeof rawOperation === "string" ? rawOperation : undefined;
  const allowLoopbackHttp = validatedService.allowLoopbackHttp;
  const issues: ConfigRefusal[] = [];

  const tlsSetting = readOwnEnvEntry(env, "NODE_TLS_REJECT_UNAUTHORIZED");
  if (tlsSetting.state === "present" && tlsSetting.value === "0") {
    issues.push(refusal("tls_verification_disabled", "env.NODE_TLS_REJECT_UNAUTHORIZED"));
  }

  let resolvedUrl = "";
  if (validatedService.url.kind === "value") {
    resolvedUrl = validatedService.url.value;
  } else {
    const envUrl = readOwnEnvEntry(env, validatedService.url.ref);
    if (envUrl.state === "missing") {
      issues.push(refusal("missing_env_var", "url"));
    } else if (envUrl.state === "non_string") {
      issues.push(refusal("invalid_url", "url"));
    } else {
      const check = validateDestinationUrl(envUrl.value, { allowLoopbackHttp });
      if (check.ok) {
        resolvedUrl = check.url;
      } else {
        issues.push(refusal(check.code, "url"));
      }
    }
  }

  const headers: Record<string, string> = {};
  for (const [name, source] of Object.entries(validatedService.headers)) {
    if (source.kind === "value") {
      headers[name] = source.value;
    } else {
      const envHeader = readOwnEnvEntry(env, source.ref);
      if (envHeader.state === "missing") {
        if (!source.optional) {
          issues.push(refusal("missing_env_var", `headers.${name}`));
        }
      } else if (envHeader.state === "non_string") {
        issues.push(refusal("invalid_header_value", `headers.${name}`));
      } else {
        const err = validateHeaderValueString(envHeader.value);
        if (err !== null) {
          issues.push(refusal(err, `headers.${name}`));
        } else {
          headers[name] = envHeader.value;
        }
      }
    }
  }

  const authSource = resolveServiceAuthSource(validatedService, operation);
  if (authSource !== undefined) {
    if (authSource.kind === "value") {
      headers.Authorization = `Bearer ${authSource.value}`;
    } else {
      const envAuth = readOwnEnvEntry(env, authSource.ref);
      if (envAuth.state === "missing") {
        issues.push(refusal("missing_env_var", "auth"));
      } else if (envAuth.state === "non_string") {
        issues.push(refusal("invalid_auth_value", "auth"));
      } else {
        const err = validateAuthTokenString(envAuth.value);
        if (err !== null) {
          issues.push(refusal(err, "auth"));
        } else {
          headers.Authorization = `Bearer ${envAuth.value}`;
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, url: resolvedUrl, headers };
}
