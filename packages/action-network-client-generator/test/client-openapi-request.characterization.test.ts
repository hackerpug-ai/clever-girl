import { afterAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { createRoute, OpenAPIHono, z as oz } from "@hono/zod-openapi";
import { callServiceOperation, createClientRegistry } from "../src/client.ts";
import { validateConfig } from "../src/config.ts";
import { inspectOpenApiApp, type OpenApiAppLike } from "../src/openapi.ts";

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

type RecordedRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly body: string;
};

const pathParams = oz.object({
  id: oz.string(),
  tag: oz.string(),
});

const typedQuery = oz.object({
  q: oz.string().optional(),
  limit: oz.coerce.number().optional(),
  active: oz.coerce.boolean().optional(),
  note: oz.string().nullable().optional(),
  fields: oz.array(oz.string()).optional(),
});

const okResponses = {
  200: {
    description: "OK",
    content: {
      "application/json": {
        schema: oz.object({ ok: oz.literal(true) }),
      },
    },
  },
};

const app = new OpenAPIHono();

app.openapi(
  createRoute({
    method: "get",
    path: "/items/{id}/tags/{tag}",
    operationId: "getItemTag",
    request: { params: pathParams, query: typedQuery },
    responses: okResponses,
  }),
  (c) => c.json({ ok: true as const }, 200),
);

app.openapi(
  createRoute({
    method: "post",
    path: "/items/{id}/tags/{tag}",
    operationId: "createItemTag",
    request: {
      params: pathParams,
      query: typedQuery,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: oz.object({
              label: oz.string(),
              aliases: oz.array(oz.string()),
            }),
          },
        },
      },
    },
    responses: okResponses,
  }),
  (c) => c.json({ ok: true as const }, 200),
);

app.openapi(
  createRoute({
    method: "put",
    path: "/items/{id}/tags/{tag}",
    operationId: "putItemTag",
    request: {
      params: pathParams,
      query: typedQuery,
      body: {
        required: false,
        content: {
          "application/json": {
            schema: oz.object({
              label: oz.string().optional(),
              weight: oz.number().optional(),
            }),
          },
        },
      },
    },
    responses: okResponses,
  }),
  (c) => c.json({ ok: true as const }, 200),
);

app.openapi(
  createRoute({
    method: "patch",
    path: "/items/{id}/tags/{tag}",
    operationId: "patchItemTag",
    request: {
      params: pathParams,
      query: typedQuery,
      body: {
        required: false,
        content: {
          "application/json": {
            schema: oz.object({
              label: oz.string(),
            }),
          },
        },
      },
    },
    responses: okResponses,
  }),
  (c) => c.json({ ok: true as const }, 200),
);

app.openapi(
  createRoute({
    method: "delete",
    path: "/items/{id}/tags/{tag}",
    operationId: "deleteItemTag",
    request: { params: pathParams, query: typedQuery },
    responses: okResponses,
  }),
  (c) => c.json({ ok: true as const }, 200),
);

const recorded: RecordedRequest[] = [];

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    const body = await req.clone().text();
    recorded.push({
      method: req.method,
      pathname: url.pathname,
      search: url.search,
      body,
    });
    return app.fetch(req);
  },
});

afterAll(() => {
  server.stop(true);
});

const serviceUuid = makeUuidV4();
const validated = validateConfig({
  mode: "bundled",
  allowLoopbackHttp: true,
  services: [
    {
      uuid: serviceUuid,
      name: "items-api",
      interface: "openapi",
      url: `http://127.0.0.1:${server.port}`,
    },
  ],
});

if (!validated.ok) {
  throw new Error(`Invalid test fixture config: ${JSON.stringify(validated.issues)}`);
}

const service = validated.config.services[0];
if (service === undefined) {
  throw new Error("Expected OpenAPI fixture service");
}

const contract = inspectOpenApiApp(app as unknown as OpenApiAppLike);
const registry = createClientRegistry({
  services: [{ config: service, contract }],
});

async function callAndRecord(operationName: string, input: unknown) {
  const before = recorded.length;
  const result = await callServiceOperation(registry, serviceUuid, operationName, input, {
    env: {},
  });
  return { result, requests: recorded.slice(before) };
}

