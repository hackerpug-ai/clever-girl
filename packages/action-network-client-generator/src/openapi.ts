import { z } from "zod";
import type {
  NormalizedOperation,
  NormalizedServiceContract,
  OpenApiHttpMethod,
  OpenApiOperationTransport,
  OpenApiParameterLocations,
} from "./contract.ts";
import { actionNameSegment } from "./rex-action-name.ts";
import { isPlainObject } from "./shared.ts";

/**
 * Hono Zod OpenAPI reader (the alternative interface).
 *
 * An `OpenAPIHono` app is read through `getOpenAPIDocument`, whose paths are the
 * `createRoute` routes the app registered. Each route's own method and path are kept
 * so the generated client calls exactly the endpoint the app serves.
 */

export type OpenApiParameterLike = {
  readonly name?: unknown;
  readonly in?: unknown;
  readonly required?: unknown;
  readonly schema?: unknown;
};

export type OpenApiRouteLike = {
  readonly operationId?: unknown;
  readonly summary?: unknown;
  readonly description?: unknown;
  readonly parameters?: unknown;
  readonly requestBody?: unknown;
  readonly responses?: unknown;
};

export type OpenApiDocumentLike = {
  readonly paths?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly components?: {
    readonly schemas?: Readonly<Record<string, unknown>>;
  };
};

export type OpenApiAppLike = {
  readonly getOpenAPIDocument?: (config: {
    readonly openapi: string;
    readonly info: { readonly title: string; readonly version: string };
  }) => OpenApiDocumentLike;
};

export type InspectOpenApiOptions = {
  /**
   * Optional prefix placed in front of the operation segment (e.g. `kanban` -> `kanban_project_get`).
   * The Lua generator still adds the service prefix in front of that to form the Rex action name.
   */
  readonly actionPrefix?: string;
  /**
   * Header names the client's runtime resolver manages, so a route's own header
   * parameter can neither become an action argument nor an operation header.
   * `Authorization` is always reserved, whether or not it is listed here.
   */
  readonly reservedHeaderNames?: readonly string[];
};

const OPENAPI_METHODS: readonly OpenApiHttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const COMPONENT_REF_PREFIX = "#/components/schemas/";
const ALWAYS_RESERVED_HEADER_NAMES: readonly string[] = ["authorization"];

function reservedHeaderNameSet(options: InspectOpenApiOptions): ReadonlySet<string> {
  const reserved = new Set<string>(ALWAYS_RESERVED_HEADER_NAMES);
  for (const name of options.reservedHeaderNames ?? []) {
    reserved.add(name.toLowerCase());
  }
  return reserved;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function rewriteComponentRefs(value: unknown, componentNames: ReadonlySet<string>): unknown {
  if (Array.isArray(value))
    return value.map((entry) => rewriteComponentRefs(entry, componentNames));
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "$ref" && typeof entry === "string" && entry.startsWith(COMPONENT_REF_PREFIX)) {
      const name = entry.slice(COMPONENT_REF_PREFIX.length);
      out.$ref = componentNames.has(name) ? `#/$defs/${name}` : entry;
      continue;
    }
    out[key] = rewriteComponentRefs(entry, componentNames);
  }
  return out;
}

function normalizeOpenApiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeOpenApiSchema);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "nullable") continue;
    out[key] = normalizeOpenApiSchema(entry);
  }
  if (value.nullable === true) {
    if (Array.isArray(out.type)) {
      out.type = [...out.type, "null"];
    } else if (typeof out.type === "string") {
      out.type = [out.type, "null"];
    } else if (Array.isArray(out.enum)) {
      out.enum = [...out.enum, null];
    } else {
      return { anyOf: [out, { type: "null" }] };
    }
  }
  return out;
}

