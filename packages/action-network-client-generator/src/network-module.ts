import { chmod, lstat, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { resolveCompileArgs } from "./builder.ts";
import { validateDestinationUrl } from "./config.ts";
import {
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  type EmbeddedOpenRpcDocument,
  type JsonRpcServiceSpec,
  type RuntimeAfterSuccessHook,
  type RuntimeCliSpec,
  type RuntimeEnvRef,
  type RuntimeHeaderRef,
  type RuntimeUrlSpec,
} from "./jsonrpc-cli.ts";
import {
  emitOpenRpcFromFile,
  type OpenRpcDocument,
  type OpenRpcInfoInput,
} from "./openrpc-emitter.ts";

/**
 * Network ActionModule implementing the `clever-girl-module/v1` protocol.
 *
 * Translates OpenAPI (3.0/3.1/`@hono/zod-openapi`/`@trpc/openapi`) and tRPC v11 router
 * contracts into OpenRPC 1.4.1 documents and self-contained JSON-RPC 2.0 CLIs in
 * `unbundled` (one CLI per service) or `bundled` (one shared router CLI) packaging.
 * Contains zero service-specific logic and never reads runtime credential values.
 */

export const MODULE_PROTOCOL_VERSION = "clever-girl-module/v1" as const;

const ENV_VAR_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const SERVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BINARY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PLAIN_FILENAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/;
const OPERATION_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
const COMPILE_TARGET_PATTERN = /^[a-z0-9-]+$/;
const EXPORT_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const CONTROL_OR_NUL_PATTERN = /[\0\r\n]/;
const FIELD_SEGMENT_PATTERN = /^[A-Za-z0-9_$-]{1,64}$/;
const TS_IDENTIFIER_KEY_PATTERN = /^(?:[A-Za-z_$][A-Za-z0-9_$]*|0|[1-9][0-9]*)$/;
const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_COMPILE_MS = 180_000;
const MAX_TIMEOUT_MS = 300_000;
const MAX_ALLOWED_RESPONSE_BYTES = 64 * 1024 * 1024;

export type NetworkModuleIssue = {
  readonly pointer: string;
  readonly code: string;
  readonly message: string;
};

export class NetworkModuleError extends Error {
  readonly issues: readonly NetworkModuleIssue[];

  constructor(message: string, issues: readonly NetworkModuleIssue[] = []) {
    super(message);
    this.name = "NetworkModuleError";
    this.issues = issues;
  }
}

export type ModuleServiceEntry = {
  readonly service_id: string;
  readonly openrpc_path: string;
  readonly command: string;
  readonly argv_prefix: readonly string[];
  readonly env_ref_groups: readonly (readonly string[])[];
  readonly method_env_ref_groups: Readonly<Record<string, readonly (readonly string[])[]>>;
  readonly watch_paths: readonly string[];
};

export type ModuleRequest = {
  readonly protocol: typeof MODULE_PROTOCOL_VERSION;
  readonly mode: "generate" | "check";
  readonly input_id: string;
  readonly config_dir: string;
  readonly release: boolean;
  readonly module_config: Readonly<Record<string, unknown>>;
};

export type ModuleResponse = {
  readonly protocol: typeof MODULE_PROTOCOL_VERSION;
  readonly services: readonly ModuleServiceEntry[];
  readonly drifted_files: readonly string[];
};

export type NormalizedNetworkServiceConfig = {
  readonly service_id: string;
  readonly source: {
    readonly kind: "openapi" | "trpc";
    readonly path: string;
    readonly exportName?: string;
    readonly trpcOpenApi: boolean;
  };
  readonly url: RuntimeUrlSpec;
  readonly allow_loopback_http: boolean;
  readonly auth?: RuntimeEnvRef | null;
  readonly operation_auth?: Readonly<Record<string, RuntimeEnvRef | null>>;
  readonly headers: Readonly<Record<string, RuntimeHeaderRef>>;
  readonly after_success: readonly RuntimeAfterSuccessHook[];
  readonly binary_name?: string;
  readonly openrpc_file: string;
  readonly info?: Partial<OpenRpcInfoInput>;
  readonly timeout_ms: number;
  readonly explicit_timeout_ms?: number;
  readonly max_response_bytes: number;
  readonly category?: string;
};

export type NormalizedNetworkModuleConfig = {
  readonly packaging: "unbundled" | "bundled";
  readonly runtime_import: "inline" | "package";
  readonly target: string;
  readonly dist_dir?: string;
  readonly binary_name?: string;
  readonly compile: boolean;
  readonly compile_target?: string;
  readonly command_strategy?: "install-prefix" | "path-lookup" | "relative-to-lua" | "explicit";
  readonly user_agent: string;
  readonly services: readonly NormalizedNetworkServiceConfig[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasPathTraversalSegment(value: string): boolean {
  return value.split(/[/\\]/).includes("..");
}

function isPrintableHeaderText(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code !== 0x09 && (code < 0x20 || code > 0x7e)) return false;
  }
  return true;
}

function escapePointerSegment(seg: PropertyKey): string {
  return String(seg).replace(/~/g, "~0").replace(/\//g, "~1");
}

function formatPointer(segments: readonly PropertyKey[]): string {
  if (segments.length === 0) return "/";
  return `/${segments.map(escapePointerSegment).join("/")}`;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sanitizeKeySegment(key: string): string {
  return /^[A-Za-z0-9_.-]{1,64}$/.test(key) ? key : "<invalid_key>";
}

// Private closed Zod schemas (never exported from the package).

const SafePathSchema = z
  .string()
  .min(1)
  .refine((v) => !CONTROL_OR_NUL_PATTERN.test(v), "Path must not contain NUL or CR/LF");

const SafeTokenSchema = z
  .string()
  .min(1)
  .refine((v) => !CONTROL_OR_NUL_PATTERN.test(v), "Token must not contain NUL or CR/LF")
  .refine((v) => !v.startsWith("-"), 'Token must not start with "-"')
  .refine((v) => !hasPathTraversalSegment(v), 'Token must not contain ".." path traversal');

const EnvVarNameSchema = z
  .string()
  .regex(ENV_VAR_NAME_PATTERN, "Environment variable name must match ^[A-Z_][A-Z0-9_]*$");

const EnvRefGroupSchema = z.array(EnvVarNameSchema).min(1);

const ModuleRequestSchema = z.strictObject({
  protocol: z.literal(MODULE_PROTOCOL_VERSION),
  mode: z.enum(["generate", "check"]),
  input_id: z.string().min(1),
  config_dir: SafePathSchema,
  release: z.boolean().default(false),
  module_config: z.record(z.string(), z.unknown()),
});

const ModuleServiceEntrySchema = z.strictObject({
  service_id: SafeTokenSchema,
  openrpc_path: SafePathSchema,
  command: SafeTokenSchema,
  argv_prefix: z.array(SafeTokenSchema),
  env_ref_groups: z.array(EnvRefGroupSchema),
  method_env_ref_groups: z.record(z.string().min(1), z.array(EnvRefGroupSchema)),
  watch_paths: z.array(SafePathSchema),
});

const ModuleResponseSchema = z.strictObject({
  protocol: z.literal(MODULE_PROTOCOL_VERSION),
  services: z.array(ModuleServiceEntrySchema).min(1),
  drifted_files: z.array(SafePathSchema).default([]),
});

const EnvRefSchema = z
  .strictObject({
    env: EnvVarNameSchema.optional(),
    file_env: EnvVarNameSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.env === undefined && val.file_env === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Credential reference must specify env, file_env, or both",
      });
    }
  });

