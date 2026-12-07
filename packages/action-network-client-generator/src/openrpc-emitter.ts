import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { isPlainObject } from "./shared.ts";
import type { TrpcRouterLike } from "./trpc.ts";
import {
  OpenRpcTranslationError,
  readTrpcRouterForOpenRpc,
  sanitizeSourceExcerpt,
  unwrapTrpcOpenApiDocument,
} from "./trpc-openapi.ts";

/**
 * Deterministic OpenAPI (3.0 / 3.1 / `@trpc/openapi` 3.1.1 / `@hono/zod-openapi`)
 * and tRPC v11 router translator to OpenRPC 1.4.1 with Draft-07 schemas.
 */

export { OpenRpcTranslationError, sanitizeSourceExcerpt } from "./trpc-openapi.ts";

const OPENRPC_VERSION = "1.4.1";
const REST_METHOD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
const TRPC_METHOD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
const HOISTED_NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const RESERVED_RPC_PREFIX = "rpc.";
const RFC6901_TOKEN_PATTERN = /^(?:[^~/]|~[01])+$/;
const URL_USERINFO_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/;

const COMPONENT_SCHEMA_PREFIX = "#/components/schemas/";
const COMPONENT_PARAM_PREFIX = "#/components/parameters/";
const COMPONENT_BODY_PREFIX = "#/components/requestBodies/";
const COMPONENT_RESPONSE_PREFIX = "#/components/responses/";

const OPENAPI_SUPPORTED_VERBS = ["get", "post", "put", "patch", "delete"] as const;
type OpenApiVerb = (typeof OPENAPI_SUPPORTED_VERBS)[number];
type HttpMethodUpper = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const ALWAYS_STRIPPED_HEADERS = new Set(["authorization", "accept", "content-type"]);

const FORBIDDEN_SCHEMA_KEYWORDS = new Set([
  "unevaluatedProperties",
  "unevaluatedItems",
  "$dynamicRef",
  "$dynamicAnchor",
  "$anchor",
  "$recursiveRef",
  "$id",
  "dependentRequired",
  "dependentSchemas",
]);

const STRIPPED_SCHEMA_KEYWORDS = new Set([
  "$schema",
  "discriminator",
  "xml",
  "externalDocs",
  "example",
  "deprecated",
  "nullable",
  "definitions",
  "$defs",
]);

const REF_ANNOTATION_SIBLINGS = new Set([
  "$schema",
  "discriminator",
  "xml",
  "externalDocs",
  "example",
  "examples",
  "deprecated",
  "nullable",
  "definitions",
  "$defs",
  "title",
  "description",
  "summary",
  "$comment",
  "default",
  "readOnly",
  "writeOnly",
]);

const ALLOWED_DRAFT07_KEYWORDS = new Set([
  "$comment",
  "title",
  "description",
  "default",
  "readOnly",
  "writeOnly",
  "examples",
  "multipleOf",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "items",
  "additionalItems",
  "maxItems",
  "minItems",
  "uniqueItems",
  "contains",
  "maxProperties",
  "minProperties",
  "required",
  "properties",
  "patternProperties",
  "additionalProperties",
  "dependencies",
  "propertyNames",
  "const",
  "enum",
  "type",
  "format",
  "contentMediaType",
  "contentEncoding",
  "if",
  "then",
  "else",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
]);

const BODY_FLATTEN_ALLOWLIST = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "title",
  "description",
]);

export type OpenRpcInfo = {
  readonly title: string;
  readonly description: string;
  readonly version: string;
};

export type OpenRpcInfoInput = {
  readonly title: string;
  readonly description?: string;
  readonly version: string;
};

export type OpenRpcHttpBinding = {
  readonly method: HttpMethodUpper;
  readonly path: string;
  readonly protocol: "rest" | "trpc";
};

export type OpenRpcParamLocation = "path" | "query" | "header" | "body";

export type OpenRpcContentDescriptor = {
  readonly name: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly deprecated?: boolean;
  readonly "x-http-in"?: OpenRpcParamLocation;
  readonly schema: Record<string, unknown> | boolean;
};

export type OpenRpcResultDescriptor = {
  readonly name: string;
  readonly description: string;
  readonly schema: Record<string, unknown> | boolean;
};

export type OpenRpcErrorObject = {
  readonly code: number;
  readonly message: string;
};

export type OpenRpcTagObject = {
  readonly name: string;
};

export type OpenRpcMethod = {
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly paramStructure: "by-name";
  readonly deprecated?: boolean;
  readonly tags?: readonly OpenRpcTagObject[];
  readonly "x-rex-mutating": boolean;
  readonly "x-rex-keywords"?: readonly string[];
  readonly "x-rex-auth"?: readonly string[];
  readonly "x-rex-category"?: string;
  readonly "x-rex-timeout-ms"?: number;
  readonly "x-http": OpenRpcHttpBinding;
  readonly params: readonly OpenRpcContentDescriptor[];
  readonly result: OpenRpcResultDescriptor;
  readonly errors: readonly OpenRpcErrorObject[];
};

export type OpenRpcDocument = {
  readonly openrpc: "1.4.1";
  readonly info: OpenRpcInfo;
  readonly "x-rex-category"?: string;
  readonly "x-rex-timeout-ms"?: number;
  readonly methods: readonly OpenRpcMethod[];
  readonly components?: {
    readonly schemas: Readonly<Record<string, Record<string, unknown> | boolean>>;
  };
};

export type OpenApiDocumentProducer = {
  readonly getOpenAPIDocument: (config: {
    readonly openapi: string;
    readonly info: { readonly title: string; readonly version: string };
  }) => unknown;
};

export type EmitOpenRpcSource =
  | {
      readonly kind: "openapi";
      readonly document: Record<string, unknown>;
      readonly info?: Partial<OpenRpcInfoInput>;
    }
  | {
      readonly kind: "openapi-app";
      readonly app: OpenApiDocumentProducer;
      readonly info: OpenRpcInfoInput;
    }
  | {
      readonly kind: "openapi-text";
      readonly text: string;
      readonly format?: "json" | "yaml" | "auto";
      readonly info?: Partial<OpenRpcInfoInput>;
    }
  | {
      readonly kind: "trpc";
      readonly router: TrpcRouterLike;
      readonly info: OpenRpcInfoInput;
    };

export type EmitOpenRpcOptions = {
  readonly reservedHeaderNames?: readonly string[];
  readonly authSchemes?: readonly string[];
  readonly operationAuth?: Readonly<Record<string, readonly string[] | null>>;
  readonly category?: string;
  readonly timeoutMs?: number;
  /** True only for a document generated by `@trpc/openapi`; absent or false means REST. */
  readonly trpcOpenApi?: boolean;
};

export type EmitOpenRpcResult = {
  readonly document: OpenRpcDocument;
  readonly json: string;
  readonly warnings: readonly string[];
};

export type EmitOpenRpcFromFileOptions = EmitOpenRpcOptions & {
  readonly kind: "openapi" | "trpc";
  readonly exportName?: string;
  readonly info?: Partial<OpenRpcInfoInput>;
};

function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalJsonKey(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && Object.is(value, -0)) return "0";
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonKey(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareAscii);
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJsonKey(record[key])}`).join(",")}}`;
}

function hasUrlUserinfo(rawUrl: string): boolean {
  if (URL_USERINFO_PATTERN.test(rawUrl)) return true;
  const substituted = rawUrl.replace(/\{[^{}]+\}/g, "placeholder");
  try {
    const parsed = new URL(substituted);
    return parsed.username.length > 0 || parsed.password.length > 0;
  } catch {
    return false;
  }
}

function isJsonMediaType(mediaType: string): boolean {
  const base = (mediaType.split(";")[0] ?? "").trim().toLowerCase();
  return base === "application/json" || /^application\/[a-z0-9.+-]+\+json$/.test(base);
}

function isPlainFlattenableObject(schema: unknown): schema is Record<string, unknown> {
  if (!isPlainObject(schema)) return false;
  if (schema.type !== "object") return false;
  if (!isPlainObject(schema.properties)) return false;
  for (const key of Object.keys(schema)) {
    if (!BODY_FLATTEN_ALLOWLIST.has(key)) return false;
    if (key === "additionalProperties" && schema[key] !== false) return false;
  }
  return true;
}

function containsRootSelfRef(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => containsRootSelfRef(item));
  if (!isPlainObject(value)) return false;
  if (value.$ref === "#") return true;
  for (const key of Object.keys(value)) {
    if (key === "definitions" || key === "$defs") continue;
    if (containsRootSelfRef(value[key])) return true;
  }
  return false;
}

function openSchemaObjects(value: unknown): Record<string, unknown> | boolean {
  if (typeof value === "boolean") return value;
  if (!isPlainObject(value)) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (key === "additionalProperties" && entry === false) continue;
    if (key === "properties" || key === "patternProperties") {
      if (isPlainObject(entry)) {
        const nextMap: Record<string, unknown> = {};
        for (const propKey of Object.keys(entry)) {
          defineOwn(nextMap, propKey, openSchemaObjects(entry[propKey]));
        }
        defineOwn(out, key, nextMap);
      } else {
        defineOwn(out, key, entry);
      }
      continue;
    }
    if (key === "dependencies" && isPlainObject(entry)) {
      const nextDeps: Record<string, unknown> = {};
      for (const depKey of Object.keys(entry)) {
        const depVal = entry[depKey];
        defineOwn(
          nextDeps,
          depKey,
          Array.isArray(depVal) ? [...depVal] : openSchemaObjects(depVal),
        );
      }
      defineOwn(out, key, nextDeps);
      continue;
    }
    if (key === "allOf" || key === "anyOf" || key === "oneOf") {
      if (Array.isArray(entry)) {
        defineOwn(
          out,
          key,
          entry.map((item) => openSchemaObjects(item)),
        );
      } else {
        defineOwn(out, key, entry);
      }
      continue;
    }
    if (key === "items") {
      if (Array.isArray(entry)) {
        defineOwn(
          out,
          key,
          entry.map((item) => openSchemaObjects(item)),
        );
      } else {
        defineOwn(out, key, openSchemaObjects(entry));
      }
      continue;
    }
    if (
      key === "additionalItems" ||
      key === "additionalProperties" ||
      key === "contains" ||
      key === "propertyNames" ||
      key === "not" ||
      key === "if" ||
      key === "then" ||
      key === "else"
    ) {
      defineOwn(out, key, openSchemaObjects(entry));
      continue;
    }
    defineOwn(out, key, structuredClone(entry));
  }
  return out;
}

function schemaContainsClosedObject(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (value.additionalProperties === false) return true;
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (key === "properties" || key === "patternProperties") {
      if (isPlainObject(entry)) {
        for (const propKey of Object.keys(entry)) {
          if (schemaContainsClosedObject(entry[propKey])) return true;
        }
      }
      continue;
    }
    if (key === "dependencies" && isPlainObject(entry)) {
      for (const depKey of Object.keys(entry)) {
        const depVal = entry[depKey];
        if (!Array.isArray(depVal) && schemaContainsClosedObject(depVal)) return true;
      }
      continue;
    }
    if (key === "allOf" || key === "anyOf" || key === "oneOf") {
      if (Array.isArray(entry) && entry.some((item) => schemaContainsClosedObject(item))) {
        return true;
      }
      continue;
    }
    if (key === "items") {
      if (Array.isArray(entry)) {
        if (entry.some((item) => schemaContainsClosedObject(item))) return true;
      } else if (schemaContainsClosedObject(entry)) {
        return true;
      }
      continue;
    }
    if (
      key === "additionalItems" ||
      key === "additionalProperties" ||
      key === "contains" ||
      key === "propertyNames" ||
      key === "not" ||
      key === "if" ||
      key === "then" ||
      key === "else"
    ) {
      if (schemaContainsClosedObject(entry)) return true;
    }
  }
  return false;
}

