import { afterAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { createRoute, OpenAPIHono, z as oz } from "@hono/zod-openapi";
import { initTRPC, TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { z } from "zod";
import { callServiceOperation, createClientRegistry } from "../src/client.ts";
import { validateConfig } from "../src/config.ts";
import { inspectOpenApiApp, type OpenApiAppLike } from "../src/openapi.ts";
import { inspectTrpcRouter } from "../src/trpc.ts";

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

const t = initTRPC.create({ isDev: false });

const trpcRouter = t.router({
  errDataCode: t.procedure.query(() => {
    throw new TRPCError({ code: "NOT_FOUND", message: "item missing" });
  }),
  errDataCodeAndCode: t.procedure.query(() => ({ ok: true as const })),
  errOnlyCode: t.procedure.query(() => ({ ok: true as const })),
  errNonStringDataCode: t.procedure.query(() => ({ ok: true as const })),
  errNumericCodeOnly: t.procedure.query(() => ({ ok: true as const })),
  errNeither: t.procedure.query(() => ({ ok: true as const })),
  errNonObject: t.procedure.query(() => ({ ok: true as const })),
  nonJsonBody: t.procedure.query(() => ({ ok: true as const })),
  jsonArrayBody: t.procedure.query(() => ({ ok: true as const })),
  noResultData: t.procedure.query(() => ({ ok: true as const })),
  noResultField: t.procedure.query(() => ({ ok: true as const })),
  strictOutput: t.procedure
    .input(
      z.object({
        filter: z.object({ limit: z.number() }),
        tags: z.array(z.string()),
        items: z.array(z.object({ label: z.string() })).optional(),
      }),
    )
    .output(z.object({ count: z.number() }))
    .query(() => ({ count: 1 })),
  rootArrayInput: t.procedure.input(z.array(z.string())).query(() => ({ ok: true as const })),
  badOutputReply: t.procedure.output(z.object({ count: z.number() })).query(() => ({ count: 1 })),
});

const openApiApp = new OpenAPIHono();

openApiApp.openapi(
  createRoute({
    method: "get",
    path: "/missing",
    operationId: "getMissing",
    responses: {
      200: {
        description: "OK",
        content: { "application/json": { schema: oz.object({ ok: oz.boolean() }) } },
      },
    },
  }),
  (c) => c.json({ message: "missing" }, 404) as never,
);

openApiApp.openapi(
  createRoute({
    method: "get",
    path: "/broken",
    operationId: "getBroken",
    responses: {
      200: {
        description: "OK",
        content: { "application/json": { schema: oz.object({ ok: oz.boolean() }) } },
      },
    },
  }),
  (c) => c.text("internal server failure", 500) as never,
);

openApiApp.openapi(
  createRoute({
    method: "get",
    path: "/non-json",
    operationId: "getNonJson",
    responses: {
      200: {
        description: "OK",
        content: { "application/json": { schema: oz.object({ ok: oz.boolean() }) } },
      },
    },
  }),
  (c) => c.text("plain text body", 200) as never,
);

openApiApp.openapi(
  createRoute({
    method: "get",
    path: "/bad-output",
    operationId: "getBadOutput",
    responses: {
      200: {
        description: "OK",
        content: { "application/json": { schema: oz.object({ count: oz.number() }) } },
      },
    },
  }),
  (c) => c.json({ count: "not-a-number" } as never, 200),
);

let trpcHits = 0;
const trpcServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    trpcHits += 1;
    const { pathname } = new URL(req.url);
    switch (pathname) {
      case "/trpc/errDataCode":
        return fetchRequestHandler({
          endpoint: "/trpc",
          req,
          router: trpcRouter,
          createContext: () => ({}),
        });
      case "/trpc/errDataCodeAndCode":
        return Response.json(
          { error: { code: "FALLBACK_CODE", data: { code: "DATA_WINS" } } },
          { status: 403 },
        );
      case "/trpc/errOnlyCode":
        return Response.json({ error: { code: "RATE_LIMITED" } }, { status: 429 });
      case "/trpc/errNonStringDataCode":
        return Response.json(
          { error: { code: "STRING_FALLBACK", data: { code: 400 } } },
          { status: 400 },
        );
      case "/trpc/errNumericCodeOnly":
        return Response.json({ error: { code: -32600, message: "bad request" } }, { status: 400 });
      case "/trpc/errNeither":
        return Response.json({ error: { message: "boom" } }, { status: 500 });
      case "/trpc/errNonObject":
        return Response.json({ error: "string error" }, { status: 502 });
      case "/trpc/nonJsonBody":
        return new Response("<html>gateway error</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      case "/trpc/jsonArrayBody":
        return Response.json([1, 2, 3], { status: 200 });
      case "/trpc/noResultData":
        return Response.json({ result: {} }, { status: 200 });
      case "/trpc/noResultField":
        return Response.json({ ok: true }, { status: 200 });
      case "/trpc/badOutputReply":
        return Response.json({ result: { data: { count: "wrong" } } }, { status: 200 });
      default:
        return new Response("unexpected test path", { status: 500 });
    }
  },
});

