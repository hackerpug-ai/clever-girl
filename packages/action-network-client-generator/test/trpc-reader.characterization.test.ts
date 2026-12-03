import { describe, expect, test } from "bun:test";
import { initTRPC } from "@trpc/server";
import { z } from "zod";
import type { NormalizedOperation, NormalizedServiceContract } from "../src/contract.ts";
import { actionNameSegment as actionNameSegmentFromIndex } from "../src/index.ts";
import {
  actionNameSegment as actionNameSegmentFromHome,
  isRexActionName,
  MAX_ACTION_SEGMENT_LENGTH,
} from "../src/rex-action-name.ts";
import { actionNameSegment, inspectTrpcRouter, type TrpcRouterLike } from "../src/trpc.ts";

const t = initTRPC.create({ isDev: false });

type OperationWithoutSchemas = Omit<NormalizedOperation, "inputSchema" | "outputSchema"> & {
  readonly hasOutputSchema: boolean;
};

type ContractWithoutSchemas = {
  readonly interface: NormalizedServiceContract["interface"];
  readonly operations: readonly OperationWithoutSchemas[];
};

function stripSchemas(contract: NormalizedServiceContract): ContractWithoutSchemas {
  return {
    interface: contract.interface,
    operations: contract.operations.map((operation) => {
      const { inputSchema: _input, outputSchema, ...rest } = operation;
      return {
        ...rest,
        hasOutputSchema: Object.hasOwn(operation, "outputSchema") && outputSchema !== undefined,
      };
    }),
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

describe("actionNameSegment characterization", () => {
  test("normalizes camelCase, acronyms, punctuation, underscores, non-ASCII, and 64-char truncation", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["health", "health"],
      ["listItems", "list_items"],
      ["getUserById", "get_user_by_id"],
      ["v2ApiCall", "v2_api_call"],
      ["HTTPServer", "httpserver"],
      ["getHTTPResponse", "get_httpresponse"],
      ["userID2Name", "user_id2_name"],
      ["items.byId", "items_by_id"],
      ["user-profile/get@v1!", "user_profile_get_v1"],
      ["a:b;c d", "a_b_c_d"],
      ["___foo___bar___", "foo_bar"],
      ["a__b", "a_b"],
      ["__", "operation"],
      ["", "operation"],
      ["---...!!!", "operation"],
      ["café", "caf"],
      ["ééé", "operation"],
      ["a".repeat(64), "a".repeat(64)],
      ["a".repeat(70), "a".repeat(64)],
      [`${"a".repeat(63)}_bcdefg`, "a".repeat(63)],
      [`${"a".repeat(63)}BetaGamma`, "a".repeat(63)],
      [
        `alphaBeta.gammaDelta__${"x".repeat(40)}ZetaOmega`,
        `alpha_beta_gamma_delta_${"x".repeat(40)}`,
      ],
      [`${"_".repeat(10)}${"a".repeat(63)}__z`, "a".repeat(63)],
    ];

    for (const [input, expected] of cases) {
      expect(actionNameSegment(input)).toBe(expected);
    }
  });

  test("re-exports the same actionNameSegment function from index.ts and trpc.ts", () => {
    expect(actionNameSegmentFromIndex).toBe(actionNameSegment);
  });
});