function rewriteComponentRefs(
  value: unknown,
  renameMap: ReadonlyMap<string, string>,
): Record<string, unknown> | boolean {
  if (typeof value === "boolean") return value;
  if (!isPlainObject(value)) return {};
  if (renameMap.size === 0) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (key === "$ref" && typeof entry === "string" && entry.startsWith(COMPONENT_SCHEMA_PREFIX)) {
      const token = entry.slice(COMPONENT_SCHEMA_PREFIX.length);
      if (!token.includes("/")) {
        const name = unescapePointerSegment(token);
        const renamed = renameMap.get(name);
        if (renamed !== undefined) {
          defineOwn(out, "$ref", `${COMPONENT_SCHEMA_PREFIX}${escapePointerSegment(renamed)}`);
          continue;
        }
      }
      defineOwn(out, "$ref", entry);
      continue;
    }
    if (key === "properties" || key === "patternProperties") {
      if (isPlainObject(entry)) {
        const nextMap: Record<string, unknown> = {};
        for (const propKey of Object.keys(entry)) {
          defineOwn(nextMap, propKey, rewriteComponentRefs(entry[propKey], renameMap));
        }
        defineOwn(out, key, nextMap);
      } else {
        defineOwn(out, key, entry);
      }
      continue;
    }
    if (key === "dependencies" && isPlainObject(entry)) {
      const nextDeps: Record<string, unknown> = {};
      for (const depKey of Object.keys(entry)) {
        const depVal = entry[depKey];
        defineOwn(
          nextDeps,
          depKey,
          Array.isArray(depVal) ? [...depVal] : rewriteComponentRefs(depVal, renameMap),
        );
      }
      defineOwn(out, key, nextDeps);
      continue;
    }
    if (key === "allOf" || key === "anyOf" || key === "oneOf") {
      if (Array.isArray(entry)) {
        defineOwn(
          out,
          key,
          entry.map((item) => rewriteComponentRefs(item, renameMap)),
        );
      } else {
        defineOwn(out, key, entry);
      }
      continue;
    }
    if (key === "items") {
      if (Array.isArray(entry)) {
        defineOwn(
          out,
          key,
          entry.map((item) => rewriteComponentRefs(item, renameMap)),
        );
      } else {
        defineOwn(out, key, rewriteComponentRefs(entry, renameMap));
      }
      continue;
    }
    if (
      key === "additionalItems" ||
      key === "additionalProperties" ||
      key === "contains" ||
      key === "propertyNames" ||
      key === "not" ||
      key === "if" ||
      key === "then" ||
      key === "else"
    ) {
      defineOwn(out, key, rewriteComponentRefs(entry, renameMap));
      continue;
    }
    defineOwn(out, key, structuredClone(entry));
  }
  return out;
}

function collectReferencedComponentSchemas(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedComponentSchemas(item, into);
    return;
  }
  if (!isPlainObject(value)) return;
  if (typeof value.$ref === "string" && value.$ref.startsWith(COMPONENT_SCHEMA_PREFIX)) {
    const token = value.$ref.slice(COMPONENT_SCHEMA_PREFIX.length);
    if (!token.includes("/")) {
      into.add(unescapePointerSegment(token));
    }
  }
  for (const key of Object.keys(value)) {
    collectReferencedComponentSchemas(value[key], into);
  }
}

type SchemaRegistry = {
  readonly outputSchemas: Record<string, Record<string, unknown> | boolean>;
  readonly schemaOrigins: Map<string, string>;
  readonly inProgressOpenApi: Set<string>;
  readonly sourceOpenApiSchemas: Readonly<Record<string, unknown>>;
};

function createSchemaRegistry(
  sourceOpenApiSchemas: Readonly<Record<string, unknown>> = {},
): SchemaRegistry {
  return {
    outputSchemas: {},
    schemaOrigins: new Map(),
    inProgressOpenApi: new Set(),
    sourceOpenApiSchemas,
  };
}

function registerComponentSchema(
  registry: SchemaRegistry,
  name: string,
  schema: Record<string, unknown> | boolean,
  origin: string,
): void {
  if (Object.hasOwn(registry.outputSchemas, name)) {
    const existing = registry.outputSchemas[name];
    if (canonicalJsonKey(existing) !== canonicalJsonKey(schema)) {
      const existingOrigin = registry.schemaOrigins.get(name) ?? "earlier definition";
      throw new OpenRpcTranslationError(
        "hoisted_schema_collision",
        `Schema name "${sanitizeSourceExcerpt(name)}" collides with an existing different schema (${existingOrigin} vs ${origin})`,
      );
    }
    return;
  }
  defineOwn(registry.outputSchemas, name, schema);
  registry.schemaOrigins.set(name, origin);
}

function resolveOpenApiComponentBucket(
  doc: Record<string, unknown>,
  bucketName: "schemas" | "parameters" | "requestBodies" | "responses",
): Readonly<Record<string, unknown>> {
  if (!isPlainObject(doc.components)) return {};
  const bucket = doc.components[bucketName];
  return isPlainObject(bucket) ? bucket : {};
}

function resolveOpenApiLocalRef(
  value: unknown,
  prefix: string,
  bucket: Readonly<Record<string, unknown>>,
  operation: string,
): unknown {
  const seen = new Set<string>();
  let current = value;
  while (isPlainObject(current) && typeof current.$ref === "string") {
    const ref = current.$ref;
    if (!ref.startsWith(prefix)) {
      throw new OpenRpcTranslationError(
        "unsupported_ref",
        `Unsupported $ref "${sanitizeSourceExcerpt(ref)}" in operation "${sanitizeSourceExcerpt(operation)}"`,
        { operation },
      );
    }
    const token = ref.slice(prefix.length);
    if (token.length === 0 || token.includes("/") || !RFC6901_TOKEN_PATTERN.test(token)) {
      throw new OpenRpcTranslationError(
        "invalid_ref",
        `Invalid $ref "${sanitizeSourceExcerpt(ref)}" in operation "${sanitizeSourceExcerpt(operation)}"`,
        { operation },
      );
    }
    const name = unescapePointerSegment(token);
    if (seen.has(name)) {
      throw new OpenRpcTranslationError(
        "cyclic_ref",
        `Cyclic $ref "${sanitizeSourceExcerpt(ref)}" in operation "${sanitizeSourceExcerpt(operation)}"`,
        { operation },
      );
    }
    if (!Object.hasOwn(bucket, name)) {
      throw new OpenRpcTranslationError(
        "unresolved_ref",
        `Unresolved $ref "${sanitizeSourceExcerpt(ref)}" in operation "${sanitizeSourceExcerpt(operation)}"`,
        { operation },
      );
    }
    seen.add(name);
    current = bucket[name];
  }
  return current;
}

type ConvertContext = {
  readonly registry: SchemaRegistry;
  readonly methodName: string;
  readonly methodSlug: string;
  readonly openObjects: boolean;
  readonly localRefMap: ReadonlyMap<string, string>;
};

function copyOpenApiComponentSchema(
  registry: SchemaRegistry,
  schemaName: string,
  methodName: string,
): void {
  if (!Object.hasOwn(registry.sourceOpenApiSchemas, schemaName)) {
    throw new OpenRpcTranslationError(
      "unresolved_ref",
      `Unresolved OpenAPI schema $ref "#/components/schemas/${sanitizeSourceExcerpt(schemaName)}" in operation "${sanitizeSourceExcerpt(methodName)}"`,
      { operation: methodName },
    );
  }
  if (registry.inProgressOpenApi.has(schemaName)) return;

  registry.inProgressOpenApi.add(schemaName);
  try {
    const rawTarget = registry.sourceOpenApiSchemas[schemaName];
    const safeSlug = schemaName.replace(/[^A-Za-z0-9_]/g, "_");
    const converted = convertSchemaNode(rawTarget, {
      registry,
      methodName,
      methodSlug: safeSlug.length > 0 ? safeSlug : "component",
      openObjects: false,
      localRefMap: new Map(),
    });
    registerComponentSchema(
      registry,
      schemaName,
      converted,
      `OpenAPI components.schemas.${sanitizeSourceExcerpt(schemaName)}`,
    );
  } finally {
    registry.inProgressOpenApi.delete(schemaName);
  }
}

function hoistLocalDefinitions(
  node: Record<string, unknown>,
  ctx: ConvertContext,
): ReadonlyMap<string, string> {
  const defMaps: Array<{
    readonly key: "definitions" | "$defs";
    readonly map: Record<string, unknown>;
  }> = [];
  for (const key of ["definitions", "$defs"] as const) {
    if (!Object.hasOwn(node, key)) continue;
    const rawMap = node[key];
    if (!isPlainObject(rawMap)) {
      throw new OpenRpcTranslationError(
        "invalid_definitions",
        `Schema "${key}" in operation "${sanitizeSourceExcerpt(ctx.methodName)}" must be an object`,
        { operation: ctx.methodName },
      );
    }
    defMaps.push({ key, map: rawMap });
  }
  if (defMaps.length === 0) return ctx.localRefMap;

  const nextMap = new Map(ctx.localRefMap);
  const entriesToHoist: Array<{
    readonly sourceKey: "definitions" | "$defs";
    readonly defName: string;
    readonly hoistedName: string;
    readonly rawSchema: unknown;
  }> = [];

  for (const { key, map } of defMaps) {
    for (const defName of Object.keys(map)) {
      const hoistedName = `${ctx.methodSlug}__${defName}`;
      if (!HOISTED_NAME_PATTERN.test(hoistedName)) {
        throw new OpenRpcTranslationError(
          "invalid_hoisted_schema_name",
          `Hoisted schema name "${sanitizeSourceExcerpt(hoistedName)}" from ${key}.${sanitizeSourceExcerpt(defName)} in "${sanitizeSourceExcerpt(ctx.methodName)}" must match ^[A-Za-z0-9_]+$`,
          { operation: ctx.methodName },
        );
      }
      const targetPointer = `${COMPONENT_SCHEMA_PREFIX}${hoistedName}`;
      nextMap.set(`#/${key}/${escapePointerSegment(defName)}`, targetPointer);
      nextMap.set(`#/${key}/${defName}`, targetPointer);
      entriesToHoist.push({
        sourceKey: key,
        defName,
        hoistedName,
        rawSchema: map[defName],
      });
    }
  }

  const childCtx: ConvertContext = { ...ctx, openObjects: false, localRefMap: nextMap };
  for (const entry of entriesToHoist) {
    const converted = convertSchemaNode(entry.rawSchema, childCtx);
    registerComponentSchema(
      ctx.registry,
      entry.hoistedName,
      converted,
      `hoisted from method "${sanitizeSourceExcerpt(ctx.methodName)}" (${entry.sourceKey}.${sanitizeSourceExcerpt(entry.defName)})`,
    );
  }

  return nextMap;
}