let openApiHits = 0;
const openApiServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    openApiHits += 1;
    return openApiApp.fetch(req);
  },
});

afterAll(() => {
  trpcServer.stop(true);
  openApiServer.stop(true);
});

const trpcUuid = makeUuidV4();
const openApiUuid = makeUuidV4();

const validated = validateConfig({
  mode: "bundled",
  allowLoopbackHttp: true,
  services: [
    {
      uuid: trpcUuid,
      name: "trpc-replies",
      interface: "trpc",
      url: `http://127.0.0.1:${trpcServer.port}/trpc`,
    },
    {
      uuid: openApiUuid,
      name: "openapi-replies",
      interface: "openapi",
      url: `http://127.0.0.1:${openApiServer.port}`,
    },
  ],
});

if (!validated.ok) {
  throw new Error(`Invalid test fixture config: ${JSON.stringify(validated.issues)}`);
}

const trpcService = validated.config.services[0];
const openApiService = validated.config.services[1];
if (trpcService === undefined || openApiService === undefined) {
  throw new Error("Expected both fixture services");
}

const trpcContract = inspectTrpcRouter(trpcRouter);
const openApiContract = inspectOpenApiApp(openApiApp as unknown as OpenApiAppLike);

const registry = createClientRegistry({
  services: [
    { config: trpcService, contract: trpcContract },
    { config: openApiService, contract: openApiContract },
  ],
});

