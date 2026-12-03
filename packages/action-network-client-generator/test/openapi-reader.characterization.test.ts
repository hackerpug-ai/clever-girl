import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { NormalizedOperation } from "../src/contract.ts";
import {
  inspectOpenApiApp,
  inspectOpenApiDocument,
  type OpenApiAppLike,
  type OpenApiDocumentLike,
} from "../src/openapi.ts";

type SerializedOperation = {
  readonly name: string;
  readonly actionName: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: string;
  readonly mutating: boolean;
  readonly transport: NormalizedOperation["transport"];
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: Record<string, unknown>;
};

function toComparableJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { "~standard": _standard, ...jsonSchema } = z.toJSONSchema(schema) as Record<
    string,
    unknown
  >;
  return jsonSchema;
}

function serializeOperation(operation: NormalizedOperation): SerializedOperation {
  return {
    name: operation.name,
    actionName: operation.actionName,
    title: operation.title,
    description: operation.description,
    keywords: operation.keywords,
    mutating: operation.mutating,
    transport: operation.transport,
    inputSchema: toComparableJsonSchema(operation.inputSchema),
    ...(operation.outputSchema !== undefined
      ? { outputSchema: toComparableJsonSchema(operation.outputSchema) }
      : {}),
  };
}

function inspectSerialized(
  document: OpenApiDocumentLike,
  options?: Parameters<typeof inspectOpenApiDocument>[1],
): { readonly interface: "openapi"; readonly operations: readonly SerializedOperation[] } {
  const contract = inspectOpenApiDocument(document, options);
  return {
    interface: contract.interface as "openapi",
    operations: contract.operations.map(serializeOperation),
  };
}

function captureErrorMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected function to throw");
}

const JSON_SCHEMA_DRAFT = "https://json-schema.org/draft/2020-12/schema";

describe("inspectOpenApiDocument characterization: nullable schemas", () => {
  test("normalizes all four nullable: true forms in nested properties and strips nullable: false", () => {
    const document: OpenApiDocumentLike = {
      components: {
        schemas: {
          Tag: {
            type: "object",
            properties: {
              label: { type: "string", nullable: true },
            },
            required: ["label"],
          },
        },
      },
      paths: {
        "/nullable": {
          post: {
            operationId: "checkNullable",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      str: { type: "string", nullable: true },
                      multi: { type: ["string", "number"], nullable: true },
                      status: { enum: ["open", "closed"], nullable: true },
                      tag: { $ref: "#/components/schemas/Tag", nullable: true },
                      either: {
                        anyOf: [{ type: "string" }, { type: "integer" }],
                        nullable: true,
                      },
                      strictFlag: { type: "boolean", nullable: false },
                    },
                    required: ["str", "multi", "status", "tag", "either", "strictFlag"],
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { type: "string", nullable: true },
                  },
                },
              },
            },
          },
        },
      },
    };

    expect(inspectSerialized(document)).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "checkNullable",
          actionName: "check_nullable",
          title: "checkNullable",
          description: "checkNullable",
          keywords: "checkNullable",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/nullable",
            parameterLocations: {
              body: true,
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              body: {
                type: "object",
                additionalProperties: {},
                properties: {
                  str: { type: ["string", "null"] },
                  multi: { type: ["string", "number", "null"] },
                  status: {
                    anyOf: [
                      { const: "open", type: "string" },
                      { const: "closed", type: "string" },
                      { const: null, type: "null" },
                    ],
                  },
                  tag: {
                    anyOf: [
                      {
                        type: "object",
                        additionalProperties: {},
                        properties: {
                          label: { type: ["string", "null"] },
                        },
                        required: ["label"],
                      },
                      { type: "null" },
                    ],
                  },
                  either: {
                    anyOf: [
                      {
                        anyOf: [
                          { type: "string" },
                          {
                            type: "integer",
                            minimum: -9007199254740991,
                            maximum: 9007199254740991,
                          },
                        ],
                      },
                      { type: "null" },
                    ],
                  },
                  strictFlag: { type: "boolean" },
                },
                required: ["str", "multi", "status", "tag", "either", "strictFlag"],
              },
            },
            required: ["body"],
          },
          outputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: ["string", "null"],
          },
        },
      ],
    });
  });

  // Defect pinned as-is: prepareSchema attaches `$defs` at root before normalizeOpenApiSchema wraps
  // `{ $ref, nullable: true }` in `{ anyOf: [out, { type: "null" }] }`, hiding `$defs` inside anyOf[0]
  // so `#/$defs/Tag` fails to resolve (silently omitting outputSchema on responses and throwing on inputs).
  test("drops root nullable $ref response outputSchema and refuses root nullable $ref requestBody because $defs is wrapped inside anyOf", () => {
    const components = {
      schemas: {
        Tag: {
          type: "object",
          properties: {
            label: { type: "string" },
          },
          required: ["label"],
        },
      },
    };

    const responseContract = inspectSerialized({
      components,
      paths: {
        "/nullable-ref-response": {
          get: {
            operationId: "getNullableTag",
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Tag", nullable: true },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(responseContract).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "getNullableTag",
          actionName: "get_nullable_tag",
          title: "getNullableTag",
          description: "getNullableTag",
          keywords: "getNullableTag",
          mutating: false,
          transport: {
            interface: "openapi",
            method: "GET",
            path: "/nullable-ref-response",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
      ],
    });

    const inputRefusal = captureErrorMessage(() =>
      inspectOpenApiDocument({
        components,
        paths: {
          "/nullable-ref-body": {
            post: {
              operationId: "postNullableTag",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Tag", nullable: true },
                  },
                },
              },
            },
          },
        },
      }),
    );

    expect(inputRefusal).toEqual(
      "OpenAPI schema cannot be converted to Zod: Reference not found: #/$defs/Tag",
    );
  });
});