describe("inspectTrpcRouter characterization: metadata and defaults", () => {
  test("reads a router with full, partial, and whitespace metadata, nested procedures, and input/output schemas", () => {
    const router = t.router({
      listItems: t.procedure
        .meta({
          title: "List items — café",
          description: "List all items",
          keywords: "list items query",
          actionName: "FetchAllItems.v2!",
        })
        .input(z.object({ filter: z.string().optional() }))
        .input(z.object({ limit: z.number().int().min(1) }))
        .output(z.object({ items: z.array(z.string()) }))
        .query(() => ({ items: [] })),
      createItem: t.procedure
        .meta({
          title: "Create item only title",
        })
        .input(z.object({ name: z.string() }))
        .mutation(() => ({ ok: true })),
      blankMeta: t.procedure
        .meta({
          title: "   ",
          description: "\t\n",
          keywords: "  ",
          actionName: "   ",
        })
        .query(() => "ok"),
      nested: t.router({
        byId: t.procedure
          .meta({
            title: 123,
            description: "Explicit description without title",
            actionName: "__",
          })
          .query(() => null),
      }),
    });

    expect(stripSchemas(inspectTrpcRouter(router))).toEqual({
      interface: "trpc",
      operations: [
        {
          name: "listItems",
          actionName: "fetch_all_items_v2",
          title: "List items — café",
          description: "List all items",
          keywords: "list items query",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "listItems",
            procedureType: "query",
          },
          hasOutputSchema: true,
        },
        {
          name: "createItem",
          actionName: "create_item",
          title: "Create item only title",
          description: "Create item only title",
          keywords: "createItem",
          mutating: true,
          transport: {
            interface: "trpc",
            procedure: "createItem",
            procedureType: "mutation",
          },
          hasOutputSchema: false,
        },
        {
          name: "blankMeta",
          actionName: "blank_meta",
          title: "Blank meta",
          description: "Blank meta",
          keywords: "blankMeta",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "blankMeta",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "nested.byId",
          actionName: "operation",
          title: "Nested by id",
          description: "Explicit description without title",
          keywords: "nested.byId",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "nested.byId",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
      ],
    });

    expect(stripSchemas(inspectTrpcRouter(router, { actionPrefix: "svc_v2" }))).toEqual({
      interface: "trpc",
      operations: [
        {
          name: "listItems",
          actionName: "svc_v2_fetch_all_items_v2",
          title: "List items — café",
          description: "List all items",
          keywords: "list items query",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "listItems",
            procedureType: "query",
          },
          hasOutputSchema: true,
        },
        {
          name: "createItem",
          actionName: "svc_v2_create_item",
          title: "Create item only title",
          description: "Create item only title",
          keywords: "createItem",
          mutating: true,
          transport: {
            interface: "trpc",
            procedure: "createItem",
            procedureType: "mutation",
          },
          hasOutputSchema: false,
        },
        {
          name: "blankMeta",
          actionName: "svc_v2_blank_meta",
          title: "Blank meta",
          description: "Blank meta",
          keywords: "blankMeta",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "blankMeta",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "nested.byId",
          actionName: "svc_v2_operation",
          title: "Nested by id",
          description: "Explicit description without title",
          keywords: "nested.byId",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "nested.byId",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
      ],
    });
  });

  test("reads a router without metadata using humanized titles, declaration order, and actionPrefix combinations", () => {
    const router = t.router({
      health: t.procedure.query(() => "ok"),
      getHTTPResponse: t.procedure.query(() => "ok"),
      "foo-bar_baz": t.procedure.mutation(() => "ok"),
      ___: t.procedure.query(() => "ok"),
      items: t.router({
        byId: t.procedure.query(() => "ok"),
      }),
    });

    const expectedUnprefixed: ContractWithoutSchemas = {
      interface: "trpc",
      operations: [
        {
          name: "health",
          actionName: "health",
          title: "Health",
          description: "Health",
          keywords: "health",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "health",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "getHTTPResponse",
          actionName: "get_httpresponse",
          title: "Get http response",
          description: "Get http response",
          keywords: "getHTTPResponse",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "getHTTPResponse",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "foo-bar_baz",
          actionName: "foo_bar_baz",
          title: "Foo bar baz",
          description: "Foo bar baz",
          keywords: "foo-bar_baz",
          mutating: true,
          transport: {
            interface: "trpc",
            procedure: "foo-bar_baz",
            procedureType: "mutation",
          },
          hasOutputSchema: false,
        },
        {
          name: "___",
          actionName: "operation",
          title: "___",
          description: "___",
          keywords: "___",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "___",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "items.byId",
          actionName: "items_by_id",
          title: "Items by id",
          description: "Items by id",
          keywords: "items.byId",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "items.byId",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
      ],
    };

    expect(stripSchemas(inspectTrpcRouter(router))).toEqual(expectedUnprefixed);
    expect(stripSchemas(inspectTrpcRouter(router, { actionPrefix: "" }))).toEqual(
      expectedUnprefixed,
    );
    expect(stripSchemas(inspectTrpcRouter(router, { actionPrefix: "identity" }))).toEqual({
      interface: "trpc",
      operations: expectedUnprefixed.operations.map((operation) => ({
        ...operation,
        actionName: `identity_${operation.actionName}`,
      })),
    });
  });

  test("combines multiple Zod inputs via intersection and falls back to z.unknown when no Zod input exists", () => {
    const router = t.router({
      noInput: t.procedure.query(() => "ok"),
      chainedInput: t.procedure
        .input(z.object({ a: z.string() }))
        .input(z.object({ b: z.number().int() }))
        .output(z.object({ ok: z.boolean() }))
        .mutation(() => ({ ok: true })),
    });

    const contract = inspectTrpcRouter(router);
    const noInputOp = contract.operations[0];
    const chainedOp = contract.operations[1];
    expect(noInputOp?.inputSchema.safeParse({ anything: 1 }).success).toBe(true);
    expect(noInputOp?.inputSchema.safeParse("raw-string").success).toBe(true);
    expect(Object.hasOwn(noInputOp ?? {}, "outputSchema")).toBe(false);

    expect(chainedOp?.inputSchema.safeParse({ a: "x", b: 2 }).success).toBe(true);
    expect(chainedOp?.inputSchema.safeParse({ a: "x" }).success).toBe(false);
    expect(chainedOp?.inputSchema.safeParse({ b: 2 }).success).toBe(false);
    expect(chainedOp?.outputSchema?.safeParse({ ok: true }).success).toBe(true);
    expect(chainedOp?.outputSchema?.safeParse({ ok: "no" }).success).toBe(false);
  });
});

describe("inspectTrpcRouter characterization: subscriptions and refusals", () => {
  test("skips subscriptions while keeping queries and mutations in declaration order", () => {
    const router = t.router({
      firstQuery: t.procedure.query(() => "a"),
      onEvent: t.procedure.subscription(async function* () {
        yield "tick";
      }),
      lastMutation: t.procedure.mutation(() => "b"),
    });

    expect(stripSchemas(inspectTrpcRouter(router))).toEqual({
      interface: "trpc",
      operations: [
        {
          name: "firstQuery",
          actionName: "first_query",
          title: "First query",
          description: "First query",
          keywords: "firstQuery",
          mutating: false,
          transport: {
            interface: "trpc",
            procedure: "firstQuery",
            procedureType: "query",
          },
          hasOutputSchema: false,
        },
        {
          name: "lastMutation",
          actionName: "last_mutation",
          title: "Last mutation",
          description: "Last mutation",
          keywords: "lastMutation",
          mutating: true,
          transport: {
            interface: "trpc",
            procedure: "lastMutation",
            procedureType: "mutation",
          },
          hasOutputSchema: false,
        },
      ],
    });
  });

  test("refuses every invalid router, procedure, action name, and empty/subscription-only router with exact messages", () => {
    const realHealthRouter = t.router({
      health: t.procedure.query(() => "ok"),
    });
    const emptyRouter = t.router({});
    const subscriptionOnlyRouter = t.router({
      onTick: t.procedure.subscription(async function* () {
        yield 1;
      }),
    });

    const observed = {
      nullRouter: captureErrorMessage(() => inspectTrpcRouter(null as unknown as TrpcRouterLike)),
      emptyObjectRouter: captureErrorMessage(() => inspectTrpcRouter({})),
      missingProcedures: captureErrorMessage(() => inspectTrpcRouter({ _def: {} })),
      nullProcedures: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: null as unknown as Record<string, unknown> } }),
      ),
      nullProcedureEntry: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { broken: null } } }),
      ),
      primitiveProcedureEntry: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { broken: "not-a-proc" } } }),
      ),
      objectWithoutDef: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { broken: {} } } }),
      ),
      undefinedDef: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { emptyDef: { _def: undefined } } } }),
      ),
      unsupportedType: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { weird: { _def: { type: "stream" } } } } }),
      ),
      missingType: captureErrorMessage(() =>
        inspectTrpcRouter({ _def: { procedures: { missingType: { _def: {} } } } }),
      ),
      invalidActionPrefixHyphen: captureErrorMessage(() =>
        inspectTrpcRouter(realHealthRouter, { actionPrefix: "Bad-Prefix" }),
      ),
      invalidActionPrefixTrailingUnderscore: captureErrorMessage(() =>
        inspectTrpcRouter(realHealthRouter, { actionPrefix: "identity_" }),
      ),
      invalidActionPrefixLeadingUnderscore: captureErrorMessage(() =>
        inspectTrpcRouter(realHealthRouter, { actionPrefix: "_identity" }),
      ),
      invalidActionPrefixDoubleUnderscore: captureErrorMessage(() =>
        inspectTrpcRouter(realHealthRouter, { actionPrefix: "a__b" }),
      ),
      emptyRouter: captureErrorMessage(() => inspectTrpcRouter(emptyRouter)),
      subscriptionOnlyRouter: captureErrorMessage(() => inspectTrpcRouter(subscriptionOnlyRouter)),
    };

    expect(observed).toEqual({
      nullRouter: "Expected a tRPC v11 router with _def.procedures",
      emptyObjectRouter: "Expected a tRPC v11 router with _def.procedures",
      missingProcedures: "Expected a tRPC v11 router with _def.procedures",
      nullProcedures: "Expected a tRPC v11 router with _def.procedures",
      nullProcedureEntry: "tRPC procedure broken is not a procedure object",
      primitiveProcedureEntry: "tRPC procedure broken is not a procedure object",
      objectWithoutDef: "tRPC procedure broken is not a procedure object",
      undefinedDef: "tRPC procedure emptyDef has no _def",
      unsupportedType: "tRPC procedure weird has unsupported type stream",
      missingType: "tRPC procedure missingType has unsupported type undefined",
      invalidActionPrefixHyphen: "Invalid Rex action name generated for tRPC procedure health",
      invalidActionPrefixTrailingUnderscore:
        "Invalid Rex action name generated for tRPC procedure health",
      invalidActionPrefixLeadingUnderscore:
        "Invalid Rex action name generated for tRPC procedure health",
      invalidActionPrefixDoubleUnderscore:
        "Invalid Rex action name generated for tRPC procedure health",
      emptyRouter: "tRPC router declares no query or mutation procedures",
      subscriptionOnlyRouter: "tRPC router declares no query or mutation procedures",
    });
  });
});