const HeaderEnvRefSchema = z
  .strictObject({
    env: EnvVarNameSchema.optional(),
    file_env: EnvVarNameSchema.optional(),
    optional: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.env === undefined && val.file_env === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Header reference must specify env, file_env, or both",
      });
    }
  });

const UrlEnvRefSchema = z.strictObject({
  env: EnvVarNameSchema,
});

const UrlConfigSchema = z.union([z.string().min(1), UrlEnvRefSchema]);

const DottedFieldPathSchema = z.string().superRefine((val, ctx) => {
  if (val.length === 0 || CONTROL_OR_NUL_PATTERN.test(val)) {
    ctx.addIssue({ code: "custom", message: "from_field must be a non-empty dotted path" });
    return;
  }
  const segments = val.split(".");
  for (const seg of segments) {
    if (seg.length === 0) {
      ctx.addIssue({ code: "custom", message: "from_field must not contain empty segments" });
      return;
    }
    if (FORBIDDEN_RECORD_KEYS.has(seg)) {
      ctx.addIssue({
        code: "custom",
        message: `from_field segment "${seg}" is forbidden`,
      });
      return;
    }
    if (!FIELD_SEGMENT_PATTERN.test(seg)) {
      ctx.addIssue({ code: "custom", message: "from_field contains invalid characters" });
      return;
    }
  }
});

const OperationNameSchema = z
  .string()
  .regex(OPERATION_NAME_PATTERN, "Operation name must match OpenRPC method naming rules");

const WriteFileHookSchema = z.strictObject({
  kind: z.literal("write_file_from_field"),
  operation: OperationNameSchema,
  from_field: DottedFieldPathSchema,
  to_file_env: EnvVarNameSchema,
  mode: z.literal("0600").default("0600"),
  optional_env: z.boolean().optional(),
});

const RemoveFileHookSchema = z.strictObject({
  kind: z.literal("remove_file"),
  operation: OperationNameSchema,
  file_env: EnvVarNameSchema,
  ignore_missing: z.boolean().optional(),
});

const AfterSuccessHookSchema = z.discriminatedUnion("kind", [
  WriteFileHookSchema,
  RemoveFileHookSchema,
]);

const SourceSpecSchema = z
  .strictObject({
    kind: z.enum(["openapi", "trpc"]),
    path: SafePathSchema,
    export: z.string().regex(EXPORT_NAME_PATTERN).optional(),
    export_name: z.string().regex(EXPORT_NAME_PATTERN).optional(),
    trpc_openapi: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.export !== undefined && val.export_name !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["export_name"],
        message: "Specify either export or export_name, not both",
      });
    }
    if (val.trpc_openapi === true && val.kind !== "openapi") {
      ctx.addIssue({
        code: "custom",
        path: ["trpc_openapi"],
        message: 'trpc_openapi is only allowed when source.kind is "openapi"',
      });
    }
  });

const InfoSpecSchema = z.strictObject({
  title: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
});

const BinaryNameSchema = z
  .string()
  .regex(BINARY_NAME_PATTERN, "binary_name must be a plain filename without path separators");

const OpenRpcFilenameSchema = z
  .string()
  .regex(PLAIN_FILENAME_PATTERN, "openrpc_file must be a plain filename without path separators");

const TimeoutMsSchema = z.number().int().min(1).max(MAX_TIMEOUT_MS);
const MaxResponseBytesSchema = z.number().int().min(1).max(MAX_ALLOWED_RESPONSE_BYTES);
const UserAgentSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (v) => !CONTROL_OR_NUL_PATTERN.test(v) && isPrintableHeaderText(v),
    "user_agent must be printable ASCII without CR or LF",
  );

const ServiceEntrySchema = z.strictObject({
  source: SourceSpecSchema,
  url: UrlConfigSchema.optional(),
  allow_loopback_http: z.boolean().optional(),
  auth: z.union([EnvRefSchema, z.null()]).optional(),
  operation_auth: z.unknown().optional(),
  headers: z.unknown().optional(),
  after_success: z.array(AfterSuccessHookSchema).optional(),
  binary_name: BinaryNameSchema.optional(),
  openrpc_file: OpenRpcFilenameSchema.optional(),
  info: InfoSpecSchema.optional(),
  timeout_ms: TimeoutMsSchema.optional(),
  max_response_bytes: MaxResponseBytesSchema.optional(),
  category: z.string().min(1).optional(),
});

const TopLevelModuleConfigSchema = z.strictObject({
  packaging: z.enum(["unbundled", "bundled"]).default("unbundled"),
  runtime_import: z.enum(["inline", "package"]).default("inline"),
  target: SafePathSchema,
  dist_dir: SafePathSchema.optional(),
  binary_name: BinaryNameSchema.optional(),
  compile: z.boolean().default(false),
  compile_target: z.string().regex(COMPILE_TARGET_PATTERN).optional(),
  command_strategy: z
    .enum(["install-prefix", "path-lookup", "relative-to-lua", "explicit"])
    .optional(),
  allow_loopback_http: z.boolean().default(false),
  timeout_ms: TimeoutMsSchema.optional(),
  max_response_bytes: MaxResponseBytesSchema.optional(),
  user_agent: UserAgentSchema.optional(),
  category: z.string().min(1).optional(),
  url: UrlConfigSchema.optional(),
  auth: z.union([EnvRefSchema, z.null()]).optional(),
  headers: z.unknown().optional(),
  // Single-service shorthand fields (mutually exclusive with services map)
  service_id: z.string().regex(SERVICE_ID_PATTERN).optional(),
  source: SourceSpecSchema.optional(),
  operation_auth: z.unknown().optional(),
  after_success: z.array(AfterSuccessHookSchema).optional(),
  openrpc_file: OpenRpcFilenameSchema.optional(),
  info: InfoSpecSchema.optional(),
  // Multi-service map
  services: z.unknown().optional(),
});