describe("callServiceOperation characterization: tRPC error and malformed replies", () => {
  test("returns service_error with data.code from a tRPC error envelope", async () => {
    const result = await callServiceOperation(registry, trpcUuid, "errDataCode", {}, { env: {} });
    expect(result).toEqual({
      ok: false,
      error: "service_error",
      reason: "NOT_FOUND",
      status: 404,
    });
  });

  test("prefers data.code over error.code when both are strings", async () => {
    const result = await callServiceOperation(
      registry,
      trpcUuid,
      "errDataCodeAndCode",
      {},
      { env: {} },
    );
    expect(result).toEqual({
      ok: false,
      error: "service_error",
      reason: "DATA_WINS",
      status: 403,
    });
  });

  test("returns service_error with error.code when data.code is absent or non-string", async () => {
    const onlyCode = await callServiceOperation(registry, trpcUuid, "errOnlyCode", {}, { env: {} });
    const nonStringDataCode = await callServiceOperation(
      registry,
      trpcUuid,
      "errNonStringDataCode",
      {},
      { env: {} },
    );
    expect(onlyCode).toEqual({
      ok: false,
      error: "service_error",
      reason: "RATE_LIMITED",
      status: 429,
    });
    expect(nonStringDataCode).toEqual({
      ok: false,
      error: "service_error",
      reason: "STRING_FALLBACK",
      status: 400,
    });
  });

  test("returns service_error with fallback reason when neither data.code nor string error.code exists", async () => {
    const numericCode = await callServiceOperation(
      registry,
      trpcUuid,
      "errNumericCodeOnly",
      {},
      { env: {} },
    );
    const neither = await callServiceOperation(registry, trpcUuid, "errNeither", {}, { env: {} });
    const nonObject = await callServiceOperation(
      registry,
      trpcUuid,
      "errNonObject",
      {},
      { env: {} },
    );
    expect(numericCode).toEqual({
      ok: false,
      error: "service_error",
      reason: "service_error",
      status: 400,
    });
    expect(neither).toEqual({
      ok: false,
      error: "service_error",
      reason: "service_error",
      status: 500,
    });
    expect(nonObject).toEqual({
      ok: false,
      error: "service_error",
      reason: "service_error",
      status: 502,
    });
  });

  test("returns invalid_response malformed_json for a non-JSON body or non-object JSON", async () => {
    const nonJson = await callServiceOperation(registry, trpcUuid, "nonJsonBody", {}, { env: {} });
    const jsonArray = await callServiceOperation(
      registry,
      trpcUuid,
      "jsonArrayBody",
      {},
      { env: {} },
    );
    expect(nonJson).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "malformed_json",
      status: 200,
    });
    expect(jsonArray).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "malformed_json",
      status: 200,
    });
  });

  test("returns invalid_response missing_result when JSON envelope lacks result.data", async () => {
    const noData = await callServiceOperation(registry, trpcUuid, "noResultData", {}, { env: {} });
    const noResult = await callServiceOperation(
      registry,
      trpcUuid,
      "noResultField",
      {},
      { env: {} },
    );
    expect(noData).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "missing_result",
      status: 200,
    });
    expect(noResult).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "missing_result",
      status: 200,
    });
  });

  test("returns invalid_response output_validation without status when tRPC reply fails outputSchema", async () => {
    const result = await callServiceOperation(
      registry,
      trpcUuid,
      "badOutputReply",
      {},
      { env: {} },
    );
    expect(result).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "output_validation",
    });
  });
});

describe("callServiceOperation characterization: OpenAPI error and malformed replies", () => {
  test("returns service_error http_404 on a 404 reply", async () => {
    const result = await callServiceOperation(registry, openApiUuid, "getMissing", {}, { env: {} });
    expect(result).toEqual({
      ok: false,
      error: "service_error",
      reason: "http_404",
      status: 404,
    });
  });

  test("returns service_error http_500 on a 500 reply", async () => {
    const result = await callServiceOperation(registry, openApiUuid, "getBroken", {}, { env: {} });
    expect(result).toEqual({
      ok: false,
      error: "service_error",
      reason: "http_500",
      status: 500,
    });
  });

  test("returns invalid_response malformed_json on a 200 non-JSON reply", async () => {
    const result = await callServiceOperation(registry, openApiUuid, "getNonJson", {}, { env: {} });
    expect(result).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "malformed_json",
      status: 200,
    });
  });

  test("returns invalid_response output_validation without status when OpenAPI reply fails outputSchema", async () => {
    const result = await callServiceOperation(
      registry,
      openApiUuid,
      "getBadOutput",
      {},
      { env: {} },
    );
    expect(result).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "output_validation",
    });
  });
});

