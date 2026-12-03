import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { type TRPC_ERROR_CODE_KEY, TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import { z } from "zod";
import type { TrpcRouterLike } from "./trpc.ts";

/**
 * Native tRPC v11 router inspection for OpenRPC translation and `@trpc/openapi` 3.1.1
 * document normalization.
 *
 * Unlike the legacy `src/trpc.ts` helper, this module never invents missing summaries
 * or descriptions: an operation without explicit `.meta({ title, description })` fails
 * translation naming the operation.
 */

const METHOD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
const RESERVED_RPC_PREFIX = "rpc.";
const COMPONENT_SCHEMA_PREFIX = "#/components/schemas/";
const COMPONENT_PARAM_PREFIX = "#/components/parameters/";
const COMPONENT_RESPONSE_PREFIX = "#/components/responses/";
const URL_CREDENTIAL_PATTERN = /([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/\s?#]*@/g;
const FLATTENABLE_OBJECT_KEYWORDS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "title",
  "description",
]);

export class OpenRpcTranslationError extends Error {
  readonly code: string;
  readonly operation?: string;
  readonly pointer?: string;

  constructor(
    code: string,
    message: string,
    details?: { readonly operation?: string; readonly pointer?: string },
  ) {
    super(message);
    this.name = "OpenRpcTranslationError";
    this.code = code;
    if (details?.operation !== undefined) this.operation = details.operation;
    if (details?.pointer !== undefined) this.pointer = details.pointer;
  }
}

/**
 * Sanitizes an untrusted excerpt from a source contract before putting it in an error:
 * redacts URL userinfo, strips control characters, collapses whitespace, and clamps length.
 */
export function sanitizeSourceExcerpt(value: unknown, maxLength = 64): string {
  if (typeof value === "string") {
    const redacted = value.replace(URL_CREDENTIAL_PATTERN, "$1[redacted]@");
    let cleaned = "";
    for (let i = 0; i < redacted.length; i += 1) {
      const code = redacted.charCodeAt(i);
      cleaned += code <= 0x1f || code === 0x7f ? " " : redacted[i];
    }
    const normalized = cleaned.replace(/\s+/g, " ").trim();
    if (normalized.length <= maxLength) return normalized;
    return `${normalized.slice(0, Math.max(1, maxLength - 3))}...`;
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }
  if (Array.isArray(value)) return "[array]";
  return "[object]";
}

function buildTrpcErrorStatusMap(): Readonly<Record<TRPC_ERROR_CODE_KEY, number>> {
  const map = {} as Record<TRPC_ERROR_CODE_KEY, number>;
  for (const key of Object.keys(TRPC_ERROR_CODES_BY_KEY) as TRPC_ERROR_CODE_KEY[]) {
    map[key] = getHTTPStatusCodeFromError(new TRPCError({ code: key }));
  }
  return Object.freeze(map);
}

/** Exact HTTP status mapping for every `@trpc/server` error code key. */
export const TRPC_ERROR_CODE_HTTP_STATUS: Readonly<Record<TRPC_ERROR_CODE_KEY, number>> =
  buildTrpcErrorStatusMap();

export function isKnownTrpcErrorCode(code: string): code is TRPC_ERROR_CODE_KEY {
  return Object.hasOwn(TRPC_ERROR_CODES_BY_KEY, code);
}

export function trpcErrorCodeToHttpStatus(code: string): number | undefined {
  if (!isKnownTrpcErrorCode(code)) return undefined;
  return TRPC_ERROR_CODE_HTTP_STATUS[code];
}

export type TrpcMetaErrorSpec = {
  readonly code: TRPC_ERROR_CODE_KEY;
  readonly status: number;
  readonly message: string;
};

export type TrpcOpenRpcProcedure = {
  readonly name: string;
  readonly procedureType: "query" | "mutation";
  readonly summary: string;
  readonly description: string;
  readonly keywords?: readonly string[];
  readonly deprecated?: boolean;
  readonly metaErrors: readonly TrpcMetaErrorSpec[];
  readonly inputSchema?: z.ZodType;
  readonly outputSchema?: z.ZodType;
  readonly outputIsVoid: boolean;
  readonly inputAcceptsUndefined: boolean;
};

type TrpcProcedureDefLike = {
  readonly type?: unknown;
  readonly inputs?: unknown;
  readonly output?: unknown;
  readonly meta?: unknown;
};

type TrpcProcedureLike = {
  readonly _def?: TrpcProcedureDefLike;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isZodType(value: unknown): value is z.ZodType {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { safeParse?: unknown; _zod?: unknown };
  return typeof candidate.safeParse === "function" && typeof candidate._zod === "object";
}

function isZodVoid(schema: z.ZodType): boolean {
  const internal = schema as unknown as { _zod?: { def?: { type?: unknown } } };
  return internal._zod?.def?.type === "void";
}

function isProcedure(value: unknown): value is TrpcProcedureLike {
  if (typeof value !== "object" && typeof value !== "function") return false;
  return value !== null && "_def" in value;
}

function readRequiredMetaText(
  meta: Record<string, unknown> | undefined,
  key: "title" | "description",
  procedureName: string,
): string {
  const raw = meta !== undefined && Object.hasOwn(meta, key) ? meta[key] : undefined;
  if (typeof raw !== "string" || raw.trim().length === 0) {
    const fieldLabel = key === "title" ? "summary (meta.title)" : "description (meta.description)";
    throw new OpenRpcTranslationError(
      key === "title" ? "missing_summary" : "missing_description",
      `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" is missing required ${fieldLabel}`,
      { operation: procedureName },
    );
  }
  return raw.trim();
}

function parseMetaKeywords(
  meta: Record<string, unknown> | undefined,
  procedureName: string,
): readonly string[] | undefined {
  if (meta === undefined || !Object.hasOwn(meta, "keywords") || meta.keywords === undefined) {
    return undefined;
  }
  const raw = meta.keywords;
  if (typeof raw === "string") {
    const words = raw
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0);
    return words.length > 0 ? words : undefined;
  }
  if (
    Array.isArray(raw) &&
    raw.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    const words = raw.map((item) => item.trim());
    return words.length > 0 ? words : undefined;
  }
  throw new OpenRpcTranslationError(
    "invalid_keywords",
    `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" has invalid meta.keywords: "${sanitizeSourceExcerpt(raw)}"`,
    { operation: procedureName },
  );
}

function parseMetaErrors(
  meta: Record<string, unknown> | undefined,
  procedureName: string,
): readonly TrpcMetaErrorSpec[] {
  if (meta === undefined || !Object.hasOwn(meta, "errors") || meta.errors === undefined) {
    return [];
  }
  const raw = meta.errors;
  const parsed: TrpcMetaErrorSpec[] = [];

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== "string" || !isKnownTrpcErrorCode(entry)) {
        throw new OpenRpcTranslationError(
          "invalid_meta_errors",
          `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" declares unknown meta.errors code "${sanitizeSourceExcerpt(entry)}"`,
          { operation: procedureName },
        );
      }
      parsed.push({
        code: entry,
        status: TRPC_ERROR_CODE_HTTP_STATUS[entry],
        message: entry,
      });
    }
    return parsed;
  }

  if (isPlainObject(raw)) {
    for (const key of Object.keys(raw)) {
      if (!isKnownTrpcErrorCode(key)) {
        throw new OpenRpcTranslationError(
          "invalid_meta_errors",
          `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" declares unknown meta.errors code "${sanitizeSourceExcerpt(key)}"`,
          { operation: procedureName },
        );
      }
      const message = raw[key];
      if (typeof message !== "string" || message.trim().length === 0) {
        throw new OpenRpcTranslationError(
          "invalid_meta_errors",
          `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" meta.errors["${key}"] must be a non-empty string`,
          { operation: procedureName },
        );
      }
      parsed.push({
        code: key,
        status: TRPC_ERROR_CODE_HTTP_STATUS[key],
        message: message.trim(),
      });
    }
    return parsed;
  }

  throw new OpenRpcTranslationError(
    "invalid_meta_errors",
    `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" has invalid meta.errors`,
    { operation: procedureName },
  );
}

