import { createRoute, z as hz, OpenAPIHono } from "@hono/zod-openapi";
import { initTRPC, TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { z } from "zod";

export const HONO_SERVICE_INFO = {
  title: "Hono Items Service",
  description: "Reference REST API translated from a Hono Zod OpenAPI application.",
  version: "1.0.0",
} as const;

export const TRPC_SERVICE_INFO = {
  title: "Agent Content tRPC Router",
  description: "Reference OpenRPC document translated from a tRPC v11 router.",
  version: "1.0.0",
} as const;

export const TRPC_SERVICE_AUTH_SCHEMES = ["bearer"] as const;

export type HonoItemRecord = {
  readonly id: string;
  readonly name: string;
  readonly count?: number;
};

export type RecordedLoopbackRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type LoopbackServerHandle = {
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly url: string;
  readonly requests: RecordedLoopbackRequest[];
  readonly requestCount: () => number;
  readonly resetCount: () => void;
  readonly stop: () => void;
};

function recordHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

export function createHonoItemsApp(initialItems?: readonly HonoItemRecord[]): {
  readonly app: OpenAPIHono;
  readonly items: Map<string, HonoItemRecord>;
} {
  const items = new Map<string, HonoItemRecord>();
  for (const item of initialItems ?? [{ id: "item-1", name: "alpha", count: 3 }]) {
    items.set(item.id, item);
  }

  const app = new OpenAPIHono();

  const ItemSchema = hz
    .object({
      id: hz.string().min(1),
      name: hz.string().min(1),
      count: hz.number().int().min(0).optional(),
    })
    .openapi("Item");

  const createItemRoute = createRoute({
    method: "post",
    path: "/items",
    operationId: "createItem",
    summary: "Create an item",
    description: "Create a new item record and return the stored representation.",
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: hz.object({
              name: hz.string().min(1).max(120).describe("Human-readable item name."),
              count: hz
                .number()
                .int()
                .min(0)
                .max(10000)
                .optional()
                .describe("Initial item quantity."),
            }),
          },
        },
      },
    },
    responses: {
      201: {
        description: "Created item record.",
        content: { "application/json": { schema: ItemSchema } },
      },
      400: { description: "Invalid item payload" },
      409: { description: "Item already exists" },
      500: { description: "Internal server error" },
    },
    ...({ "x-rex-keywords": ["items", "create"] } as Record<string, unknown>),
  });

  const deleteItemRoute = createRoute({
    method: "delete",
    path: "/items/{id}",
    operationId: "deleteItem",
    summary: "Delete an item",
    description: "Delete an item by identifier.",
    request: {
      params: hz.object({
        id: hz
          .string()
          .min(1)
          .regex(/^[A-Za-z0-9_-]+$/)
          .openapi({
            description: "Unique item identifier.",
            param: { name: "id", in: "path" },
          }),
      }),
    },
    responses: {
      204: { description: "No content returned after deletion (HTTP 204)." },
      404: { description: "Item not found" },
      500: { description: "Internal server error" },
    },
    ...({ "x-rex-keywords": ["items", "delete"] } as Record<string, unknown>),
  });

  const getItemRoute = createRoute({
    method: "get",
    path: "/items/{id}",
    operationId: "getItem",
    summary: "Fetch an item",
    description: "Retrieve one item by identifier.",
    request: {
      params: hz.object({
        id: hz
          .string()
          .min(1)
          .regex(/^[A-Za-z0-9_-]+$/)
          .openapi({
            description: "Unique item identifier.",
            param: { name: "id", in: "path" },
          }),
      }),
      query: hz.object({
        includeMeta: hz.stringbool().optional().openapi({
          type: "boolean",
          description: "Whether to include item metadata in the reply.",
        }),
      }),
    },
    responses: {
      200: {
        description: "Matching item record.",
        content: { "application/json": { schema: ItemSchema } },
      },
      400: { description: "Invalid item identifier" },
      404: { description: "Item not found" },
      500: { description: "Internal server error" },
    },
    ...({ "x-rex-keywords": ["items", "get"] } as Record<string, unknown>),
  });

  const listItemsRoute = createRoute({
    method: "get",
    path: "/items",
    operationId: "listItems",
    summary: "List items",
    description: "List stored items with optional pagination limit.",
    request: {
      query: hz.object({
        limit: hz.coerce
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .openapi({ description: "Maximum number of items to return." }),
      }),
    },
    responses: {
      200: {
        description: "List of matching item records.",
        content: { "application/json": { schema: hz.array(ItemSchema) } },
      },
      400: { description: "Invalid query parameters" },
      500: { description: "Internal server error" },
    },
    ...({ "x-rex-keywords": ["items", "list"] } as Record<string, unknown>),
  });

  app.openapi(createItemRoute, (c) => {
    const body = c.req.valid("json");
    const slug = body.name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const id = `item-${slug.length > 0 ? slug : "record"}`;
    if (items.has(id)) {
      return c.json({ ok: false, error: "conflict" }, 409);
    }
    const created: HonoItemRecord = {
      id,
      name: body.name,
      ...(body.count !== undefined ? { count: body.count } : {}),
    };
    items.set(id, created);
    return c.json(created, 201);
  });

  app.openapi(deleteItemRoute, (c) => {
    const { id } = c.req.valid("param");
    if (!items.delete(id)) {
      return c.json({ ok: false, error: "not_found" }, 404);
    }
    return c.body(null, 204);
  });

  app.openapi(getItemRoute, (c) => {
    const { id } = c.req.valid("param");
    const found = items.get(id);
    if (found === undefined) {
      return c.json({ ok: false, error: "not_found" }, 404);
    }
    return c.json(found, 200);
  });

  app.openapi(listItemsRoute, (c) => {
    const { limit } = c.req.valid("query");
    const list = [...items.values()];
    return c.json(limit !== undefined ? list.slice(0, limit) : list, 200);
  });

  return { app, items };
}