function mapZodIssuesSafe(
  error: z.ZodError,
  prefix: readonly PropertyKey[] = [],
): NetworkModuleIssue[] {
  const out: NetworkModuleIssue[] = [];
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        out.push({
          pointer: formatPointer([...prefix, ...issue.path, sanitizeKeySegment(key)]),
          code: "unknown_key",
          message: `Unknown property "${sanitizeKeySegment(key)}" is not allowed`,
        });
      }
      continue;
    }
    const safePath = [
      ...prefix,
      ...issue.path.map((seg) => (typeof seg === "string" ? sanitizeKeySegment(seg) : seg)),
    ];
    // Never leak rejected literal values from Zod's default messages.
    const safeMessage =
      issue.code === "custom"
        ? issue.message
        : issue.code === "invalid_type"
          ? "Invalid value type"
          : issue.code === "invalid_union"
            ? "Value does not match any allowed reference form"
            : issue.code === "invalid_value"
              ? "Invalid enum or literal value"
              : issue.message;
    out.push({
      pointer: formatPointer(safePath),
      code: issue.code,
      message: safeMessage,
    });
  }
  return out;
}

function parseHeadersMap(
  raw: unknown,
  pathPrefix: readonly PropertyKey[],
  issues: NetworkModuleIssue[],
): Record<string, RuntimeHeaderRef> {
  const out: Record<string, RuntimeHeaderRef> = {};
  if (raw === undefined) return out;
  if (!isPlainObject(raw)) {
    issues.push({
      pointer: formatPointer(pathPrefix),
      code: "invalid_headers",
      message: "headers must be an object mapping header names to env/file_env references",
    });
    return out;
  }

  const seenLower = new Set<string>();
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (key.trim().toLowerCase() === "authorization") {
      issues.push({
        pointer: formatPointer([...pathPrefix, "authorization"]),
        code: "authorization_header_forbidden",
        message: 'Header "authorization" is forbidden in headers; configure bearer auth via auth',
      });
      continue;
    }
    if (FORBIDDEN_RECORD_KEYS.has(key) || !HEADER_NAME_PATTERN.test(key)) {
      issues.push({
        pointer: formatPointer([...pathPrefix, sanitizeKeySegment(key)]),
        code: "invalid_header_name",
        message: "Header name is not a valid HTTP header token",
      });
      continue;
    }
    const lower = key.toLowerCase();
    if (seenLower.has(lower)) {
      issues.push({
        pointer: formatPointer([...pathPrefix, sanitizeKeySegment(key)]),
        code: "duplicate_header_name",
        message: `Duplicate header name "${sanitizeKeySegment(key)}" differing only in letter case`,
      });
      continue;
    }
    seenLower.add(lower);

    const parsedRef = HeaderEnvRefSchema.safeParse(raw[key]);
    if (!parsedRef.success) {
      issues.push(...mapZodIssuesSafe(parsedRef.error, [...pathPrefix, sanitizeKeySegment(key)]));
      continue;
    }
    const refData = parsedRef.data;
    out[key] = {
      ...(refData.env !== undefined ? { env: refData.env } : {}),
      ...(refData.file_env !== undefined ? { file_env: refData.file_env } : {}),
      ...(refData.optional === true ? { optional: true } : {}),
    };
  }
  return out;
}

function mergeHeadersCaseInsensitive(
  base: Readonly<Record<string, RuntimeHeaderRef>>,
  override: Readonly<Record<string, RuntimeHeaderRef>>,
): Record<string, RuntimeHeaderRef> {
  const merged = new Map<string, { readonly name: string; readonly ref: RuntimeHeaderRef }>();
  for (const name of Object.keys(base)) {
    const ref = base[name];
    if (ref !== undefined) merged.set(name.toLowerCase(), { name, ref });
  }
  for (const name of Object.keys(override)) {
    const ref = override[name];
    if (ref !== undefined) merged.set(name.toLowerCase(), { name, ref });
  }
  const out: Record<string, RuntimeHeaderRef> = {};
  for (const entry of [...merged.values()].sort((a, b) => compareAscii(a.name, b.name))) {
    out[entry.name] = entry.ref;
  }
  return out;
}

function parseOperationAuthMap(
  raw: unknown,
  pathPrefix: readonly PropertyKey[],
  issues: NetworkModuleIssue[],
): Record<string, RuntimeEnvRef | null> | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    issues.push({
      pointer: formatPointer(pathPrefix),
      code: "invalid_operation_auth",
      message: "operation_auth must be an object mapping operation names to env refs or null",
    });
    return undefined;
  }
  const out: Record<string, RuntimeEnvRef | null> = {};
  for (const opKey of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.has(opKey) || !OPERATION_NAME_PATTERN.test(opKey)) {
      issues.push({
        pointer: formatPointer([...pathPrefix, sanitizeKeySegment(opKey)]),
        code: "invalid_operation_name",
        message: "Invalid operation name in operation_auth",
      });
      continue;
    }
    const entry = raw[opKey];
    if (entry === null) {
      out[opKey] = null;
      continue;
    }
    const parsedRef = EnvRefSchema.safeParse(entry);
    if (!parsedRef.success) {
      issues.push(...mapZodIssuesSafe(parsedRef.error, [...pathPrefix, opKey]));
      continue;
    }
    out[opKey] = {
      ...(parsedRef.data.env !== undefined ? { env: parsedRef.data.env } : {}),
      ...(parsedRef.data.file_env !== undefined ? { file_env: parsedRef.data.file_env } : {}),
    };
  }
  return out;
}