function convertSchemaNode(raw: unknown, ctx: ConvertContext): Record<string, unknown> | boolean {
  if (typeof raw === "boolean") return raw;
  if (!isPlainObject(raw)) {
    throw new OpenRpcTranslationError(
      "invalid_schema",
      `Expected schema object or boolean in operation "${sanitizeSourceExcerpt(ctx.methodName)}", got "${sanitizeSourceExcerpt(raw)}"`,
      { operation: ctx.methodName },
    );
  }

  // Fail closed on forbidden non-Draft-07 keywords before any rewrite/strip.
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_SCHEMA_KEYWORDS.has(key)) {
      throw new OpenRpcTranslationError(
        "forbidden_schema_keyword",
        `Forbidden schema keyword "${key}" in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
        { operation: ctx.methodName },
      );
    }
  }

  // Hoist any definitions / $defs entries into components.schemas first.
  const localRefMap = hoistLocalDefinitions(raw, ctx);
  const activeCtx: ConvertContext = localRefMap === ctx.localRefMap ? ctx : { ...ctx, localRefMap };

  // Handle $ref nodes (rewriting local hoisted refs and copying OpenAPI component refs).
  if (Object.hasOwn(raw, "$ref")) {
    const refVal = raw.$ref;
    if (typeof refVal !== "string" || refVal.length === 0) {
      throw new OpenRpcTranslationError(
        "invalid_ref",
        `Schema $ref must be a non-empty string in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
        { operation: ctx.methodName },
      );
    }

    let rewrittenRef: string;
    const mappedLocal = activeCtx.localRefMap.get(refVal);
    if (mappedLocal !== undefined) {
      rewrittenRef = mappedLocal;
    } else if (refVal.startsWith(COMPONENT_SCHEMA_PREFIX)) {
      const token = refVal.slice(COMPONENT_SCHEMA_PREFIX.length);
      if (token.length === 0 || token.includes("/") || !RFC6901_TOKEN_PATTERN.test(token)) {
        throw new OpenRpcTranslationError(
          "invalid_ref",
          `Invalid component schema $ref "${sanitizeSourceExcerpt(refVal)}" in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      const componentName = unescapePointerSegment(token);
      copyOpenApiComponentSchema(activeCtx.registry, componentName, ctx.methodName);
      rewrittenRef = `${COMPONENT_SCHEMA_PREFIX}${escapePointerSegment(componentName)}`;
    } else {
      throw new OpenRpcTranslationError(
        "unsupported_ref",
        `Unsupported or unresolved $ref "${sanitizeSourceExcerpt(refVal)}" in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
        { operation: ctx.methodName },
      );
    }

    const refOnly: Record<string, unknown> = { $ref: rewrittenRef };
    const constraintSiblings: Record<string, unknown> = {};
    for (const key of Object.keys(raw)) {
      if (key === "$ref" || REF_ANNOTATION_SIBLINGS.has(key) || key.startsWith("x-")) continue;
      defineOwn(constraintSiblings, key, raw[key]);
    }

    const baseSchema: Record<string, unknown> =
      Object.keys(constraintSiblings).length > 0
        ? { allOf: [refOnly, convertSchemaNode(constraintSiblings, activeCtx)] }
        : refOnly;

    if (raw.nullable === true) {
      return { anyOf: [baseSchema, { type: "null" }] };
    }
    return baseSchema;
  }

  const out: Record<string, unknown> = {};

  // Handle OpenAPI 3.0 boolean exclusiveMinimum / exclusiveMaximum -> Draft-07 numeric.
  let skipMinimum = false;
  let skipMaximum = false;
  if (Object.hasOwn(raw, "exclusiveMinimum") && typeof raw.exclusiveMinimum === "boolean") {
    if (raw.exclusiveMinimum) {
      if (typeof raw.minimum !== "number" || !Number.isFinite(raw.minimum)) {
        throw new OpenRpcTranslationError(
          "invalid_exclusive_bound",
          `Boolean exclusiveMinimum:true requires numeric minimum in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      defineOwn(out, "exclusiveMinimum", raw.minimum);
      skipMinimum = true;
    }
  }
  if (Object.hasOwn(raw, "exclusiveMaximum") && typeof raw.exclusiveMaximum === "boolean") {
    if (raw.exclusiveMaximum) {
      if (typeof raw.maximum !== "number" || !Number.isFinite(raw.maximum)) {
        throw new OpenRpcTranslationError(
          "invalid_exclusive_bound",
          `Boolean exclusiveMaximum:true requires numeric maximum in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      defineOwn(out, "exclusiveMaximum", raw.maximum);
      skipMaximum = true;
    }
  }

  // Handle Draft 2020-12 prefixItems -> Draft-07 items[] + additionalItems.
  const hasPrefixItems = Object.hasOwn(raw, "prefixItems");
  if (hasPrefixItems) {
    const prefixItems = raw.prefixItems;
    if (!Array.isArray(prefixItems) || prefixItems.length === 0) {
      throw new OpenRpcTranslationError(
        "invalid_prefix_items",
        `prefixItems must be a non-empty array in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
        { operation: ctx.methodName },
      );
    }
    defineOwn(
      out,
      "items",
      prefixItems.map((entry) => convertSchemaNode(entry, activeCtx)),
    );
    if (Object.hasOwn(raw, "items")) {
      defineOwn(out, "additionalItems", convertSchemaNode(raw.items, activeCtx));
    } else if (Object.hasOwn(raw, "additionalItems")) {
      defineOwn(out, "additionalItems", convertSchemaNode(raw.additionalItems, activeCtx));
    } else {
      defineOwn(out, "additionalItems", true);
    }
  }

  for (const key of Object.keys(raw)) {
    if (STRIPPED_SCHEMA_KEYWORDS.has(key) || key.startsWith("x-")) continue;
    if (key === "prefixItems") continue;
    if (hasPrefixItems && (key === "items" || key === "additionalItems")) continue;
    if (key === "exclusiveMinimum" && typeof raw[key] === "boolean") continue;
    if (key === "exclusiveMaximum" && typeof raw[key] === "boolean") continue;
    if (key === "minimum" && skipMinimum) continue;
    if (key === "maximum" && skipMaximum) continue;

    if (!ALLOWED_DRAFT07_KEYWORDS.has(key)) {
      throw new OpenRpcTranslationError(
        "unsupported_schema_keyword",
        `Unsupported schema keyword "${sanitizeSourceExcerpt(key)}" in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
        { operation: ctx.methodName },
      );
    }

    const entry = raw[key];
    if (key === "additionalProperties" && activeCtx.openObjects && entry === false) {
      continue;
    }

    if (key === "properties" || key === "patternProperties") {
      if (!isPlainObject(entry)) {
        throw new OpenRpcTranslationError(
          "invalid_schema",
          `Schema keyword "${key}" must be an object in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      const nextMap: Record<string, unknown> = {};
      for (const propKey of Object.keys(entry)) {
        defineOwn(nextMap, propKey, convertSchemaNode(entry[propKey], activeCtx));
      }
      defineOwn(out, key, nextMap);
      continue;
    }

    if (key === "dependencies") {
      if (!isPlainObject(entry)) {
        throw new OpenRpcTranslationError(
          "invalid_schema",
          `Schema keyword "dependencies" must be an object in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      const nextDeps: Record<string, unknown> = {};
      for (const depKey of Object.keys(entry)) {
        const depVal = entry[depKey];
        defineOwn(
          nextDeps,
          depKey,
          Array.isArray(depVal) ? [...depVal] : convertSchemaNode(depVal, activeCtx),
        );
      }
      defineOwn(out, key, nextDeps);
      continue;
    }

    if (key === "items") {
      if (Array.isArray(entry)) {
        defineOwn(
          out,
          key,
          entry.map((item) => convertSchemaNode(item, activeCtx)),
        );
      } else {
        defineOwn(out, key, convertSchemaNode(entry, activeCtx));
      }
      continue;
    }

    if (key === "allOf" || key === "anyOf" || key === "oneOf") {
      if (!Array.isArray(entry) || entry.length === 0) {
        throw new OpenRpcTranslationError(
          "invalid_schema",
          `Schema keyword "${key}" must be a non-empty array in operation "${sanitizeSourceExcerpt(ctx.methodName)}"`,
          { operation: ctx.methodName },
        );
      }
      defineOwn(
        out,
        key,
        entry.map((item) => convertSchemaNode(item, activeCtx)),
      );
      continue;
    }

    if (
      key === "additionalItems" ||
      key === "additionalProperties" ||
      key === "contains" ||
      key === "propertyNames" ||
      key === "not" ||
      key === "if" ||
      key === "then" ||
      key === "else"
    ) {
      defineOwn(out, key, convertSchemaNode(entry, activeCtx));
      continue;
    }

    defineOwn(out, key, structuredClone(entry));
  }

  // Handle OpenAPI 3.0 nullable: true -> type [T, "null"] or anyOf [S, { type: "null" }].
  if (raw.nullable === true) {
    const hasEnum = Object.hasOwn(out, "enum");
    const hasNonNullConst = Object.hasOwn(out, "const") && out.const !== null;
    const typeVal = out.type;
    if (hasEnum || hasNonNullConst || typeVal === undefined) {
      return { anyOf: [out, { type: "null" }] };
    }
    if (typeof typeVal === "string") {
      if (typeVal !== "null") {
        defineOwn(out, "type", [typeVal, "null"]);
      }
    } else if (Array.isArray(typeVal)) {
      if (!typeVal.includes("null")) {
        defineOwn(out, "type", [...typeVal, "null"]);
      }
    } else {
      return { anyOf: [out, { type: "null" }] };
    }
  }

  return out;
}

function convertRootSchema(
  raw: unknown,
  registry: SchemaRegistry,
  methodName: string,
  slotName: string,
  openObjects: boolean,
): Record<string, unknown> | boolean {
  const methodSlug = methodName.replace(/\./g, "_");
  if (isPlainObject(raw) && containsRootSelfRef(raw)) {
    const safeSlot = slotName.replace(/[^A-Za-z0-9_]/g, "_") || "root";
    const hoistedName = `${methodSlug}__${safeSlot}`;
    if (!HOISTED_NAME_PATTERN.test(hoistedName)) {
      throw new OpenRpcTranslationError(
        "invalid_hoisted_schema_name",
        `Hoisted root schema name "${sanitizeSourceExcerpt(hoistedName)}" must match ^[A-Za-z0-9_]+$`,
        { operation: methodName },
      );
    }
    const targetRef = `${COMPONENT_SCHEMA_PREFIX}${hoistedName}`;
    const localRefMap = new Map<string, string>([["#", targetRef]]);
    const converted = convertSchemaNode(raw, {
      registry,
      methodName,
      methodSlug,
      openObjects,
      localRefMap,
    });
    const finalized = openObjects ? openSchemaObjects(converted) : converted;
    registerComponentSchema(
      registry,
      hoistedName,
      finalized,
      `hoisted recursive root from method "${sanitizeSourceExcerpt(methodName)}" (${safeSlot})`,
    );
    return { $ref: targetRef };
  }

  const converted = convertSchemaNode(raw, {
    registry,
    methodName,
    methodSlug,
    openObjects,
    localRefMap: new Map(),
  });
  return openObjects ? openSchemaObjects(converted) : converted;
}

function liftSchemaDescription(
  schema: Record<string, unknown> | boolean,
  explicitDescription?: string,
): {
  readonly description?: string;
  readonly schema: Record<string, unknown> | boolean;
} {
  if (typeof schema === "boolean" || Object.hasOwn(schema, "$ref")) {
    return {
      ...(explicitDescription !== undefined ? { description: explicitDescription } : {}),
      schema,
    };
  }
  const schemaDesc =
    typeof schema.description === "string" && schema.description.trim().length > 0
      ? schema.description.trim()
      : undefined;
  const description = explicitDescription ?? schemaDesc;
  if (description !== undefined && schemaDesc === description) {
    const trimmedSchema: Record<string, unknown> = {};
    for (const key of Object.keys(schema)) {
      if (key === "description") continue;
      defineOwn(trimmedSchema, key, schema[key]);
    }
    const keys = Object.keys(trimmedSchema);
    if (
      keys.length === 1 &&
      keys[0] === "allOf" &&
      Array.isArray(trimmedSchema.allOf) &&
      trimmedSchema.allOf.length === 1 &&
      (typeof trimmedSchema.allOf[0] === "boolean" || isPlainObject(trimmedSchema.allOf[0]))
    ) {
      return { description, schema: trimmedSchema.allOf[0] };
    }
    return { description, schema: trimmedSchema };
  }
  return {
    ...(description !== undefined ? { description } : {}),
    schema,
  };
}

function extractAuthSchemeNames(
  securityList: unknown,
  operation: string,
): readonly string[] | undefined {
  if (!Array.isArray(securityList)) return undefined;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const requirement of securityList) {
    if (!isPlainObject(requirement)) {
      throw new OpenRpcTranslationError(
        "invalid_security",
        `Invalid security requirement in operation "${sanitizeSourceExcerpt(operation)}"`,
        { operation },
      );
    }
    for (const schemeName of Object.keys(requirement)) {
      if (schemeName.trim().length === 0) continue;
      if (!seen.has(schemeName)) {
        seen.add(schemeName);
        names.push(schemeName);
      }
    }
  }
  return names.length > 0 ? names : undefined;
}

function parseOpenApiKeywords(
  operation: Record<string, unknown>,
  opName: string,
): readonly string[] | undefined {
  if (!Object.hasOwn(operation, "x-rex-keywords") || operation["x-rex-keywords"] === undefined) {
    return undefined;
  }
  const raw = operation["x-rex-keywords"];
  if (typeof raw === "string") {
    const words = raw
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0);
    return words.length > 0 ? words : undefined;
  }
  if (Array.isArray(raw) && raw.every((w) => typeof w === "string" && w.trim().length > 0)) {
    const words = raw.map((w) => w.trim());
    return words.length > 0 ? words : undefined;
  }
  throw new OpenRpcTranslationError(
    "invalid_keywords",
    `Operation "${sanitizeSourceExcerpt(opName)}" has invalid x-rex-keywords: "${sanitizeSourceExcerpt(raw)}"`,
    { operation: opName },
  );
}

function fallbackOperationName(verb: OpenApiVerb, routePath: string): string {
  const segments = routePath
    .replace(/[{}]/g, "")
    .split("/")
    .map((segment) => segment.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, ""))
    .filter((segment) => segment.length > 0);
  return `${verb}_${segments.length > 0 ? segments.join("_") : "root"}`;
}