describe("inspectOpenApiDocument characterization: component refs and $defs", () => {
  test("rewrites component refs across parameters, body, and responses, and lets local $defs override components", () => {
    const document: OpenApiDocumentLike = {
      components: {
        schemas: {
          Filter: { type: "string", minLength: 1 },
          Item: {
            type: "object",
            properties: {
              id: { type: "string" },
            },
            required: ["id"],
          },
          Shared: { type: "string" },
        },
      },
      paths: {
        "/items": {
          post: {
            operationId: "createItem",
            parameters: [
              {
                name: "q",
                in: "query",
                required: false,
                schema: { $ref: "#/components/schemas/Filter" },
              },
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    $defs: {
                      Shared: { type: "integer" },
                    },
                    type: "object",
                    properties: {
                      item: { $ref: "#/components/schemas/Item" },
                      overridden: { $ref: "#/components/schemas/Shared" },
                    },
                    required: ["item", "overridden"],
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Item" },
                  },
                },
              },
            },
          },
        },
      },
    };

    expect(inspectSerialized(document)).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "createItem",
          actionName: "create_item",
          title: "createItem",
          description: "createItem",
          keywords: "createItem",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/items",
            parameterLocations: {
              query: ["q"],
              body: true,
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              q: {
                type: "string",
                minLength: 1,
              },
              body: {
                type: "object",
                additionalProperties: {},
                properties: {
                  item: {
                    type: "object",
                    additionalProperties: {},
                    properties: {
                      id: { type: "string" },
                    },
                    required: ["id"],
                  },
                  overridden: {
                    type: "integer",
                    minimum: -9007199254740991,
                    maximum: 9007199254740991,
                  },
                },
                required: ["item", "overridden"],
              },
            },
            required: ["body"],
          },
          outputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: {},
            properties: {
              id: { type: "string" },
            },
            required: ["id"],
          },
        },
      ],
    });
  });

  // Defect pinned as-is: prepareSchema runs rewriteComponentRefs on `raw` only, not on
  // `document.components.schemas`, so a component referencing another component via
  // `#/components/schemas/...` fails resolution.
  test("does not rewrite nested #/components/schemas refs inside component definitions themselves", () => {
    const document: OpenApiDocumentLike = {
      components: {
        schemas: {
          Inner: { type: "string" },
          Outer: {
            type: "object",
            properties: {
              inner: { $ref: "#/components/schemas/Inner" },
            },
            required: ["inner"],
          },
        },
      },
      paths: {
        "/nested-output": {
          get: {
            operationId: "nestedOutput",
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Outer" },
                  },
                },
              },
            },
          },
        },
      },
    };

    const outputOnly = inspectSerialized(document);
    const inputRefusal = captureErrorMessage(() =>
      inspectOpenApiDocument({
        ...document,
        paths: {
          "/nested-input": {
            post: {
              operationId: "nestedInput",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Outer" },
                  },
                },
              },
            },
          },
        },
      }),
    );

    expect(outputOnly).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "nestedOutput",
          actionName: "nested_output",
          title: "nestedOutput",
          description: "nestedOutput",
          keywords: "nestedOutput",
          mutating: false,
          transport: {
            interface: "openapi",
            method: "GET",
            path: "/nested-output",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
      ],
    });
    expect(inputRefusal).toEqual(
      "OpenAPI schema cannot be converted to Zod: Reference not found: #/components/schemas/Inner",
    );
  });
});