function validateAndNormalizeUrl(
  rawUrl: RuntimeUrlSpec | undefined,
  allowLoopbackHttp: boolean,
  pathPrefix: readonly PropertyKey[],
  issues: NetworkModuleIssue[],
): RuntimeUrlSpec | undefined {
  if (rawUrl === undefined) {
    issues.push({
      pointer: formatPointer(pathPrefix),
      code: "missing_url",
      message: "Service requires a url or top-level url",
    });
    return undefined;
  }
  if (typeof rawUrl !== "string") {
    return { env: rawUrl.env };
  }
  const check = validateDestinationUrl(rawUrl, { allowLoopbackHttp });
  if (!check.ok) {
    issues.push({
      pointer: formatPointer(pathPrefix),
      code: check.code,
      message: check.message,
    });
    return undefined;
  }
  return check.url;
}

function normalizeEnvRef(
  ref: { readonly env?: string; readonly file_env?: string } | null | undefined,
): RuntimeEnvRef | null | undefined {
  if (ref === undefined || ref === null) return ref;
  return {
    ...(ref.env !== undefined ? { env: ref.env } : {}),
    ...(ref.file_env !== undefined ? { file_env: ref.file_env } : {}),
  };
}

/**
 * Validates and normalizes `module_config` against the private closed network-module schema.
 * Throws `NetworkModuleError` with secret-free issues on any refusal.
 */