describe("rex-action-name module", () => {
  test("exports MAX_ACTION_SEGMENT_LENGTH as 64 and shares the same actionNameSegment identity with trpc.ts and index.ts", () => {
    expect(MAX_ACTION_SEGMENT_LENGTH).toBe(64);
    expect(actionNameSegmentFromHome).toBe(actionNameSegment);
    expect(actionNameSegmentFromIndex).toBe(actionNameSegmentFromHome);
  });

  test("isRexActionName accepts valid lowercase alphanumeric underscore-separated names and refuses malformed names", () => {
    const validNames: readonly string[] = [
      "a",
      "0",
      "health",
      "alpha_svc_list_items",
      "v2_api_01",
      `${"a".repeat(64)}_${"b".repeat(64)}`,
    ];
    const invalidNames: readonly string[] = [
      "",
      "_",
      "_health",
      "health_",
      "alpha__svc",
      "BadName",
      "bad-name",
      "bad.name",
      "bad name",
      "café",
      "health\n",
    ];

    for (const name of validNames) {
      expect(isRexActionName(name)).toBe(true);
    }
    for (const name of invalidNames) {
      expect(isRexActionName(name)).toBe(false);
    }
  });

  test("every normalized actionNameSegment output satisfies isRexActionName", () => {
    const samples: readonly string[] = [
      "",
      "__",
      "---",
      "café",
      "listItems",
      "items.byId",
      `${"a".repeat(63)}_bcdefg`,
      `alphaBeta.gammaDelta__${"x".repeat(40)}ZetaOmega`,
    ];
    for (const sample of samples) {
      expect(isRexActionName(actionNameSegmentFromHome(sample))).toBe(true);
    }
  });
});