describe("inspectOpenApiDocument characterization: unnamed routes, metadata, methods, and ignored entries", () => {
  test("derives unnamed route names, metadata fallbacks, actionPrefix, mutating flags, and skips ignored methods and non-object path items", () => {
    const document: OpenApiDocumentLike = {
      paths: {
        "/ignored-path-item": null as unknown as Record<string, unknown>,
        "/": {
          parameters: [{ name: "shared", in: "query", schema: { type: "string" } }],
          options: { operationId: "ignoredOptions" },
          head: { operationId: "ignoredHead" },
          trace: { operationId: "ignoredTrace" },
          "x-vendor": { anything: true },
          get: {
            summary: "Service root",
          },
        },
        "/projects/{projectId}/items/{itemId}": {
          Patch: {
            operationId: "   ",
            summary: "   ",
            description: "Updates an item",
            parameters: [
              { name: "projectId", in: "path", required: true, schema: { type: "string" } },
              { name: "itemId", in: "path", required: true, schema: { type: "string" } },
            ],
          },
          PUT: {
            summary: "Replace item",
            description: "Replaces the whole item",
          },
          delete: {},
        },
      },
    };

    const withPrefix = inspectSerialized(document, { actionPrefix: "kanban" });
    const withEmptyPrefix = inspectSerialized(
      {
        paths: {
          "/": {
            get: {},
          },
        },
      },
      { actionPrefix: "" },
    );

    expect(withPrefix).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "get_root",
          actionName: "kanban_get_root",
          title: "Service root",
          description: "Service root",
          keywords: "get_root",
          mutating: false,
          transport: {
            interface: "openapi",
            method: "GET",
            path: "/",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
        {
          name: "patch_projects_projectId_items_itemId",
          actionName: "kanban_patch_projects_project_id_items_item_id",
          title: "patch_projects_projectId_items_itemId",
          description: "Updates an item",
          keywords: "patch_projects_projectId_items_itemId",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "PATCH",
            path: "/projects/{projectId}/items/{itemId}",
            parameterLocations: {
              path: ["projectId", "itemId"],
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              projectId: { type: "string" },
              itemId: { type: "string" },
            },
            required: ["projectId", "itemId"],
          },
        },
        {
          name: "put_projects_projectId_items_itemId",
          actionName: "kanban_put_projects_project_id_items_item_id",
          title: "Replace item",
          description: "Replaces the whole item",
          keywords: "put_projects_projectId_items_itemId",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "PUT",
            path: "/projects/{projectId}/items/{itemId}",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
        {
          name: "delete_projects_projectId_items_itemId",
          actionName: "kanban_delete_projects_project_id_items_item_id",
          title: "delete_projects_projectId_items_itemId",
          description: "delete_projects_projectId_items_itemId",
          keywords: "delete_projects_projectId_items_itemId",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "DELETE",
            path: "/projects/{projectId}/items/{itemId}",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
      ],
    });

    expect(withEmptyPrefix).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "get_root",
          actionName: "get_root",
          title: "get_root",
          description: "get_root",
          keywords: "get_root",
          mutating: false,
          transport: {
            interface: "openapi",
            method: "GET",
            path: "/",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
      ],
    });
  });
});