export function validateNetworkModuleConfig(
  rawConfig: unknown,
  defaultServiceId: string,
): NormalizedNetworkModuleConfig {
  const parsedTop = TopLevelModuleConfigSchema.safeParse(rawConfig);
  if (!parsedTop.success) {
    const issues = mapZodIssuesSafe(parsedTop.error, ["module_config"]);
    throw new NetworkModuleError(
      `Invalid network module_config:\n${issues.map((i) => `${i.pointer}: ${i.message}`).join("\n")}`,
      issues,
    );
  }

  const top = parsedTop.data;
  const issues: NetworkModuleIssue[] = [];
  const topHeaders = parseHeadersMap(top.headers, ["module_config", "headers"], issues);

  // Validate top-level URL early so credential URLs and non-loopback HTTP fail even if overridden.
  if (top.url !== undefined && typeof top.url === "string") {
    const topUrlCheck = validateDestinationUrl(top.url, {
      allowLoopbackHttp: top.services !== undefined ? true : top.allow_loopback_http,
    });
    if (!topUrlCheck.ok) {
      issues.push({
        pointer: "/module_config/url",
        code: topUrlCheck.code,
        message: topUrlCheck.message,
      });
    }
  }

  const hasShorthand =
    top.source !== undefined ||
    top.service_id !== undefined ||
    top.operation_auth !== undefined ||
    top.after_success !== undefined ||
    top.openrpc_file !== undefined ||
    top.info !== undefined;
  const hasServicesMap = top.services !== undefined;

  if (hasShorthand && hasServicesMap) {
    issues.push({
      pointer: "/module_config/services",
      code: "ambiguous_service_config",
      message: "Specify either top-level source shorthand or services map, not both",
    });
  } else if (!hasShorthand && !hasServicesMap) {
    issues.push({
      pointer: "/module_config/source",
      code: "missing_source",
      message: "module_config must declare either source or services",
    });
  }

  const normalizedServices: NormalizedNetworkServiceConfig[] = [];

  if (hasShorthand && !hasServicesMap) {
    const svcId = top.service_id ?? defaultServiceId;
    if (!SERVICE_ID_PATTERN.test(svcId)) {
      issues.push({
        pointer: "/module_config/service_id",
        code: "invalid_service_id",
        message: "service_id must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$",
      });
    }
    if (top.source === undefined) {
      issues.push({
        pointer: "/module_config/source",
        code: "missing_source",
        message: "Single-service module_config requires source",
      });
    }
    const resolvedUrl =
      top.url !== undefined && typeof top.url === "string"
        ? (() => {
            const check = validateDestinationUrl(top.url, {
              allowLoopbackHttp: top.allow_loopback_http,
            });
            return check.ok ? check.url : undefined;
          })()
        : validateAndNormalizeUrl(
            top.url,
            top.allow_loopback_http,
            ["module_config", "url"],
            issues,
          );
    if (top.url === undefined) {
      issues.push({
        pointer: "/module_config/url",
        code: "missing_url",
        message: "Service requires a url",
      });
    }

    const opAuth = parseOperationAuthMap(
      top.operation_auth,
      ["module_config", "operation_auth"],
      issues,
    );

    if (top.source !== undefined && resolvedUrl !== undefined) {
      const exp = top.source.export ?? top.source.export_name;
      normalizedServices.push({
        service_id: svcId,
        source: {
          kind: top.source.kind,
          path: top.source.path,
          ...(exp !== undefined ? { exportName: exp } : {}),
          trpcOpenApi: top.source.trpc_openapi === true,
        },
        url: resolvedUrl,
        allow_loopback_http: top.allow_loopback_http,
        ...(top.auth !== undefined ? { auth: normalizeEnvRef(top.auth) } : {}),
        ...(opAuth !== undefined ? { operation_auth: opAuth } : {}),
        headers: topHeaders,
        after_success: top.after_success ?? [],
        ...(top.binary_name !== undefined ? { binary_name: top.binary_name } : {}),
        openrpc_file: top.openrpc_file ?? `${svcId}.openrpc.json`,
        ...(top.info !== undefined ? { info: top.info } : {}),
        timeout_ms: top.timeout_ms ?? DEFAULT_TIMEOUT_MS,
        ...(top.timeout_ms !== undefined ? { explicit_timeout_ms: top.timeout_ms } : {}),
        max_response_bytes: top.max_response_bytes ?? DEFAULT_MAX_RESPONSE_BYTES,
        ...(top.category !== undefined ? { category: top.category } : {}),
      });
    }
  } else if (hasServicesMap) {
    if (!isPlainObject(top.services)) {
      issues.push({
        pointer: "/module_config/services",
        code: "invalid_services",
        message: "services must be an object mapping service_id to service config",
      });
    } else {
      const rawServiceIds = Object.getOwnPropertyNames(top.services).sort(compareAscii);
      if (rawServiceIds.length === 0) {
        issues.push({
          pointer: "/module_config/services",
          code: "empty_services",
          message: "services must declare at least one service",
        });
      }
      const seenIdsLower = new Set<string>();
      for (const svcId of rawServiceIds) {
        if (FORBIDDEN_RECORD_KEYS.has(svcId) || !SERVICE_ID_PATTERN.test(svcId)) {
          issues.push({
            pointer: formatPointer(["module_config", "services", sanitizeKeySegment(svcId)]),
            code: "invalid_service_id",
            message: "Invalid service_id key",
          });
          continue;
        }
        const lowerId = svcId.toLowerCase();
        if (seenIdsLower.has(lowerId)) {
          issues.push({
            pointer: formatPointer(["module_config", "services", svcId]),
            code: "duplicate_service_id",
            message: `Duplicate service_id "${svcId}" differing only in letter case`,
          });
          continue;
        }
        seenIdsLower.add(lowerId);

        const parsedSvc = ServiceEntrySchema.safeParse(top.services[svcId]);
        if (!parsedSvc.success) {
          issues.push(...mapZodIssuesSafe(parsedSvc.error, ["module_config", "services", svcId]));
          continue;
        }
        const svc = parsedSvc.data;
        const effectiveLoopback = svc.allow_loopback_http ?? top.allow_loopback_http;
        const resolvedUrl = validateAndNormalizeUrl(
          svc.url ?? top.url,
          effectiveLoopback,
          ["module_config", "services", svcId, "url"],
          issues,
        );
        const svcHeaders = parseHeadersMap(
          svc.headers,
          ["module_config", "services", svcId, "headers"],
          issues,
        );
        const opAuth = parseOperationAuthMap(
          svc.operation_auth,
          ["module_config", "services", svcId, "operation_auth"],
          issues,
        );
        const effectiveAuth = svc.auth !== undefined ? svc.auth : top.auth;
        const effectiveExplicitTimeout = svc.timeout_ms ?? top.timeout_ms;
        const exp = svc.source.export ?? svc.source.export_name;

        if (resolvedUrl !== undefined) {
          normalizedServices.push({
            service_id: svcId,
            source: {
              kind: svc.source.kind,
              path: svc.source.path,
              ...(exp !== undefined ? { exportName: exp } : {}),
              trpcOpenApi: svc.source.trpc_openapi === true,
            },
            url: resolvedUrl,
            allow_loopback_http: effectiveLoopback,
            ...(effectiveAuth !== undefined ? { auth: normalizeEnvRef(effectiveAuth) } : {}),
            ...(opAuth !== undefined ? { operation_auth: opAuth } : {}),
            headers: mergeHeadersCaseInsensitive(topHeaders, svcHeaders),
            after_success: svc.after_success ?? [],
            ...(svc.binary_name !== undefined ? { binary_name: svc.binary_name } : {}),
            openrpc_file: svc.openrpc_file ?? `${svcId}.openrpc.json`,
            ...(svc.info !== undefined ? { info: svc.info } : {}),
            timeout_ms: effectiveExplicitTimeout ?? DEFAULT_TIMEOUT_MS,
            ...(effectiveExplicitTimeout !== undefined
              ? { explicit_timeout_ms: effectiveExplicitTimeout }
              : {}),
            max_response_bytes:
              svc.max_response_bytes ?? top.max_response_bytes ?? DEFAULT_MAX_RESPONSE_BYTES,
            ...(svc.category !== undefined
              ? { category: svc.category }
              : top.category !== undefined
                ? { category: top.category }
                : {}),
          });
        }
      }
    }
  }

  // Enforce case-insensitive unique openrpc_file and unbundled binary names across services.
  const seenOpenRpcLower = new Set<string>();
  const seenBinaryLower = new Set<string>();
  for (const svc of normalizedServices) {
    const docKey = svc.openrpc_file.toLowerCase();
    if (seenOpenRpcLower.has(docKey)) {
      issues.push({
        pointer: formatPointer(["module_config", "services", svc.service_id, "openrpc_file"]),
        code: "duplicate_openrpc_file",
        message: `Duplicate openrpc_file "${svc.openrpc_file}" differing only in letter case`,
      });
    } else {
      seenOpenRpcLower.add(docKey);
    }

    if (top.packaging === "unbundled" && normalizedServices.length > 1) {
      const resolvedBinName =
        svc.binary_name ??
        (top.binary_name !== undefined ? `${top.binary_name}-${svc.service_id}` : svc.service_id);
      const binKey = resolvedBinName.toLowerCase();
      if (seenBinaryLower.has(binKey)) {
        issues.push({
          pointer: formatPointer(["module_config", "services", svc.service_id, "binary_name"]),
          code: "duplicate_binary_name",
          message: `Duplicate binary name "${resolvedBinName}" differing only in letter case`,
        });
      } else {
        seenBinaryLower.add(binKey);
      }
      if (
        seenBinaryLower.has(`${binKey}.sha256`) ||
        (binKey.endsWith(".sha256") && seenBinaryLower.has(binKey.slice(0, -".sha256".length)))
      ) {
        issues.push({
          pointer: formatPointer(["module_config", "services", svc.service_id, "binary_name"]),
          code: "binary_name_hash_record_collision",
          message: `Binary name "${resolvedBinName}" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case`,
        });
      }
    }
  }

  if (issues.length > 0) {
    throw new NetworkModuleError(
      `Invalid network module_config:\n${issues.map((i) => `${i.pointer}: ${i.message}`).join("\n")}`,
      issues,
    );
  }

  return {
    packaging: top.packaging,
    runtime_import: top.runtime_import,
    target: top.target,
    ...(top.dist_dir !== undefined ? { dist_dir: top.dist_dir } : {}),
    ...(top.binary_name !== undefined ? { binary_name: top.binary_name } : {}),
    compile: top.compile,
    ...(top.compile_target !== undefined ? { compile_target: top.compile_target } : {}),
    ...(top.command_strategy !== undefined ? { command_strategy: top.command_strategy } : {}),
    user_agent: top.user_agent ?? DEFAULT_USER_AGENT,
    services: normalizedServices,
  };
}

function envRefToGroup(ref: RuntimeEnvRef | null | undefined): readonly string[] | undefined {
  if (ref === undefined || ref === null) return undefined;
  const group: string[] = [];
  if (ref.file_env !== undefined) group.push(ref.file_env);
  if (ref.env !== undefined && ref.env !== ref.file_env) group.push(ref.env);
  return group.length > 0 ? group : undefined;
}

/**
 * Computes the service-level `env_ref_groups` required by EVERY operation in `doc.methods`.
 * Intersecting per-operation requirements ensures Lua pre-exec checks never fail closed on
 * operations that explicitly opt out of auth (`operation_auth[op] = null`) or omit hooks.
 */
