import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { type TRPC_ERROR_CODE_KEY, TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import { z } from "zod";
import { isPlainObject } from "./shared.ts";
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
    if (
      prefix === COMPONENT_SCHEMA_PREFIX &&
      Object.keys(current).some((k) => k !== "$ref" && !ENVELOPE_ANNOTATION_KEYWORDS.has(k))
    ) {
      break;
    }
    const rawToken = current.$ref.slice(prefix.length);
    if (rawToken.includes("/") || seen.has(rawToken)) break;
    const name = unescapePointerSegment(rawToken);
    if (!Object.hasOwn(bucket, name)) break;
    seen.add(rawToken);
    current = bucket[name];
  }
  return current;
}

const ENVELOPE_ANNOTATION_KEYWORDS = new Set([
  "title",
  "description",
  "default",
  "example",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
  "$comment",
  "$schema",
  "externalDocs",
  "xml",
]);

function isEmptyPlainObject(value: unknown): boolean {
  return isPlainObject(value) && Object.keys(value).length === 0;
}

function isPlainSinglePropertyEnvelopeObject(
  node: Record<string, unknown>,
  propName: string,
): boolean {
  if (node.type !== "object") return false;
  if (!isPlainObject(node.properties)) return false;
  const propKeys = Object.keys(node.properties);
  if (propKeys.length !== 1 || propKeys[0] !== propName) return false;
  const propVal = node.properties[propName];
  if (!isPlainObject(propVal) && typeof propVal !== "boolean") return false;
  if (
    !Array.isArray(node.required) ||
    node.required.length !== 1 ||
    node.required[0] !== propName
  ) {
    return false;
  }

  for (const key of Object.keys(node)) {
    if (ENVELOPE_ANNOTATION_KEYWORDS.has(key)) continue;
    switch (key) {
      case "type":
      case "properties":
      case "required":
        break;
      case "nullable":
        if (node.nullable !== false) return false;
        break;
      case "additionalProperties":
        if (typeof node.additionalProperties !== "boolean") return false;
        break;
      case "minProperties":
        if (
          typeof node.minProperties !== "number" ||
          !Number.isInteger(node.minProperties) ||
          node.minProperties < 0 ||
          node.minProperties > 1
        ) {
          return false;
        }
        break;
      case "maxProperties":
        if (
          typeof node.maxProperties !== "number" ||
          !Number.isInteger(node.maxProperties) ||
          node.maxProperties < 1
        ) {
          return false;
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

function isEmptyResultEnvelopeObject(node: Record<string, unknown>): boolean {
  let hasObjectEmptyMarker = false;
  let hasExactEmptyValueMarker = false;

  for (const key of Object.keys(node)) {
    if (ENVELOPE_ANNOTATION_KEYWORDS.has(key)) continue;
    switch (key) {
      case "type":
        if (node.type !== "object") return false;
        break;
      case "nullable":
        if (node.nullable !== false) return false;
        break;
      case "properties":
        if (!isEmptyPlainObject(node.properties)) return false;
        hasObjectEmptyMarker = true;
        break;
      case "required":
        if (!Array.isArray(node.required) || node.required.length > 0) return false;
        break;
      case "additionalProperties":
        if (node.additionalProperties !== false) return false;
        hasObjectEmptyMarker = true;
        break;
      case "minProperties":
        if (node.minProperties !== 0) return false;
        break;
      case "maxProperties":
        if (node.maxProperties !== 0) return false;
        hasObjectEmptyMarker = true;
        break;
      case "const":
        if (!isEmptyPlainObject(node.const)) return false;
        hasExactEmptyValueMarker = true;
        break;
      case "enum":
        if (
          !Array.isArray(node.enum) ||
          node.enum.length !== 1 ||
          !isEmptyPlainObject(node.enum[0])
        ) {
          return false;
        }
        hasExactEmptyValueMarker = true;
        break;
      default:
        return false;
    }
  }

  if (hasExactEmptyValueMarker) return true;
  return hasObjectEmptyMarker && node.type === "object";
}

function unwrapTrpcResultEnvelope(
  rawSchema: unknown,
  schemasBucket: Readonly<Record<string, unknown>> | undefined,
): { readonly matched: true; readonly schema: unknown } | { readonly matched: false } {
  const resolved = resolveComponentRef(rawSchema, COMPONENT_SCHEMA_PREFIX, schemasBucket);
  if (!isPlainObject(resolved)) return { matched: false };
  if (!isPlainSinglePropertyEnvelopeObject(resolved, "result")) return { matched: false };

  const resultNode = resolveComponentRef(
    (resolved.properties as Record<string, unknown>).result,
    COMPONENT_SCHEMA_PREFIX,
    schemasBucket,
  );
  if (!isPlainObject(resultNode)) return { matched: false };

  if (isPlainSinglePropertyEnvelopeObject(resultNode, "data")) {
    return {
      matched: true,
      schema: structuredClone((resultNode.properties as Record<string, unknown>).data),
    };
  }
  if (isEmptyResultEnvelopeObject(resultNode)) {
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
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required)) return false;
    for (const reqKey of schema.required) {
      if (typeof reqKey !== "string" || !Object.hasOwn(schema.properties, reqKey)) {
        return false;
      }
    }
  }
  return true;
}

function extractQueryInputParamSchema(
  param: Record<string, unknown>,
): { readonly schema: unknown } | null {
  if (isPlainObject(param.content)) {
    const mediaKeys = Object.keys(param.content);
    if (mediaKeys.some((mediaKey) => !isJsonMediaType(mediaKey))) {
      return null;
    }
    for (const mediaKey of mediaKeys) {
      const mediaObj = param.content[mediaKey];
      if (isPlainObject(mediaObj) && mediaObj.schema !== undefined) {
        return { schema: mediaObj.schema };
      }
    }
  }
  if (param.schema !== undefined) {
    return { schema: param.schema };
  }
  return null;
}

type MergedOpenApiParam = {
  readonly raw: unknown;
  readonly resolved: Record<string, unknown> | undefined;
  readonly origin: "path" | "operation";
};

function mergeOpenApiParameters(
  pathLevelParams: readonly unknown[],
  operationParams: readonly unknown[],
  paramsBucket: Readonly<Record<string, unknown>> | undefined,
  opKey: string,
  strippedHeaders: ReadonlySet<string>,
): MergedOpenApiParam[] {
  const merged: MergedOpenApiParam[] = [];
  const indexByKey = new Map<string, number>();

  const applyList = (list: readonly unknown[], origin: "path" | "operation") => {
    const seenInScope = new Set<string>();
    for (const rawParam of list) {
      const resolved = resolveComponentRef(rawParam, COMPONENT_PARAM_PREFIX, paramsBucket);
      const cloned = structuredClone(rawParam);
      if (
        isPlainObject(resolved) &&
        typeof resolved.name === "string" &&
        resolved.name.length > 0 &&
        typeof resolved.in === "string" &&
        resolved.in.length > 0
      ) {
        const paramIn = resolved.in;
        if (paramIn === "header" && strippedHeaders.has(resolved.name.toLowerCase())) {
          continue;
        }
        const key = `${paramIn}:${paramIn === "header" ? resolved.name.toLowerCase() : resolved.name}`;
        if (seenInScope.has(key)) {
          const scopeLabel = origin === "path" ? "path-level" : "operation-level";
          throw new OpenRpcTranslationError(
            "param_name_clash",
            `Duplicate ${scopeLabel} ${sanitizeSourceExcerpt(paramIn)} parameter "${sanitizeSourceExcerpt(resolved.name)}" in ${opKey}`,
            { operation: opKey },
          );
        }
        seenInScope.add(key);
        const entry: MergedOpenApiParam = { raw: cloned, resolved, origin };
        const existingIdx = indexByKey.get(key);
        if (existingIdx !== undefined) {
          merged[existingIdx] = entry;
        } else {
          indexByKey.set(key, merged.length);
          merged.push(entry);
        }
      } else {
        merged.push({ raw: cloned, resolved: undefined, origin });
      }
    }
  };

  applyList(pathLevelParams, "path");
  applyList(operationParams, "operation");
  return merged;
}

export type UnwrappedTrpcOpenApiResult = {
  readonly document: Record<string, unknown>;
  /** Operation keys formatted as `"GET /path"` or `"POST /path"` treated as tRPC-over-HTTP. */
  readonly trpcOperations: ReadonlySet<string>;
};

const OPENAPI_VERBS = ["get", "post", "put", "patch", "delete"] as const;

function isJsonMediaType(mediaKey: string): boolean {
  const baseMedia = (mediaKey.split(";")[0] ?? "").trim().toLowerCase();
  return baseMedia === "application/json" || /^application\/[a-z0-9.+-]+\+json$/.test(baseMedia);
}

/**
 * Unwraps an OpenAPI document explicitly marked as `@trpc/openapi` output (invoked only when
 * the caller passes `trpcOpenApi: true` / `--trpc-openapi`), treating every operation as tRPC:
 * - refuses PUT, PATCH, and DELETE operations with `trpc_openapi_verb` naming `<VERB> <path>`
 * - requires every 2xx response to have JSON content matching `{ result: { data } }` (with
 *   `required: ["result"]` and `required: ["data"]`, unwrapped to `data`) or `{ result: {} }`
 *   (with `required: ["result"]` and an empty `result` object, unwrapped to `{ type: "null" }`),
 *   refusing anything else with `trpc_openapi_envelope` naming `<VERB> <path>` and the status
 *   (non-JSON media alongside a matching JSON entry is preserved for
 *   the emitter's (openrpc-emitter.ts) `unsupported_media_type` refusal)
 * - unpacks a GET `input` query parameter (after merging path-level inheritance and operation-level
 *   overrides) into individual query parameters when its object schema is plain flattenable,
 *   marking flattened properties required only when the `input` wrapper explicitly sets
 *   `required: true` and refusing collisions with sibling query parameters via `param_name_clash`
 *   (or keeping a single `input` query parameter when the schema is not plain, or when its only
 *   property is itself named `input` and there is no sibling query parameter, because the emitted
 *   CLI sends a lone `input` query parameter as the whole tRPC input)
 * - records every operation in `trpcOperations` so the emitter sets `x-http.protocol = "trpc"`
 *
 * Missing `summary` or `description` fields are intentionally left untouched so translation fails closed.
 */
export function unwrapTrpcOpenApiDocument(
  rawDocument: Record<string, unknown>,
  strippedHeaders: ReadonlySet<string> = new Set(),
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

  for (const routePath of Object.keys(doc.paths)) {
    const pathItem = doc.paths[routePath];
    if (!isPlainObject(pathItem)) continue;

    const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
    const hasPathLevelParams = pathLevelParams.length > 0;

    for (const verb of OPENAPI_VERBS) {
      const operation = pathItem[verb];
      if (!isPlainObject(operation)) continue;

      const opKey = `${verb.toUpperCase()} ${routePath}`;
      if (verb === "put" || verb === "patch" || verb === "delete") {
        throw new OpenRpcTranslationError(
          "trpc_openapi_verb",
          `Operation ${opKey} uses unsupported HTTP verb "${verb.toUpperCase()}" under trpcOpenApi mode (only GET and POST are allowed)`,
          { operation: opKey },
        );
      }

      if (isPlainObject(operation.responses)) {
        for (const status of Object.keys(operation.responses)) {
          if (!/^2\d\d$/.test(status)) continue;
          const resolvedResp = resolveComponentRef(
            operation.responses[status],
            COMPONENT_RESPONSE_PREFIX,
            responsesBucket,
          );
          if (!isPlainObject(resolvedResp) || !isPlainObject(resolvedResp.content)) {
            throw new OpenRpcTranslationError(
              "trpc_openapi_envelope",
              `Response ${status} in ${opKey} has no JSON content under trpcOpenApi mode`,
              { operation: opKey },
            );
          }
          const jsonMediaKeys = Object.keys(resolvedResp.content).filter((mediaKey) =>
            isJsonMediaType(mediaKey),
          );
          if (jsonMediaKeys.length === 0) {
            throw new OpenRpcTranslationError(
              "trpc_openapi_envelope",
              `Response ${status} in ${opKey} has no JSON media entry under trpcOpenApi mode`,
              { operation: opKey },
            );
          }
          // Clone once per 2xx response so all JSON media entries are unwrapped while any
          // sibling non-JSON entry remains for the emitter's (openrpc-emitter.ts)
          // unsupported_media_type refusal.
          const clonedResp = structuredClone(resolvedResp);
          const clonedContent = clonedResp.content as Record<string, unknown>;
          for (const mediaKey of jsonMediaKeys) {
            const media = resolvedResp.content[mediaKey];
            if (!isPlainObject(media) || media.schema === undefined) {
              throw new OpenRpcTranslationError(
                "trpc_openapi_envelope",
                `Response ${status} (${mediaKey}) in ${opKey} is missing a tRPC { result: { data } } or { result: {} } envelope schema`,
                { operation: opKey },
              );
            }
            const unwrapped = unwrapTrpcResultEnvelope(media.schema, schemasBucket);
            if (!unwrapped.matched) {
              throw new OpenRpcTranslationError(
                "trpc_openapi_envelope",
                `Response ${status} (${mediaKey}) in ${opKey} is not a tRPC { result: { data } } or { result: {} } envelope`,
                { operation: opKey },
              );
            }
            const clonedMedia = clonedContent[mediaKey];
            if (isPlainObject(clonedMedia)) {
              clonedMedia.schema = unwrapped.schema;
            }
          }
          operation.responses[status] = clonedResp;
        }
      }

      const opParams = Array.isArray(operation.parameters) ? operation.parameters : [];
      if (hasPathLevelParams || opParams.length > 0) {
        const effectiveParams = mergeOpenApiParameters(
          pathLevelParams,
          opParams,
          paramsBucket,
          opKey,
          strippedHeaders,
        );
        if (verb === "get") {
          const siblingQueryOriginByName = new Map<string, "path" | "operation">();
          for (const entry of effectiveParams) {
            if (
              entry.resolved !== undefined &&
              entry.resolved.in === "query" &&
              typeof entry.resolved.name === "string" &&
              entry.resolved.name !== "input"
            ) {
              siblingQueryOriginByName.set(entry.resolved.name, entry.origin);
            }
          }

          let matchedQueryInput = false;
          const nextParams: unknown[] = [];
          for (const entry of effectiveParams) {
            const resolvedParam = entry.resolved;
            if (
              resolvedParam !== undefined &&
              resolvedParam.in === "query" &&
              resolvedParam.name === "input"
            ) {
              const extracted = extractQueryInputParamSchema(resolvedParam);
              if (extracted !== null) {
                matchedQueryInput = true;
                const resolvedSchema = resolveComponentRef(
                  extracted.schema,
                  COMPONENT_SCHEMA_PREFIX,
                  schemasBucket,
                );
                const flattenable = isPlainFlattenableObjectSchema(resolvedSchema);
                const propNames = flattenable
                  ? Object.keys(resolvedSchema.properties as Record<string, unknown>)
                  : [];
                // Emitted CLI treats a lone query parameter named "input" as the whole tRPC input.
                const collidesWithWholeInput =
                  propNames.length === 1 &&
                  propNames[0] === "input" &&
                  siblingQueryOriginByName.size === 0;
                if (flattenable && !collidesWithWholeInput) {
                  const props = resolvedSchema.properties as Record<string, unknown>;
                  const requiredSet = new Set(
                    Array.isArray(resolvedSchema.required)
                      ? resolvedSchema.required.filter((r): r is string => typeof r === "string")
                      : [],
                  );
                  const paramRequired = resolvedParam.required === true;
                  const inputScope = entry.origin === "path" ? "path-level" : "operation-level";
                  for (const propName of propNames) {
                    const collidingSiblingOrigin = siblingQueryOriginByName.get(propName);
                    if (collidingSiblingOrigin !== undefined) {
                      const siblingScope =
                        collidingSiblingOrigin === "path" ? "path-level" : "operation-level";
                      throw new OpenRpcTranslationError(
                        "param_name_clash",
                        `Parameter "${sanitizeSourceExcerpt(propName)}" clashes across ${inputScope} query parameter "input" (property "${sanitizeSourceExcerpt(propName)}") and ${siblingScope} query parameter "${sanitizeSourceExcerpt(propName)}" in ${opKey}`,
                        { operation: opKey },
                      );
                    }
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
            nextParams.push(entry.raw);
          }
          if (matchedQueryInput || hasPathLevelParams) {
            operation.parameters = nextParams;
          }
        } else if (hasPathLevelParams) {
          operation.parameters = effectiveParams.map((entry) => entry.raw);
        }
      }

      trpcOperations.add(opKey);
    }

    if (hasPathLevelParams) {
      delete pathItem.parameters;
    }
  }

  return { document: doc, trpcOperations };
}