describe("inspectOpenApiDocument characterization: parameters, reserved headers, body and response choice", () => {
  test("handles path/query/header/cookie params, reserved headers, body requiredness/fallbacks, and 2xx response selection", () => {
    const document: OpenApiDocumentLike = {
      paths: {
        "/orders/{orderId}": {
          post: {
            operationId: "submitOrder",
            parameters: [
              null,
              { name: "", in: "query", schema: { type: "string" } },
              { name: "missingIn", schema: { type: "string" } },
              { name: "noSchema", in: "query" },
              {
                name: "Authorization",
                in: "header",
                required: true,
                schema: { $ref: "#/components/schemas/BrokenRef" },
              },
              {
                name: "X-Custom-Auth",
                in: "header",
                required: true,
                schema: { $ref: "#/components/schemas/BrokenRef" },
              },
              {
                name: "x-custom-auth",
                in: "query",
                required: false,
                schema: { type: "string" },
              },
              { name: "orderId", in: "path", required: true, schema: { type: "string" } },
              { name: "X-Trace-Id", in: "header", required: false, schema: { type: "string" } },
              { name: "session", in: "cookie", required: false, schema: { type: "string" } },
            ],
            requestBody: {
              required: false,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { note: { type: "string" } },
                    required: ["note"],
                  },
                },
              },
            },
            responses: {
              400: {
                content: { "application/json": { schema: { type: "string" } } },
              },
              200: {
                content: { "text/plain": { schema: { type: "string" } } },
              },
              202: {
                content: { "application/json": { schema: { type: "boolean" } } },
              },
              201: {
                content: { "application/json": { schema: { type: "number" } } },
              },
            },
          },
        },
        "/non-json-body-and-unconvertible-output": {
          post: {
            operationId: "uploadPlain",
            requestBody: {
              required: true,
              content: {
                "text/plain": { schema: { type: "string" } },
              },
            },
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/DoesNotExist" },
                  },
                },
              },
              201: {
                content: {
                  "application/json": {
                    schema: { type: "string" },
                  },
                },
              },
            },
          },
        },
        "/non-object-body-schema": {
          post: {
            operationId: "opaqueBody",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: true,
                },
              },
            },
            responses: {
              404: {
                content: { "application/json": { schema: { type: "string" } } },
              },
            },
          },
        },
      },
    };

    expect(inspectSerialized(document, { reservedHeaderNames: ["x-custom-auth"] })).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "submitOrder",
          actionName: "submit_order",
          title: "submitOrder",
          description: "submitOrder",
          keywords: "submitOrder",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/orders/{orderId}",
            parameterLocations: {
              path: ["orderId"],
              query: ["x-custom-auth"],
              header: ["X-Trace-Id"],
              body: true,
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              "x-custom-auth": { type: "string" },
              orderId: { type: "string" },
              "X-Trace-Id": { type: "string" },
              session: { type: "string" },
              body: {
                type: "object",
                additionalProperties: {},
                properties: {
                  note: { type: "string" },
                },
                required: ["note"],
              },
            },
            required: ["orderId"],
          },
          outputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "number",
          },
        },
        {
          name: "uploadPlain",
          actionName: "upload_plain",
          title: "uploadPlain",
          description: "uploadPlain",
          keywords: "uploadPlain",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/non-json-body-and-unconvertible-output",
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {},
          },
        },
        {
          name: "opaqueBody",
          actionName: "opaque_body",
          title: "opaqueBody",
          description: "opaqueBody",
          keywords: "opaqueBody",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/non-object-body-schema",
            parameterLocations: {
              body: true,
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              body: {},
            },
            required: ["body"],
          },
        },
      ],
    });
  });

  test("combines nullable schemas, component refs, unnamed routes, reserved headers, body/response choice, and ignored methods in one document", () => {
    const document: OpenApiDocumentLike = {
      components: {
        schemas: {
          NoteBody: {
            type: "object",
            properties: {
              text: { type: "string", nullable: true },
              kind: { enum: ["memo", "alert"], nullable: true },
            },
            required: ["text", "kind"],
          },
          NoteReply: {
            type: "object",
            properties: {
              id: { type: "string" },
              archivedAt: { type: "string", nullable: true },
            },
            required: ["id", "archivedAt"],
          },
        },
      },
      paths: {
        "/boards/{boardId}/notes": {
          options: { operationId: "corsNotes" },
          head: { operationId: "headNotes" },
          post: {
            summary: "Create note",
            parameters: [
              { name: "boardId", in: "path", required: true, schema: { type: "string" } },
              {
                name: "authorization",
                in: "header",
                required: true,
                schema: { type: "string" },
              },
              {
                name: "X-Tenant",
                in: "header",
                required: true,
                schema: { type: "string" },
              },
              {
                name: "dryRun",
                in: "query",
                required: false,
                schema: { type: "boolean", nullable: true },
              },
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/NoteBody" },
                },
              },
            },
            responses: {
              200: {
                content: { "text/plain": { schema: { type: "string" } } },
              },
              201: {
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/NoteReply" },
                  },
                },
              },
            },
          },
        },
      },
    };

    expect(
      inspectSerialized(document, {
        actionPrefix: "notes",
        reservedHeaderNames: ["x-tenant"],
      }),
    ).toEqual({
      interface: "openapi",
      operations: [
        {
          name: "post_boards_boardId_notes",
          actionName: "notes_post_boards_board_id_notes",
          title: "Create note",
          description: "Create note",
          keywords: "post_boards_boardId_notes",
          mutating: true,
          transport: {
            interface: "openapi",
            method: "POST",
            path: "/boards/{boardId}/notes",
            parameterLocations: {
              path: ["boardId"],
              query: ["dryRun"],
              body: true,
            },
          },
          inputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: false,
            properties: {
              boardId: { type: "string" },
              dryRun: { type: ["boolean", "null"] },
              body: {
                type: "object",
                additionalProperties: {},
                properties: {
                  text: { type: ["string", "null"] },
                  kind: {
                    anyOf: [
                      { const: "memo", type: "string" },
                      { const: "alert", type: "string" },
                      { const: null, type: "null" },
                    ],
                  },
                },
                required: ["text", "kind"],
              },
            },
            required: ["boardId", "body"],
          },
          outputSchema: {
            $schema: JSON_SCHEMA_DRAFT,
            type: "object",
            additionalProperties: {},
            properties: {
              id: { type: "string" },
              archivedAt: { type: ["string", "null"] },
            },
            required: ["id", "archivedAt"],
          },
        },
      ],
    });
  });
});

