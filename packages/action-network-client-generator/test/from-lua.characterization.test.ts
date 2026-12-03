import { describe, expect, test } from "bun:test";
import { fromLua, type JsonSchemaLike } from "../src/from-lua.ts";

type FromLuaCase = {
  readonly name: string;
  readonly schema: JsonSchemaLike;
  readonly input: unknown;
  readonly expected: unknown;
};

const FROM_LUA_CASES: readonly FromLuaCase[] = [
  // Direct array vs object empty-table decisions
  {
    name: "repairs top-level empty object to empty array when schema type is array",
    schema: { type: "array", items: { type: "string" } },
    input: {},
    expected: [],
  },
  {
    name: "repairs empty object to empty array when schema declares items without type",
    schema: { items: { type: "number" } },
    input: {},
    expected: [],
  },
  {
    name: "repairs empty object to empty array when schema type list has array and null",
    schema: { type: ["array", "null"], items: { type: "string" } },
    input: {},
    expected: [],
  },
  {
    name: "keeps empty object when schema type list includes both array and object",
    schema: { type: ["array", "object"], items: { type: "string" } },
    input: {},
    expected: {},
  },
  {
    name: "keeps empty object when schema has type object",
    schema: { type: "object", properties: { tags: { type: "array" } } },
    input: {},
    expected: {},
  },
  {
    name: "keeps empty object when schema has no array or object hints",
    schema: {},
    input: {},
    expected: {},
  },
  {
    name: "keeps empty object when tuple schema declares only prefixItems without type array or items",
    schema: { prefixItems: [{ type: "string" }, { type: "array" }] },
    input: {},
    expected: {},
  },
  {
    name: "returns primitives and null unchanged",
    schema: {
      type: "object",
      properties: {
        s: { type: "string" },
        n: { type: "number" },
        b: { type: "boolean" },
        nil: { type: "null" },
      },
    },
    input: { s: "hi", n: 42, b: false, nil: null },
    expected: { s: "hi", n: 42, b: false, nil: null },
  },

  // Refs ($defs and definitions)
  {
    name: "resolves #/$defs ref for top-level and nested properties",
    schema: {
      $defs: {
        TagList: { type: "array", items: { type: "string" } },
        Entry: {
          type: "object",
          properties: {
            tags: { $ref: "#/$defs/TagList" },
            meta: { type: "object" },
          },
        },
      },
      $ref: "#/$defs/Entry",
    },
    input: { tags: {}, meta: {} },
    expected: { tags: [], meta: {} },
  },
  {
    name: "resolves #/definitions ref inside nested arrays and objects",
    schema: {
      definitions: {
        Bucket: {
          type: "object",
          properties: {
            scores: { type: "array", items: { type: "number" } },
          },
        },
      },
      type: "object",
      properties: {
        buckets: {
          type: "array",
          items: { $ref: "#/definitions/Bucket" },
        },
      },
    },
    input: { buckets: [{ scores: {} }, { scores: [1, 2] }] },
    expected: { buckets: [{ scores: [] }, { scores: [1, 2] }] },
  },
  {
    name: "prefers $defs over definitions when both declare the same name",
    schema: {
      definitions: {
        Slot: { type: "object" },
      },
      $defs: {
        Slot: { type: "array", items: { type: "string" } },
      },
      $ref: "#/$defs/Slot",
    },
    input: {},
    expected: [],
  },
  {
    name: "leaves unresolved #/$defs and external refs untouched",
    schema: {
      type: "object",
      properties: {
        missing: { $ref: "#/$defs/DoesNotExist" },
        external: { $ref: "#/components/schemas/TagList" },
      },
    },
    input: { missing: {}, external: {} },
    expected: { missing: {}, external: {} },
  },
  {
    name: "resolves two $ref hops for an empty-table array check (fromLuaWithDefs + isArraySchema)",
    schema: {
      $defs: {
        LeafArray: { type: "array", items: { type: "string" } },
        Alias: { $ref: "#/$defs/LeafArray" },
      },
      $ref: "#/$defs/Alias",
    },
    input: {},
    expected: [],
  },
  {
    name: "stops resolving chained $refs after two hops on an empty table and after one hop on an object",
    schema: {
      $defs: {
        LeafArray: { type: "array", items: { type: "string" } },
        Hop2: { $ref: "#/$defs/LeafArray" },
        Hop1: { $ref: "#/$defs/Hop2" },
        RealObj: {
          type: "object",
          properties: { tags: { type: "array", items: { type: "string" } } },
        },
        ObjAlias: { $ref: "#/$defs/RealObj" },
      },
      type: "object",
      properties: {
        threeHopArray: { $ref: "#/$defs/Hop1" },
        twoHopObj: { $ref: "#/$defs/ObjAlias" },
      },
    },
    input: { threeHopArray: {}, twoHopObj: { tags: {} } },
    expected: { threeHopArray: {}, twoHopObj: { tags: {} } },
  },

  // Union choice (anyOf and oneOf)
  {
    name: "repairs empty object to array when anyOf has array and null branches",
    schema: {
      anyOf: [{ type: "null" }, { type: "array", items: { type: "string" } }],
    },
    input: {},
    expected: [],
  },
  {
    name: "repairs empty object to array when oneOf mixes a $ref array branch and a primitive branch",
    schema: {
      $defs: {
        Ids: { type: "array", items: { type: "number" } },
      },
      oneOf: [{ type: "string" }, { $ref: "#/$defs/Ids" }],
    },
    input: {},
    expected: [],
  },
  {
    name: "keeps empty object when anyOf contains both an array branch and an object branch",
    schema: {
      anyOf: [
        { type: "array", items: { type: "string" } },
        { type: "object", properties: { name: { type: "string" } } },
      ],
    },
    input: {},
    expected: {},
  },
  {
    name: "repairs elements of a non-empty array matched through an anyOf branch",
    schema: {
      $defs: {
        Row: { type: "array", items: { type: "string" } },
      },
      anyOf: [{ type: "string" }, { type: "array", items: { $ref: "#/$defs/Row" } }],
    },
    input: [{}, ["a"]],
    expected: [[], ["a"]],
  },
  {
    name: "picks the matching const-discriminated branch even when branches share identical keys (branch 2)",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            kind: { const: "map" },
            payload: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            kind: { const: "list" },
            payload: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    input: { kind: "list", payload: {} },
    expected: { kind: "list", payload: [] },
  },
  {
    name: "picks the matching const-discriminated branch even when branches share identical keys (branch 1)",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            kind: { const: "map" },
            payload: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            kind: { const: "list" },
            payload: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    input: { kind: "map", payload: {} },
    expected: { kind: "map", payload: {} },
  },
  {
    name: "picks the matching enum-discriminated branch when branches share identical keys",
    schema: {
      oneOf: [
        {
          type: "object",
          properties: {
            mode: { enum: ["single", "solo"] },
            values: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            mode: { enum: ["batch", "bulk"] },
            values: { type: "array", items: { type: "number" } },
          },
        },
      ],
    },
    input: { mode: "bulk", values: {} },
    expected: { mode: "bulk", values: [] },
  },
  {
    name: "resolves a $ref on a discriminator property inside a union branch",
    schema: {
      $defs: {
        ListKind: { const: "list" },
        MapKind: { const: "map" },
      },
      anyOf: [
        {
          type: "object",
          properties: {
            kind: { $ref: "#/$defs/MapKind" },
            items: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            kind: { $ref: "#/$defs/ListKind" },
            items: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    input: { kind: "list", items: {} },
    expected: { kind: "list", items: [] },
  },
  {
    name: "rejects a branch when one of its present const/enum properties mismatches",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            kind: { const: "event" },
            version: { enum: [1] },
            entries: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            kind: { const: "event" },
            version: { enum: [2] },
            entries: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    input: { kind: "event", version: 2, entries: {} },
    expected: { kind: "event", version: 2, entries: [] },
  },
  {
    name: "falls back to matching-key count when no discriminator matches",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            shared: { type: "object" },
            onlyA: { type: "string" },
          },
        },
        {
          type: "object",
          properties: {
            shared: { type: "array", items: { type: "string" } },
            onlyB1: { type: "string" },
            onlyB2: { type: "number" },
          },
        },
      ],
    },
    input: { shared: {}, onlyB1: "x", onlyB2: 1 },
    expected: { shared: [], onlyB1: "x", onlyB2: 1 },
  },
  {
    name: "breaks matching-key count ties in favor of the earlier union branch",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            a: { type: "string" },
            data: { type: "array", items: { type: "string" } },
          },
        },
        {
          type: "object",
          properties: {
            a: { type: "string" },
            data: { type: "object" },
          },
        },
      ],
    },
    input: { a: "same", data: {} },
    expected: { a: "same", data: [] },
  },
  {
    name: "prefers anyOf over oneOf when both are non-empty on the same schema",
    schema: {
      anyOf: [
        {
          type: "object",
          properties: {
            tags: { type: "array", items: { type: "string" } },
          },
        },
      ],
      oneOf: [
        {
          type: "object",
          properties: {
            tags: { type: "object" },
          },
        },
      ],
    },
    input: { tags: {} },
    expected: { tags: [] },
  },
  {
    name: "selects the sole object branch inside a nullable object union",
    schema: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          properties: {
            labels: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    input: { labels: {} },
    expected: { labels: [] },
  },

  // Tuples (prefixItems and items)
  {
    name: "repairs tuple slots by prefixItems position while keeping object slots as objects",
    schema: {
      $defs: {
        Nums: { type: "array", items: { type: "number" } },
      },
      type: "array",
      prefixItems: [
        { type: "string" },
        { type: "array", items: { type: "string" } },
        { type: "object" },
        { $ref: "#/$defs/Nums" },
      ],
    },
    input: ["head", {}, {}, {}],
    expected: ["head", [], {}, []],
  },
  {
    name: "uses rest items schema for tuple elements past prefixItems",
    schema: {
      type: "array",
      prefixItems: [{ type: "object" }, { type: "array", items: { type: "string" } }],
      items: { type: "array", items: { type: "number" } },
    },
    input: [{}, {}, {}, [1, 2]],
    expected: [{}, [], [], [1, 2]],
  },
  {
    name: "keeps extra tuple elements untouched when no rest items schema is declared",
    schema: {
      type: "array",
      prefixItems: [{ type: "array", items: { type: "string" } }],
    },
    input: [{}, {}, { extra: true }],
    expected: [[], {}, { extra: true }],
  },
  {
    name: "ignores legacy draft-07 array-form items and leaves tuple elements untouched",
    schema: {
      type: "array",
      items: [{ type: "array", items: { type: "string" } }, { type: "object" }],
    },
    input: [{}, {}],
    expected: [{}, {}],
  },

  // additionalProperties
  {
    name: "repairs unknown keys with additionalProperties schema while preserving declared properties",
    schema: {
      type: "object",
      properties: {
        fixedMap: { type: "object" },
        fixedList: { type: "array", items: { type: "string" } },
      },
      additionalProperties: { type: "array", items: { type: "number" } },
    },
    input: { fixedMap: {}, fixedList: {}, extraA: {}, extraB: [3] },
    expected: { fixedMap: {}, fixedList: [], extraA: [], extraB: [3] },
  },
  {
    name: "resolves $ref inside additionalProperties schema",
    schema: {
      $defs: {
        Group: {
          type: "object",
          properties: {
            members: { type: "array", items: { type: "string" } },
          },
        },
      },
      type: "object",
      additionalProperties: { $ref: "#/$defs/Group" },
    },
    input: { alpha: { members: {} }, beta: { members: ["u1"] } },
    expected: { alpha: { members: [] }, beta: { members: ["u1"] } },
  },
  {
    name: "keeps unknown keys untouched without dropping them when additionalProperties is false or true",
    schema: {
      type: "object",
      properties: {
        known: { type: "array", items: { type: "string" } },
        nested: {
          type: "object",
          properties: {
            tags: { type: "array", items: { type: "string" } },
          },
          additionalProperties: true,
        },
      },
      additionalProperties: false,
    },
    input: {
      known: {},
      unexpected: {},
      nested: { tags: {}, stray: {} },
    },
    expected: {
      known: [],
      unexpected: {},
      nested: { tags: [], stray: {} },
    },
  },

  // Rules in combination
  {
    name: "combines $defs refs, discriminated union, nested tuple with rest items, and additionalProperties without dropping bad fields",
    schema: {
      $defs: {
        MatrixRow: { type: "array", items: { type: "number" } },
        PairTuple: {
          type: "array",
          prefixItems: [{ type: "object" }, { $ref: "#/$defs/MatrixRow" }],
          items: { type: "array", items: { type: "string" } },
        },
        TableMap: {
          type: "object",
          properties: {
            header: { type: "object" },
          },
          additionalProperties: { $ref: "#/$defs/PairTuple" },
        },
      },
      anyOf: [
        {
          type: "object",
          properties: {
            kind: { const: "raw" },
            tables: { type: "object" },
          },
        },
        {
          type: "object",
          properties: {
            kind: { const: "grid" },
            tables: { $ref: "#/$defs/TableMap" },
          },
        },
      ],
    },
    input: {
      kind: "grid",
      badField: 123,
      tables: {
        header: {},
        first: [{}, {}, {}],
        second: {},
      },
    },
    expected: {
      kind: "grid",
      badField: 123,
      tables: {
        header: {},
        first: [{}, [], []],
        second: [],
      },
    },
  },
];

describe("fromLua characterization", () => {
  for (const row of FROM_LUA_CASES) {
    test(row.name, () => {
      const before = structuredClone(row.input);
      const actual = fromLua(row.input, row.schema);
      expect(actual).toEqual(row.expected);
      expect(row.input).toEqual(before);
    });
  }

  test("returns undefined unchanged without mutating or throwing", () => {
    const schema: JsonSchemaLike = { type: "array", items: { type: "string" } };
    expect(fromLua(undefined, schema)).toBeUndefined();
  });
});