export const honoApp = createHonoItemsApp().app;

export type TrpcFixtureMeta = {
  readonly title: string;
  readonly description: string;
  readonly keywords?: string;
  readonly deprecated?: boolean;
  readonly errors?: readonly string[];
};

const MAX_PAGE_CHARS = 40_000;

const ContentPageSchema = z
  .object({
    text: z.string(),
    offset: z.number().int().min(0),
    next_offset: z.number().int().min(0).nullable(),
    page_chars: z.number().int().min(0),
    total_chars: z.number().int().min(0),
  })
  .meta({ id: "ContentPage" });

const AgentSummarySchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  model: z.string().nullable(),
});

const KbSummarySchema = z.object({
  slug: z.string().min(1),
  kb_version: z.string().nullable(),
  bytes: z.number().int().min(0).nullable(),
});

const t = initTRPC.meta<TrpcFixtureMeta>().create({
  isDev: false,
  errorFormatter({ shape, error }) {
    return {
      code: shape.code,
      message: error.code === "INTERNAL_SERVER_ERROR" ? "Internal server error" : shape.message,
      data: {
        code: shape.data.code,
        httpStatus: shape.data.httpStatus,
        ...(shape.data.path !== undefined ? { path: shape.data.path } : {}),
      },
    };
  },
});

export function createTrpcFixtureRouter() {
  const agents = new Map<string, { description: string; model: string; text: string }>([
    [
      "bun-implementer",
      {
        description: "TDD executor for Bun backend tasks.",
        model: "sonnet",
        text: "Bun implementer prompt body.",
      },
    ],
  ]);
  const kbs = new Map<string, { kb_version: string; text: string }>([
    [
      "bun",
      {
        kb_version: "1.1.0",
        text: "Bun runtime knowledge graph slice.",
      },
    ],
  ]);
  const notes: Array<{ id: string; title: string }> = [];

  const router = t.router({
    list_agents: t.procedure
      .meta({
        title: "List agent prompts",
        description: "List every agent prompt in the published snapshot.",
        keywords: "agent-content list agents",
      })
      .input(z.object({}).optional())
      .output(
        z
          .object({
            snapshot_id: z.string().nullable(),
            published_at: z.string().nullable(),
            count: z.number().int().min(0),
            agents: z.array(AgentSummarySchema),
          })
          .describe("Snapshot list of available agent prompts."),
      )
      .query(() => ({
        snapshot_id: "snap-1",
        published_at: "2026-12-03T00:00:00Z",
        count: agents.size,
        agents: [...agents.entries()].map(([name, info]) => ({
          name,
          description: info.description,
          model: info.model,
        })),
      })),

    get_agent: t.procedure
      .meta({
        title: "Get an agent prompt",
        description: "Return one page of an agent prompt by name.",
        keywords: "agent-content get agent prompt",
      })
      .input(
        z.object({
          name: z.string().min(1).max(128).describe("Agent prompt slug reported by list_agents."),
          offset: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Zero-based character offset into the prompt text."),
          limit: z
            .number()
            .int()
            .min(1)
            .max(MAX_PAGE_CHARS)
            .optional()
            .describe("Maximum characters per page."),
        }),
      )
      .output(ContentPageSchema.describe("One page of the requested agent prompt."))
      .query(({ input }) => {
        const record = agents.get(input.name);
        if (record === undefined) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Agent prompt not found" });
        }
        const offset = input.offset ?? 0;
        const limit = input.limit ?? MAX_PAGE_CHARS;
        const slice = record.text.slice(offset, offset + limit);
        const nextOffset =
          offset + slice.length < record.text.length ? offset + slice.length : null;
        return {
          text: slice,
          offset,
          next_offset: nextOffset,
          page_chars: slice.length,
          total_chars: record.text.length,
        };
      }),

    list_kbs: t.procedure
      .meta({
        title: "List knowledge bases",
        description: "List every knowledge-base graph in the published snapshot.",
        keywords: "agent-content list kbs",
      })
      .input(z.object({}).optional())
      .output(
        z
          .object({
            snapshot_id: z.string().nullable(),
            published_at: z.string().nullable(),
            count: z.number().int().min(0),
            kbs: z.array(KbSummarySchema),
          })
          .describe("Snapshot list of available knowledge bases."),
      )
      .query(() => ({
        snapshot_id: "snap-1",
        published_at: "2026-12-03T00:00:00Z",
        count: kbs.size,
        kbs: [...kbs.entries()].map(([slug, info]) => ({
          slug,
          kb_version: info.kb_version,
          bytes: info.text.length,
        })),
      })),

    get_kb: t.procedure
      .meta({
        title: "Get a knowledge base",
        description: "Return one page of a knowledge-base graph by slug.",
        keywords: "agent-content get kb",
      })
      .input(
        z.object({
          slug: z
            .string()
            .min(1)
            .max(128)
            .describe("Knowledge-base graph slug reported by list_kbs."),
          section: z.string().min(1).optional().describe("Optional top-level section filter."),
          offset: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Zero-based character offset into the graph slice."),
          limit: z
            .number()
            .int()
            .min(1)
            .max(MAX_PAGE_CHARS)
            .optional()
            .describe("Maximum characters per page."),
        }),
      )
      .output(ContentPageSchema.describe("One page of the requested knowledge base."))
      .query(({ input }) => {
        const record = kbs.get(input.slug);
        if (record === undefined) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Knowledge base not found" });
        }
        const offset = input.offset ?? 0;
        const limit = input.limit ?? MAX_PAGE_CHARS;
        const slice = record.text.slice(offset, offset + limit);
        const nextOffset =
          offset + slice.length < record.text.length ? offset + slice.length : null;
        return {
          text: slice,
          offset,
          next_offset: nextOffset,
          page_chars: slice.length,
          total_chars: record.text.length,
        };
      }),

    notes: t.router({
      create: t.procedure
        .meta({
          title: "Create a note",
          description: "Store a short note under a nested tRPC namespace.",
          keywords: "notes create",
        })
        .input(
          z.object({
            title: z.string().min(1).max(200).describe("Short note title."),
          }),
        )
        .output(
          z
            .object({
              id: z.string().min(1),
            })
            .describe("Created note identifier."),
        )
        .mutation(({ input }) => {
          const id = `note-${notes.length + 1}`;
          notes.push({ id, title: input.title });
          return { id };
        }),
    }),
  });

  return { router, notes };
}