describe("inspectOpenApiDocument characterization: refusals", () => {
  test("throws exact refusal messages for missing paths, empty/ignored routes, non-object routes, unconvertible schemas, and invalid app", () => {
    const messages = {
      missingPaths: captureErrorMessage(() => inspectOpenApiDocument({})),
      nullPaths: captureErrorMessage(() =>
        inspectOpenApiDocument({ paths: null as unknown as OpenApiDocumentLike["paths"] }),
      ),
      arrayPaths: captureErrorMessage(() =>
        inspectOpenApiDocument({ paths: [] as unknown as OpenApiDocumentLike["paths"] }),
      ),
      emptyPaths: captureErrorMessage(() => inspectOpenApiDocument({ paths: {} })),
      onlyIgnoredMethods: captureErrorMessage(() =>
        inspectOpenApiDocument({
          paths: {
            "/health": {
              options: { operationId: "opt" },
              head: { operationId: "head" },
              trace: { operationId: "trace" },
            },
          },
        }),
      ),
      nonObjectGetRoute: captureErrorMessage(() =>
        inspectOpenApiDocument({ paths: { "/broken": { get: null } } }),
      ),
      nonObjectPostRoute: captureErrorMessage(() =>
        inspectOpenApiDocument({ paths: { "/arr": { post: [] } } }),
      ),
      unconvertibleParamSchema: captureErrorMessage(() =>
        inspectOpenApiDocument({
          paths: {
            "/bad-param": {
              get: {
                operationId: "badParam",
                parameters: [
                  {
                    name: "x",
                    in: "query",
                    required: true,
                    schema: { $ref: "#/components/schemas/Missing" },
                  },
                ],
              },
            },
          },
        }),
      ),
      unconvertibleBodySchema: captureErrorMessage(() =>
        inspectOpenApiDocument({
          paths: {
            "/bad-body": {
              post: {
                operationId: "badBody",
                requestBody: {
                  required: true,
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/Missing" },
                    },
                  },
                },
              },
            },
          },
        }),
      ),
      invalidApp: captureErrorMessage(() => inspectOpenApiApp({} as OpenApiAppLike)),
    };

    expect(messages).toEqual({
      missingPaths: "OpenAPI document has no paths",
      nullPaths: "OpenAPI document has no paths",
      arrayPaths: "OpenAPI document has no paths",
      emptyPaths: "OpenAPI document declares no supported routes",
      onlyIgnoredMethods: "OpenAPI document declares no supported routes",
      nonObjectGetRoute: "OpenAPI route GET /broken is not an object",
      nonObjectPostRoute: "OpenAPI route POST /arr is not an object",
      unconvertibleParamSchema:
        "OpenAPI schema cannot be converted to Zod: Reference not found: #/components/schemas/Missing",
      unconvertibleBodySchema:
        "OpenAPI schema cannot be converted to Zod: Reference not found: #/components/schemas/Missing",
      invalidApp: "Expected an OpenAPIHono app with getOpenAPIDocument",
    });
  });
});