function resolveOpenApiInfo(
  doc: Record<string, unknown>,
  override?: Partial<OpenRpcInfoInput>,
): OpenRpcInfo {
  const rawInfo = isPlainObject(doc.info) ? doc.info : {};
  const title =
    override?.title ??
    (typeof rawInfo.title === "string" && rawInfo.title.trim().length > 0
      ? rawInfo.title.trim()
      : undefined);
  const version =
    override?.version ??
    (typeof rawInfo.version === "string" && rawInfo.version.trim().length > 0
      ? rawInfo.version.trim()
      : undefined);
  const rawDesc =
    override?.description ??
    (typeof rawInfo.description === "string" && rawInfo.description.trim().length > 0
      ? rawInfo.description.trim()
      : undefined);
  if (title === undefined || version === undefined) {
    throw new OpenRpcTranslationError(
      "missing_info",
      "OpenAPI document requires non-empty info.title and info.version",
    );
  }
  return {
    title,
    description: rawDesc ?? `${title} OpenRPC service.`,
    version,
  };
}

function validateInputServers(doc: Record<string, unknown>): void {
  if (!Array.isArray(doc.servers)) return;
  for (let i = 0; i < doc.servers.length; i += 1) {
    const server = doc.servers[i];
    if (isPlainObject(server) && typeof server.url === "string" && hasUrlUserinfo(server.url)) {
      throw new OpenRpcTranslationError(
        "server_url_userinfo",
        `OpenAPI servers[${i}].url must not contain credentials (userinfo)`,
        { pointer: `/servers/${i}/url` },
      );
    }
  }
}

function collectTransitiveComponentSchemas(
  initialRefs: Iterable<string>,
  registry: SchemaRegistry,
): Set<string> {
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const refName of initialRefs) {
    if (!reachable.has(refName)) {
      reachable.add(refName);
      queue.push(refName);
    }
  }
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (!Object.hasOwn(registry.outputSchemas, name)) continue;
    const nested = new Set<string>();
    collectReferencedComponentSchemas(registry.outputSchemas[name], nested);
    for (const nextName of nested) {
      if (!reachable.has(nextName)) {
        reachable.add(nextName);
        queue.push(nextName);
      }
    }
  }
  return reachable;
}