describe("buildOpenApiRequest characterization", () => {
  test("GET substitutes path parameters without query string when optional query parameters are omitted or null", async () => {
    const plain = await callAndRecord("getItemTag", { id: "item-42", tag: "v1" });
    const withNulls = await callAndRecord("getItemTag", {
      id: "item-42",
      tag: "v1",
      q: undefined,
      limit: null,
      active: null,
      note: null,
    });

    expect(plain).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "GET",
          pathname: "/items/item-42/tags/v1",
          search: "",
          body: "",
        },
      ],
    });
    expect(withNulls).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "GET",
          pathname: "/items/item-42/tags/v1",
          search: "",
          body: "",
        },
      ],
    });
  });

  test("GET percent-encodes reserved characters in path parameters and serializes typed query parameters", async () => {
    const encoded = await callAndRecord("getItemTag", {
      id: "item/1 2+3",
      tag: "a#b&c%20",
      q: "hello world",
      limit: 25,
      active: false,
      note: "keep me",
    });
    const arrayQuery = await callAndRecord("getItemTag", {
      id: "item-9",
      tag: "t1",
      fields: ["id", "tag"],
    });

    expect(encoded).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "GET",
          pathname: "/items/item%2F1%202%2B3/tags/a%23b%26c%2520",
          search: "?q=hello+world&limit=25&active=false&note=keep+me",
          body: "",
        },
      ],
    });
    expect(arrayQuery).toEqual({
      result: { ok: false, error: "service_error", reason: "http_400", status: 400 },
      requests: [
        {
          method: "GET",
          pathname: "/items/item-9/tags/t1",
          search: "?fields=%5B%22id%22%2C%22tag%22%5D",
          body: "",
        },
      ],
    });
  });

  test("POST sends required JSON body after fromLua empty-table array repair alongside path and query parameters", async () => {
    const created = await callAndRecord("createItemTag", {
      id: "item-7",
      tag: "beta",
      active: true,
      body: { label: "first", aliases: {} },
    });

    expect(created).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "POST",
          pathname: "/items/item-7/tags/beta",
          search: "?active=true",
          body: '{"label":"first","aliases":[]}',
        },
      ],
    });
  });

  test("PUT sends JSON body when provided and sends an empty JSON object when its optional body is omitted", async () => {
    const withBody = await callAndRecord("putItemTag", {
      id: "item-42",
      tag: "release 1",
      limit: 10,
      body: { label: "updated", weight: 3.5 },
    });
    // Pinned current behavior (defect): optional body omitted still sends "{}" instead of no body.
    const withoutBody = await callAndRecord("putItemTag", {
      id: "item-42",
      tag: "release 1",
    });

    expect(withBody).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "PUT",
          pathname: "/items/item-42/tags/release%201",
          search: "?limit=10",
          body: '{"label":"updated","weight":3.5}',
        },
      ],
    });
    expect(withoutBody).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "PUT",
          pathname: "/items/item-42/tags/release%201",
          search: "",
          body: "{}",
        },
      ],
    });
  });

  test("PATCH sends JSON body when provided and sends an empty JSON object when its optional body is omitted", async () => {
    const withBody = await callAndRecord("patchItemTag", {
      id: "item-42",
      tag: "v2",
      q: "fast",
      active: true,
      body: { label: "patched" },
    });
    // Pinned current behavior (defect): optional body omitted still sends "{}" instead of no body,
    // which OpenAPIHono rejects with 400 when the optional body schema has required fields.
    const withoutBody = await callAndRecord("patchItemTag", {
      id: "item-42",
      tag: "v2",
    });

    expect(withBody).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "PATCH",
          pathname: "/items/item-42/tags/v2",
          search: "?q=fast&active=true",
          body: '{"label":"patched"}',
        },
      ],
    });
    expect(withoutBody).toEqual({
      result: { ok: false, error: "service_error", reason: "http_400", status: 400 },
      requests: [
        {
          method: "PATCH",
          pathname: "/items/item-42/tags/v2",
          search: "",
          body: "{}",
        },
      ],
    });
  });

  test("DELETE sends no body and encodes path and query parameters", async () => {
    const removed = await callAndRecord("deleteItemTag", {
      id: "item 99",
      tag: "old/tag",
      active: false,
    });

    expect(removed).toEqual({
      result: { ok: true, data: { ok: true } },
      requests: [
        {
          method: "DELETE",
          pathname: "/items/item%2099/tags/old%2Ftag",
          search: "?active=false",
          body: "",
        },
      ],
    });
  });
});
