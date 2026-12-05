import type { JsonSchema, ResolvedOpenRpcDocument } from "./openrpc.ts";

export const DEFAULT_ACTION_TIMEOUT_MS = 30_000;
export const REX_EXEC_TIMEOUT_GRACE_MS = 2_000;
export const MAX_JSONRPC_REQUEST_BYTES = 1_048_576; // 1 MiB

export const STANDARD_JSONRPC_ERROR_CODES = [-32700, -32600, -32601, -32602, -32603] as const;

export const CLI_OWNED_ERROR_CODES = {
  unavailable: -32090,
  invalid_response: -32091,
  config_refused: -32092,
  hook_failed: -32097,
  unknown_outcome: -32098,
} as const;

export const CLI_OWNED_ERROR_CODE_LIST = [
  CLI_OWNED_ERROR_CODES.unavailable,
  CLI_OWNED_ERROR_CODES.invalid_response,
  CLI_OWNED_ERROR_CODES.config_refused,
  CLI_OWNED_ERROR_CODES.hook_failed,
  CLI_OWNED_ERROR_CODES.unknown_outcome,
] as const;

export const JSONRPC_SERVER_ERROR_MIN = -32099;
export const JSONRPC_SERVER_ERROR_MAX = -32000;
export const HTTP_ERROR_STATUS_MIN = 400;
export const HTTP_ERROR_STATUS_MAX = 599;

export type ErrorCodeCategory = "standard" | "cli" | "http";

export interface PinnedErrorCodeEntry {
  readonly code: number | "400-599";
  readonly name: string;
  readonly category: ErrorCodeCategory;
  readonly when: string;
  readonly executed: string;
  readonly luaError: string;
  readonly retryable?: boolean;
}

export const PINNED_ERROR_CODE_TABLE: readonly PinnedErrorCodeEntry[] = [
  {
    code: -32700,
    name: "parse_error",
    category: "standard",
    when: "stdin is empty, is not UTF-8, or is not one JSON value. Reply id is null.",
    executed: "no",
    luaError: "rpc_error",
  },
  {
    code: -32600,
    name: "invalid_request",
    category: "standard",
    when: 'Batch (any JSON array, including []), second frame, frame over 1 MiB, jsonrpc not "2.0", explicit id: null, id neither string nor safe integer, params neither object nor array, or method not a string. Reply id is null.',
    executed: "no",
    luaError: "rpc_error",
  },
  {
    code: -32601,
    name: "method_not_found",
    category: "standard",
    when: 'Method not in the selected service document; any rpc.* except rpc.discover; argv other than [] (unbundled) or [service_id] (bundled) with data.reason "bad_selector".',
    executed: "no",
    luaError: "rpc_error",
  },
  {
    code: -32602,
    name: "invalid_params",
    category: "standard",
    when: "Non-empty array; [] for a method with params; unknown param name; value failing its Draft-07 schema (including pattern); null where the schema forbids it; integer outside +/-(2^53-1); params on rpc.discover other than omitted, [] or {}. data.issues = [{field, code}], no values echoed.",
    executed: "no",
    luaError: "rpc_error",
  },
  {
    code: -32603,
    name: "internal_error",
    category: "standard",
    when: "CLI fault detected before anything was sent. Never emitted after send (becomes -32098 for state-changing or -32090 for read-only).",
    executed: "no",
    luaError: "rpc_error",
  },
  {
    code: -32090,
    name: "unavailable",
    category: "cli",
    when: "No answer from the service. State-changing methods: only before send (connection refused, DNS failure). Read-only methods: also a stall or dropped connection after send.",
    executed: "state-changing: no; read-only: unknown",
    luaError: "service_unavailable",
    retryable: true,
  },
  {
    code: -32091,
    name: "invalid_response",
    category: "cli",
    when: "Read-only methods only: 2xx whose body is not JSON, not the expected envelope (tRPC {result:{data}} or {result:{}}), an {error} envelope, or fails the result schema; or any 3xx (redirects are never followed). State-changing methods report these as -32098.",
    executed: "yes (read-only)",
    luaError: "invalid_response",
  },
  {
    code: -32092,
    name: "config_refused",
    category: "cli",
    when: "Always before send: required env ref unset or empty; credential file not a regular 0600 file owned by euid, symlink, FIFO, > 8192 bytes, or contains NUL/CRLF; bad non-optional hook target; plain HTTP to a non-loopback host; NODE_TLS_REJECT_UNAUTHORIZED=0. data.reason only, no path or value.",
    executed: "no",
    luaError: "config_refused",
  },
  {
    code: -32097,
    name: "hook_failed",
    category: "cli",
    when: "Call succeeded (2xx), so the remote change happened, but an after_success hook could not write or remove its file. data {reason, retryable: false}, no path or secret.",
    executed: "yes",
    luaError: "hook_failed",
    retryable: false,
  },
  {
    code: -32098,
    name: "unknown_outcome",
    category: "cli",
    when: "State-changing methods only: request may have been processed and no trustworthy answer came back (stall or dropped connection after send, final status 502 or 504, 3xx, or 2xx with bad body). data {reason, status?, retryable: false}.",
    executed: "unknown",
    luaError: "unknown_outcome",
    retryable: false,
  },
  {
    code: "400-599",
    name: "http_status",
    category: "http",
    when: "HTTP status of the reply for REST and tRPC alike, except 502/504 on state-changing methods (-32098). tRPC numeric codes never pass through; data.trpcCode holds the tRPC code name when the body is a tRPC envelope. Undeclared statuses still pass through.",
    executed: "yes",
    luaError: "rpc_error",
  },
] as const;