function allocateOpenedSchemaName(
  baseName: string,
  registry: SchemaRegistry,
  reserved: ReadonlySet<string>,
): string {
  let candidate = `${baseName}__result_open`;
  let suffix = 2;
  while (Object.hasOwn(registry.outputSchemas, candidate) || reserved.has(candidate)) {
    candidate = `${baseName}__result_open_${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function openResultReferencedComponents(methods: OpenRpcMethod[], registry: SchemaRegistry): void {
  const inputRoots = new Set<string>();
  const resultRoots = new Set<string>();

  for (const method of methods) {
    for (const param of method.params) {
      collectReferencedComponentSchemas(param.schema, inputRoots);
    }
    collectReferencedComponentSchemas(method.result.schema, resultRoots);
  }

  const inputReachable = collectTransitiveComponentSchemas(inputRoots, registry);
  const resultReachable = collectTransitiveComponentSchemas(resultRoots, registry);

  // Determine which result-reachable schemas actually contain or transitively reference
  // a closed object (additionalProperties: false).
  const directDeps = new Map<string, Set<string>>();
  const needsOpen = new Set<string>();
  for (const name of resultReachable) {
    if (!Object.hasOwn(registry.outputSchemas, name)) continue;
    const schema = registry.outputSchemas[name];
    const deps = new Set<string>();
    collectReferencedComponentSchemas(schema, deps);
    directDeps.set(name, deps);
    if (schemaContainsClosedObject(schema)) {
      needsOpen.add(name);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, deps] of directDeps) {
      if (needsOpen.has(name)) continue;
      for (const dep of deps) {
        if (needsOpen.has(dep)) {
          needsOpen.add(name);
          changed = true;
          break;
        }
      }
    }
  }

  // Any component shared with inputs that needs opening stays closed at its original name
  // and receives a deterministic opened result-side copy.
  const renameMap = new Map<string, string>();
  const reservedNames = new Set<string>();
  const sharedToClone = [...resultReachable]
    .filter((name) => inputReachable.has(name) && needsOpen.has(name))
    .sort(compareAscii);

  for (const name of sharedToClone) {
    const openName = allocateOpenedSchemaName(name, registry, reservedNames);
    reservedNames.add(openName);
    renameMap.set(name, openName);
  }

  for (const name of sharedToClone) {
    const openName = renameMap.get(name) as string;
    const opened = rewriteComponentRefs(openSchemaObjects(registry.outputSchemas[name]), renameMap);
    defineOwn(registry.outputSchemas, openName, opened);
    registry.schemaOrigins.set(openName, `opened result copy of ${name}`);
  }

  // Result-only components keep their original name, opened in place and pointing to any
  // opened result-side copies of shared child components.
  for (const name of [...resultReachable].sort(compareAscii)) {
    if (inputReachable.has(name)) continue;
    if (!Object.hasOwn(registry.outputSchemas, name)) continue;
    const opened = rewriteComponentRefs(openSchemaObjects(registry.outputSchemas[name]), renameMap);
    defineOwn(registry.outputSchemas, name, opened);
  }

  if (renameMap.size > 0) {
    for (let i = 0; i < methods.length; i += 1) {
      const method = methods[i] as OpenRpcMethod;
      methods[i] = {
        ...method,
        result: {
          ...method.result,
          schema: rewriteComponentRefs(method.result.schema, renameMap),
        },
      };
    }
  }
}

function assertUniqueMethodSummaries(methods: readonly OpenRpcMethod[]): void {
  const seenSummaries = new Map<string, string>();
  for (const method of methods) {
    const priorMethod = seenSummaries.get(method.summary);
    if (priorMethod !== undefined) {
      throw new OpenRpcTranslationError(
        "duplicate_method_summary",
        `Duplicate OpenRPC method summary "${sanitizeSourceExcerpt(method.summary)}" shared by methods "${sanitizeSourceExcerpt(priorMethod)}" and "${sanitizeSourceExcerpt(method.name)}"; each method must declare a unique summary`,
        { operation: method.name },
      );
    }
    seenSummaries.set(method.summary, method.name);
  }
}

function buildSortedComponents(
  registry: SchemaRegistry,
): { readonly schemas: Readonly<Record<string, Record<string, unknown> | boolean>> } | undefined {
  const names = Object.keys(registry.outputSchemas).sort(compareAscii);
  if (names.length === 0) return undefined;
  const schemas: Record<string, Record<string, unknown> | boolean> = {};
  for (const name of names) {
    const schema = registry.outputSchemas[name];
    if (schema !== undefined) {
      defineOwn(schemas, name, schema);
    }
  }
  return { schemas };
}

function translateOpenApiDocument(
  rawDoc: Record<string, unknown>,
  infoOverride: Partial<OpenRpcInfoInput> | undefined,
  options: EmitOpenRpcOptions,
): EmitOpenRpcResult {
  validateInputServers(rawDoc);

  const info = resolveOpenApiInfo(rawDoc, infoOverride);
  const strippedHeaders = new Set<string>(ALWAYS_STRIPPED_HEADERS);
  for (const hdr of options.reservedHeaderNames ?? []) {
    strippedHeaders.add(hdr.toLowerCase());
  }

  const { document: doc, trpcOperations } =
    options.trpcOpenApi === true
      ? unwrapTrpcOpenApiDocument(rawDoc, strippedHeaders)
      : { document: rawDoc, trpcOperations: new Set<string>() };

  if (!isPlainObject(doc.paths)) {
    throw new OpenRpcTranslationError("missing_paths", "OpenAPI document has no paths object");
  }

  const sourceSchemas = resolveOpenApiComponentBucket(doc, "schemas");
  const sourceParams = resolveOpenApiComponentBucket(doc, "parameters");
  const sourceBodies = resolveOpenApiComponentBucket(doc, "requestBodies");
  const sourceResponses = resolveOpenApiComponentBucket(doc, "responses");
  const registry = createSchemaRegistry(sourceSchemas);

  const rootSecurity = doc.security;
  const methods: OpenRpcMethod[] = [];
  const seenMethodNames = new Set<string>();
  const warnings: string[] = [];

  for (const routePath of Object.keys(doc.paths)) {
    const pathItem = doc.paths[routePath];
    if (!isPlainObject(pathItem)) continue;

    const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const verb of OPENAPI_SUPPORTED_VERBS) {
      if (!Object.hasOwn(pathItem, verb)) continue;
      const rawOperation = pathItem[verb];
      if (!isPlainObject(rawOperation)) continue;

      const methodUpper = verb.toUpperCase() as HttpMethodUpper;
      const opKey = `${methodUpper} ${routePath}`;
      const protocol: "rest" | "trpc" = trpcOperations.has(opKey) ? "trpc" : "rest";

      let methodName: string;
      const rawOpId = rawOperation.operationId;
      if (rawOpId !== undefined) {
        if (typeof rawOpId !== "string" || rawOpId.trim().length === 0) {
          throw new OpenRpcTranslationError(
            "invalid_operation_id",
            `Operation ${opKey} has non-string or empty operationId "${sanitizeSourceExcerpt(rawOpId)}"`,
            { operation: opKey },
          );
        }
        methodName = rawOpId.trim();
      } else if (protocol === "trpc") {
        methodName = routePath.replace(/^\/+/, "");
      } else {
        methodName = fallbackOperationName(verb, routePath);
        warnings.push(`Operation ${opKey} omits operationId; using fallback name "${methodName}"`);
      }

      if (methodName.startsWith(RESERVED_RPC_PREFIX)) {
        throw new OpenRpcTranslationError(
          "reserved_method_name",
          `Operation "${sanitizeSourceExcerpt(methodName)}" (${opKey}) uses reserved prefix "rpc."`,
          { operation: methodName },
        );
      }
      const allowedNamePattern =
        protocol === "trpc" ? TRPC_METHOD_NAME_PATTERN : REST_METHOD_NAME_PATTERN;
      if (!allowedNamePattern.test(methodName)) {
        throw new OpenRpcTranslationError(
          "invalid_method_name",
          `Operation name "${sanitizeSourceExcerpt(methodName)}" (${opKey}) does not match ${allowedNamePattern.source}`,
          { operation: methodName },
        );
      }
      if (seenMethodNames.has(methodName)) {
        throw new OpenRpcTranslationError(
          "duplicate_method_name",
          `Duplicate OpenRPC method name "${sanitizeSourceExcerpt(methodName)}"`,
          { operation: methodName },
        );
      }
      seenMethodNames.add(methodName);

      // Required summary and description (nothing invented!).
      const rawSummary = rawOperation.summary;
      if (typeof rawSummary !== "string" || rawSummary.trim().length === 0) {
        throw new OpenRpcTranslationError(
          "missing_summary",
          `Operation "${sanitizeSourceExcerpt(methodName)}" (${opKey}) is missing required summary`,
          { operation: methodName },
        );
      }
      const summary = rawSummary.trim();

      const rawDescription = rawOperation.description;
      if (typeof rawDescription !== "string" || rawDescription.trim().length === 0) {
        throw new OpenRpcTranslationError(
          "missing_description",
          `Operation "${sanitizeSourceExcerpt(methodName)}" (${opKey}) is missing required description`,
          { operation: methodName },
        );
      }
      const description = rawDescription.trim();

      // x-rex-mutating: GET -> false, others -> true; operation boolean overrides; non-boolean fails.
      let mutating = methodUpper !== "GET";
      if (Object.hasOwn(rawOperation, "x-rex-mutating")) {
        const overrideMut = rawOperation["x-rex-mutating"];
        if (typeof overrideMut !== "boolean") {
          throw new OpenRpcTranslationError(
            "invalid_x_rex_mutating",
            `Operation "${sanitizeSourceExcerpt(methodName)}" x-rex-mutating must be a boolean, got "${sanitizeSourceExcerpt(overrideMut)}"`,
            { operation: methodName },
          );
        }
        mutating = overrideMut;
      }

      const keywords = parseOpenApiKeywords(rawOperation, methodName);

      // Security scheme names only.
      let authSchemes: readonly string[] | undefined;
      if (options.operationAuth !== undefined && Object.hasOwn(options.operationAuth, methodName)) {
        const customAuth = options.operationAuth[methodName];
        authSchemes =
          customAuth === null || customAuth === undefined || customAuth.length === 0
            ? undefined
            : [...customAuth];
      } else if (Object.hasOwn(rawOperation, "security")) {
        authSchemes = extractAuthSchemeNames(rawOperation.security, methodName);
      } else if (rootSecurity !== undefined) {
        authSchemes = extractAuthSchemeNames(rootSecurity, methodName);
      }

      // Merge path-level and operation-level parameters (operation overrides path-level by name+in,
      // while duplicate (name, in) entries within the same parameter list fail with param_name_clash).
      const opParams = Array.isArray(rawOperation.parameters) ? rawOperation.parameters : [];
      const mergedRawParams: Record<string, unknown>[] = [];
      const mergedParamIndex = new Map<string, number>();

      const applyRawParams = (
        candidates: readonly unknown[],
        scopeLabel: "path-level" | "operation-level",
      ) => {
        const seenInScope = new Set<string>();
        for (const candidate of candidates) {
          const resolvedParam = resolveOpenApiLocalRef(
            candidate,
            COMPONENT_PARAM_PREFIX,
            sourceParams,
            methodName,
          );
          if (!isPlainObject(resolvedParam)) {
            throw new OpenRpcTranslationError(
              "invalid_parameter",
              `Parameter in operation "${sanitizeSourceExcerpt(methodName)}" must be an object`,
              { operation: methodName },
            );
          }
          const paramName = typeof resolvedParam.name === "string" ? resolvedParam.name : "";
          const paramIn = typeof resolvedParam.in === "string" ? resolvedParam.in : "";
          if (paramName.length === 0 || paramIn.length === 0) {
            throw new OpenRpcTranslationError(
              "invalid_parameter",
              `Parameter in operation "${sanitizeSourceExcerpt(methodName)}" must declare non-empty name and in`,
              { operation: methodName },
            );
          }
          // Strip Authorization, Accept, Content-Type, and module-managed headers in any case
          // before the same-scope duplicate check and before reading schema.
          if (paramIn === "header" && strippedHeaders.has(paramName.toLowerCase())) {
            continue;
          }
          const key = `${paramIn}:${paramIn === "header" ? paramName.toLowerCase() : paramName}`;
          if (seenInScope.has(key)) {
            throw new OpenRpcTranslationError(
              "param_name_clash",
              `Duplicate ${scopeLabel} ${sanitizeSourceExcerpt(paramIn)} parameter "${sanitizeSourceExcerpt(paramName)}" in operation "${sanitizeSourceExcerpt(methodName)}"`,
              { operation: methodName },
            );
          }
          seenInScope.add(key);
          const existingIdx = mergedParamIndex.get(key);
          if (existingIdx !== undefined) {
            mergedRawParams[existingIdx] = resolvedParam;
          } else {
            mergedParamIndex.set(key, mergedRawParams.length);
            mergedRawParams.push(resolvedParam);
          }
        }
      };

      applyRawParams(pathLevelParams, "path-level");
      applyRawParams(opParams, "operation-level");

      const pathParams: OpenRpcContentDescriptor[] = [];
      const queryParams: OpenRpcContentDescriptor[] = [];
      const headerParams: OpenRpcContentDescriptor[] = [];
      const bodyParams: OpenRpcContentDescriptor[] = [];
      const seenNonBodyLocations = new Map<string, "path" | "query" | "header">();

      for (const param of mergedRawParams) {
        const name = param.name as string;
        const location = param.in as string;

        if (location === "cookie") {
          throw new OpenRpcTranslationError(
            "cookie_param_forbidden",
            `Cookie parameter "${sanitizeSourceExcerpt(name)}" is not supported in operation "${sanitizeSourceExcerpt(methodName)}"`,
            { operation: methodName },
          );
        }
        if (location !== "path" && location !== "query" && location !== "header") {
          throw new OpenRpcTranslationError(
            "unsupported_param_location",
            `Unsupported parameter location "${sanitizeSourceExcerpt(location)}" for "${sanitizeSourceExcerpt(name)}" in operation "${sanitizeSourceExcerpt(methodName)}"`,
            { operation: methodName },
          );
        }

        const priorLocation = seenNonBodyLocations.get(name);
        if (priorLocation !== undefined) {
          throw new OpenRpcTranslationError(
            "param_name_clash",
            `Parameter "${sanitizeSourceExcerpt(name)}" clashes across ${priorLocation} and ${location} in operation "${sanitizeSourceExcerpt(methodName)}"`,
            { operation: methodName },
          );
        }
        seenNonBodyLocations.set(name, location);

        let rawParamSchema: unknown = param.schema;
        if (rawParamSchema === undefined && isPlainObject(param.content)) {
          const mediaTypes = Object.keys(param.content);
          const nonJson = mediaTypes.find((mt) => !isJsonMediaType(mt));
          if (mediaTypes.length === 0 || nonJson !== undefined) {
            throw new OpenRpcTranslationError(
              "unsupported_media_type",
              `Non-JSON parameter media type "${sanitizeSourceExcerpt(nonJson ?? "(empty)")}" for "${sanitizeSourceExcerpt(name)}" in operation "${sanitizeSourceExcerpt(methodName)}"`,
              { operation: methodName },
            );
          }
          const jsonMedia = param.content[mediaTypes[0] as string];
          if (isPlainObject(jsonMedia)) rawParamSchema = jsonMedia.schema;
        }
        if (rawParamSchema === undefined) {
          throw new OpenRpcTranslationError(
            "missing_param_schema",
            `Parameter "${sanitizeSourceExcerpt(name)}" (${location}) in operation "${sanitizeSourceExcerpt(methodName)}" has no schema`,
            { operation: methodName },
          );
        }

        const convertedSchema = convertRootSchema(
          rawParamSchema,
          registry,
          methodName,
          name,
          false,
        );
        const explicitDesc =
          typeof param.description === "string" && param.description.trim().length > 0
            ? param.description.trim()
            : undefined;
        const lifted = liftSchemaDescription(convertedSchema, explicitDesc);
        const descriptor: OpenRpcContentDescriptor = {
          name,
          ...(lifted.description !== undefined ? { description: lifted.description } : {}),
          required: location === "path" ? true : param.required === true,
          ...(param.deprecated === true ? { deprecated: true } : {}),
          "x-http-in": location,
          schema: lifted.schema,
        };

        if (location === "path") pathParams.push(descriptor);
        else if (location === "query") queryParams.push(descriptor);
        else headerParams.push(descriptor);
      }

      // Request body (JSON only).
      if (rawOperation.requestBody !== undefined) {
        const resolvedBody = resolveOpenApiLocalRef(
          rawOperation.requestBody,
          COMPONENT_BODY_PREFIX,
          sourceBodies,
          methodName,
        );
        if (!isPlainObject(resolvedBody)) {
          throw new OpenRpcTranslationError(
            "invalid_request_body",
            `requestBody in operation "${sanitizeSourceExcerpt(methodName)}" must be an object`,
            { operation: methodName },
          );
        }
        if (!isPlainObject(resolvedBody.content)) {
          throw new OpenRpcTranslationError(
            "unsupported_media_type",
            `requestBody in operation "${sanitizeSourceExcerpt(methodName)}" has no content map`,
            { operation: methodName },
          );
        }
        const mediaTypes = Object.keys(resolvedBody.content);
        if (mediaTypes.length === 0) {
          throw new OpenRpcTranslationError(
            "unsupported_media_type",
            `requestBody in operation "${sanitizeSourceExcerpt(methodName)}" declares no media types`,
            { operation: methodName },
          );
        }
        const nonJsonMedia = mediaTypes.find((mt) => !isJsonMediaType(mt));
        if (nonJsonMedia !== undefined) {
          throw new OpenRpcTranslationError(
            "unsupported_media_type",
            `Unsupported requestBody media type "${sanitizeSourceExcerpt(nonJsonMedia)}" in operation "${sanitizeSourceExcerpt(methodName)}" (only JSON media is supported)`,
            { operation: methodName },
          );
        }
        const jsonMediaKey = mediaTypes[0] as string;
        const jsonMedia = resolvedBody.content[jsonMediaKey];
        if (!isPlainObject(jsonMedia) || jsonMedia.schema === undefined) {
          throw new OpenRpcTranslationError(
            "missing_body_schema",
            `JSON requestBody in operation "${sanitizeSourceExcerpt(methodName)}" has no schema`,
            { operation: methodName },
          );
        }

        const bodyRequired = resolvedBody.required === true;
        const bodyDesc =
          typeof resolvedBody.description === "string" && resolvedBody.description.trim().length > 0
            ? resolvedBody.description.trim()
            : undefined;
        const rawBodySchema = jsonMedia.schema;

        // Check whether a top-level component $ref points to a flattenable plain object before copying it into components.schemas.
        let candidateForFlatten: Record<string, unknown> | boolean | undefined;
        let isTopLevelRef = false;
        if (
          isPlainObject(rawBodySchema) &&
          typeof rawBodySchema.$ref === "string" &&
          Object.keys(rawBodySchema).length === 1 &&
          rawBodySchema.$ref.startsWith(COMPONENT_SCHEMA_PREFIX)
        ) {
          const target = resolveOpenApiLocalRef(
            rawBodySchema,
            COMPONENT_SCHEMA_PREFIX,
            sourceSchemas,
            methodName,
          );
          if (isPlainObject(target) && !containsRootSelfRef(target)) {
            // Check raw shape: convert target in a probe or inspect if plain flattenable without self-refs.
            const refSelfPointer = rawBodySchema.$ref;
            const targetSelfRefs = new Set<string>();
            collectReferencedComponentSchemas(target, targetSelfRefs);
            const tokenName = unescapePointerSegment(
              refSelfPointer.slice(COMPONENT_SCHEMA_PREFIX.length),
            );
            if (!targetSelfRefs.has(tokenName) && isPlainFlattenableObject(target)) {
              candidateForFlatten = convertRootSchema(target, registry, methodName, "body", false);
              isTopLevelRef = true;
            }
          }
        }

        const convertedBody =
          candidateForFlatten !== undefined
            ? candidateForFlatten
            : convertRootSchema(rawBodySchema, registry, methodName, "body", false);

        const canFlatten = isPlainFlattenableObject(convertedBody);
        const propNames = canFlatten
          ? Object.keys(convertedBody.properties as Record<string, unknown>)
          : [];
        const hasBodyPropClash =
          canFlatten && propNames.some((propName) => seenNonBodyLocations.has(propName));
        // Emitted CLI treats a lone "body" (or "input" for tRPC) parameter as the whole payload.
        const collidesWithWholePayload =
          propNames.length === 1 &&
          (propNames[0] === "body" || (protocol === "trpc" && propNames[0] === "input"));

        if (canFlatten && !hasBodyPropClash && !collidesWithWholePayload) {
          const props = convertedBody.properties as Record<string, unknown>;
          const requiredSet = new Set(
            Array.isArray(convertedBody.required)
              ? convertedBody.required.filter((item): item is string => typeof item === "string")
              : [],
          );
          for (const propName of propNames) {
            const propSchema = props[propName] as Record<string, unknown> | boolean;
            const lifted = liftSchemaDescription(propSchema);
            bodyParams.push({
              name: propName,
              ...(lifted.description !== undefined ? { description: lifted.description } : {}),
              required: bodyRequired && requiredSet.has(propName),
              "x-http-in": "body",
              schema: lifted.schema,
            });
          }
        } else {
          const clashWithBody = seenNonBodyLocations.get("body");
          if (clashWithBody !== undefined) {
            throw new OpenRpcTranslationError(
              "param_name_clash",
              `Parameter "body" clashes across ${clashWithBody} and body in operation "${sanitizeSourceExcerpt(methodName)}"`,
              { operation: methodName },
            );
          }
          const wholeBodySchema = isTopLevelRef
            ? convertRootSchema(rawBodySchema, registry, methodName, "body", false)
            : convertedBody;
          const lifted = liftSchemaDescription(wholeBodySchema, bodyDesc);
          bodyParams.push({
            name: "body",
            ...(lifted.description !== undefined ? { description: lifted.description } : {}),
            required: bodyRequired,
            "x-http-in": "body",
            schema: lifted.schema,
          });
        }
      }

      // Responses: 2xx ascending for result; explicit 4xx/5xx ascending for closed ErrorObjects.
      if (!isPlainObject(rawOperation.responses)) {
        throw new OpenRpcTranslationError(
          "missing_responses",
          `Operation "${sanitizeSourceExcerpt(methodName)}" declares no responses`,
          { operation: methodName },
        );
      }

      const twoXxStatuses = Object.keys(rawOperation.responses)
        .filter((status) => /^2\d\d$/.test(status))
        .sort((a, b) => Number(a) - Number(b));

      if (twoXxStatuses.length === 0) {
        throw new OpenRpcTranslationError(
          "missing_success_response",
          `Operation "${sanitizeSourceExcerpt(methodName)}" declares no 2xx response`,
          { operation: methodName },
        );
      }

      const resultSchemas: (Record<string, unknown> | boolean)[] = [];
      const seenResultKeys = new Set<string>();
      const resultDescriptions: string[] = [];

      for (const status of twoXxStatuses) {
        const resolvedResp = resolveOpenApiLocalRef(
          rawOperation.responses[status],
          COMPONENT_RESPONSE_PREFIX,
          sourceResponses,
          methodName,
        );
        if (!isPlainObject(resolvedResp)) {
          throw new OpenRpcTranslationError(
            "invalid_response",
            `Response ${status} in operation "${sanitizeSourceExcerpt(methodName)}" must be an object`,
            { operation: methodName },
          );
        }
        if (
          typeof resolvedResp.description === "string" &&
          resolvedResp.description.trim().length > 0 &&
          !resultDescriptions.includes(resolvedResp.description.trim())
        ) {
          resultDescriptions.push(resolvedResp.description.trim());
        }

        const content = resolvedResp.content;
        if (status === "204" || !isPlainObject(content) || Object.keys(content).length === 0) {
          const schemaForStatus: Record<string, unknown> | boolean = { type: "null" };
          const key = canonicalJsonKey(schemaForStatus);
          if (!seenResultKeys.has(key)) {
            seenResultKeys.add(key);
            resultSchemas.push(schemaForStatus);
          }
        } else {
          const mediaTypes = Object.keys(content).sort(compareAscii);
          const nonJsonMedia = mediaTypes.find((mt) => !isJsonMediaType(mt));
          if (nonJsonMedia !== undefined) {
            throw new OpenRpcTranslationError(
              "unsupported_media_type",
              `Response ${status} in operation "${sanitizeSourceExcerpt(methodName)}" has non-JSON media type "${sanitizeSourceExcerpt(nonJsonMedia)}"`,
              { operation: methodName },
            );
          }
          for (const jsonMediaKey of mediaTypes) {
            const media = content[jsonMediaKey];
            const schemaForMedia: Record<string, unknown> | boolean =
              !isPlainObject(media) || media.schema === undefined
                ? {}
                : convertRootSchema(media.schema, registry, methodName, `result_${status}`, true);
            const key = canonicalJsonKey(schemaForMedia);
            if (!seenResultKeys.has(key)) {
              seenResultKeys.add(key);
              resultSchemas.push(schemaForMedia);
            }
          }
        }
      }

      const finalResultSchema: Record<string, unknown> | boolean =
        resultSchemas.length === 1
          ? (resultSchemas[0] as Record<string, unknown> | boolean)
          : { anyOf: resultSchemas };
      const resultDescription =
        resultDescriptions.length > 0
          ? resultDescriptions.join(" / ")
          : twoXxStatuses.every((s) => s === "204")
            ? "No content returned (HTTP 204)."
            : `Result returned by ${methodName}.`;

      // Errors: explicit 4xx / 5xx only (default, 4XX, 5XX produce none).
      const errorStatuses = Object.keys(rawOperation.responses)
        .filter((status) => /^[45]\d\d$/.test(status))
        .sort((a, b) => Number(a) - Number(b));

      const errors: OpenRpcErrorObject[] = [];
      for (const status of errorStatuses) {
        const resolvedResp = resolveOpenApiLocalRef(
          rawOperation.responses[status],
          COMPONENT_RESPONSE_PREFIX,
          sourceResponses,
          methodName,
        );
        const desc =
          isPlainObject(resolvedResp) &&
          typeof resolvedResp.description === "string" &&
          resolvedResp.description.trim().length > 0
            ? resolvedResp.description.trim()
            : `HTTP ${status}`;
        errors.push({ code: Number(status), message: desc });
      }

      const tags: OpenRpcTagObject[] | undefined = Array.isArray(rawOperation.tags)
        ? rawOperation.tags
            .filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
            .map((name) => ({ name: name.trim() }))
        : undefined;

      const methodObj: OpenRpcMethod = {
        name: methodName,
        summary,
        description,
        paramStructure: "by-name",
        ...(rawOperation.deprecated === true ? { deprecated: true } : {}),
        ...(tags !== undefined && tags.length > 0 ? { tags } : {}),
        "x-rex-mutating": mutating,
        ...(keywords !== undefined ? { "x-rex-keywords": keywords } : {}),
        ...(authSchemes !== undefined ? { "x-rex-auth": authSchemes } : {}),
        "x-http": {
          method: methodUpper,
          path: routePath,
          protocol,
        },
        params: [...pathParams, ...queryParams, ...headerParams, ...bodyParams],
        result: {
          name: "result",
          description: resultDescription,
          schema: finalResultSchema,
        },
        errors,
      };

      methods.push(methodObj);
    }
  }

  if (methods.length === 0) {
    throw new OpenRpcTranslationError(
      "empty_document",
      "OpenAPI document declares no supported GET/POST/PUT/PATCH/DELETE operations",
    );
  }

  methods.sort((a, b) => compareAscii(a.name, b.name));
  assertUniqueMethodSummaries(methods);
  openResultReferencedComponents(methods, registry);
  const components = buildSortedComponents(registry);

  const outputDoc: OpenRpcDocument = {
    openrpc: OPENRPC_VERSION,
    info,
    ...(options.category !== undefined ? { "x-rex-category": options.category } : {}),
    ...(options.timeoutMs !== undefined ? { "x-rex-timeout-ms": options.timeoutMs } : {}),
    methods,
    ...(components !== undefined ? { components } : {}),
  };

  return {
    document: outputDoc,
    json: formatOpenRpcJson(outputDoc),
    warnings,
  };
}

function translateTrpcRouter(
  router: TrpcRouterLike,
  info: OpenRpcInfoInput,
  options: EmitOpenRpcOptions,
): EmitOpenRpcResult {
  if (info.title.trim().length === 0 || info.version.trim().length === 0) {
    throw new OpenRpcTranslationError(
      "missing_info",
      "tRPC OpenRPC emission requires non-empty info.title and info.version",
    );
  }

  const procedures = readTrpcRouterForOpenRpc(router);
  const registry = createSchemaRegistry();
  const methods: OpenRpcMethod[] = [];
  const warnings: string[] = [];

  for (const proc of procedures) {
    const isMutation = proc.procedureType === "mutation";
    const paramLocation: OpenRpcParamLocation = isMutation ? "body" : "query";

    // Input schema -> Draft-07 via z.toJSONSchema(target: "draft-07", io: "input").
    const params: OpenRpcContentDescriptor[] = [];
    if (proc.inputSchema !== undefined) {
      let rawInputJson: unknown;
      try {
        rawInputJson = z.toJSONSchema(proc.inputSchema, {
          target: "draft-07",
          io: "input",
        });
      } catch (error) {
        throw new OpenRpcTranslationError(
          "zod_schema_conversion_failed",
          `Failed to convert input schema for tRPC procedure "${sanitizeSourceExcerpt(proc.name)}": ${sanitizeSourceExcerpt(error instanceof Error ? error.message : String(error))}`,
          { operation: proc.name },
        );
      }

      const convertedInput = convertRootSchema(rawInputJson, registry, proc.name, "input", false);
      const canFlatten = isPlainFlattenableObject(convertedInput);
      const propNames = canFlatten
        ? Object.keys(convertedInput.properties as Record<string, unknown>)
        : [];
      // Emitted CLI treats a lone "input" (and "body" for tRPC mutations) as the whole input.
      const collidesWithWholePayload =
        propNames.length === 1 &&
        (propNames[0] === "input" || (isMutation && propNames[0] === "body"));
      if (canFlatten && !collidesWithWholePayload) {
        const props = convertedInput.properties as Record<string, unknown>;
        const requiredSet = new Set(
          Array.isArray(convertedInput.required)
            ? convertedInput.required.filter((item): item is string => typeof item === "string")
            : [],
        );
        for (const propName of propNames) {
          const propSchema = props[propName] as Record<string, unknown> | boolean;
          const lifted = liftSchemaDescription(propSchema);
          params.push({
            name: propName,
            ...(lifted.description !== undefined ? { description: lifted.description } : {}),
            required: !proc.inputAcceptsUndefined && requiredSet.has(propName),
            "x-http-in": paramLocation,
            schema: lifted.schema,
          });
        }
      } else {
        const lifted = liftSchemaDescription(convertedInput);
        params.push({
          name: "input",
          ...(lifted.description !== undefined ? { description: lifted.description } : {}),
          required: !proc.inputAcceptsUndefined,
          "x-http-in": paramLocation,
          schema: lifted.schema,
        });
      }
    }

    // Output schema -> Draft-07 via z.toJSONSchema(target: "draft-07", io: "output"), opened!
    let resultSchema: Record<string, unknown> | boolean;
    let resultDescription: string;
    if (proc.outputSchema === undefined) {
      resultSchema = {};
      resultDescription = `Unconstrained result returned by ${proc.name}.`;
      warnings.push(
        `tRPC procedure "${proc.name}" has no .output() schema; emitted result schema {}`,
      );
    } else if (proc.outputIsVoid) {
      resultSchema = { type: "null" };
      resultDescription =
        typeof proc.outputSchema.description === "string" &&
        proc.outputSchema.description.trim().length > 0
          ? proc.outputSchema.description.trim()
          : `No content returned by ${proc.name}.`;
    } else {
      let rawOutputJson: unknown;
      try {
        rawOutputJson = z.toJSONSchema(proc.outputSchema, {
          target: "draft-07",
          io: "output",
          unrepresentable: "any",
        });
      } catch (error) {
        throw new OpenRpcTranslationError(
          "zod_schema_conversion_failed",
          `Failed to convert output schema for tRPC procedure "${sanitizeSourceExcerpt(proc.name)}": ${sanitizeSourceExcerpt(error instanceof Error ? error.message : String(error))}`,
          { operation: proc.name },
        );
      }
      const explicitOutputDesc =
        typeof proc.outputSchema.description === "string" &&
        proc.outputSchema.description.trim().length > 0
          ? proc.outputSchema.description.trim()
          : undefined;
      const convertedOutput = convertRootSchema(rawOutputJson, registry, proc.name, "result", true);
      const lifted = liftSchemaDescription(convertedOutput, explicitOutputDesc);
      resultSchema = lifted.schema;
      resultDescription = lifted.description ?? `Result returned by ${proc.name}.`;
    }

    // Auth schemes (scheme names only).
    let authSchemes: readonly string[] | undefined;
    if (options.operationAuth !== undefined && Object.hasOwn(options.operationAuth, proc.name)) {
      const override = options.operationAuth[proc.name];
      authSchemes =
        override === null || override === undefined || override.length === 0
          ? undefined
          : [...override];
    } else if (options.authSchemes !== undefined && options.authSchemes.length > 0) {
      authSchemes = [...options.authSchemes];
    }

    // Errors: always 400, 404, 500; 401 when the service has auth; plus meta.errors mapped to HTTP status.
    const errorMap = new Map<number, string>([
      [400, "BAD_REQUEST"],
      [404, "NOT_FOUND"],
      [500, "INTERNAL_SERVER_ERROR"],
    ]);
    const serviceHasAuth =
      (options.authSchemes !== undefined && options.authSchemes.length > 0) ||
      (authSchemes !== undefined && authSchemes.length > 0);
    if (serviceHasAuth) {
      errorMap.set(401, "UNAUTHORIZED");
    }
    for (const metaErr of proc.metaErrors) {
      if (!errorMap.has(metaErr.status) || metaErr.message !== metaErr.code) {
        errorMap.set(metaErr.status, metaErr.message);
      }
    }
    const errors: OpenRpcErrorObject[] = [...errorMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([code, message]) => ({ code, message }));

    methods.push({
      name: proc.name,
      summary: proc.summary,
      description: proc.description,
      paramStructure: "by-name",
      ...(proc.deprecated === true ? { deprecated: true } : {}),
      "x-rex-mutating": isMutation,
      ...(proc.keywords !== undefined ? { "x-rex-keywords": proc.keywords } : {}),
      ...(authSchemes !== undefined ? { "x-rex-auth": authSchemes } : {}),
      "x-http": {
        method: isMutation ? "POST" : "GET",
        path: `/${proc.name}`,
        protocol: "trpc",
      },
      params,
      result: {
        name: "result",
        description: resultDescription,
        schema: resultSchema,
      },
      errors,
    });
  }

  methods.sort((a, b) => compareAscii(a.name, b.name));
  assertUniqueMethodSummaries(methods);
  openResultReferencedComponents(methods, registry);
  const components = buildSortedComponents(registry);

  const outputDoc: OpenRpcDocument = {
    openrpc: OPENRPC_VERSION,
    info: {
      title: info.title.trim(),
      description:
        info.description !== undefined && info.description.trim().length > 0
          ? info.description.trim()
          : `${info.title.trim()} OpenRPC service.`,
      version: info.version.trim(),
    },
    ...(options.category !== undefined ? { "x-rex-category": options.category } : {}),
    ...(options.timeoutMs !== undefined ? { "x-rex-timeout-ms": options.timeoutMs } : {}),
    methods,
    ...(components !== undefined ? { components } : {}),
  };

  return {
    document: outputDoc,
    json: formatOpenRpcJson(outputDoc),
    warnings,
  };
}

/**
 * Formats an OpenRPC document deterministically matching Biome 2.6.8 / 2.6.9 JSON layout
 * (2-space indent, lineWidth 100, single-line primitive arrays within lineWidth, trailing newline).
 */
export function formatOpenRpcJson(document: OpenRpcDocument): string {
  function formatNode(
    value: unknown,
    indent: number,
    linePrefixLen: number,
    trailingComma: boolean,
  ): string {
    if (value === null || typeof value !== "object") {
      return JSON.stringify(value);
    }
    const pad = " ".repeat(indent);
    const childPad = " ".repeat(indent + 2);
    if (Array.isArray(value)) {
      if (value.length === 0) return "[]";
      const allPrimitives = value.every((entry) => entry === null || typeof entry !== "object");
      if (allPrimitives) {
        const inline = `[${value.map((entry) => JSON.stringify(entry)).join(", ")}]`;
        if (linePrefixLen + inline.length + (trailingComma ? 1 : 0) <= 100) {
          return inline;
        }
      }
      const rendered = value.map((entry, idx) => {
        const isLast = idx === value.length - 1;
        return `${childPad}${formatNode(entry, indent + 2, indent + 2, !isLast)}`;
      });
      return `[\n${rendered.join(",\n")}\n${pad}]`;
    }

    const keys = Object.keys(value as Record<string, unknown>);
    if (keys.length === 0) return "{}";
    const lines = keys.map((key, idx) => {
      const isLast = idx === keys.length - 1;
      const keyPart = `${childPad}${JSON.stringify(key)}: `;
      const entry = (value as Record<string, unknown>)[key];
      return `${keyPart}${formatNode(entry, indent + 2, keyPart.length, !isLast)}`;
    });
    return `{\n${lines.join(",\n")}\n${pad}}`;
  }

  return `${formatNode(document, 0, 0, false)}\n`;
}

/**
 * Parses YAML with the Bun runtime's built-in parser.
 *
 * `Bun.YAML` is newer than some consumers' `@types/bun`, and the published package ships
 * TypeScript source, so a direct `Bun.YAML` reference fails their `tsc`. Read it through a
 * local structural type instead; the runtime check fails closed when the field is absent.
 */
function parseBunYaml(text: string): unknown {
  const yaml = (Bun as unknown as { readonly YAML?: { parse(value: string): unknown } }).YAML;
  if (yaml === undefined) {
    throw new Error("Bun.YAML is unavailable in this Bun runtime");
  }
  return yaml.parse(text);
}

function parseOpenApiText(text: string, format: "json" | "yaml" | "auto"): Record<string, unknown> {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new OpenRpcTranslationError("empty_source", "OpenAPI source text is empty");
  }
  const useJson = format === "json" || (format === "auto" && trimmed.startsWith("{"));
  let parsed: unknown;
  try {
    parsed = useJson ? JSON.parse(text) : parseBunYaml(text);
  } catch (error) {
    throw new OpenRpcTranslationError(
      "parse_error",
      `Failed to parse OpenAPI ${useJson ? "JSON" : "YAML"}: ${sanitizeSourceExcerpt(error instanceof Error ? error.message : String(error))}`,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new OpenRpcTranslationError(
      "invalid_openapi_document",
      "Parsed OpenAPI source must be a JSON/YAML object",
    );
  }
  return parsed;
}

// ponytail: second copy of packages/rex-codegen/src/openrpc.ts lines 889-1112 (ceiling: two copies);
// upgrade path is extracting these RE2 pattern rules into a shared package once cross-package deps are added.
const RE2_MAX_REPEAT = 1000;
const RE2_MAX_PATTERN_LENGTH = 1000;
const RE2_NAMED_GROUP_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Exact intersection of Unicode `\p{...}` / `\P{...}` class names accepted by both
 * Go RE2 (`regexp/syntax`, used by `openrpc-linter validate`) and JS `RegExp(..., "u")`.
 */
const RE2_JS_UNICODE_CATEGORIES = new Set<string>([
  "Any",
  "C",
  "Cc",
  "Cf",
  "Co",
  "Cs",
  "L",
  "Ll",
  "Lm",
  "Lo",
  "Lt",
  "Lu",
  "M",
  "Mc",
  "Me",
  "Mn",
  "N",
  "Nd",
  "Nl",
  "No",
  "P",
  "Pc",
  "Pd",
  "Pe",
  "Pf",
  "Pi",
  "Po",
  "Ps",
  "S",
  "Sc",
  "Sk",
  "Sm",
  "So",
  "Z",
  "Zl",
  "Zp",
  "Zs",
]);

type EmittedPatternIssue = {
  readonly pointer: string;
  readonly code: string;
  readonly message: string;
};

function validateDraft07Pattern(
  pattern: string,
  pointer: string,
  issues: EmittedPatternIssue[],
): void {
  try {
    new RegExp(pattern, "u");
  } catch (error) {
    issues.push({
      pointer,
      code: "invalid_schema_pattern",
      message: `Invalid regular expression "${pattern}": ${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }

  if (pattern.length > RE2_MAX_PATTERN_LENGTH) {
    issues.push({
      pointer,
      code: "invalid_schema_pattern",
      message: `Pattern length ${pattern.length} exceeds maximum of ${RE2_MAX_PATTERN_LENGTH} UTF-16 code units`,
    });
    return;
  }

  let inCharClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Trailing escape in regular expression "${pattern}"`,
        });
        return;
      }
      if ((next === "p" || next === "P") && pattern[i + 2] === "{") {
        const closeBrace = pattern.indexOf("}", i + 3);
        const propName = closeBrace > i + 3 ? pattern.slice(i + 3, closeBrace) : "";
        if (!RE2_JS_UNICODE_CATEGORIES.has(propName)) {
          issues.push({
            pointer,
            code: "invalid_schema_pattern",
            message: `Unicode property escape "\\${next}{${propName}}" in pattern "${pattern}" is not supported by RE2`,
          });
          return;
        }
        i = closeBrace;
        continue;
      }
      if (inCharClass && next === "b") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Backspace escape "\\b" inside character class in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (!inCharClass && next >= "1" && next <= "9") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Backreference "\\${next}" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (!inCharClass && next === "k" && pattern[i + 2] === "<") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Named backreference "\\k<...>" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (next === "u" || next === "c") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Escape sequence "\\${next}" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      i += 1;
      continue;
    }

    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      continue;
    }

    if (ch === "[") {
      if (pattern[i + 1] === "]" || (pattern[i + 1] === "^" && pattern[i + 2] === "]")) {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Empty character class in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      inCharClass = true;
      continue;
    }

    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        const third = pattern[i + 2];
        if (third === "=" || third === "!") {
          issues.push({
            pointer,
            code: "invalid_schema_pattern",
            message: `Lookahead "(?${third}...)" in pattern "${pattern}" is not supported by RE2`,
          });
          return;
        }
        if (third === "<") {
          if (pattern[i + 3] === "=" || pattern[i + 3] === "!") {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Lookbehind "(?<${pattern[i + 3]}...)" in pattern "${pattern}" is not supported by RE2`,
            });
            return;
          }
          const closeAngle = pattern.indexOf(">", i + 3);
          const groupName = closeAngle > i + 3 ? pattern.slice(i + 3, closeAngle) : "";
          if (!RE2_NAMED_GROUP_PATTERN.test(groupName)) {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Named capture group "(?<${groupName}>...)" in pattern "${pattern}" is not supported by RE2`,
            });
            return;
          }
          i = closeAngle;
          continue;
        }
        const colonIdx = pattern.indexOf(":", i + 2);
        if (colonIdx >= 0) {
          i = colonIdx;
        }
        continue;
      }
      continue;
    }

    if (ch === "{") {
      const closeBrace = pattern.indexOf("}", i + 1);
      if (closeBrace > i + 1) {
        const body = pattern.slice(i + 1, closeBrace);
        const repMatch = /^(\d+)(?:,(\d*))?$/.exec(body);
        if (repMatch !== null) {
          const min = Number.parseInt(repMatch[1] ?? "0", 10);
          const hasComma = repMatch[2] !== undefined;
          const max =
            hasComma && (repMatch[2]?.length ?? 0) > 0
              ? Number.parseInt(repMatch[2] ?? "0", 10)
              : undefined;
          if (
            !Number.isSafeInteger(min) ||
            min > RE2_MAX_REPEAT ||
            (max !== undefined && (!Number.isSafeInteger(max) || max > RE2_MAX_REPEAT))
          ) {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Repeat count "{${body}}" in pattern "${pattern}" exceeds RE2 maximum of ${RE2_MAX_REPEAT}`,
            });
            return;
          }
        }
        i = closeBrace;
      }
    }
  }
}