function computeServiceEnvRefGroups(
  svc: NormalizedNetworkServiceConfig,
  doc: OpenRpcDocument,
): {
  readonly service: readonly (readonly string[])[];
  readonly methods: Record<string, readonly (readonly string[])[]>;
} {
  if (doc.methods.length === 0) return { service: [], methods: {} };

  const perOpGroups: Array<Map<string, readonly string[]>> = doc.methods.map((method) => {
    const groups = new Map<string, readonly string[]>();
    const addGroup = (g: readonly string[] | undefined) => {
      if (g === undefined || g.length === 0) return;
      const key = JSON.stringify(g);
      if (!groups.has(key)) groups.set(key, g);
    };

    if (typeof svc.url !== "string") {
      addGroup([svc.url.env]);
    }

    const effectiveAuth =
      svc.operation_auth !== undefined && Object.hasOwn(svc.operation_auth, method.name)
        ? svc.operation_auth[method.name]
        : svc.auth;
    addGroup(envRefToGroup(effectiveAuth));

    for (const headerName of Object.keys(svc.headers).sort(compareAscii)) {
      const headerRef = svc.headers[headerName];
      if (headerRef !== undefined && headerRef.optional !== true) {
        addGroup(envRefToGroup(headerRef));
      }
    }

    for (const hook of svc.after_success) {
      if (hook.operation !== method.name) continue;
      if (hook.kind === "write_file_from_field" && hook.optional_env !== true) {
        addGroup([hook.to_file_env]);
      } else if (hook.kind === "remove_file") {
        addGroup([hook.file_env]);
      }
    }

    return groups;
  });

  const first = perOpGroups[0];
  if (first === undefined) return { service: [], methods: {} };

  const result: (readonly string[])[] = [];
  for (const [key, group] of first.entries()) {
    if (perOpGroups.every((map) => map.has(key))) {
      result.push(group);
    }
  }
  const shared = new Set(result.map((group) => JSON.stringify(group)));
  const methods: Record<string, readonly (readonly string[])[]> = {};
  doc.methods.forEach((method, i) => {
    const own = [...(perOpGroups[i]?.entries() ?? [])]
      .filter(([key]) => !shared.has(key))
      .map(([, group]) => group);
    if (own.length > 0) methods[method.name] = own;
  });
  return { service: result, methods };
}

function formatTsString(value: string): string {
  if (value.includes('"') && !value.includes("'")) {
    const escaped = JSON.stringify(value)
      .slice(1, -1)
      .replace(/\\(.)/g, (match, ch: string) => (ch === '"' ? '"' : match));
    return `'${escaped}'`;
  }
  return JSON.stringify(value);
}