function combineTrpcInputs(
  inputs: readonly unknown[],
  procedureName: string,
): z.ZodType | undefined {
  if (inputs.length === 0) return undefined;
  const schemas: z.ZodType[] = [];
  for (const entry of inputs) {
    if (!isZodType(entry)) {
      throw new OpenRpcTranslationError(
        "unsupported_input_validator",
        `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" uses a non-Zod input validator`,
        { operation: procedureName },
      );
    }
    schemas.push(entry);
  }
  let combined = schemas[0] as z.ZodType;
  for (const next of schemas.slice(1)) {
    combined = z.intersection(combined, next);
  }
  return combined;
}

/**
 * Inspects a live tRPC v11 router strictly for OpenRPC translation:
 * skips subscriptions, validates procedure names, requires explicit `meta.title`
 * and `meta.description`, and retains all Zod input/output schemas untouched.
 */
export function readTrpcRouterForOpenRpc(router: TrpcRouterLike): readonly TrpcOpenRpcProcedure[] {
  const procedures = router?._def?.procedures;
  if (!isPlainObject(procedures)) {
    throw new OpenRpcTranslationError(
      "invalid_trpc_router",
      "Expected a tRPC v11 router with _def.procedures",
    );
  }

  const results: TrpcOpenRpcProcedure[] = [];
  for (const procedureName of Object.keys(procedures)) {
    const procedure = procedures[procedureName];
    if (!isProcedure(procedure) || procedure._def === undefined) {
      throw new OpenRpcTranslationError(
        "invalid_trpc_procedure",
        `tRPC entry "${sanitizeSourceExcerpt(procedureName)}" is not a valid procedure`,
        { operation: procedureName },
      );
    }
    const def = procedure._def;
    if (def.type === "subscription") continue;
    if (def.type !== "query" && def.type !== "mutation") {
      throw new OpenRpcTranslationError(
        "unsupported_procedure_type",
        `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" has unsupported type "${sanitizeSourceExcerpt(def.type)}"`,
        { operation: procedureName },
      );
    }

    if (procedureName.startsWith(RESERVED_RPC_PREFIX)) {
      throw new OpenRpcTranslationError(
        "reserved_method_name",
        `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" uses reserved prefix "rpc."`,
        { operation: procedureName },
      );
    }
    if (!METHOD_NAME_PATTERN.test(procedureName)) {
      throw new OpenRpcTranslationError(
        "invalid_method_name",
        `tRPC procedure name "${sanitizeSourceExcerpt(procedureName)}" does not match OpenRPC method naming rules`,
        { operation: procedureName },
      );
    }

    const meta = isPlainObject(def.meta) ? def.meta : undefined;
    const summary = readRequiredMetaText(meta, "title", procedureName);
    const description = readRequiredMetaText(meta, "description", procedureName);
    const keywords = parseMetaKeywords(meta, procedureName);
    const metaErrors = parseMetaErrors(meta, procedureName);

    let deprecated: boolean | undefined;
    if (meta !== undefined && Object.hasOwn(meta, "deprecated") && meta.deprecated !== undefined) {
      if (typeof meta.deprecated !== "boolean") {
        throw new OpenRpcTranslationError(
          "invalid_deprecated",
          `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" meta.deprecated must be a boolean`,
          { operation: procedureName },
        );
      }
      deprecated = meta.deprecated;
    }

    const inputSchema = combineTrpcInputs(
      Array.isArray(def.inputs) ? def.inputs : [],
      procedureName,
    );
    let outputSchema: z.ZodType | undefined;
    let outputIsVoid = false;
    if (def.output !== undefined) {
      if (!isZodType(def.output)) {
        throw new OpenRpcTranslationError(
          "unsupported_output_validator",
          `tRPC procedure "${sanitizeSourceExcerpt(procedureName)}" uses a non-Zod output validator`,
          { operation: procedureName },
        );
      }
      outputSchema = def.output;
      outputIsVoid = isZodVoid(outputSchema);
    }

    const inputAcceptsUndefined =
      inputSchema === undefined ? true : inputSchema.safeParse(undefined).success;

    results.push({
      name: procedureName,
      procedureType: def.type,
      summary,
      description,
      ...(keywords !== undefined ? { keywords } : {}),
      ...(deprecated !== undefined ? { deprecated } : {}),
      metaErrors,
      ...(inputSchema !== undefined ? { inputSchema } : {}),
      ...(outputSchema !== undefined ? { outputSchema } : {}),
      outputIsVoid,
      inputAcceptsUndefined,
    });
  }

  if (results.length === 0) {
    throw new OpenRpcTranslationError(
      "empty_router",
      "tRPC router declares no query or mutation procedures",
    );
  }

  return results;
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function resolveComponentRef(
  value: unknown,
  prefix: string,
  bucket: Readonly<Record<string, unknown>> | undefined,
  seen: Set<string> = new Set(),
): unknown {
  let current = value;
  while (
    isPlainObject(current) &&
    typeof current.$ref === "string" &&
    current.$ref.startsWith(prefix) &&
    bucket !== undefined
  ) {
    const rawToken = current.$ref.slice(prefix.length);
    if (rawToken.includes("/") || seen.has(rawToken)) break;
    const name = unescapePointerSegment(rawToken);
    if (!Object.hasOwn(bucket, name)) break;
    seen.add(rawToken);
    current = bucket[name];
  }
  return current;
}

function unwrapTrpcResultEnvelope(
  rawSchema: unknown,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
): { readonly matched: true; readonly schema: unknown } | { readonly matched: false } {
  const resolved = resolveComponentRef(rawSchema, COMPONENT_SCHEMA_PREFIX, schemasBucket);
  if (!isPlainObject(resolved)) return { matched: false };
  if (resolved.type !== undefined && resolved.type !== "object") return { matched: false };
  if (!isPlainObject(resolved.properties)) return { matched: false };

  const outerKeys = Object.keys(resolved.properties);
  if (outerKeys.length !== 1 || outerKeys[0] !== "result") return { matched: false };

  const resultNode = resolveComponentRef(
    resolved.properties.result,
    COMPONENT_SCHEMA_PREFIX,
    schemasBucket,
  );
  if (!isPlainObject(resultNode)) return { matched: false };
  if (resultNode.type !== undefined && resultNode.type !== "object") return { matched: false };
  const resultProps = isPlainObject(resultNode.properties) ? resultNode.properties : {};
  const resultKeys = Object.keys(resultProps);

  if (resultKeys.length === 1 && resultKeys[0] === "data") {
    return { matched: true, schema: structuredClone(resultProps.data) };
  }
  if (resultKeys.length === 0) {
    return { matched: true, schema: { type: "null" } };
  }
  return { matched: false };
}

function isPlainFlattenableObjectSchema(schema: unknown): schema is Record<string, unknown> {
  if (!isPlainObject(schema)) return false;
  if (schema.type !== "object") return false;
  if (!isPlainObject(schema.properties)) return false;
  for (const key of Object.keys(schema)) {
    if (!FLATTENABLE_OBJECT_KEYWORDS.has(key)) return false;
    if (key === "additionalProperties" && schema[key] !== false) return false;
  }
  return true;
}

function extractQueryInputParamSchema(param: Record<string, unknown>): {
  readonly schema: unknown;
  readonly fromJsonContent: boolean;
} | null {
  if (isPlainObject(param.content)) {
    for (const mediaKey of Object.keys(param.content)) {
      const baseMedia = (mediaKey.split(";")[0] ?? "").trim().toLowerCase();
      if (baseMedia === "application/json" || /^application\/[a-z0-9.+-]+\+json$/.test(baseMedia)) {
        const mediaObj = param.content[mediaKey];
        if (isPlainObject(mediaObj) && mediaObj.schema !== undefined) {
          return { schema: mediaObj.schema, fromJsonContent: true };
        }
      }
    }
  }
  if (param.schema !== undefined) {
    return { schema: param.schema, fromJsonContent: false };
  }
  return null;
}

export type UnwrappedTrpcOpenApiResult = {
  readonly document: Record<string, unknown>;
  /** Operation keys formatted as `"GET /path"` or `"POST /path"` identified as tRPC-over-HTTP. */
  readonly trpcOperations: ReadonlySet<string>;
};

const OPENAPI_VERBS = ["get", "post", "put", "patch", "delete"] as const;
const TRPC_COMPATIBLE_VERBS = ["get", "post"] as const;
const NON_TRPC_OPENAPI_VERBS = ["put", "patch", "delete"] as const;

function isJsonMediaType(mediaKey: string): boolean {
  const baseMedia = (mediaKey.split(";")[0] ?? "").trim().toLowerCase();
  return baseMedia === "application/json" || /^application\/[a-z0-9.+-]+\+json$/.test(baseMedia);
}

function hasExplicitTrpcMarker(record: Record<string, unknown>): boolean {
  if (record["x-trpc"] === true || isPlainObject(record["x-trpc"])) return true;
  if (record["x-trpc-openapi"] === true || isPlainObject(record["x-trpc-openapi"])) return true;
  if (record["x-protocol"] === "trpc") return true;
  if (isPlainObject(record["x-http"]) && record["x-http"].protocol === "trpc") return true;
  return false;
}

function isTrpcErrorInnerShape(
  node: unknown,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
): boolean {
  const resolved = resolveComponentRef(node, COMPONENT_SCHEMA_PREFIX, schemasBucket);
  if (!isPlainObject(resolved) || !isPlainObject(resolved.properties)) return false;
  const props = resolved.properties;
  if (props.code !== undefined && props.message !== undefined && props.data !== undefined) {
    return true;
  }
  if (props.json !== undefined) {
    const jsonNode = resolveComponentRef(props.json, COMPONENT_SCHEMA_PREFIX, schemasBucket);
    if (isPlainObject(jsonNode) && isPlainObject(jsonNode.properties)) {
      const jsonProps = jsonNode.properties;
      return (
        jsonProps.code !== undefined &&
        jsonProps.message !== undefined &&
        jsonProps.data !== undefined
      );
    }
  }
  return false;
}

function isTrpcErrorEnvelopeSchema(
  rawSchema: unknown,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
): boolean {
  const resolved = resolveComponentRef(rawSchema, COMPONENT_SCHEMA_PREFIX, schemasBucket);
  if (!isPlainObject(resolved) || !isPlainObject(resolved.properties)) return false;
  const keys = Object.keys(resolved.properties);
  if (keys.length === 1 && keys[0] === "error") {
    return isTrpcErrorInnerShape(resolved.properties.error, schemasBucket);
  }
  return false;
}

function inspectTrpcErrorResponses(
  responses: Record<string, unknown>,
  responsesBucket: Readonly<Record<string, unknown>> | undefined,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
): { readonly hasErrorEnvelope: boolean; readonly matchedCodeCount: number } {
  let hasErrorEnvelope = false;
  let matchedCodeCount = 0;

  for (const statusKey of Object.keys(responses)) {
    if (statusKey !== "default" && !/^[45]\d\d$/.test(statusKey)) continue;
    const resolvedResp = resolveComponentRef(
      responses[statusKey],
      COMPONENT_RESPONSE_PREFIX,
      responsesBucket,
    );
    if (!isPlainObject(resolvedResp)) continue;

    if (/^[45]\d\d$/.test(statusKey) && typeof resolvedResp.description === "string") {
      const desc = resolvedResp.description.trim();
      const expectedStatus = trpcErrorCodeToHttpStatus(desc);
      if (expectedStatus !== undefined && expectedStatus === Number(statusKey)) {
        matchedCodeCount += 1;
      }
    }

    if (isPlainObject(resolvedResp.content)) {
      for (const mediaKey of Object.keys(resolvedResp.content)) {
        if (!isJsonMediaType(mediaKey)) continue;
        const media = resolvedResp.content[mediaKey];
        if (
          isPlainObject(media) &&
          media.schema !== undefined &&
          isTrpcErrorEnvelopeSchema(media.schema, schemasBucket)
        ) {
          hasErrorEnvelope = true;
        }
      }
    }
  }

  return { hasErrorEnvelope, matchedCodeCount };
}

function hasPathParam(
  rawParams: unknown,
  paramsBucket: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (!Array.isArray(rawParams)) return false;
  for (const rawParam of rawParams) {
    const resolvedParam = resolveComponentRef(rawParam, COMPONENT_PARAM_PREFIX, paramsBucket);
    if (isPlainObject(resolvedParam) && resolvedParam.in === "path") {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether an OpenAPI document carries a genuine `@trpc/openapi` source signal,
 * preventing plain REST endpoints whose JSON payloads happen to use `{ result: { data } }`
 * from being misclassified as tRPC or having their response envelope stripped.
 */
function detectTrpcOpenApiDocument(
  doc: Record<string, unknown>,
  paths: Record<string, unknown>,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
  paramsBucket: Readonly<Record<string, unknown>> | undefined,
  responsesBucket: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (hasExplicitTrpcMarker(doc)) return true;

  const isOpenApi311 = doc.openapi === "3.1.1";
  const isOpenApi31 = typeof doc.openapi === "string" && doc.openapi.startsWith("3.1.");
  if (!isOpenApi31) return false;

  let opCount = 0;
  let envelopeOpCount = 0;
  let nonEnvelopeJson2xxOpCount = 0;
  let hasJsonQueryInputParam = false;
  let hasTrpcErrorEnvelope =
    schemasBucket !== undefined &&
    Object.keys(schemasBucket).some((name) => /^TRPCError/i.test(name));
  let maxMatchedTrpcErrorCodes = 0;

  for (const routePath of Object.keys(paths)) {
    if (routePath.includes("{") || routePath.includes("}")) return false;
    const pathItem = paths[routePath];
    if (!isPlainObject(pathItem)) continue;

    for (const nonTrpcVerb of NON_TRPC_OPENAPI_VERBS) {
      if (isPlainObject(pathItem[nonTrpcVerb])) return false;
    }
    if (hasPathParam(pathItem.parameters, paramsBucket)) return false;

    for (const verb of TRPC_COMPATIBLE_VERBS) {
      const operation = pathItem[verb];
      if (!isPlainObject(operation)) continue;
      opCount += 1;

      if (hasPathParam(operation.parameters, paramsBucket)) return false;

      if (verb === "get" && Array.isArray(operation.parameters)) {
        for (const rawParam of operation.parameters) {
          const resolvedParam = resolveComponentRef(rawParam, COMPONENT_PARAM_PREFIX, paramsBucket);
          if (
            isPlainObject(resolvedParam) &&
            resolvedParam.in === "query" &&
            resolvedParam.name === "input"
          ) {
            const extracted = extractQueryInputParamSchema(resolvedParam);
            if (extracted?.fromJsonContent) {
              hasJsonQueryInputParam = true;
            }
          }
        }
      }

      if (isPlainObject(operation.responses)) {
        let opMatchedEnvelope = false;
        let opHasNonEnvelopeJson2xx = false;
        for (const status of Object.keys(operation.responses)) {
          if (!/^2\d\d$/.test(status)) continue;
          const resolvedResp = resolveComponentRef(
            operation.responses[status],
            COMPONENT_RESPONSE_PREFIX,
            responsesBucket,
          );
          if (!isPlainObject(resolvedResp) || !isPlainObject(resolvedResp.content)) continue;
          for (const mediaKey of Object.keys(resolvedResp.content)) {
            if (!isJsonMediaType(mediaKey)) continue;
            const media = resolvedResp.content[mediaKey];
            if (!isPlainObject(media) || media.schema === undefined) continue;
            if (unwrapTrpcResultEnvelope(media.schema, schemasBucket).matched) {
              opMatchedEnvelope = true;
            } else {
              opHasNonEnvelopeJson2xx = true;
            }
          }
        }
        if (opMatchedEnvelope) envelopeOpCount += 1;
        if (opHasNonEnvelopeJson2xx) nonEnvelopeJson2xxOpCount += 1;

        const errSignals = inspectTrpcErrorResponses(
          operation.responses,
          responsesBucket,
          schemasBucket,
        );
        if (errSignals.hasErrorEnvelope) hasTrpcErrorEnvelope = true;
        if (errSignals.matchedCodeCount > maxMatchedTrpcErrorCodes) {
          maxMatchedTrpcErrorCodes = errSignals.matchedCodeCount;
        }
      }
    }
  }

  if (opCount === 0 || envelopeOpCount === 0 || nonEnvelopeJson2xxOpCount > 0) {
    return false;
  }

  if (hasJsonQueryInputParam || hasTrpcErrorEnvelope) {
    return true;
  }

  return isOpenApi311 && maxMatchedTrpcErrorCodes >= 2;
}

/**
 * Normalizes `@trpc/openapi` 3.1.1 documents in OpenAPI mode:
 * - requires a tRPC source signal (explicit tRPC marker, `GET ?input=` JSON query parameter,
 *   tRPC error envelope schema, or OpenAPI 3.1.1 canonical tRPC error codes across an all-envelope
 *   GET/POST-only surface) before unwrapping, so REST endpoints returning `{ result: { data } }`
 *   stay `rest` with their response envelope intact
 * - unwraps 2xx `{ result: { data } }` response envelopes to the `data` schema (and `{ result: {} }` to `{ type: "null" }`)
 * - unpacks `GET ?input=` JSON query parameters into individual query parameters (or drops empty `{}` input)
 * - records matched operations so the emitter marks `x-http.protocol = "trpc"`
 *
 * Missing `summary` or `description` fields are intentionally left untouched so translation fails closed.
 */
export function unwrapTrpcOpenApiDocument(
  rawDocument: Record<string, unknown>,
): UnwrappedTrpcOpenApiResult {
  const doc = structuredClone(rawDocument);
  const trpcOperations = new Set<string>();
  if (!isPlainObject(doc.paths)) {
    return { document: doc, trpcOperations };
  }

  const components = isPlainObject(doc.components) ? doc.components : undefined;
  const schemasBucket =
    components !== undefined && isPlainObject(components.schemas) ? components.schemas : undefined;
  const paramsBucket =
    components !== undefined && isPlainObject(components.parameters)
      ? components.parameters
      : undefined;
  const responsesBucket =
    components !== undefined && isPlainObject(components.responses)
      ? components.responses
      : undefined;

  const docIsTrpc = detectTrpcOpenApiDocument(
    doc,
    doc.paths,
    schemasBucket,
    paramsBucket,
    responsesBucket,
  );

  for (const routePath of Object.keys(doc.paths)) {
    const pathItem = doc.paths[routePath];
    if (!isPlainObject(pathItem)) continue;

    for (const verb of OPENAPI_VERBS) {
      const operation = pathItem[verb];
      if (!isPlainObject(operation)) continue;

      const explicitOpTrpc = hasExplicitTrpcMarker(operation);
      if (!docIsTrpc && !explicitOpTrpc) continue;

      let matchedEnvelope = false;
      if (isPlainObject(operation.responses)) {
        for (const status of Object.keys(operation.responses)) {
          if (!/^2\d\d$/.test(status)) continue;
          const resolvedResp = resolveComponentRef(
            operation.responses[status],
            COMPONENT_RESPONSE_PREFIX,
            responsesBucket,
          );
          if (!isPlainObject(resolvedResp) || !isPlainObject(resolvedResp.content)) continue;
          for (const mediaKey of Object.keys(resolvedResp.content)) {
            if (!isJsonMediaType(mediaKey)) continue;
            const media = resolvedResp.content[mediaKey];
            if (!isPlainObject(media) || media.schema === undefined) continue;
            const unwrapped = unwrapTrpcResultEnvelope(media.schema, schemasBucket);
            if (unwrapped.matched) {
              matchedEnvelope = true;
              // Replace inline on the cloned operation response (even if original was a $ref).
              const clonedResp = structuredClone(resolvedResp);
              const clonedContent = clonedResp.content as Record<string, Record<string, unknown>>;
              const clonedMedia = clonedContent[mediaKey];
              if (clonedMedia !== undefined) {
                clonedMedia.schema = unwrapped.schema;
              }
              operation.responses[status] = clonedResp;
            }
          }
        }
      }

      let matchedQueryInput = false;
      if (verb === "get" && Array.isArray(operation.parameters)) {
        const nextParams: unknown[] = [];
        for (const rawParam of operation.parameters) {
          const resolvedParam = resolveComponentRef(rawParam, COMPONENT_PARAM_PREFIX, paramsBucket);
          if (
            isPlainObject(resolvedParam) &&
            resolvedParam.in === "query" &&
            resolvedParam.name === "input"
          ) {
            const extracted = extractQueryInputParamSchema(resolvedParam);
            if (extracted !== null && (extracted.fromJsonContent || matchedEnvelope)) {
              matchedQueryInput = true;
              const resolvedSchema = resolveComponentRef(
                extracted.schema,
                COMPONENT_SCHEMA_PREFIX,
                schemasBucket,
              );
              if (isPlainFlattenableObjectSchema(resolvedSchema)) {
                const props = resolvedSchema.properties as Record<string, unknown>;
                const requiredSet = new Set(
                  Array.isArray(resolvedSchema.required)
                    ? resolvedSchema.required.filter((r): r is string => typeof r === "string")
                    : [],
                );
                const paramRequired = resolvedParam.required !== false;
                for (const propName of Object.keys(props)) {
                  const propSchema = structuredClone(props[propName]);
                  const propDesc =
                    isPlainObject(propSchema) && typeof propSchema.description === "string"
                      ? propSchema.description
                      : undefined;
                  nextParams.push({
                    name: propName,
                    in: "query",
                    required: paramRequired && requiredSet.has(propName),
                    ...(propDesc !== undefined ? { description: propDesc } : {}),
                    schema: propSchema,
                  });
                }
              } else {
                nextParams.push({
                  name: "input",
                  in: "query",
                  required: resolvedParam.required === true,
                  ...(typeof resolvedParam.description === "string"
                    ? { description: resolvedParam.description }
                    : {}),
                  schema: structuredClone(extracted.schema),
                });
              }
              continue;
            }
          }
          nextParams.push(rawParam);
        }
        if (matchedQueryInput) {
          operation.parameters = nextParams;
        }
      }

      if (matchedEnvelope || matchedQueryInput || explicitOpTrpc) {
        trpcOperations.add(`${verb.toUpperCase()} ${routePath}`);
      }
    }
  }

  return { document: doc, trpcOperations };
}