function appendPointer(pointer: string, segment: string | number): string {
  return `${pointer}/${escapePointerSegment(String(segment))}`;
}

function assertSupportedPattern(pattern: unknown, pointer: string): void {
  if (typeof pattern !== "string") {
    const safePointer = sanitizeSourceExcerpt(pointer, 256);
    throw new OpenRpcTranslationError(
      "unsupported_schema_pattern",
      `Unsupported schema pattern at ${safePointer}: ${sanitizeSourceExcerpt("pattern must be a string", 160)}`,
      { pointer },
    );
  }
  const issues: EmittedPatternIssue[] = [];
  validateDraft07Pattern(pattern, pointer, issues);
  const first = issues[0];
  if (first !== undefined) {
    const safePointer = sanitizeSourceExcerpt(first.pointer, 256);
    const safeReason = sanitizeSourceExcerpt(first.message, 160);
    throw new OpenRpcTranslationError(
      "unsupported_schema_pattern",
      `Unsupported schema pattern at ${safePointer}: ${safeReason}`,
      { pointer: first.pointer },
    );
  }
}

function validateEmittedSchema(schema: unknown, pointer: string): void {
  if (typeof schema === "boolean" || !isPlainObject(schema)) return;
  if (Object.hasOwn(schema, "$ref")) return;

  if (Object.hasOwn(schema, "pattern")) {
    assertSupportedPattern(schema.pattern, appendPointer(pointer, "pattern"));
  }

  if (Object.hasOwn(schema, "enum")) {
    const en = schema.enum;
    const enumPtr = appendPointer(pointer, "enum");
    if (!Array.isArray(en) || en.length === 0) {
      const safePointer = sanitizeSourceExcerpt(enumPtr, 256);
      throw new OpenRpcTranslationError(
        "unsupported_schema_enum",
        `Unsupported schema enum at ${safePointer}: ${sanitizeSourceExcerpt("enum must be a non-empty array", 160)}`,
        { pointer: enumPtr },
      );
    }
    const seenEnum = new Set<string>();
    for (const item of en) {
      const key = canonicalJsonKey(item);
      if (seenEnum.has(key)) {
        const safePointer = sanitizeSourceExcerpt(enumPtr, 256);
        throw new OpenRpcTranslationError(
          "unsupported_schema_enum",
          `Unsupported schema enum at ${safePointer}: ${sanitizeSourceExcerpt("enum entries must be unique", 160)}`,
          { pointer: enumPtr },
        );
      }
      seenEnum.add(key);
    }
  }

  for (const mapKeyword of ["properties", "patternProperties"] as const) {
    if (!Object.hasOwn(schema, mapKeyword)) continue;
    const mapVal = schema[mapKeyword];
    if (!isPlainObject(mapVal)) continue;
    const mapPtr = appendPointer(pointer, mapKeyword);
    for (const propName of Object.keys(mapVal)) {
      const propPtr = appendPointer(mapPtr, propName);
      if (mapKeyword === "patternProperties") {
        assertSupportedPattern(propName, propPtr);
      }
      validateEmittedSchema(mapVal[propName], propPtr);
    }
  }

  if (Object.hasOwn(schema, "additionalProperties")) {
    validateEmittedSchema(
      schema.additionalProperties,
      appendPointer(pointer, "additionalProperties"),
    );
  }

  if (Object.hasOwn(schema, "items")) {
    const itemsVal = schema.items;
    const itemsPtr = appendPointer(pointer, "items");
    if (Array.isArray(itemsVal)) {
      for (let i = 0; i < itemsVal.length; i += 1) {
        validateEmittedSchema(itemsVal[i], appendPointer(itemsPtr, i));
      }
    } else {
      validateEmittedSchema(itemsVal, itemsPtr);
    }
  }

  if (Object.hasOwn(schema, "additionalItems")) {
    validateEmittedSchema(schema.additionalItems, appendPointer(pointer, "additionalItems"));
  }

  for (const singleSubschema of [
    "contains",
    "propertyNames",
    "not",
    "if",
    "then",
    "else",
  ] as const) {
    if (!Object.hasOwn(schema, singleSubschema)) continue;
    validateEmittedSchema(schema[singleSubschema], appendPointer(pointer, singleSubschema));
  }

  for (const listKeyword of ["allOf", "anyOf", "oneOf"] as const) {
    if (!Object.hasOwn(schema, listKeyword)) continue;
    const listVal = schema[listKeyword];
    if (!Array.isArray(listVal)) continue;
    const listPtr = appendPointer(pointer, listKeyword);
    for (let i = 0; i < listVal.length; i += 1) {
      validateEmittedSchema(listVal[i], appendPointer(listPtr, i));
    }
  }

  if (Object.hasOwn(schema, "dependencies")) {
    const deps = schema.dependencies;
    if (isPlainObject(deps)) {
      const depsPtr = appendPointer(pointer, "dependencies");
      for (const depKey of Object.keys(deps)) {
        const depVal = deps[depKey];
        if (!Array.isArray(depVal)) {
          validateEmittedSchema(depVal, appendPointer(depsPtr, depKey));
        }
      }
    }
  }
}