/** Ordered any-of group of environment variable names (at least one must be set and non-empty). */
export type EnvRefGroup = readonly string[];

export type CommandStrategy =
  | { readonly kind: "install-prefix"; readonly prefix: string }
  | { readonly kind: "path-lookup" }
  | { readonly kind: "relative-to-lua"; readonly relativePath: string }
  | { readonly kind: "explicit"; readonly command: string };

export type ArgvFlagStyle =
  | "equals"
  | "separate"
  | "repeated"
  | "negatable-bool"
  | "count"
  | "bool-only";

export interface ArgvFlagSpec {
  readonly name: string;
  readonly description?: string;
  readonly long?: string;
  readonly short?: string;
  readonly negate?: string;
  readonly style: ArgvFlagStyle;
  readonly repeatable: boolean;
  readonly required: boolean;
  readonly defaultValue?: unknown;
  readonly schema: JsonSchema;
}

export interface ArgvPositionalSpec {
  readonly name: string;
  readonly description?: string;
  readonly required: boolean;
  readonly variadic: boolean;
  readonly defaultValue?: unknown;
  readonly schema: JsonSchema;
}

export type StdinMode = "none" | "text" | "json";

export interface JsonRpcStdioProtocol {
  readonly kind: "jsonrpc-stdio";
  readonly command: string;
  readonly argvPrefix: readonly string[];
  readonly methodName: string;
  readonly commandStrategy?: CommandStrategy;
}

export interface ArgvProtocol {
  readonly kind: "argv";
  readonly command: string;
  readonly subcommandPath: readonly string[];
  readonly flags: readonly ArgvFlagSpec[];
  readonly positionals: readonly ArgvPositionalSpec[];
  readonly doubleDash: boolean;
  readonly stdinMode: StdinMode;
  readonly stdoutIsJson: boolean;
  readonly commandStrategy?: CommandStrategy;
}

export type ActionProtocol = JsonRpcStdioProtocol | ArgvProtocol;

export interface ActionParamSpec {
  readonly name: string;
  readonly description?: string;
  readonly required: boolean;
  readonly schema: JsonSchema;
}

export interface CliAction {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly category?: string;
  readonly mutating: boolean;
  readonly timeoutMs: number;
  readonly envRefGroups: readonly EnvRefGroup[];
  readonly params: readonly ActionParamSpec[];
  readonly resultSchema: JsonSchema;
  readonly declaredErrorCodes: readonly number[];
  readonly protocol: ActionProtocol;
}

export type ModelSourceKind = "openrpc" | "openrpc-discover" | "usage" | "just" | "module";

export interface CliModel {
  readonly sourceKind: ModelSourceKind;
  readonly inputId: string;
  readonly title: string;
  readonly version: string;
  readonly category?: string;
  readonly actions: readonly CliAction[];
  readonly componentsSchemas: Readonly<Record<string, JsonSchema>>;
}

export interface OpenRpcToModelOptions {
  readonly inputId: string;
  readonly sourceKind?: "openrpc" | "openrpc-discover" | "module";
  readonly command: string;
  readonly argvPrefix?: readonly string[];
  readonly envRefGroups?: readonly EnvRefGroup[];
  /** Groups a method needs beyond `envRefGroups`, by method name. */
  readonly methodEnvRefGroups?: Readonly<Record<string, readonly EnvRefGroup[]>>;
  readonly commandStrategy?: CommandStrategy;
  readonly defaultTimeoutMs?: number;
}

function methodNameWords(name: string): readonly string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word.length > 0);
}

/**
 * Normalize a strictly validated, resolved OpenRPC 1.4.x document into a `CliModel`.
 */
export function openRpcToCliModel(
  doc: ResolvedOpenRpcDocument,
  options: OpenRpcToModelOptions,
): CliModel {
  const defaultTimeout =
    doc["x-rex-timeout-ms"] ?? options.defaultTimeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS;
  const rootCategory = doc["x-rex-category"];
  const argvPrefix = options.argvPrefix ?? [];
  const envRefGroups = options.envRefGroups ?? [];

  const actions: CliAction[] = doc.methods.map((method) => {
    const keywords = method["x-rex-keywords"] ?? methodNameWords(method.name);
    const category = method["x-rex-category"] ?? rootCategory ?? options.inputId;
    const timeoutMs = method["x-rex-timeout-ms"] ?? defaultTimeout;
    const params: ActionParamSpec[] = method.params.map((param) => ({
      name: param.name,
      ...(param.description !== undefined ? { description: param.description } : {}),
      required: param.required === true,
      schema: param.schema,
    }));

    return {
      id: method.name,
      name: method.name,
      summary: method.summary,
      description: method.description,
      keywords,
      category,
      mutating: method["x-rex-mutating"],
      timeoutMs,
      envRefGroups: [
        ...envRefGroups,
        ...((options.methodEnvRefGroups && Object.hasOwn(options.methodEnvRefGroups, method.name)
          ? options.methodEnvRefGroups[method.name]
          : undefined) ?? []),
      ],
      params,
      resultSchema: method.result.schema,
      declaredErrorCodes: (method.errors ?? []).map((err) => err.code),
      protocol: {
        kind: "jsonrpc-stdio",
        command: options.command,
        argvPrefix,
        methodName: method.name,
        ...(options.commandStrategy !== undefined
          ? { commandStrategy: options.commandStrategy }
          : {}),
      },
    };
  });

  return {
    sourceKind: options.sourceKind ?? "openrpc",
    inputId: options.inputId,
    title: doc.info.title,
    version: doc.info.version,
    ...(rootCategory !== undefined ? { category: rootCategory } : {}),
    actions,
    componentsSchemas: doc.components?.schemas ?? {},
  };
}