function prepareSchema(
  raw: unknown,
  document: OpenApiDocumentLike,
  required: boolean,
): z.ZodType | undefined {
  if (!isPlainObject(raw)) return undefined;
  const components = isPlainObject(document.components?.schemas)
    ? (document.components?.schemas as Record<string, unknown>)
    : {};
  const componentNames = new Set(Object.keys(components));
  const rewritten = rewriteComponentRefs(raw, componentNames) as Record<string, unknown>;
  const defs = isPlainObject(rewritten.$defs) ? (rewritten.$defs as Record<string, unknown>) : {};
  const withDefs: Record<string, unknown> = {
    ...rewritten,
    $defs: { ...components, ...defs },
  };
  try {
    return z.fromJSONSchema(normalizeOpenApiSchema(withDefs) as never);
  } catch (error) {
    if (!required) return undefined;
    throw new Error(
      `OpenAPI schema cannot be converted to Zod: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function firstSuccessResponseSchema(route: OpenApiRouteLike): unknown {
  const responses = route.responses;
  if (!isPlainObject(responses)) return undefined;
  const statuses = Object.keys(responses)
    .filter((status) => /^2\d\d$/.test(status))
    .sort();
  for (const status of statuses) {
    const response = responses[status];
    if (!isPlainObject(response)) continue;
    const content = response.content;
    if (!isPlainObject(content)) continue;
    const media = content["application/json"];
    if (!isPlainObject(media)) continue;
    if (media.schema !== undefined) return media.schema;
  }
  return undefined;
}

function requestBodySchema(route: OpenApiRouteLike): unknown {
  const requestBody = route.requestBody;
  if (!isPlainObject(requestBody)) return undefined;
  const content = requestBody.content;
  if (!isPlainObject(content)) return undefined;
  const media = content["application/json"];
  if (!isPlainObject(media)) return undefined;
  return media.schema;
}

function operationNameFor(
  method: OpenApiHttpMethod,
  path: string,
  route: OpenApiRouteLike,
): string {
  const operationId = readText(route.operationId);
  if (operationId !== undefined) return operationId;
  const pathSegment = path
    .replace(/[{}]/g, "")
    .split("/")
    .filter((segment) => segment.length > 0)
    .join("_");
  return `${method.toLowerCase()}_${pathSegment.length > 0 ? pathSegment : "root"}`;
}

function buildInputSchema(
  document: OpenApiDocumentLike,
  route: OpenApiRouteLike,
  reservedHeaderNames: ReadonlySet<string>,
): { readonly schema: z.ZodType; readonly locations: OpenApiParameterLocations } {
  const shape: Record<string, z.ZodType> = {};
  const pathParams: string[] = [];
  const queryParams: string[] = [];
  const headerParams: string[] = [];
  const parameters = Array.isArray(route.parameters) ? route.parameters : [];

  for (const rawParameter of parameters) {
    if (!isPlainObject(rawParameter)) continue;
    const parameter = rawParameter as OpenApiParameterLike;
    const name = readText(parameter.name);
    const location = readText(parameter.in);
    if (name === undefined || location === undefined) continue;
    // A header parameter the resolver manages is ignored before its schema is read:
    // it becomes neither an action argument nor an operation header, and the route
    // still gets its action. Query and path parameters with the same name stay.
    if (location === "header" && reservedHeaderNames.has(name.toLowerCase())) continue;
    const schema = prepareSchema(parameter.schema, document, true);
    if (schema === undefined) continue;
    const required = parameter.required === true;
    shape[name] = required ? schema : schema.optional();
    if (location === "path") pathParams.push(name);
    else if (location === "query") queryParams.push(name);
    else if (location === "header") headerParams.push(name);
  }

  const bodySchema = requestBodySchema(route);
  let hasBody = false;
  if (bodySchema !== undefined) {
    const schema = prepareSchema(bodySchema, document, true) ?? z.unknown();
    const requestBody = isPlainObject(route.requestBody) ? route.requestBody : {};
    const required = requestBody.required === true;
    shape.body = required ? schema : schema.optional();
    hasBody = true;
  }

  const locations: OpenApiParameterLocations = {
    ...(pathParams.length > 0 ? { path: pathParams } : {}),
    ...(queryParams.length > 0 ? { query: queryParams } : {}),
    ...(headerParams.length > 0 ? { header: headerParams } : {}),
    ...(hasBody ? { body: true } : {}),
  };

  return { schema: z.object(shape), locations };
}

function describeRoute(
  document: OpenApiDocumentLike,
  method: OpenApiHttpMethod,
  path: string,
  rawRoute: unknown,
  actionPrefix: string | undefined,
  reservedHeaderNames: ReadonlySet<string>,
): NormalizedOperation {
  if (!isPlainObject(rawRoute)) {
    throw new Error(`OpenAPI route ${method} ${path} is not an object`);
  }
  const route = rawRoute as OpenApiRouteLike;
  const name = operationNameFor(method, path, route);
  const baseName = actionNameSegment(name);
  const actionName =
    actionPrefix !== undefined && actionPrefix.length > 0
      ? `${actionPrefix}_${baseName}`
      : baseName;
  const title = readText(route.summary) ?? name;
  const description = readText(route.description) ?? title;
  const keywords = readText(route.operationId) ?? name;
  const { schema: inputSchema, locations } = buildInputSchema(document, route, reservedHeaderNames);
  const outputSchema = prepareSchema(firstSuccessResponseSchema(route), document, false);
  const transport: OpenApiOperationTransport = {
    interface: "openapi",
    method,
    path,
    ...(Object.keys(locations).length > 0 ? { parameterLocations: locations } : {}),
  };

  return {
    name,
    actionName,
    title,
    description,
    keywords,
    mutating: method !== "GET",
    transport,
    inputSchema,
    ...(outputSchema !== undefined ? { outputSchema } : {}),
  };
}

/**
 * Reads an OpenAPI document's paths into the normalized contract. Paths and methods
 * keep the document's own order; methods outside GET/POST/PUT/PATCH/DELETE are ignored.
 */
export function inspectOpenApiDocument(
  document: OpenApiDocumentLike,
  options: InspectOpenApiOptions = {},
): NormalizedServiceContract {
  const paths = document.paths;
  if (!isPlainObject(paths)) {
    throw new Error("OpenAPI document has no paths");
  }
  const reservedHeaderNames = reservedHeaderNameSet(options);
  const operations: NormalizedOperation[] = [];
  for (const path of Object.keys(paths)) {
    const pathItem = paths[path];
    if (!isPlainObject(pathItem)) continue;
    for (const rawMethod of Object.keys(pathItem)) {
      const method = rawMethod.toUpperCase() as OpenApiHttpMethod;
      if (!OPENAPI_METHODS.includes(method)) continue;
      operations.push(
        describeRoute(
          document,
          method,
          path,
          pathItem[rawMethod],
          options.actionPrefix,
          reservedHeaderNames,
        ),
      );
    }
  }
  if (operations.length === 0) {
    throw new Error("OpenAPI document declares no supported routes");
  }
  return { interface: "openapi", operations };
}

/** Reads an `OpenAPIHono` app through its own generated OpenAPI document. */
export function inspectOpenApiApp(
  app: OpenApiAppLike,
  options: InspectOpenApiOptions = {},
): NormalizedServiceContract {
  if (typeof app.getOpenAPIDocument !== "function") {
    throw new Error("Expected an OpenAPIHono app with getOpenAPIDocument");
  }
  const document = app.getOpenAPIDocument({
    openapi: "3.1.0",
    info: { title: "action-network-client-generator", version: "0.0.0" },
  });
  return inspectOpenApiDocument(document, options);
}