describe("callServiceOperation characterization: refusals and hook outcomes", () => {
  test("refuses an unknown service and an unknown operation without opening a connection", async () => {
    const before = trpcHits + openApiHits;
    const unknownService = await callServiceOperation(
      registry,
      makeUuidV4(),
      "errDataCode",
      {},
      { env: {} },
    );
    const unknownOperation = await callServiceOperation(
      registry,
      trpcUuid,
      "doesNotExist",
      {},
      { env: {} },
    );
    expect(unknownService).toEqual({
      ok: false,
      error: "unknown_service",
      reason: "unknown_uuid",
    });
    expect(unknownOperation).toEqual({
      ok: false,
      error: "unknown_operation",
      reason: "unknown_name",
    });
    expect(trpcHits + openApiHits - before).toBe(0);
  });

  test("refuses invalid input at the root, at a nested key, at an array index, and in combination", async () => {
    const before = trpcHits;
    const atRoot = await callServiceOperation(registry, trpcUuid, "strictOutput", "not-an-object", {
      env: {},
    });
    const atNestedKey = await callServiceOperation(
      registry,
      trpcUuid,
      "strictOutput",
      { filter: { limit: "ten" }, tags: ["alpha"] },
      { env: {} },
    );
    const atArrayIndex = await callServiceOperation(
      registry,
      trpcUuid,
      "strictOutput",
      { filter: { limit: 10 }, tags: ["alpha", 42] },
      { env: {} },
    );
    const atRootArrayIndex = await callServiceOperation(
      registry,
      trpcUuid,
      "rootArrayInput",
      ["ok", 7],
      { env: {} },
    );
    const combined = await callServiceOperation(
      registry,
      trpcUuid,
      "strictOutput",
      { filter: { limit: "bad" }, tags: ["ok"], items: [{ label: "a" }, { label: 99 }] },
      { env: {} },
    );

    expect(atRoot).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "$",
          message: "Invalid input: expected object, received string",
        },
      ],
    });
    expect(atNestedKey).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "filter.limit",
          message: "Invalid input: expected number, received string",
        },
      ],
    });
    expect(atArrayIndex).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "tags[1]",
          message: "Invalid input: expected string, received number",
        },
      ],
    });
    expect(atRootArrayIndex).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "[1]",
          message: "Invalid input: expected string, received number",
        },
      ],
    });
    expect(combined).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "filter.limit",
          message: "Invalid input: expected number, received string",
        },
        {
          path: "items[1].label",
          message: "Invalid input: expected string, received number",
        },
      ],
    });
    expect(trpcHits - before).toBe(0);
  });

  test("handles hook error passthrough, hook output validation refusal, and hook valid output without network calls", async () => {
    const before = trpcHits;
    let hookCallsOnInvalidInput = 0;
    const hookedErrorRegistry = createClientRegistry({
      services: [
        {
          config: trpcService,
          contract: trpcContract,
          hooks: {
            strictOutput: () => {
              hookCallsOnInvalidInput += 1;
              return {
                ok: false,
                error: "service_error",
                reason: "hook_refused",
                status: 503,
              };
            },
          },
        },
      ],
    });
    const hookedBadOutputRegistry = createClientRegistry({
      services: [
        {
          config: trpcService,
          contract: trpcContract,
          hooks: {
            strictOutput: async () => ({
              ok: true,
              data: { count: "not-a-number" },
            }),
          },
        },
      ],
    });
    const hookedGoodOutputRegistry = createClientRegistry({
      services: [
        {
          config: trpcService,
          contract: trpcContract,
          hooks: {
            strictOutput: async ({ input }) => ({
              ok: true,
              data: { count: (input as { filter: { limit: number } }).filter.limit },
            }),
          },
        },
      ],
    });

    const refusedBeforeHook = await callServiceOperation(
      hookedErrorRegistry,
      trpcUuid,
      "strictOutput",
      { filter: { limit: "bad" }, tags: [] },
      { env: {} },
    );
    expect(refusedBeforeHook).toEqual({
      ok: false,
      error: "invalid_input",
      validationIssues: [
        {
          path: "filter.limit",
          message: "Invalid input: expected number, received string",
        },
      ],
    });
    expect(hookCallsOnInvalidInput).toBe(0);

    const validInput = { filter: { limit: 5 }, tags: {} };
    const hookError = await callServiceOperation(
      hookedErrorRegistry,
      trpcUuid,
      "strictOutput",
      validInput,
      { env: {} },
    );
    const hookBadOutput = await callServiceOperation(
      hookedBadOutputRegistry,
      trpcUuid,
      "strictOutput",
      validInput,
      { env: {} },
    );
    const hookGoodOutput = await callServiceOperation(
      hookedGoodOutputRegistry,
      trpcUuid,
      "strictOutput",
      validInput,
      { env: {} },
    );

    expect(hookError).toEqual({
      ok: false,
      error: "service_error",
      reason: "hook_refused",
      status: 503,
    });
    expect(hookBadOutput).toEqual({
      ok: false,
      error: "invalid_response",
      reason: "output_validation",
    });
    expect(hookGoodOutput).toEqual({
      ok: true,
      data: { count: 5 },
    });
    expect(trpcHits - before).toBe(0);
  });
});
