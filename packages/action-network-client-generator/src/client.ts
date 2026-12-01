import { z } from "zod";
import {
  type ConfigRefusal,
  DEFAULT_USER_AGENT,
  type ResolvedServiceConfig,
  resolveServiceRequestConfig,
} from "./config.ts";
import type { NormalizedOperation, NormalizedServiceContract } from "./contract.ts";
import { fromLua, type JsonSchemaLike } from "./from-lua.ts";

/**
 * Generated client core.
 *
 * Every call asks the runtime resolver for its destination and headers immediately
 * before it opens a connection, validates input and output with Zod, repairs Lua's
 * empty-table artifacts with `fromLua`, and never retries a mutating call whose reply
 * was lost. No other transport is provided here.
 */

export type ClientValidationIssue = {
  readonly path: string;
  readonly message: string;
};

export type ClientCallResult =
  | { readonly ok: true; readonly data: unknown }
  | {
      readonly ok: false;
      readonly error: string;
      readonly reason?: string;
      readonly status?: number;
      readonly issues?: readonly ConfigRefusal[];
      readonly validationIssues?: readonly ClientValidationIssue[];
    };

export type ClientOperationHookContext = {
  readonly input: unknown;
  readonly service: ResolvedServiceConfig;
  readonly operation: NormalizedOperation;
};

/** Replaces the network call for one operation with a local answer. */
export type ClientOperationHook = (
  context: ClientOperationHookContext,
) => ClientCallResult | Promise<ClientCallResult>;

export type ClientServiceEntry = {
  readonly config: ResolvedServiceConfig;
  readonly contract: NormalizedServiceContract;
  readonly hooks?: Readonly<Record<string, ClientOperationHook>>;
};

export type ClientRegistryInput = {
  readonly services: readonly ClientServiceEntry[];
};

export type ClientRegistry = {
  readonly services: ReadonlyMap<string, ClientServiceEntry>;
};

export type ClientCallOptions = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly userAgent?: string;
};

export function createClientRegistry(input: ClientRegistryInput): ClientRegistry {
  const services = new Map<string, ClientServiceEntry>();
  for (const entry of input.services) {
    services.set(entry.config.uuid, entry);
  }
  return { services };
}

/** Reads a Web ReadableStream with a strict byte ceiling; cancels immediately on overflow. */
export async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "response_too_large" }
  | { readonly ok: false; readonly reason: "read_failed"; readonly error: unknown }
> {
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
          offset += chunk.length;
        }
        return { ok: true, bytes: combined };
      }
      if (value === undefined) continue;
      total += value.length;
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const inputJsonSchemaCache = new WeakMap<object, JsonSchemaLike | null>();

function toInputJsonSchema(schema: z.ZodType): JsonSchemaLike | null {
  const cached = inputJsonSchemaCache.get(schema);
  if (cached !== undefined) return cached;
  let json: JsonSchemaLike | null = null;
  try {
    json = z.toJSONSchema(schema, { io: "input" }) as JsonSchemaLike;
  } catch {
    json = null;
  }
  inputJsonSchemaCache.set(schema, json);
  return json;
}

function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "$";
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else {
      const text = String(segment);
      out += out.length === 0 ? text : `.${text}`;
    }
  }
  return out;
}

function validateInput(
  operation: NormalizedOperation,
  rawInput: unknown,
):
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly result: ClientCallResult } {
  const candidate = rawInput === undefined ? {} : rawInput;
  const jsonSchema = toInputJsonSchema(operation.inputSchema);
  const repaired = jsonSchema === null ? candidate : fromLua(candidate, jsonSchema);
  const parsed = operation.inputSchema.safeParse(repaired);
  if (!parsed.success) {
    return {
      ok: false,
      result: {
        ok: false,
        error: "invalid_input",
        validationIssues: parsed.error.issues.map((issue) => ({
          path: formatIssuePath(issue.path),
          message: issue.message,
        })),
      },
    };
  }
  return { ok: true, data: parsed.data };
}

function validateOutput(
  operation: NormalizedOperation,
  data: unknown,
):
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly result: ClientCallResult } {
  if (operation.outputSchema === undefined) return { ok: true, data };
  const parsed = operation.outputSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      result: { ok: false, error: "invalid_response", reason: "output_validation" },
    };
  }
  // The schema only checks the reply. This returns the parsed reply itself, not Zod's
  // result, so changes Zod would make, such as removing keys, are not applied.
  // Extra keys survive only when there is no output schema or the schema allows them.
  // The compiled program embeds a tRPC `z.object` output with
  // `additionalProperties: false`, so it refuses a reply that has an extra key with
  // `invalid_response` and the reason `output_validation`.
  // Number formatting on the wire is not preserved: the reply was parsed from JSON, and
  // the compiled program prints it as JSON again, so `1.0` becomes `1`.
  return { ok: true, data };
}

function encodeSearchValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

type PreparedRequest = {
  readonly url: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly extraHeaders: Readonly<Record<string, string>>;
  readonly body?: string;
};