function validateEmittedDocumentSchemas(doc: OpenRpcDocument): void {
  for (let m = 0; m < doc.methods.length; m += 1) {
    const method = doc.methods[m];
    if (method === undefined) continue;
    for (let i = 0; i < method.params.length; i += 1) {
      const param = method.params[i];
      if (param === undefined) continue;
      validateEmittedSchema(param.schema, `/methods/${m}/params/${i}/schema`);
    }
    validateEmittedSchema(method.result.schema, `/methods/${m}/result/schema`);
  }
  const schemas = doc.components?.schemas;
  if (schemas !== undefined) {
    for (const name of Object.keys(schemas)) {
      validateEmittedSchema(schemas[name], appendPointer("/components/schemas", name));
    }
  }
}

/**
 * Translates an OpenAPI document/text/Hono app or a tRPC v11 router into a deterministic
 * OpenRPC 1.4.1 document with Draft-07 schemas.
 */
export function emitOpenRpc(
  source: EmitOpenRpcSource,
  options: EmitOpenRpcOptions = {},
): EmitOpenRpcResult {
  let result: EmitOpenRpcResult;
  switch (source.kind) {
    case "openapi":
      result = translateOpenApiDocument(source.document, source.info, options);
      break;
    case "openapi-text": {
      const doc = parseOpenApiText(source.text, source.format ?? "auto");
      result = translateOpenApiDocument(doc, source.info, options);
      break;
    }
    case "openapi-app": {
      if (typeof source.app?.getOpenAPIDocument !== "function") {
        throw new OpenRpcTranslationError(
          "invalid_openapi_app",
          "Expected an OpenAPI app object implementing getOpenAPIDocument()",
        );
      }
      const rawDoc = source.app.getOpenAPIDocument({
        openapi: "3.1.0",
        info: {
          title: source.info.title,
          version: source.info.version,
        },
      });
      if (!isPlainObject(rawDoc)) {
        throw new OpenRpcTranslationError(
          "invalid_openapi_document",
          "getOpenAPIDocument() did not return an object",
        );
      }
      result = translateOpenApiDocument(rawDoc, source.info, options);
      break;
    }
    case "trpc":
      if (options.trpcOpenApi === true) {
        throw new OpenRpcTranslationError(
          "invalid_option",
          "Option trpcOpenApi is only valid for OpenAPI sources, not tRPC routers",
        );
      }
      result = translateTrpcRouter(source.router, source.info, options);
      break;
  }
  validateEmittedDocumentSchemas(result.document);
  return result;
}