export const trpcRouter = createTrpcFixtureRouter().router;

export function startHonoLoopbackServer(options?: {
  readonly initialItems?: readonly HonoItemRecord[];
  readonly requiredBearerToken?: string;
}): LoopbackServerHandle {
  const { app } = createHonoItemsApp(options?.initialItems);
  const requests: RecordedLoopbackRequest[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsed = new URL(req.url);
      requests.push({
        method: req.method,
        pathname: parsed.pathname,
        search: parsed.search,
        headers: recordHeaders(req.headers),
      });
      if (options?.requiredBearerToken !== undefined) {
        if (req.headers.get("authorization") !== `Bearer ${options.requiredBearerToken}`) {
          return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
        }
      }
      return app.fetch(req);
    },
  });

  const port = server.port;
  if (port === undefined) {
    server.stop(true);
    throw new Error("Failed to bind loopback Hono server port");
  }

  return {
    server,
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    requestCount: () => requests.length,
    resetCount: () => {
      requests.length = 0;
    },
    stop: () => {
      server.stop(true);
    },
  };
}

export function startTrpcLoopbackServer(options?: {
  readonly endpoint?: string;
  readonly requiredBearerToken?: string;
}): LoopbackServerHandle {
  const endpoint = options?.endpoint ?? "/trpc";
  const { router } = createTrpcFixtureRouter();
  const requests: RecordedLoopbackRequest[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsed = new URL(req.url);
      requests.push({
        method: req.method,
        pathname: parsed.pathname,
        search: parsed.search,
        headers: recordHeaders(req.headers),
      });
      if (options?.requiredBearerToken !== undefined) {
        if (req.headers.get("authorization") !== `Bearer ${options.requiredBearerToken}`) {
          return new Response("Unauthorized", { status: 401 });
        }
      }
      return fetchRequestHandler({
        endpoint,
        req,
        router,
        createContext: () => ({}),
        allowBatching: false,
      });
    },
  });

  const port = server.port;
  if (port === undefined) {
    server.stop(true);
    throw new Error("Failed to bind loopback tRPC server port");
  }

  return {
    server,
    port,
    url: `http://127.0.0.1:${port}${endpoint}`,
    requests,
    requestCount: () => requests.length,
    resetCount: () => {
      requests.length = 0;
    },
    stop: () => {
      server.stop(true);
    },
  };
}