function buildTrpcRequest(
  resolvedUrl: string,
  operation: NormalizedOperation,
  input: unknown,
): PreparedRequest {
  const transport = operation.transport;
  if (transport.interface !== "trpc") {
    throw new Error("Operation transport does not match the tRPC interface");
  }
  const path = `/${transport.procedure}`;
  if (transport.procedureType === "query") {
    const encoded = encodeURIComponent(JSON.stringify(input ?? {}));
    return { url: `${resolvedUrl}${path}?input=${encoded}`, method: "GET", extraHeaders: {} };
  }
  return {
    url: `${resolvedUrl}${path}`,
    method: "POST",
    extraHeaders: {},
    body: JSON.stringify(input ?? {}),
  };
}

function buildOpenApiRequest(
  resolvedUrl: string,
  operation: NormalizedOperation,
  input: unknown,
  reservedHeaderNames: ReadonlySet<string>,
): PreparedRequest {
  const transport = operation.transport;
  if (transport.interface !== "openapi") {
    throw new Error("Operation transport does not match the OpenAPI interface");
  }
  const values = isPlainObject(input) ? input : {};
  let path = transport.path;
  const locations = transport.parameterLocations;
  const extraHeaders: Record<string, string> = {};
  const search = new URLSearchParams();

  for (const name of locations?.path ?? []) {
    const value = values[name];
    path = path.replace(`{${name}}`, encodeURIComponent(String(value ?? "")));
  }
  for (const name of locations?.query ?? []) {
    const value = values[name];
    if (value === undefined || value === null) continue;
    search.set(name, encodeSearchValue(value));
  }
  for (const name of locations?.header ?? []) {
    // A name the resolver manages never comes from action input, however the given
    // contract lists it: the service receives exactly the resolver's value, or no
    // such header when the resolver returned none.
    if (reservedHeaderNames.has(name.toLowerCase())) continue;
    const value = values[name];
    if (value === undefined || value === null) continue;
    extraHeaders[name] = encodeSearchValue(value);
  }

  let body: string | undefined;
  if (locations?.body === true) {
    body = JSON.stringify(values.body ?? {});
  }

  const query = search.size > 0 ? `?${search.toString()}` : "";
  return {
    url: `${resolvedUrl}${path}${query}`,
    method: transport.method,
    extraHeaders,
    ...(body !== undefined ? { body } : {}),
  };
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof candidate.code === "string") return candidate.code;
  return typeof candidate.cause?.code === "string" ? candidate.cause.code : undefined;
}

function isTimeoutOrAbort(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function classifyFetchError(operation: NormalizedOperation, error: unknown): ClientCallResult {
  const code = codeOf(error);
  if (code === "UnexpectedRedirect") {
    return { ok: false, error: "request_failed", reason: "redirect_refused" };
  }
  const timedOut = isTimeoutOrAbort(error);
  if (operation.mutating) {
    return {
      ok: false,
      error: "unknown_outcome",
      reason: timedOut ? "timeout_after_send" : "connection_lost_after_send",
    };
  }
  return {
    ok: false,
    error: "service_unavailable",
    reason: timedOut ? "timeout" : "network_error",
  };
}

/**
 * The headers to send. The client's own User-Agent, and its Content-Type for a JSON
 * body, replace every other value however its name is spelled. A replaced value is
 * dropped before `fetch` checks it, so it cannot stop the request. `fetch` merges all
 * other headers as usual.
 */
function requestHeaders(
  request: PreparedRequest,
  resolvedHeaders: Readonly<Record<string, string>>,
  userAgent: string,
): Record<string, string> {
  const own: Record<string, string> = {
    "user-agent": userAgent,
    ...(request.body !== undefined ? { "content-type": "application/json" } : {}),
  };
  const others = Object.entries({ ...resolvedHeaders, ...request.extraHeaders }).filter(
    ([name]) => !Object.hasOwn(own, name.toLowerCase()),
  );
  return { ...Object.fromEntries(others), ...own };
}

const REPLY_ENCODINGS: ReadonlyMap<string, Bun.CompressionFormat> = new Map([
  ["gzip", "gzip"],
  ["deflate", "deflate"],
  ["br", "brotli"],
  ["zstd", "zstd"],
]);

/**
 * The reply's body, decoded if the service compressed it. Bun's own decoder prints to
 * stderr when it fails, where the compiled program must print only its JSON error. This
 * one only fails the read.
 */
function decodedBody(response: Response): ReadableStream<Uint8Array> | null {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  const format = REPLY_ENCODINGS.get(encoding);
  return response.body === null || format === undefined
    ? response.body
    : response.body.pipeThrough(new DecompressionStream(format));
}

async function executeRequest(
  request: PreparedRequest,
  service: ResolvedServiceConfig,
  operation: NormalizedOperation,
  resolvedHeaders: Readonly<Record<string, string>>,
  options: ClientCallOptions,
): Promise<
  | { readonly ok: true; readonly status: number; readonly text: string }
  | { readonly ok: false; readonly result: ClientCallResult }
> {
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: requestHeaders(request, resolvedHeaders, options.userAgent ?? DEFAULT_USER_AGENT),
      decompress: false, // `decodedBody` does it, and Bun then asks for no compression
      ...(request.body !== undefined ? { body: request.body } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(service.timeoutMs),
    });
  } catch (error) {
    return { ok: false, result: classifyFetchError(operation, error) };
  }

  const body = decodedBody(response);
  const bodyRead =
    body === null
      ? { ok: true as const, bytes: new Uint8Array(0) }
      : await readBoundedStream(body, service.maxResponseBytes);
  if (!bodyRead.ok) {
    // A reply cut off mid-body is as lost as one cut off before its headers: the
    // service may already have applied a state-changing call.
    if (bodyRead.reason === "read_failed") {
      return { ok: false, result: classifyFetchError(operation, bodyRead.error) };
    }
    return {
      ok: false,
      result: {
        ok: false,
        error: "response_too_large",
        reason: bodyRead.reason,
        status: response.status,
      },
    };
  }
  const text = new TextDecoder().decode(bodyRead.bytes);
  return { ok: true, status: response.status, text };
}