function formatTsLiteral(
  value: unknown,
  indent: number,
  linePrefixLen: number,
  trailingComma: boolean,
): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return formatTsString(value);
  }
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 2);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const allPrimitives = value.every((item) => item === null || typeof item !== "object");
    if (allPrimitives) {
      const inline = `[${value.map((item) => (typeof item === "string" ? formatTsString(item) : JSON.stringify(item))).join(", ")}]`;
      if (linePrefixLen + inline.length + (trailingComma ? 1 : 0) <= 100) {
        return inline;
      }
    }
    const rendered = value.map(
      (item) => `${childPad}${formatTsLiteral(item, indent + 2, indent + 2, true)},`,
    );
    return `[\n${rendered.join("\n")}\n${pad}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) return "{}";
  const lines = keys.map((key) => {
    const renderedKey = TS_IDENTIFIER_KEY_PATTERN.test(key) ? key : formatTsString(key);
    const entry = obj[key];
    const prefix = `${childPad}${renderedKey}: `;
    if (entry === null || typeof entry !== "object") {
      const renderedPrimitive =
        typeof entry === "string" ? formatTsString(entry) : JSON.stringify(entry);
      if (prefix.length + renderedPrimitive.length + 1 > 100) {
        return `${childPad}${renderedKey}:\n${childPad}  ${renderedPrimitive},`;
      }
      return `${prefix}${renderedPrimitive},`;
    }
    return `${prefix}${formatTsLiteral(entry, indent + 2, prefix.length, true)},`;
  });
  return `{\n${lines.join("\n")}\n${pad}}`;
}

let cachedJsonRpcRuntimeSource: string | undefined;

async function loadJsonRpcRuntimeSource(): Promise<string> {
  if (cachedJsonRpcRuntimeSource === undefined) {
    cachedJsonRpcRuntimeSource = await Bun.file(
      new URL("./jsonrpc-cli.ts", import.meta.url),
    ).text();
  }
  return cachedJsonRpcRuntimeSource;
}

async function renderEmittedCliSource(
  spec: RuntimeCliSpec,
  runtimeImport: "inline" | "package",
): Promise<string> {
  const specPrefix = "const CLI_SPEC: RuntimeCliSpec = ";
  const formattedSpec = formatTsLiteral(spec, 0, specPrefix.length, false);

  if (runtimeImport === "package") {
    return [
      "#!/usr/bin/env bun",
      'import { type RuntimeCliSpec, runJsonRpcCli } from "@hackerpug-ai/action-network-client-generator";',
      "",
      `${specPrefix}${formattedSpec};`,
      "",
      "await runJsonRpcCli(CLI_SPEC);",
      "",
    ].join("\n");
  }

  const runtimeSrc = await loadJsonRpcRuntimeSource();
  const inlinedBody = runtimeSrc.replace(/^export /gm, "").trimEnd();
  return [
    "#!/usr/bin/env bun",
    inlinedBody,
    "",
    `${specPrefix}${formattedSpec};`,
    "",
    "await runJsonRpcCli(CLI_SPEC);",
    "",
  ].join("\n");
}

async function compileCliBinary(
  entryPath: string,
  outfile: string,
  compileTarget: string | undefined,
): Promise<void> {
  const controller = new AbortController();
  const [, ...compileArgs] = resolveCompileArgs(entryPath, outfile, compileTarget);
  const proc = Bun.spawn([process.execPath, ...compileArgs], {
    stdout: "pipe",
    stderr: "pipe",
    signal: controller.signal,
    timeout: MAX_COMPILE_MS,
    killSignal: "SIGKILL",
  });
  const [exitCode, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
    new Response(proc.stdout).text(),
  ]);
  if (exitCode !== 0) {
    throw new NetworkModuleError(
      `bun build --compile failed (exit ${exitCode}): ${stderr.trim() || "unknown compile error"}`,
    );
  }
}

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

async function fileMatchesContent(filePath: string, expected: string): Promise<boolean> {
  const file = Bun.file(filePath);
  if (!(await file.exists())) return false;
  return (await file.text()) === expected;
}

async function isCompiledBinaryFresh(
  binaryPath: string,
  scriptPath: string,
  openrpcPaths: readonly string[],
  sourceArtifactsFresh: boolean,
): Promise<boolean> {
  if (!sourceArtifactsFresh) return false;
  let binStat: Awaited<ReturnType<typeof lstat>>;
  try {
    binStat = await lstat(binaryPath);
  } catch {
    return false;
  }
  if (!binStat.isFile() || binStat.size === 0 || (binStat.mode & 0o111) === 0) {
    return false;
  }
  let scriptStat: Awaited<ReturnType<typeof stat>>;
  try {
    scriptStat = await stat(scriptPath);
  } catch {
    return false;
  }
  if (binStat.mtimeMs < scriptStat.mtimeMs) {
    return false;
  }
  for (const docPath of openrpcPaths) {
    let docStat: Awaited<ReturnType<typeof stat>>;
    try {
      docStat = await stat(docPath);
    } catch {
      return false;
    }
    if (binStat.mtimeMs < docStat.mtimeMs) {
      return false;
    }
  }
  return fileMatchesContent(`${binaryPath}.sha256`, await binaryHashRecord(binaryPath));
}

/**
 * Parses a raw `clever-girl-module/v1` request object strictly against the closed protocol schema.
 */
export function parseNetworkModuleRequest(raw: unknown): ModuleRequest {
  const parsed = ModuleRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = mapZodIssuesSafe(parsed.error);
    throw new NetworkModuleError(
      `Invalid clever-girl-module/v1 request:\n${issues.map((i) => `${i.pointer}: ${i.message}`).join("\n")}`,
      issues,
    );
  }
  return parsed.data;
}

/**
 * Executes one `clever-girl-module/v1` network-module invocation (`generate` or `check`).
 */
export async function runNetworkModule(rawRequest: unknown): Promise<ModuleResponse> {
  const request = parseNetworkModuleRequest(rawRequest);
  const config = validateNetworkModuleConfig(request.module_config, request.input_id);

  const configDir = path.resolve(request.config_dir);
  const targetDir = path.resolve(configDir, config.target);
  const cliDir = path.join(targetDir, "cli");
  const distDir =
    config.dist_dir !== undefined
      ? path.resolve(configDir, config.dist_dir)
      : path.join(targetDir, "dist");

  const emittedPerService: Array<{
    readonly svc: NormalizedNetworkServiceConfig;
    readonly doc: OpenRpcDocument;
    readonly docJson: string;
    readonly openrpcPath: string;
    readonly sourcePath: string;
    readonly envRefGroups: ReturnType<typeof computeServiceEnvRefGroups>;
    readonly runtimeServiceSpec: JsonRpcServiceSpec;
  }> = [];

  for (const svc of config.services) {
    const resolvedSourcePath = path.resolve(configDir, svc.source.path);
    const reservedHeaderNames = Object.keys(svc.headers);

    let emitAuthSchemes: readonly string[] | undefined;
    let emitOperationAuth: Record<string, readonly string[] | null> | undefined;
    if (svc.source.kind === "trpc") {
      if (svc.auth !== undefined && svc.auth !== null) {
        emitAuthSchemes = ["bearer"];
      }
      if (svc.operation_auth !== undefined) {
        emitOperationAuth = {};
        for (const [opName, opRef] of Object.entries(svc.operation_auth)) {
          emitOperationAuth[opName] = opRef === null ? null : ["bearer"];
        }
      }
    } else if (svc.operation_auth !== undefined) {
      // Preserve OpenAPI security scheme names unless explicitly cleared via operation_auth[op] = null.
      const nullOverrides: Record<string, null> = {};
      for (const [opName, opRef] of Object.entries(svc.operation_auth)) {
        if (opRef === null) nullOverrides[opName] = null;
      }
      if (Object.keys(nullOverrides).length > 0) {
        emitOperationAuth = nullOverrides;
      }
    }

    const emitted = await emitOpenRpcFromFile(resolvedSourcePath, {
      kind: svc.source.kind,
      ...(svc.source.exportName !== undefined ? { exportName: svc.source.exportName } : {}),
      ...(svc.info !== undefined ? { info: svc.info } : {}),
      ...(reservedHeaderNames.length > 0 ? { reservedHeaderNames } : {}),
      ...(emitAuthSchemes !== undefined ? { authSchemes: emitAuthSchemes } : {}),
      ...(emitOperationAuth !== undefined ? { operationAuth: emitOperationAuth } : {}),
      ...(svc.category !== undefined ? { category: svc.category } : {}),
      ...(svc.explicit_timeout_ms !== undefined ? { timeoutMs: svc.explicit_timeout_ms } : {}),
      ...(svc.source.trpcOpenApi ? { trpcOpenApi: true } : {}),
    });

    const methodNames = new Set(emitted.document.methods.map((m) => m.name));
    const contractIssues: NetworkModuleIssue[] = [];

    for (let i = 0; i < svc.after_success.length; i += 1) {
      const hook = svc.after_success[i];
      if (hook !== undefined && !methodNames.has(hook.operation)) {
        contractIssues.push({
          pointer: formatPointer(["module_config", "after_success", i, "operation"]),
          code: "unknown_hook_operation",
          message: `Hook references operation "${hook.operation}" which is not present in the service contract`,
        });
      }
    }
    if (svc.operation_auth !== undefined) {
      for (const opName of Object.keys(svc.operation_auth)) {
        if (!methodNames.has(opName)) {
          contractIssues.push({
            pointer: formatPointer(["module_config", "operation_auth", opName]),
            code: "unknown_operation_auth",
            message: `operation_auth references operation "${opName}" which is not present in the service contract`,
          });
        }
      }
    }
    if (contractIssues.length > 0) {
      throw new NetworkModuleError(
        `Contract mismatch in network module_config:\n${contractIssues.map((i) => `${i.pointer}: ${i.message}`).join("\n")}`,
        contractIssues,
      );
    }

    const openrpcPath = path.join(targetDir, svc.openrpc_file);
    const envRefGroups = computeServiceEnvRefGroups(svc, emitted.document);
    const runtimeServiceSpec: JsonRpcServiceSpec = {
      service_id: svc.service_id,
      url: svc.url,
      allow_loopback_http: svc.allow_loopback_http,
      timeout_ms: svc.timeout_ms,
      max_response_bytes: svc.max_response_bytes,
      user_agent: config.user_agent,
      ...(svc.auth !== undefined ? { auth: svc.auth } : {}),
      ...(svc.operation_auth !== undefined ? { operation_auth: svc.operation_auth } : {}),
      headers: svc.headers,
      after_success: svc.after_success,
      document: emitted.document as EmbeddedOpenRpcDocument,
    };

    emittedPerService.push({
      svc,
      doc: emitted.document,
      docJson: emitted.json,
      openrpcPath,
      sourcePath: resolvedSourcePath,
      envRefGroups,
      runtimeServiceSpec,
    });
  }

  // Plan emitted CLI scripts and optional release binaries.
  type PlannedCliArtifact = {
    readonly scriptPath: string;
    readonly binaryPath: string;
    readonly content: string;
    readonly serviceIds: readonly string[];
  };

  const plannedClis: PlannedCliArtifact[] = [];
  if (config.packaging === "bundled") {
    const binName = config.binary_name ?? request.input_id;
    const scriptPath = path.join(cliDir, "index.ts");
    const binaryPath = path.join(distDir, binName);
    const cliSpec: RuntimeCliSpec = {
      packaging: "bundled",
      services: emittedPerService.map((entry) => entry.runtimeServiceSpec),
    };
    const content = await renderEmittedCliSource(cliSpec, config.runtime_import);
    plannedClis.push({
      scriptPath,
      binaryPath,
      content,
      serviceIds: emittedPerService.map((entry) => entry.svc.service_id),
    });
  } else {
    const singleService = emittedPerService.length === 1;
    for (const entry of emittedPerService) {
      const binName =
        entry.svc.binary_name ??
        (singleService
          ? (config.binary_name ?? entry.svc.service_id)
          : config.binary_name !== undefined
            ? `${config.binary_name}-${entry.svc.service_id}`
            : entry.svc.service_id);
      const scriptPath = singleService
        ? path.join(cliDir, "index.ts")
        : path.join(cliDir, `${binName}.ts`);
      const binaryPath = path.join(distDir, binName);
      const cliSpec: RuntimeCliSpec = {
        packaging: "unbundled",
        services: [entry.runtimeServiceSpec],
      };
      const content = await renderEmittedCliSource(cliSpec, config.runtime_import);
      plannedClis.push({
        scriptPath,
        binaryPath,
        content,
        serviceIds: [entry.svc.service_id],
      });
    }
  }

  const useCompiledBinary = request.release === true && config.compile === true;
  const shouldCompile = request.mode === "generate" && useCompiledBinary;

  const driftedFiles: string[] = [];

  if (request.mode === "check") {
    // Check mode writes NOTHING to disk and reports any missing, stale, or drifted artifact.
    const openRpcFreshByService = new Map<string, boolean>();
    const openRpcPathByService = new Map<string, string>();
    for (const entry of emittedPerService) {
      openRpcPathByService.set(entry.svc.service_id, entry.openrpcPath);
      const matches = await fileMatchesContent(entry.openrpcPath, entry.docJson);
      openRpcFreshByService.set(entry.svc.service_id, matches);
      if (!matches) {
        driftedFiles.push(entry.openrpcPath);
      }
    }
    for (const cli of plannedClis) {
      const scriptFresh = await fileMatchesContent(cli.scriptPath, cli.content);
      if (!scriptFresh || !(await hasMode(cli.scriptPath, 0o755))) {
        driftedFiles.push(cli.scriptPath);
      }
      if (useCompiledBinary) {
        const cliOpenRpcPaths = cli.serviceIds
          .map((sid) => openRpcPathByService.get(sid))
          .filter((p): p is string => p !== undefined);
        const allDocsFresh = cli.serviceIds.every((sid) => openRpcFreshByService.get(sid) === true);
        const binaryFresh = await isCompiledBinaryFresh(
          cli.binaryPath,
          cli.scriptPath,
          cliOpenRpcPaths,
          scriptFresh && allDocsFresh,
        );
        if (!binaryFresh) {
          driftedFiles.push(cli.binaryPath);
        }
      }
    }
    driftedFiles.sort(compareAscii);
  } else {
    await mkdir(targetDir, { recursive: true });
    await mkdir(cliDir, { recursive: true });
    for (const entry of emittedPerService) {
      await Bun.write(entry.openrpcPath, entry.docJson);
    }
    for (const cli of plannedClis) {
      await Bun.write(cli.scriptPath, cli.content);
      await chmod(cli.scriptPath, 0o755);
    }
    if (shouldCompile) {
      await mkdir(distDir, { recursive: true });
      for (const cli of plannedClis) {
        await compileCliBinary(cli.scriptPath, cli.binaryPath, config.compile_target);
        await Bun.write(`${cli.binaryPath}.sha256`, await binaryHashRecord(cli.binaryPath));
      }
    }
  }

  const commandByServiceId = new Map<string, string>();
  for (const cli of plannedClis) {
    const commandPath = useCompiledBinary ? cli.binaryPath : cli.scriptPath;
    for (const serviceId of cli.serviceIds) {
      commandByServiceId.set(serviceId, commandPath);
    }
  }

  const servicesResponse: ModuleServiceEntry[] = emittedPerService.map((entry) => ({
    service_id: entry.svc.service_id,
    openrpc_path: entry.openrpcPath,
    command: commandByServiceId.get(entry.svc.service_id) ?? path.join(cliDir, "index.ts"),
    argv_prefix: config.packaging === "bundled" ? [entry.svc.service_id] : [],
    env_ref_groups: entry.envRefGroups.service,
    method_env_ref_groups: entry.envRefGroups.methods,
    watch_paths: [entry.sourcePath],
  }));

  const response: ModuleResponse = {
    protocol: MODULE_PROTOCOL_VERSION,
    services: servicesResponse,
    drifted_files: driftedFiles,
  };

  // Validate outgoing response against closed schema before returning.
  const validatedOut = ModuleResponseSchema.safeParse(response);
  if (!validatedOut.success) {
    const outIssues = mapZodIssuesSafe(validatedOut.error);
    throw new NetworkModuleError(
      `Internal error: emitted clever-girl-module/v1 response failed schema check:\n${outIssues.map((i) => `${i.pointer}: ${i.message}`).join("\n")}`,
      outIssues,
    );
  }
  return validatedOut.data;
}