/**
 * Loads an OpenAPI JSON/YAML document or a TypeScript/JavaScript module exporting a Hono
 * `OpenAPIHono` app or a tRPC v11 router from disk and emits its OpenRPC 1.4.1 document.
 */
export async function emitOpenRpcFromFile(
  filePath: string,
  options: EmitOpenRpcFromFileOptions,
): Promise<EmitOpenRpcResult> {
  if (options.kind === "trpc" && options.trpcOpenApi === true) {
    throw new OpenRpcTranslationError(
      "invalid_option",
      "Option trpcOpenApi is only valid for OpenAPI sources, not tRPC routers",
    );
  }
  const resolvedPath = path.resolve(filePath);
  const file = Bun.file(resolvedPath);
  if (!(await file.exists())) {
    throw new OpenRpcTranslationError(
      "missing_input_file",
      `Input file does not exist: "${sanitizeSourceExcerpt(filePath)}"`,
    );
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (options.kind === "openapi" && (ext === ".json" || ext === ".yaml" || ext === ".yml")) {
    const text = await file.text();
    return emitOpenRpc(
      {
        kind: "openapi-text",
        text,
        format: ext === ".json" ? "json" : "yaml",
        ...(options.info !== undefined ? { info: options.info } : {}),
      },
      options,
    );
  }

  const moduleRecord = (await import(pathToFileURL(resolvedPath).href)) as Record<string, unknown>;
  let exported: unknown;
  if (options.exportName !== undefined) {
    if (!Object.hasOwn(moduleRecord, options.exportName)) {
      throw new OpenRpcTranslationError(
        "missing_export",
        `Module "${sanitizeSourceExcerpt(filePath)}" has no export "${sanitizeSourceExcerpt(options.exportName)}"`,
      );
    }
    exported = moduleRecord[options.exportName];
  } else if (options.kind === "trpc") {
    exported = moduleRecord.default ?? moduleRecord.router ?? moduleRecord.trpcRouter;
  } else {
    exported =
      moduleRecord.default ?? moduleRecord.app ?? moduleRecord.honoApp ?? moduleRecord.document;
  }

  if (exported === undefined) {
    throw new OpenRpcTranslationError(
      "missing_export",
      `Module "${sanitizeSourceExcerpt(filePath)}" did not export a ${options.kind} contract`,
    );
  }

  if (options.kind === "trpc") {
    const info: OpenRpcInfoInput = {
      title: options.info?.title ?? path.basename(resolvedPath, ext),
      version: options.info?.version ?? "1.0.0",
      ...(options.info?.description !== undefined ? { description: options.info.description } : {}),
    };
    return emitOpenRpc({ kind: "trpc", router: exported as TrpcRouterLike, info }, options);
  }

  if (isPlainObject(exported) && typeof exported.getOpenAPIDocument === "function") {
    const info: OpenRpcInfoInput = {
      title: options.info?.title ?? path.basename(resolvedPath, ext),
      version: options.info?.version ?? "1.0.0",
      ...(options.info?.description !== undefined ? { description: options.info.description } : {}),
    };
    return emitOpenRpc(
      { kind: "openapi-app", app: exported as unknown as OpenApiDocumentProducer, info },
      options,
    );
  }

  if (isPlainObject(exported)) {
    return emitOpenRpc(
      {
        kind: "openapi",
        document: exported,
        ...(options.info !== undefined ? { info: options.info } : {}),
      },
      options,
    );
  }

  throw new OpenRpcTranslationError(
    "invalid_openapi_export",
    `Export from "${sanitizeSourceExcerpt(filePath)}" is neither an OpenAPI app nor an OpenAPI document object`,
  );
}