function parseJsonText(
  text: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function decodeTrpcReply(
  operation: NormalizedOperation,
  status: number,
  text: string,
): ClientCallResult {
  const parsed = parseJsonText(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return { ok: false, error: "invalid_response", reason: "malformed_json", status };
  }
  const envelope = parsed.value;
  if (Object.hasOwn(envelope, "error")) {
    const error = isPlainObject(envelope.error) ? envelope.error : {};
    const data = isPlainObject(error.data) ? error.data : {};
    const reason =
      typeof data.code === "string"
        ? data.code
        : typeof error.code === "string"
          ? error.code
          : "service_error";
    return { ok: false, error: "service_error", reason, status };
  }
  if (!isPlainObject(envelope.result) || !Object.hasOwn(envelope.result, "data")) {
    return { ok: false, error: "invalid_response", reason: "missing_result", status };
  }
  const output = validateOutput(operation, envelope.result.data);
  return output.ok ? output : output.result;
}

function decodeOpenApiReply(
  operation: NormalizedOperation,
  status: number,
  text: string,
): ClientCallResult {
  if (status < 200 || status >= 300) {
    return { ok: false, error: "service_error", reason: `http_${status}`, status };
  }
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return { ok: false, error: "invalid_response", reason: "malformed_json", status };
  }
  const output = validateOutput(operation, parsed.value);
  return output.ok ? output : output.result;
}

function findOperation(
  contract: NormalizedServiceContract,
  operationName: string,
): NormalizedOperation | undefined {
  return contract.operations.find((operation) => operation.name === operationName);
}

/**
 * Header names the service's runtime resolver manages: `Authorization` always, even
 * with `auth` omitted, and every own name in the service's validated `headers`, even
 * when the resolver returns no value for it because an optional variable is unset.
 */
function reservedRequestHeaderNames(service: ResolvedServiceConfig): ReadonlySet<string> {
  const reserved = new Set<string>(["authorization"]);
  for (const name of Object.getOwnPropertyNames(service.headers)) {
    reserved.add(name.toLowerCase());
  }
  return reserved;
}

/**
 * Calls one operation of one registered service.
 *
 * The destination and headers come from `resolveServiceRequestConfig` immediately
 * before the request; a refusal opens no connection and returns its codes and fields
 * only, never the offending value.
 */
export async function callServiceOperation(
  registry: ClientRegistry,
  serviceUuid: string,
  operationName: string,
  rawInput: unknown,
  options: ClientCallOptions = {},
): Promise<ClientCallResult> {
  const entry = registry.services.get(serviceUuid);
  if (entry === undefined) {
    return { ok: false, error: "unknown_service", reason: "unknown_uuid" };
  }
  const operation = findOperation(entry.contract, operationName);
  if (operation === undefined) {
    return { ok: false, error: "unknown_operation", reason: "unknown_name" };
  }

  const input = validateInput(operation, rawInput);
  if (!input.ok) return input.result;

  const hook = entry.hooks?.[operationName];
  if (hook !== undefined) {
    const hookResult = await hook({ input: input.data, service: entry.config, operation });
    if (!hookResult.ok) return hookResult;
    const hookOutput = validateOutput(operation, hookResult.data);
    return hookOutput.ok ? hookOutput : hookOutput.result;
  }

  const resolved = resolveServiceRequestConfig(entry.config, {
    ...(options.env !== undefined ? { env: options.env } : {}),
    operation: operationName,
  });
  if (!resolved.ok) {
    return { ok: false, error: "config_refused", issues: resolved.issues };
  }

  const prepared =
    operation.transport.interface === "trpc"
      ? buildTrpcRequest(resolved.url, operation, input.data)
      : buildOpenApiRequest(
          resolved.url,
          operation,
          input.data,
          reservedRequestHeaderNames(entry.config),
        );

  const response = await executeRequest(
    prepared,
    entry.config,
    operation,
    resolved.headers,
    options,
  );
  if (!response.ok) return response.result;

  if (operation.transport.interface === "trpc") {
    return decodeTrpcReply(operation, response.status, response.text);
  }
  return decodeOpenApiReply(operation, response.status, response.text);
}
