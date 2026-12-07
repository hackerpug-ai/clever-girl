import { afterEach, test as bunTest, describe, expect } from "bun:test";
import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type CliModel,
  type CommandStrategy,
  combinePluginOutputs,
  createDefaultRegistry,
  generateRexLua,
  luaString,
  openRpcToCliModel,
  parseOpenRpcDocument,
  RexLuaGenerationError,
  type RexLuaPluginOptions,
} from "../src/index.ts";
import {
  cleanupTempDir,
  FIXTURE_CLI_PATH,
  type IsolatedRexServer,
  luaToolSkip,
  makeShortTempDir,
  parseLuaActionError,
  REX_BIN,
  readCallCount,
  runCmd,
  runRexConfigCheck,
  startIsolatedRex,
  unwrapRexStringStdout,
} from "./helpers.ts";

const tempDirs: string[] = [];
const activeRexServers: IsolatedRexServer[] = [];

afterEach(async () => {
  while (activeRexServers.length > 0) {
    const server = activeRexServers.pop();
    if (server) await server.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await cleanupTempDir(dir);
  }
});

async function createTempDir(prefix: string): Promise<string> {
  const dir = await makeShortTempDir(prefix);
  tempDirs.push(dir);
  return dir;
}

function buildRichFixtureOpenRpcDoc(): Record<string, unknown> {
  return {
    openrpc: "1.4.1",
    info: {
      title: "Fixture Service",
      description: "Comprehensive fixture OpenRPC document for rex-lua E2E verification.",
      version: "1.0.0",
    },
    "x-rex-category": "RootCat",
    "x-rex-timeout-ms": 5000,
    methods: [
      {
        name: "verbatim.null",
        summary: "Return literal null",
        description: "Returns JSON null verbatim.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        "x-rex-keywords": ["verbatim", "null", "literal"],
        "x-rex-category": "VerbatimCat",
        params: [],
        result: {
          name: "result",
          description: "Literal null.",
          schema: { type: "null" },
        },
      },
      {
        name: "verbatim.emptyArray",
        summary: "Return empty array",
        description: "Returns JSON [] verbatim.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: [],
        result: {
          name: "result",
          description: "Empty array.",
          schema: { type: "array" },
        },
      },
      {
        name: "verbatim.emptyObject",
        summary: "Return empty object",
        description: "Returns JSON {} verbatim.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        "x-rex-keywords": [" a ", "b"],
        params: [],
        result: {
          name: "result",
          description: "Empty object.",
          schema: { type: "object" },
        },
      },
      {
        name: "verbatim.keyOrder",
        summary: "Return non-sorted keys",
        description: "Returns JSON object with z before a verbatim.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: [],
        result: {
          name: "result",
          description: "Object with preserved key order.",
          schema: { type: "object" },
        },
      },
      {
        name: "verbatim.noContent204",
        summary: "Delete returning 204 null",
        description: "State-changing method returning null for a 204-style response.",
        paramStructure: "by-name",
        "x-rex-mutating": true,
        params: [],
        result: {
          name: "result",
          description: "204 no content represented as null.",
          schema: { type: "null" },
        },
      },
      {
        name: "echo.request",
        summary: "Echo request stdin and argv",
        description: "Returns raw stdin bytes and argv array received by fixture-cli.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        "x-rex-timeout-ms": 5000,
        params: [
          {
            name: "optStr",
            description: "Optional string param.",
            required: false,
            schema: { type: "string" },
          },
          {
            name: "optNullable",
            description: "Optional nullable string param.",
            required: false,
            schema: { type: ["string", "null"] },
          },
          {
            name: "tags",
            description: "Optional array param.",
            required: false,
            schema: { type: "array", items: { type: "string" } },
          },
          {
            name: "meta",
            description: "Optional object param.",
            required: false,
            schema: { type: "object" },
          },
          {
            name: "count",
            description: "Optional safe integer param.",
            required: false,
            schema: { type: "integer" },
          },
          {
            name: "nested",
            description: "Nested object containing empty array and empty object fields.",
            required: false,
            schema: {
              type: "object",
              properties: {
                items: { type: "array", items: { type: "string" } },
                dict: { type: "object" },
              },
            },
          },
          {
            name: "choice",
            description: "Discriminated object with branch-specific empty values.",
            required: false,
            schema: {
              oneOf: [
                {
                  type: "object",
                  properties: { kind: { const: "object" }, items: { type: "object" } },
                  required: ["kind", "items"],
                },
                {
                  type: "object",
                  properties: { kind: { const: "array" }, items: { type: "array" } },
                  required: ["kind", "items"],
                },
              ],
            },
          },
          {
            name: "tuple",
            description: "Discriminated tuple with branch-specific empty values.",
            required: false,
            schema: {
              anyOf: [
                { type: "array", items: [{ const: "object" }, { type: "object" }] },
                { type: "array", items: [{ const: "array" }, { type: "array" }] },
              ],
            },
          },
        ],
        result: {
          name: "result",
          description: "Captured stdin and argv.",
          schema: { type: "object" },
        },
      },
      {
        name: "echo.zeroParams",
        summary: "Zero-param request echo",
        description: "Echoes stdin and argv for a zero-parameter method.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: [],
        result: {
          name: "result",
          description: "Captured stdin and argv.",
          schema: { type: "object" },
        },
      },
      {
        name: "drive.readonly",
        summary: "Drive read-only response modes",
        description: "Triggers response framing, error codes, and failure modes (read-only).",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        "x-rex-timeout-ms": 300,
        params: [
          {
            name: "mode",
            description: "Response mode to trigger.",
            required: true,
            schema: { type: "string", minLength: 1 },
          },
          {
            name: "canary",
            description: "Optional canary string.",
            required: false,
            schema: { type: "string" },
          },
        ],
        result: {
          name: "result",
          description: "Driven reply.",
          schema: { type: "object" },
        },
      },
      {
        name: "drive.mutating",
        summary: "Drive mutating response modes",
        description: "Triggers response framing, error codes, and failure modes (mutating).",
        paramStructure: "by-name",
        "x-rex-mutating": true,
        "x-rex-timeout-ms": 300,
        params: [
          {
            name: "mode",
            description: "Response mode to trigger.",
            required: true,
            schema: { type: "string", minLength: 1 },
          },
          {
            name: "canary",
            description: "Optional canary string.",
            required: false,
            schema: { type: "string" },
          },
          {
            name: "nested",
            description: "Optional nested object for schema-validated issue path checks.",
            required: false,
            schema: {
              type: "object",
              properties: {
                known: { type: "string" },
              },
              additionalProperties: false,
            },
          },
        ],
        result: {
          name: "result",
          description: "Driven reply.",
          schema: { type: "object" },
        },
      },
      {
        name: "preflight.check",
        summary: "Preflight schema validation target",
        description: "Exercises Lua 5.1 preflight and CLI-side pattern + recursive ref checks.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: [
          {
            name: "reqStr",
            description: "Required string with bounds.",
            required: true,
            schema: { type: "string", minLength: 2, maxLength: 10 },
          },
          {
            name: "enumVal",
            description: "String enum.",
            required: false,
            schema: { type: "string", enum: ["alpha", "beta"] },
          },
          {
            name: "constVal",
            description: "Constant string.",
            required: false,
            schema: { const: "fixed" },
          },
          {
            name: "intVal",
            description: "Bounded integer.",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100 },
          },
          {
            name: "numVal",
            description: "Exclusively bounded number.",
            required: false,
            schema: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 10 },
          },
          {
            name: "strictObj",
            description: "Nested object with additionalProperties false.",
            required: false,
            schema: {
              type: "object",
              required: ["a"],
              additionalProperties: false,
              properties: {
                a: { type: "string", minLength: 1 },
                b: { type: "integer" },
              },
            },
          },
          {
            name: "items",
            description: "Bounded array of strings.",
            required: false,
            schema: {
              type: "array",
              minItems: 1,
              maxItems: 3,
              items: { type: "string" },
            },
          },
          {
            name: "anyVal",
            description: "anyOf string or integer.",
            required: false,
            schema: {
              anyOf: [{ type: "string" }, { type: "integer" }],
            },
          },
          {
            name: "oneVal",
            description: "oneOf multipleOf 3 or multipleOf 5.",
            required: false,
            schema: {
              oneOf: [
                { type: "number", multipleOf: 3 },
                { type: "number", multipleOf: 5 },
              ],
            },
          },
          {
            name: "patVal",
            description: "ECMA-262 pattern validated by CLI.",
            required: false,
            schema: { type: "string", pattern: "^[a-z]{3}-[0-9]{2}$" },
          },
          {
            name: "tree",
            description: "Recursive TreeNode schema.",
            required: false,
            schema: { $ref: "#/components/schemas/TreeNode" },
          },
          {
            name: "emptyOneOf",
            description: "oneOf array or object accepting empty Lua tables.",
            required: false,
            schema: {
              oneOf: [{ type: "array" }, { type: "object" }],
            },
          },
          {
            name: "emptyArrOrReqObj",
            description: "oneOf array or object requiring id; empty table must choose array [].",
            required: false,
            schema: {
              oneOf: [{ type: "array" }, { type: "object", required: ["id"] }],
            },
          },
          {
            name: "emptyAmbigArrOneOf",
            description: "oneOf two overlapping array schemas; empty table must fail oneOf.",
            required: false,
            schema: {
              oneOf: [{ type: "array" }, { type: "array", maxItems: 5 }],
            },
          },
          {
            name: "patOneOf",
            description: "oneOf two string pattern branches delegated to CLI.",
            required: false,
            schema: {
              oneOf: [
                { type: "string", pattern: "^a$" },
                { type: "string", pattern: "^b$" },
              ],
            },
          },
          {
            name: "mixedPatOneOf",
            description: "oneOf plain string and pattern string branch delegated to CLI.",
            required: false,
            schema: {
              oneOf: [{ type: "string" }, { type: "string", pattern: "^b$" }],
            },
          },
          {
            name: "notPat",
            description: "String with negated pattern delegated to CLI.",
            required: false,
            schema: {
              type: "string",
              not: { type: "string", pattern: "^forbidden$" },
            },
          },
          {
            name: "propNamesObj",
            description: "Object with propertyNames bounds enforced by Lua preflight.",
            required: false,
            schema: {
              type: "object",
              propertyNames: { type: "string", minLength: 2, maxLength: 8, pattern: "^[a-z]+$" },
            },
          },
        ],
        result: {
          name: "result",
          description: "Validated params echo.",
          schema: { type: "object" },
        },
      },
    ],
    components: {
      schemas: {
        TreeNode: {
          type: "object",
          required: ["label"],
          additionalProperties: false,
          properties: {
            label: { type: "string", minLength: 1 },
            next: { $ref: "#/components/schemas/TreeNode" },
          },
        },
      },
    },
  };
}

async function discoverFixtureDoc(docPath: string): Promise<unknown> {
  const res = await runCmd([FIXTURE_CLI_PATH], {
    env: { ...process.env, FIXTURE_DOC: docPath },
    stdinText: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
  });
  expect(res.exitCode).toBe(0);
  const parsed = JSON.parse(res.stdout) as { jsonrpc: string; id: number; result: unknown };
  expect(parsed.jsonrpc).toBe("2.0");
  expect(parsed.id).toBe(1);
  return parsed.result;
}

const test = bunTest.skipIf(luaToolSkip(REX_BIN));

describe("AC-1: OpenRPC-to-action mapping, metadata, rex config check, verbatim results, determinism", () => {
  test("maps rpc.discover document, enforces action naming/metadata/categories, passes rex config check, returns verbatim results, and is byte-identical", async () => {
    const tmp = await createTempDir("rcg-ac1-");
    const docPath = path.join(tmp, "rich.openrpc.json");
    const countFile = path.join(tmp, "count.txt");
    await writeFile(docPath, `${JSON.stringify(buildRichFixtureOpenRpcDoc(), null, 2)}\n`, "utf8");

    // 1. Read fixture-cli's rpc.discover output through T1's strict reader.
    const discovered = await discoverFixtureDoc(docPath);
    const resolved = parseOpenRpcDocument(discovered);

    // 2. Also include a second model with no root x-rex-category to test inputId category fallback.
    const fallbackDoc = parseOpenRpcDocument({
      openrpc: "1.4.1",
      info: { title: "Fallback Cat", description: "Category fallback test.", version: "1.0.0" },
      methods: [
        {
          name: "pingCheck",
          summary: "Ping check",
          description: "Verify inputId category fallback and method-word keywords.",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", description: "Pong.", schema: { type: "object" } },
        },
      ],
    });

    const mainModel = openRpcToCliModel(resolved, {
      inputId: "fixture",
      sourceKind: "openrpc-discover",
      command: FIXTURE_CLI_PATH,
    });
    const fallbackModel = openRpcToCliModel(fallbackDoc, {
      inputId: "fallback_svc",
      sourceKind: "openrpc",
      command: FIXTURE_CLI_PATH,
    });

    const registry = createDefaultRegistry();
    const plugin = registry.getPlugin("rex-lua");
    expect(plugin).toBeDefined();

    const opts: RexLuaPluginOptions = {
      prefixes: { fixture: "fx", fallback_svc: "fb" },
    };
    const lua1 = generateRexLua([mainModel, fallbackModel], opts);
    const lua2 = generateRexLua([mainModel, fallbackModel], opts);
    expect(lua1).toBe(lua2);
    if (plugin !== undefined) {
      const pluginOut = await plugin.generate(
        { models: [mainModel, fallbackModel] },
        opts as unknown as Readonly<Record<string, unknown>>,
      );
      expect(combinePluginOutputs([pluginOut])).toBe(lua1);
    }

    // 3. Duplicate action name detection names BOTH conflicting methods.
    const dupDoc = parseOpenRpcDocument({
      openrpc: "1.4.1",
      info: { title: "Dup", description: "Duplicate normalized action names.", version: "1.0.0" },
      methods: [
        {
          name: "foo.bar",
          summary: "First",
          description: "First method.",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", description: "Ok.", schema: { type: "object" } },
        },
        {
          name: "foo_bar",
          summary: "Second",
          description: "Second method colliding with foo.bar.",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", description: "Ok.", schema: { type: "object" } },
        },
      ],
    });
    const dupModel = openRpcToCliModel(dupDoc, { inputId: "dup", command: FIXTURE_CLI_PATH });
    expect(() => generateRexLua([dupModel], { prefix: "dup" })).toThrow(RexLuaGenerationError);
    try {
      generateRexLua([dupModel], { prefix: "dup" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain("foo.bar");
      expect(msg).toContain("foo_bar");
    }

    const luaPath = path.join(tmp, "actions.lua");
    await writeFile(luaPath, lua1, "utf8");

    // 4. `rex config check --json` passes with 0 errors and 0 warnings.
    const check = await runRexConfigCheck(luaPath, path.join(tmp, "home-chk"));
    expect(check.exitCode).toBe(0);
    expect(check.parsed.diagnostics ?? []).toEqual([]);

    const actionsByName = new Map((check.parsed.actions ?? []).map((a) => [a.name, a]));
    const nullAction = actionsByName.get("fx_verbatim_null");
    expect(nullAction).toBeDefined();
    expect(nullAction?.title).toBe("Return literal null");
    expect(nullAction?.description).toBe("Returns JSON null verbatim.");
    expect(nullAction?.keywords).toBe("verbatim null literal");
    expect(nullAction?.category).toBe("VerbatimCat");

    const emptyArrAction = actionsByName.get("fx_verbatim_emptyarray");
    expect(emptyArrAction).toBeDefined();
    expect(emptyArrAction?.keywords).toBe("verbatim empty array");
    expect(emptyArrAction?.category).toBe("RootCat");

    // F-TASK-02-2: explicit x-rex-keywords entries are joined verbatim with single spaces (no trimming).
    const emptyObjAction = actionsByName.get("fx_verbatim_emptyobject");
    expect(emptyObjAction).toBeDefined();
    expect(emptyObjAction?.keywords).toBe(" a  b");

    const fallbackAction = actionsByName.get("fb_pingcheck");
    expect(fallbackAction).toBeDefined();
    expect(fallbackAction?.keywords).toBe("ping check");
    expect(fallbackAction?.category).toBe("fallback_svc");

    // 5. Run verbatim result calls through an isolated Rex server.
    const rex = await startIsolatedRex({
      configPath: luaPath,
      tempDir: tmp,
      env: {
        FIXTURE_DOC: docPath,
        FIXTURE_CALL_COUNT_FILE: countFile,
      },
    });
    activeRexServers.push(rex);

    const nullRes = await rex.doAction("fx_verbatim_null");
    expect(nullRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(nullRes.stdout)).toBe("null");

    const arrRes = await rex.doAction("fx_verbatim_emptyarray");
    expect(arrRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(arrRes.stdout)).toBe("[]");

    const objRes = await rex.doAction("fx_verbatim_emptyobject");
    expect(objRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(objRes.stdout)).toBe("{}");

    const orderRes = await rex.doAction("fx_verbatim_keyorder");
    expect(orderRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(orderRes.stdout)).toBe('{"z":1,"a":2,"m":[null,{},[]]}');

    const noContentRes = await rex.doAction("fx_verbatim_nocontent204");
    expect(noContentRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(noContentRes.stdout)).toBe("null");

    const count = await readCallCount(countFile);
    expect(count).toBe(5);

    console.log(
      `AC-1 observation: rex config check --json diagnostics=0 actions=${actionsByName.size} isolated-rex socket=${rex.socketPath} verbatim=[null,[],{},keyOrder,204=null] fixture-cli-calls=${count} deterministic=true`,
    );
  }, 60_000);
});

describe("AC-2: Request encoding, null refusal, empty table schema disambiguation, safe integers, argv, timeout", () => {
  test("encodes single-line JSON-RPC requests, omits nulls, disambiguates [] vs {}, refuses unsafe ints & nullable required params, pins argv and timeout", async () => {
    const tmp = await createTempDir("rcg-ac2-");
    const docPath = path.join(tmp, "rich.openrpc.json");
    const countFile = path.join(tmp, "count.txt");
    await writeFile(docPath, `${JSON.stringify(buildRichFixtureOpenRpcDoc(), null, 2)}\n`, "utf8");

    const discovered = await discoverFixtureDoc(docPath);
    const resolved = parseOpenRpcDocument(discovered);

    // Generation MUST refuse a REQUIRED param whose schema admits null, naming method and param.
    for (const nullableSchema of [
      { type: ["string", "null"] },
      { anyOf: [{ type: "string" }, { type: "null" }] },
      { type: "null" },
      {},
    ]) {
      const badDoc = parseOpenRpcDocument({
        openrpc: "1.4.1",
        info: { title: "BadReqNull", description: "Required nullable param.", version: "1.0.0" },
        methods: [
          {
            name: "widget.set",
            summary: "Set widget",
            description: "Has a required param admitting null.",
            paramStructure: "by-name",
            "x-rex-mutating": true,
            params: [
              {
                name: "nullableField",
                description: "Admits null.",
                required: true,
                schema: nullableSchema,
              },
            ],
            result: { name: "result", description: "Ok.", schema: { type: "object" } },
          },
        ],
      });
      const badModel = openRpcToCliModel(badDoc, { inputId: "bad", command: FIXTURE_CLI_PATH });
      expect(() => generateRexLua([badModel])).toThrow(RexLuaGenerationError);
      try {
        generateRexLua([badModel]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        expect(msg).toContain("widget.set");
        expect(msg).toContain("nullableField");
      }
    }

    // Generate unbundled ([cli]) and bundled ([cli, service_id]) models.
    const unbundledModel = openRpcToCliModel(resolved, {
      inputId: "unb",
      command: FIXTURE_CLI_PATH,
      argvPrefix: [],
    });
    const bundledModel = openRpcToCliModel(resolved, {
      inputId: "bnd",
      command: FIXTURE_CLI_PATH,
      argvPrefix: ["svc-beta"],
    });

    const unbLua = generateRexLua([unbundledModel]);
    const bndLua = generateRexLua([bundledModel]);

    // Check timeout expression reflects x-rex-timeout-ms + 2000 (5000 + 2000 = 7s; 300 + 2000 = 2.3s).
    expect(unbLua).toContain("7");
    expect(unbLua).toContain("2.3");
    // No HTTP verbs/paths in emitted Lua argv.
    expect(unbLua).not.toContain('"/bind"');
    expect(unbLua).not.toContain('"POST"');

    const unbPath = path.join(tmp, "unb.lua");
    const bndPath = path.join(tmp, "bnd.lua");
    await writeFile(unbPath, unbLua, "utf8");
    await writeFile(bndPath, bndLua, "utf8");

    expect((await runRexConfigCheck(unbPath, path.join(tmp, "hc1"))).exitCode).toBe(0);
    expect((await runRexConfigCheck(bndPath, path.join(tmp, "hc2"))).exitCode).toBe(0);

    const rexUnb = await startIsolatedRex({
      configPath: unbPath,
      tempDir: path.join(tmp, "u"),
      env: { FIXTURE_DOC: docPath, FIXTURE_CALL_COUNT_FILE: countFile },
    });
    activeRexServers.push(rexUnb);

    // 1. Zero-param method sends exact single-line JSON-RPC with params:{} and argv=[].
    const zeroRes = await rexUnb.doAction("unb_echo_zeroparams");
    expect(zeroRes.exitCode).toBe(0);
    const zeroEcho = JSON.parse(unwrapRexStringStdout(zeroRes.stdout)) as {
      rawStdin: string;
      argv: string[];
    };
    expect(zeroEcho.rawStdin).toBe(
      '{"jsonrpc":"2.0","id":1,"method":"echo.zeroParams","params":{}}\n',
    );
    expect(zeroEcho.argv).toEqual([]);

    // 2. Null arg dropped, empty array -> [], empty object -> {}, nested empty array/object preserved.
    const encRes = await rexUnb.doAction("unb_echo_request", {
      optNullable: null,
      tags: [],
      meta: {},
      count: 9007199254740991,
      nested: { items: [], dict: {} },
    });
    expect(encRes.exitCode).toBe(0);
    const encEcho = JSON.parse(unwrapRexStringStdout(encRes.stdout)) as {
      rawStdin: string;
      argv: string[];
    };
    expect(encEcho.rawStdin.endsWith("\n")).toBe(true);
    expect(encEcho.rawStdin.slice(0, -1).includes("\n")).toBe(false);
    expect(encEcho.rawStdin).not.toContain("null");
    expect(encEcho.rawStdin).not.toContain("optNullable");
    expect(encEcho.rawStdin).toContain('"tags":[]');
    expect(encEcho.rawStdin).toContain('"meta":{}');
    expect(encEcho.rawStdin).toContain('"items":[]');
    expect(encEcho.rawStdin).toContain('"dict":{}');
    const parsedReq = JSON.parse(encEcho.rawStdin) as Record<string, unknown>;
    expect(parsedReq).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "echo.request",
      params: {
        count: 9007199254740991,
        meta: {},
        nested: { dict: {}, items: [] },
        tags: [],
      },
    });
    expect(encEcho.argv).toEqual([]);

    for (const [kind, items] of [
      ["object", {}],
      ["array", []],
    ] as const) {
      const choice = { items, kind };
      const tuple = [kind, items];
      const choiceRes = await rexUnb.doAction("unb_echo_request", { choice });
      expect(choiceRes.exitCode, choiceRes.stderr).toBe(0);
      const tupleRes = await rexUnb.doAction("unb_echo_request", { tuple });
      expect(tupleRes.exitCode, tupleRes.stderr).toBe(0);
      for (const [result, params] of [
        [choiceRes, { choice }],
        [tupleRes, { tuple }],
      ] as const) {
        const echo = JSON.parse(unwrapRexStringStdout(result.stdout)) as { rawStdin: string };
        expect(echo.rawStdin).toBe(
          `{"jsonrpc":"2.0","id":1,"method":"echo.request","params":${JSON.stringify(params)}}\n`,
        );
      }
      console.log(
        `AC-2 branch observation: ${kind} encoded as ${JSON.stringify(items)} in object and tuple`,
      );
    }

    // 3. Safe integer bounds: -(2^53-1) accepted, +2^53 and -2^53 refused in Lua BEFORE exec.
    const minSafeRes = await rexUnb.doAction("unb_echo_request", { count: -9007199254740991 });
    expect(minSafeRes.exitCode).toBe(0);

    const callsBeforeUnsafe = await readCallCount(countFile);
    const tooBigRes = await rexUnb.doAction("unb_echo_request", { count: 9007199254740992 });
    expect(tooBigRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(tooBigRes.stderr).error).toBe("invalid_args");

    const tooSmallRes = await rexUnb.doAction("unb_echo_request", { count: -9007199254740992 });
    expect(tooSmallRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(tooSmallRes.stderr).error).toBe("invalid_args");
    expect(await readCallCount(countFile)).toBe(callsBeforeUnsafe);

    // 4. Bundled argv=[cli, service_id] sends exact selector "svc-beta".
    const rexBnd = await startIsolatedRex({
      configPath: bndPath,
      tempDir: path.join(tmp, "b"),
      env: {
        FIXTURE_DOC: docPath,
        FIXTURE_SERVICE_ID: "svc-beta",
      },
    });
    activeRexServers.push(rexBnd);

    const bndRes = await rexBnd.doAction("bnd_echo_zeroparams");
    expect(bndRes.exitCode).toBe(0);
    const bndEcho = JSON.parse(unwrapRexStringStdout(bndRes.stdout)) as {
      rawStdin: string;
      argv: string[];
    };
    expect(bndEcho.argv).toEqual(["svc-beta"]);

    // 5. Verify rex.exec timeout honors x-rex-timeout-ms + 2000 (300ms + 2000ms = 2.3s).
    const t0 = Date.now();
    const toRes = await rexUnb.doAction("unb_drive_readonly", { mode: "timeout" });
    const elapsedMs = Date.now() - t0;
    expect(toRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(toRes.stderr)).toEqual({
      ok: false,
      error: "service_unavailable",
      reason: "timeout",
    });
    expect(elapsedMs).toBeGreaterThanOrEqual(1_800);
    expect(elapsedMs).toBeLessThan(8_000);

    console.log(
      `AC-2 observation: isolated-rex stdin=${JSON.stringify(zeroEcho.rawStdin)} empty-array=[] empty-object={} unsafe-int-refused-pre-exec=true bundled-argv=${JSON.stringify(bndEcho.argv)} timeout-elapsed-ms=${elapsedMs}`,
    );
  }, 60_000);
});

describe("AC-3: Response checks and error code table mapping", () => {
  test("maps every pinned error code, corrupt reply, signal, non-zero exit, timeout, empty stdout, and exec nil across read-only and mutating methods", async () => {
    const tmp = await createTempDir("rcg-ac3-");
    const docPath = path.join(tmp, "rich.openrpc.json");
    const countFile = path.join(tmp, "count.txt");
    await writeFile(docPath, `${JSON.stringify(buildRichFixtureOpenRpcDoc(), null, 2)}\n`, "utf8");

    const resolved = parseOpenRpcDocument(await discoverFixtureDoc(docPath));
    const model = openRpcToCliModel(resolved, {
      inputId: "fx",
      command: FIXTURE_CLI_PATH,
    });

    // Also include a model pointing at a nonexistent executable to trigger rex.exec returning nil.
    const missingBinDoc = parseOpenRpcDocument({
      openrpc: "1.4.1",
      info: { title: "MissingBin", description: "Missing binary test.", version: "1.0.0" },
      methods: [
        {
          name: "runRo",
          summary: "Missing read-only",
          description: "Spawns nonexistent command (read-only).",
          paramStructure: "by-name",
          "x-rex-mutating": false,
          params: [],
          result: { name: "result", description: "None.", schema: { type: "object" } },
        },
        {
          name: "runMut",
          summary: "Missing mutating",
          description: "Spawns nonexistent command (mutating).",
          paramStructure: "by-name",
          "x-rex-mutating": true,
          params: [],
          result: { name: "result", description: "None.", schema: { type: "object" } },
        },
      ],
    });
    const missingModel = openRpcToCliModel(missingBinDoc, {
      inputId: "miss",
      command: "/nonexistent/rex-codegen-missing-binary-ac3",
    });

    const lua = generateRexLua([model, missingModel]);

    const luaPath = path.join(tmp, "ac3.lua");
    await writeFile(luaPath, lua, "utf8");
    expect((await runRexConfigCheck(luaPath, path.join(tmp, "hc"))).exitCode).toBe(0);

    const rex = await startIsolatedRex({
      configPath: luaPath,
      tempDir: tmp,
      env: { FIXTURE_DOC: docPath, FIXTURE_CALL_COUNT_FILE: countFile },
    });
    activeRexServers.push(rex);

    // Normal result.
    const okRes = await rex.doAction("fx_drive_readonly", { mode: "ok" });
    expect(okRes.exitCode).toBe(0);
    expect(unwrapRexStringStdout(okRes.stdout)).toBe('{"status":"ok"}');

    // HTTP 400-599 -> rpc_error with rpc_code and status (both read-only and mutating).
    for (const status of [400, 404, 500, 599]) {
      for (const action of ["fx_drive_readonly", "fx_drive_mutating"]) {
        const res = await rex.doAction(action, { mode: `http-${status}` });
        expect(res.exitCode).not.toBe(0);
        const err = parseLuaActionError(res.stderr);
        expect(err).toEqual({
          ok: false,
          error: "rpc_error",
          rpc_code: status,
          status,
        });
      }
    }

    // Standard JSON-RPC error codes -> rpc_error with rpc_code.
    const stdCases: Array<{ mode: string; code: number }> = [
      { mode: "err--32700-id-null", code: -32700 },
      { mode: "err--32700-id-1", code: -32700 },
      { mode: "err--32600-id-null", code: -32600 },
      { mode: "err--32600-id-1", code: -32600 },
      { mode: "err--32601", code: -32601 },
      { mode: "err--32602", code: -32602 },
      { mode: "err--32603", code: -32603 },
    ];
    for (const c of stdCases) {
      const res = await rex.doAction("fx_drive_mutating", { mode: c.mode });
      expect(res.exitCode).not.toBe(0);
      const err = parseLuaActionError(res.stderr);
      expect(err.ok).toBe(false);
      expect(err.error).toBe("rpc_error");
      expect(err.rpc_code).toBe(c.code);
      if (c.code === -32602) {
        expect(err.issues).toEqual([{ field: "mode", code: "invalid_value" }]);
      }
    }

    // CLI-owned pinned error codes.
    const cliCodeCases: Array<{
      mode: string;
      error: string;
      rpcCode: number;
      retryable?: boolean;
    }> = [
      { mode: "err--32090", error: "service_unavailable", rpcCode: -32090, retryable: true },
      { mode: "err--32091", error: "invalid_response", rpcCode: -32091 },
      { mode: "err--32092", error: "config_refused", rpcCode: -32092 },
      { mode: "err--32097", error: "hook_failed", rpcCode: -32097, retryable: false },
      { mode: "err--32098", error: "unknown_outcome", rpcCode: -32098, retryable: false },
    ];
    for (const c of cliCodeCases) {
      const res = await rex.doAction("fx_drive_mutating", { mode: c.mode });
      expect(res.exitCode).not.toBe(0);
      const err = parseLuaActionError(res.stderr);
      expect(err.ok).toBe(false);
      expect(err.error).toBe(c.error);
      expect(err.rpc_code).toBe(c.rpcCode);
      if (c.retryable !== undefined) {
        expect(err.retryable).toBe(c.retryable);
      }
    }

    // Corrupt replies, unpinned codes, empty stdout, nonzero exit, signal, timeout.
    const transportOrCorruptModes = [
      "err-unknown-code",
      "err-unknown-code-999",
      "corrupt-no-newline",
      "corrupt-two-lines",
      "corrupt-not-json",
      "corrupt-array",
      "corrupt-bad-jsonrpc",
      "corrupt-missing-jsonrpc",
      "corrupt-both-result-error",
      "corrupt-neither-result-error",
      "corrupt-wrong-id",
      "corrupt-string-id",
      "corrupt-id-null-with-32601",
      "corrupt-id-null-with-result",
      "empty-stdout",
      "nonzero-exit",
      "signal",
      "timeout",
    ];
    for (const mode of transportOrCorruptModes) {
      const roRes = await rex.doAction("fx_drive_readonly", { mode });
      expect(roRes.exitCode).not.toBe(0);
      const roErr = parseLuaActionError(roRes.stderr);
      expect(roErr.error).toBe("service_unavailable");

      const mutRes = await rex.doAction("fx_drive_mutating", { mode });
      expect(mutRes.exitCode).not.toBe(0);
      const mutErr = parseLuaActionError(mutRes.stderr);
      expect(mutErr.error).toBe("unknown_outcome");
      expect(mutErr.retryable).toBe(false);
    }

    // rex.exec returning nil -> service_unavailable (both read-only and mutating).
    for (const action of ["miss_runro", "miss_runmut"]) {
      const res = await rex.doAction(action);
      expect(res.exitCode).not.toBe(0);
      const err = parseLuaActionError(res.stderr);
      expect(err.error).toBe("service_unavailable");
      expect(err.reason).toBe("exec_failed");
    }

    const totalCalls = await readCallCount(countFile);
    expect(totalCalls).toBeGreaterThan(40);

    console.log(
      `AC-3 observation: isolated-rex socket=${rex.socketPath} verified all 11 pinned error table buckets + ${transportOrCorruptModes.length}x2 corrupt/transport/timeout cases + exec-nil fixture-cli-calls=${totalCalls}`,
    );
  }, 90_000);
});

describe("AC-4: Allowlisted error shape and zero canary leaks in Lua errors and Rex logs", () => {
  test("never leaks stderr, error.message, or error.data canaries into Lua error strings or isolated Rex server logs", async () => {
    const tmp = await createTempDir("rcg-ac4-");
    const docPath = path.join(tmp, "rich.openrpc.json");
    const countFile = path.join(tmp, "count.txt");
    await writeFile(docPath, `${JSON.stringify(buildRichFixtureOpenRpcDoc(), null, 2)}\n`, "utf8");

    const resolved = parseOpenRpcDocument(await discoverFixtureDoc(docPath));
    const model = openRpcToCliModel(resolved, {
      inputId: "fx",
      command: FIXTURE_CLI_PATH,
    });

    const lua = generateRexLua([model]);

    const luaPath = path.join(tmp, "ac4.lua");
    await writeFile(luaPath, lua, "utf8");

    const rex = await startIsolatedRex({
      configPath: luaPath,
      tempDir: tmp,
      env: { FIXTURE_DOC: docPath, FIXTURE_CALL_COUNT_FILE: countFile },
    });
    activeRexServers.push(rex);

    const canary = "CANARY_SECRET_AC4_7D3F9E12";
    const canaryModes = [
      "canary-500",
      "canary-32602",
      "canary-32098",
      "canary-32092",
      "nonzero-exit",
      "signal",
    ];
    let errorCount = 0;

    for (const mode of canaryModes) {
      const res = await rex.doAction("fx_drive_mutating", { mode, canary });
      expect(res.exitCode).not.toBe(0);
      errorCount += 1;

      // Raw Lua error string must contain 0 occurrences of canary (exact or lowercased).
      expect(res.stdout).not.toContain(canary);
      expect(res.stderr).not.toContain(canary);
      expect(res.stdout.toLowerCase()).not.toContain(canary.toLowerCase());
      expect(res.stderr.toLowerCase()).not.toContain(canary.toLowerCase());

      // Must strictly match allowlisted keys only.
      const parsed = parseLuaActionError(res.stderr);
      expect(parsed.ok).toBe(false);
      if (mode === "canary-32602") {
        expect(parsed.issues).toEqual([
          { field: "mode", code: "invalid_value" },
          { field: "mode.<unknown>", code: "invalid_value" },
          { field: "mode[<unknown>]", code: "invalid_value" },
          { field: "params.<unknown>", code: "invalid_value" },
          { field: "nested.known", code: "invalid_type" },
          { field: "nested.<unknown>", code: "additional_property" },
          { field: "mode", code: "invalid_value" },
        ]);
      }
    }

    await rex.stop();
    const serverLogs = rex.getLogs();
    expect(serverLogs.length).toBeGreaterThan(0);
    const leakedLines = serverLogs.split("\n").filter((line) => line.includes(canary));
    expect(leakedLines).toEqual([]);

    const calls = await readCallCount(countFile);
    expect(calls).toBe(canaryModes.length);

    console.log(
      `AC-4 observation: isolated-rex error-responses=${errorCount} canary-in-lua-errors=0 canary-in-server-log-lines=${leakedLines.length} server-log-bytes=${serverLogs.length} fixture-cli-calls=${calls}`,
    );
  }, 60_000);
});

describe("AC-5: Lua 5.1 preflight validation vs CLI-side pattern and deep recursive $ref validation", () => {
  test("refuses invalid args and env refs in Lua before exec (count=0) and delegates pattern + recursive $ref past first repeat to CLI (-32602, count=0)", async () => {
    const tmp = await createTempDir("rcg-ac5-");
    const docPath = path.join(tmp, "rich.openrpc.json");
    const countFile = path.join(tmp, "count.txt");
    await writeFile(docPath, `${JSON.stringify(buildRichFixtureOpenRpcDoc(), null, 2)}\n`, "utf8");

    const resolved = parseOpenRpcDocument(await discoverFixtureDoc(docPath));
    const modelWithEnv = openRpcToCliModel(resolved, {
      inputId: "fx",
      command: FIXTURE_CLI_PATH,
      envRefGroups: [["FIXTURE_SINGLE_SECRET"], ["FIXTURE_TOKEN_FILE", "FIXTURE_TOKEN_ENV"]],
    });

    const lua = generateRexLua([modelWithEnv]);

    const luaPath = path.join(tmp, "ac5.lua");
    await writeFile(luaPath, lua, "utf8");
    expect((await runRexConfigCheck(luaPath, path.join(tmp, "hc"))).exitCode).toBe(0);

    // Part A: Env ref groups refused when unset or empty, without reading any file.
    const envCases: Array<{
      name: string;
      env: Record<string, string | undefined>;
      shouldPass: boolean;
    }> = [
      {
        name: "single-unset",
        env: {
          FIXTURE_SINGLE_SECRET: undefined,
          FIXTURE_TOKEN_FILE: undefined,
          FIXTURE_TOKEN_ENV: "present",
        },
        shouldPass: false,
      },
      {
        name: "single-empty",
        env: {
          FIXTURE_SINGLE_SECRET: "",
          FIXTURE_TOKEN_FILE: undefined,
          FIXTURE_TOKEN_ENV: "present",
        },
        shouldPass: false,
      },
      {
        name: "anyof-both-unset",
        env: {
          FIXTURE_SINGLE_SECRET: "ok-single",
          FIXTURE_TOKEN_FILE: undefined,
          FIXTURE_TOKEN_ENV: undefined,
        },
        shouldPass: false,
      },
      {
        name: "anyof-both-empty",
        env: {
          FIXTURE_SINGLE_SECRET: "ok-single",
          FIXTURE_TOKEN_FILE: "",
          FIXTURE_TOKEN_ENV: "",
        },
        shouldPass: false,
      },
      {
        name: "anyof-file-env-only-nonexistent-path-not-read-by-lua",
        env: {
          FIXTURE_SINGLE_SECRET: "ok-single",
          FIXTURE_TOKEN_FILE: "/nonexistent/path/lua-must-not-read",
          FIXTURE_TOKEN_ENV: undefined,
        },
        shouldPass: true,
      },
      {
        name: "anyof-fallback-env-when-file-env-empty",
        env: {
          FIXTURE_SINGLE_SECRET: "ok-single",
          FIXTURE_TOKEN_FILE: "",
          FIXTURE_TOKEN_ENV: "fallback-token",
        },
        shouldPass: true,
      },
    ];

    for (const ec of envCases) {
      const subDir = await createTempDir("rcg-ac5-env-");
      const subCount = path.join(subDir, "count.txt");
      const server = await startIsolatedRex({
        configPath: luaPath,
        tempDir: subDir,
        env: {
          FIXTURE_DOC: docPath,
          FIXTURE_CALL_COUNT_FILE: subCount,
          ...ec.env,
        },
      });
      activeRexServers.push(server);
      const res = await server.doAction("fx_preflight_check", { reqStr: "hello" });
      if (ec.shouldPass) {
        expect(res.exitCode).toBe(0);
        expect(await readCallCount(subCount)).toBe(1);
      } else {
        expect(res.exitCode).not.toBe(0);
        const err = parseLuaActionError(res.stderr);
        expect(err.error).toBe("config_refused");
        expect(await readCallCount(subCount)).toBe(0);
      }
      await server.stop();
    }

    // Part B: Schema preflight refusals inside one isolated Rex server with valid env refs.
    const rex = await startIsolatedRex({
      configPath: luaPath,
      tempDir: tmp,
      env: {
        FIXTURE_DOC: docPath,
        FIXTURE_CALL_COUNT_FILE: countFile,
        FIXTURE_SINGLE_SECRET: "present",
        FIXTURE_TOKEN_ENV: "present",
      },
    });
    activeRexServers.push(rex);

    const luaPreflightRejectArgs: Array<{ name: string; args: Record<string, unknown> }> = [
      { name: "missing-required", args: {} },
      { name: "unknown-top-level-arg", args: { reqStr: "hello", extraProp: 1 } },
      { name: "enum-violation", args: { reqStr: "hello", enumVal: "gamma" } },
      { name: "const-violation", args: { reqStr: "hello", constVal: "wrong" } },
      {
        name: "nested-additionalProperties-false",
        args: { reqStr: "hello", strictObj: { a: "ok", extra: true } },
      },
      { name: "float-as-int", args: { reqStr: "hello", intVal: 3.5 } },
      { name: "string-minLength", args: { reqStr: "x" } },
      { name: "string-maxLength", args: { reqStr: "12345678901" } },
      { name: "number-minimum", args: { reqStr: "hello", intVal: 0 } },
      { name: "number-maximum", args: { reqStr: "hello", intVal: 101 } },
      { name: "number-exclusiveMinimum", args: { reqStr: "hello", numVal: 0 } },
      { name: "number-exclusiveMaximum", args: { reqStr: "hello", numVal: 10 } },
      { name: "nested-object-missing-required", args: { reqStr: "hello", strictObj: {} } },
      { name: "nested-object-wrong-prop-type", args: { reqStr: "hello", strictObj: { a: 42 } } },
      { name: "nested-array-minItems", args: { reqStr: "hello", items: [] } },
      {
        name: "nested-array-maxItems",
        args: { reqStr: "hello", items: ["a", "b", "c", "d"] },
      },
      { name: "nested-array-item-type", args: { reqStr: "hello", items: [123] } },
      { name: "anyOf-violation", args: { reqStr: "hello", anyVal: true } },
      { name: "oneOf-matches-both", args: { reqStr: "hello", oneVal: 15 } },
      { name: "oneOf-matches-none", args: { reqStr: "hello", oneVal: 7 } },
      { name: "oneOf-overlapping-arrays-empty", args: { reqStr: "hello", emptyAmbigArrOneOf: [] } },
      { name: "oneOf-pattern-wrong-type", args: { reqStr: "hello", patOneOf: 123 } },
      { name: "oneOf-mixed-pattern-wrong-type", args: { reqStr: "hello", mixedPatOneOf: 123 } },
      { name: "nul-byte-in-string", args: { reqStr: "he\u0000lo" } },
      { name: "nul-byte-in-key", args: { reqStr: "hello", "bad\u0000key": "x" } },
      { name: "recursive-ref-depth-0", args: { reqStr: "hello", tree: { label: 123 } } },
      {
        name: "recursive-ref-depth-1-first-repeat",
        args: { reqStr: "hello", tree: { label: "r0", next: { label: 123 } } },
      },
    ];

    for (const tc of luaPreflightRejectArgs) {
      const res = await rex.doAction("fx_preflight_check", tc.args);
      expect(res.exitCode).not.toBe(0);
      const err = parseLuaActionError(res.stderr);
      expect(err.error).toBe("invalid_args");
      expect(err.issues && err.issues.length > 0).toBe(true);
    }
    // Verify NUL byte inside a free-form nested object key specifically emits code "nul_byte".
    const nestedNulKeyRes = await rex.doAction("fx_echo_request", {
      meta: { "nested\u0000key": "x" },
    });
    expect(nestedNulKeyRes.exitCode).not.toBe(0);
    const nestedNulKeyErr = parseLuaActionError(nestedNulKeyRes.stderr);
    expect(nestedNulKeyErr.error).toBe("invalid_args");
    expect(nestedNulKeyErr.issues?.some((i) => i.code === "nul_byte")).toBe(true);

    // SN-7: Lua preflight enforces schema.propertyNames on object keys before exec (count stays 0).
    // Note: Lua preflight omits ECMA-262 pattern checks by design (_has_pattern -> uncertain), so
    // non-pattern Draft-07 propertyNames constraints (minLength/maxLength) are what Lua refuses pre-exec.
    const propNamesShortRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      propNamesObj: { x: 1 },
    });
    expect(propNamesShortRes.exitCode).not.toBe(0);
    const propNamesShortErr = parseLuaActionError(propNamesShortRes.stderr);
    expect(propNamesShortErr.error).toBe("invalid_args");
    expect(propNamesShortErr.issues).toEqual([{ field: "propNamesObj.x", code: "min_length" }]);
    expect(await readCallCount(countFile)).toBe(0);

    // Part C: NaN, +Inf, -Inf, sparse array, string-keyed array via real Rex Lua invocation (`rex.invoke`).
    const luaEdgeCases: Array<{ name: string; expr: string }> = [
      { name: "NaN", expr: '{ reqStr = "hello", numVal = 0/0 }' },
      { name: "+Inf", expr: '{ reqStr = "hello", numVal = math.huge }' },
      { name: "-Inf", expr: '{ reqStr = "hello", numVal = -math.huge }' },
      { name: "sparse-array", expr: '{ reqStr = "hello", items = { [1] = "a", [3] = "c" } }' },
      {
        name: "string-keyed-array",
        expr: '{ reqStr = "hello", items = { [1] = "a", bad = "x" } }',
      },
    ];
    for (const edge of luaEdgeCases) {
      const callerPath = path.join(tmp, `edge-${edge.name}.lua`);
      await writeFile(
        callerPath,
        [
          `dofile(${luaString(luaPath)})`,
          `local val, err = rex.invoke("fx_preflight_check", ${edge.expr})`,
          "if val == nil and err ~= nil then error(err, 0) end",
          "return val",
          "",
        ].join("\n"),
        "utf8",
      );
      const res = await rex.doScript(callerPath);
      expect(res.exitCode).not.toBe(0);
      const err = parseLuaActionError(res.stderr);
      expect(err.error).toBe("invalid_args");
    }
    expect(await readCallCount(countFile)).toBe(0);

    // Part D: What Lua does NOT check -> CLI checks and returns -32602 with call count STILL 0!
    const patBadRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      patVal: "BAD-FORMAT",
    });
    expect(patBadRes.exitCode).not.toBe(0);
    const patBadErr = parseLuaActionError(patBadRes.stderr);
    expect(patBadErr.error).toBe("rpc_error");
    expect(patBadErr.rpc_code).toBe(-32602);
    expect(patBadErr.issues).toEqual([{ field: "patVal", code: "pattern_mismatch" }]);
    expect(await readCallCount(countFile)).toBe(0);

    // Recursive $ref past first repeat (depth 2): Lua allows, CLI refuses -32602, count STILL 0!
    const deepBadRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      tree: { label: "r0", next: { label: "r1", next: { label: 123 } } },
    });
    expect(deepBadRes.exitCode).not.toBe(0);
    const deepBadErr = parseLuaActionError(deepBadRes.stderr);
    expect(deepBadErr.error).toBe("rpc_error");
    expect(deepBadErr.rpc_code).toBe(-32602);
    expect(deepBadErr.issues).toEqual([{ field: "tree.next.next.label", code: "invalid_type" }]);
    expect(await readCallCount(countFile)).toBe(0);

    // Omitted patterns inside oneOf / not (F-TASK-02-13): invalid strings reach CLI (-32602, count STILL 0).
    const patOneOfBadRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      patOneOf: "c",
    });
    expect(patOneOfBadRes.exitCode).not.toBe(0);
    const patOneOfBadErr = parseLuaActionError(patOneOfBadRes.stderr);
    expect(patOneOfBadErr.error).toBe("rpc_error");
    expect(patOneOfBadErr.rpc_code).toBe(-32602);
    expect(patOneOfBadErr.issues).toEqual([{ field: "patOneOf", code: "one_of" }]);
    expect(await readCallCount(countFile)).toBe(0);

    const mixedPatOneOfBadRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      mixedPatOneOf: "b",
    });
    expect(mixedPatOneOfBadRes.exitCode).not.toBe(0);
    const mixedPatOneOfBadErr = parseLuaActionError(mixedPatOneOfBadRes.stderr);
    expect(mixedPatOneOfBadErr.error).toBe("rpc_error");
    expect(mixedPatOneOfBadErr.rpc_code).toBe(-32602);
    expect(mixedPatOneOfBadErr.issues).toEqual([{ field: "mixedPatOneOf", code: "one_of" }]);
    expect(await readCallCount(countFile)).toBe(0);

    const notPatBadRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      notPat: "forbidden",
    });
    expect(notPatBadRes.exitCode).not.toBe(0);
    const notPatBadErr = parseLuaActionError(notPatBadRes.stderr);
    expect(notPatBadErr.error).toBe("rpc_error");
    expect(notPatBadErr.rpc_code).toBe(-32602);
    expect(notPatBadErr.issues).toEqual([{ field: "notPat", code: "not" }]);
    expect(await readCallCount(countFile)).toBe(0);

    // Part E: Valid full call passes BOTH Lua preflight and CLI validation -> count becomes 1!
    const validRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      enumVal: "alpha",
      constVal: "fixed",
      intVal: 42,
      numVal: 5.5,
      strictObj: { a: "ok", b: 7 },
      items: ["one", "two"],
      anyVal: "str",
      oneVal: 3,
      patVal: "abc-12",
      tree: { label: "r0", next: { label: "r1", next: { label: "r2" } } },
      propNamesObj: { ok: 1 },
    });
    expect(validRes.exitCode).toBe(0);
    expect(await readCallCount(countFile)).toBe(1);

    // Part F (F-TASK-02-3): Valid empty tables under oneOf [{type:array},{type:object}]
    // and oneOf [{type:array},{type:object,required:["id"]}] pass preflight AND share
    // the chosen JSON representation with request encoding through real Rex + fixture-cli.
    const emptyOneOfArrRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      emptyOneOf: [],
    });
    expect(emptyOneOfArrRes.exitCode).toBe(0);
    const emptyOneOfArrParsed = JSON.parse(unwrapRexStringStdout(emptyOneOfArrRes.stdout)) as {
      ok: boolean;
      received: { emptyOneOf: unknown };
    };
    expect(emptyOneOfArrParsed.ok).toBe(true);
    expect(
      Array.isArray(emptyOneOfArrParsed.received.emptyOneOf) ||
        (typeof emptyOneOfArrParsed.received.emptyOneOf === "object" &&
          emptyOneOfArrParsed.received.emptyOneOf !== null),
    ).toBe(true);

    const emptyOneOfObjRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      emptyOneOf: {},
    });
    expect(emptyOneOfObjRes.exitCode).toBe(0);

    const emptyArrForcedRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      emptyArrOrReqObj: [],
    });
    expect(emptyArrForcedRes.exitCode).toBe(0);
    const emptyArrForcedParsed = JSON.parse(unwrapRexStringStdout(emptyArrForcedRes.stdout)) as {
      ok: boolean;
      received: { emptyArrOrReqObj: unknown };
    };
    expect(emptyArrForcedParsed.ok).toBe(true);
    expect(emptyArrForcedParsed.received.emptyArrOrReqObj).toEqual([]);
    expect(await readCallCount(countFile)).toBe(4);

    // Part G (F-TASK-02-13): Valid oneOf / not arguments whose branch decision depends on
    // omitted ECMA-262 patterns are delegated by Lua preflight and accepted by fixture-cli.
    const patOneOfARes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      patOneOf: "a",
    });
    expect(patOneOfARes.exitCode).toBe(0);
    const patOneOfAParsed = JSON.parse(unwrapRexStringStdout(patOneOfARes.stdout)) as {
      ok: boolean;
      received: { patOneOf: string };
    };
    expect(patOneOfAParsed.ok).toBe(true);
    expect(patOneOfAParsed.received.patOneOf).toBe("a");

    const patOneOfBRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      patOneOf: "b",
    });
    expect(patOneOfBRes.exitCode).toBe(0);
    const patOneOfBParsed = JSON.parse(unwrapRexStringStdout(patOneOfBRes.stdout)) as {
      ok: boolean;
      received: { patOneOf: string };
    };
    expect(patOneOfBParsed.ok).toBe(true);
    expect(patOneOfBParsed.received.patOneOf).toBe("b");

    const mixedPatOneOfARes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      mixedPatOneOf: "a",
    });
    expect(mixedPatOneOfARes.exitCode).toBe(0);
    const mixedPatOneOfAParsed = JSON.parse(unwrapRexStringStdout(mixedPatOneOfARes.stdout)) as {
      ok: boolean;
      received: { mixedPatOneOf: string };
    };
    expect(mixedPatOneOfAParsed.ok).toBe(true);
    expect(mixedPatOneOfAParsed.received.mixedPatOneOf).toBe("a");

    const notPatOkRes = await rex.doAction("fx_preflight_check", {
      reqStr: "hello",
      notPat: "allowed",
    });
    expect(notPatOkRes.exitCode).toBe(0);
    const notPatOkParsed = JSON.parse(unwrapRexStringStdout(notPatOkRes.stdout)) as {
      ok: boolean;
      received: { notPat: string };
    };
    expect(notPatOkParsed.ok).toBe(true);
    expect(notPatOkParsed.received.notPat).toBe("allowed");
    expect(await readCallCount(countFile)).toBe(8);

    console.log(
      `AC-5 observation: isolated-rex lua-preflight-refused=${luaPreflightRejectArgs.length + luaEdgeCases.length} env-cases=${envCases.length} cli-32602-pattern-and-deep-ref=5 count-before-valid=0 count-after-valid=8 empty-oneOf-accepted=true pattern-oneOf-delegated=true`,
    );
  }, 90_000);
});

describe("AC-6: Argv runner, dash boundaries, key=value, byte escaper, and command strategies", () => {
  test("renders all flag styles, enforces dash & key=value safety, maps exit_failed/timeout, uses \\ddd escapes, and runs all 4 command strategies in Rex", async () => {
    const tmp = await createTempDir("rcg-ac6-");
    const countFile = path.join(tmp, "count.txt");

    // Verify \ddd byte escaping (never \uXXXX) directly on non-ASCII and control bytes.
    const escapedSample = luaString("café 🦖 \x00\x01\x1f\x7f");
    expect(escapedSample).not.toMatch(/\\u[0-9a-fA-F]{4}/);
    expect(escapedSample).toContain("\\195\\169"); // UTF-8 'é'
    expect(escapedSample).toContain("\\000");
    expect(escapedSample).toContain("\\001");
    expect(escapedSample).toContain("\\031");
    expect(escapedSample).toContain("\\127");

    // Prepare real executable paths for all 4 command_strategy variants!
    const installBinDir = path.join(tmp, "instbin");
    const pathBinDir = path.join(tmp, "pathbin");
    const luaDir = path.join(tmp, "lua");
    const relBinDir = path.join(tmp, "relbin");
    await mkdir(installBinDir, { recursive: true });
    await mkdir(pathBinDir, { recursive: true });
    await mkdir(luaDir, { recursive: true });
    await mkdir(relBinDir, { recursive: true });

    await symlink(FIXTURE_CLI_PATH, path.join(installBinDir, "inst-tool"));
    await symlink(FIXTURE_CLI_PATH, path.join(pathBinDir, "path-tool"));
    await symlink(FIXTURE_CLI_PATH, path.join(relBinDir, "rel-tool"));
    await chmod(FIXTURE_CLI_PATH, 0o755);

    const makeStrategyAction = (
      id: string,
      command: string,
      strategy: CommandStrategy,
    ): CliModel["actions"][number] => ({
      id,
      name: id,
      summary: `Strategy ${strategy.kind} — café`,
      description: `Runs fixture-cli via ${strategy.kind} (\x07 bell).`,
      keywords: ["argv", strategy.kind],
      category: "ArgvTest",
      mutating: false,
      timeoutMs: 5000,
      envRefGroups: [],
      params: [
        {
          name: "tag",
          required: false,
          schema: { type: "string" },
        },
      ],
      resultSchema: { type: "array", items: { type: "string" } },
      declaredErrorCodes: [],
      protocol: {
        kind: "argv",
        command,
        subcommandPath: [strategy.kind],
        flags: [
          {
            name: "tag",
            long: "--tag",
            style: "equals",
            repeatable: false,
            required: false,
            schema: { type: "string" },
          },
        ],
        positionals: [],
        doubleDash: true,
        stdinMode: "none",
        stdoutIsJson: true,
        commandStrategy: strategy,
      },
    });

    const argvModel: CliModel = {
      sourceKind: "usage",
      inputId: "cli",
      title: "Direct CLI Fixture — café",
      version: "1.0.0",
      category: "DirectCli",
      componentsSchemas: {},
      actions: [
        {
          id: "full.flags",
          name: "full.flags",
          summary: "Full flags with double dash",
          description: "Exercises all 6 flag styles, key=value, and -- before positionals.",
          keywords: ["argv", "flags"],
          mutating: false,
          timeoutMs: 5000,
          envRefGroups: [],
          params: [
            { name: "eq", required: false, schema: { type: "string" } },
            { name: "sep", required: false, schema: { type: "string" } },
            {
              name: "rep",
              required: false,
              schema: { type: "array", items: { type: "string" } },
            },
            { name: "color", required: false, schema: { type: "boolean" } },
            {
              name: "verbose",
              required: false,
              schema: { type: "integer", minimum: 0, maximum: 5 },
            },
            { name: "quiet", required: false, schema: { type: "boolean" } },
            {
              name: "envMap",
              required: false,
              schema: {
                type: "object",
                format: "key=value",
                additionalProperties: { type: "string" },
              },
            },
            { name: "target", required: false, schema: { type: "string" } },
            {
              name: "extras",
              required: false,
              schema: { type: "array", items: { type: "string" } },
            },
          ],
          resultSchema: { type: "array", items: { type: "string" } },
          declaredErrorCodes: [],
          protocol: {
            kind: "argv",
            command: FIXTURE_CLI_PATH,
            subcommandPath: ["build", "run"],
            flags: [
              {
                name: "eq",
                long: "--eq",
                style: "equals",
                repeatable: false,
                required: false,
                schema: { type: "string" },
              },
              {
                name: "sep",
                long: "--sep",
                style: "separate",
                repeatable: false,
                required: false,
                schema: { type: "string" },
              },
              {
                name: "rep",
                long: "--item",
                style: "repeated",
                repeatable: true,
                required: false,
                schema: { type: "array", items: { type: "string" } },
              },
              {
                name: "color",
                long: "--color",
                negate: "--no-color",
                style: "negatable-bool",
                repeatable: false,
                required: false,
                schema: { type: "boolean" },
              },
              {
                name: "verbose",
                short: "-v",
                long: "--verbose",
                style: "count",
                repeatable: true,
                required: false,
                schema: { type: "integer", minimum: 0, maximum: 5 },
              },
              {
                name: "quiet",
                long: "--quiet",
                style: "bool-only",
                repeatable: false,
                required: false,
                schema: { type: "boolean" },
              },
              {
                name: "envMap",
                long: "--define",
                style: "equals",
                repeatable: true,
                required: false,
                schema: {
                  type: "object",
                  format: "key=value",
                  additionalProperties: { type: "string" },
                },
              },
            ],
            positionals: [
              { name: "target", required: false, variadic: false, schema: { type: "string" } },
              {
                name: "extras",
                required: false,
                variadic: true,
                schema: { type: "array", items: { type: "string" } },
              },
            ],
            doubleDash: true,
            stdinMode: "none",
            stdoutIsJson: true,
          },
        },
        {
          id: "no.doubledash",
          name: "no.doubledash",
          summary: "Positional without double dash",
          description: "Refuses dash-leading positionals because doubleDash is false.",
          keywords: ["argv", "nodash"],
          mutating: false,
          timeoutMs: 5000,
          envRefGroups: [],
          params: [{ name: "file", required: true, schema: { type: "string" } }],
          resultSchema: { type: "array", items: { type: "string" } },
          declaredErrorCodes: [],
          protocol: {
            kind: "argv",
            command: FIXTURE_CLI_PATH,
            subcommandPath: ["open"],
            flags: [],
            positionals: [
              { name: "file", required: true, variadic: false, schema: { type: "string" } },
            ],
            doubleDash: false,
            stdinMode: "none",
            stdoutIsJson: true,
          },
        },
        {
          id: "exit.fail",
          name: "exit.fail",
          summary: "Exits non-zero",
          description: "Triggers exit_failed with exit_code.",
          keywords: ["argv", "fail"],
          mutating: false,
          timeoutMs: 5000,
          envRefGroups: [],
          params: [
            { name: "exitCode", required: true, schema: { type: "integer" } },
            { name: "canary", required: false, schema: { type: "string" } },
          ],
          resultSchema: { type: "array", items: { type: "string" } },
          declaredErrorCodes: [],
          protocol: {
            kind: "argv",
            command: FIXTURE_CLI_PATH,
            subcommandPath: [],
            flags: [
              {
                name: "exitCode",
                long: "--exit-code",
                style: "equals",
                repeatable: false,
                required: true,
                schema: { type: "integer" },
              },
              {
                name: "canary",
                long: "--canary",
                style: "equals",
                repeatable: false,
                required: false,
                schema: { type: "string" },
              },
            ],
            positionals: [],
            doubleDash: false,
            stdinMode: "none",
            stdoutIsJson: true,
          },
        },
        {
          id: "mut.sleep",
          name: "mut.sleep",
          summary: "State-changing sleep command",
          description: "Times out to verify unknown_outcome retryable=false.",
          keywords: ["argv", "sleep"],
          mutating: true,
          timeoutMs: 300,
          envRefGroups: [],
          params: [{ name: "sleepMs", required: true, schema: { type: "integer" } }],
          resultSchema: { type: "array", items: { type: "string" } },
          declaredErrorCodes: [],
          protocol: {
            kind: "argv",
            command: FIXTURE_CLI_PATH,
            subcommandPath: [],
            flags: [
              {
                name: "sleepMs",
                long: "--sleep-ms",
                style: "equals",
                repeatable: false,
                required: true,
                schema: { type: "integer" },
              },
            ],
            positionals: [],
            doubleDash: false,
            stdinMode: "none",
            stdoutIsJson: true,
          },
        },
        makeStrategyAction("strat.install", "inst-tool", {
          kind: "install-prefix",
          prefix: installBinDir,
        }),
        makeStrategyAction("strat.path", "path-tool", {
          kind: "path-lookup",
        }),
        makeStrategyAction("strat.relative", "rel-tool", {
          kind: "relative-to-lua",
          relativePath: "../relbin/rel-tool",
        }),
        makeStrategyAction("strat.explicit", "ignored-name", {
          kind: "explicit",
          command: FIXTURE_CLI_PATH,
        }),
      ],
    };

    const lua = generateRexLua([argvModel]);
    // Assert ZERO \uXXXX anywhere in generated Lua, and verify \ddd used for café & bell.
    expect(lua).not.toMatch(/\\u[0-9a-fA-F]{4}/);
    expect(lua).toContain("\\195\\169");
    expect(lua).toContain("\\007");

    const luaPath = path.join(luaDir, "argv.lua");
    await writeFile(luaPath, lua, "utf8");
    const chk = await runRexConfigCheck(luaPath, path.join(tmp, "hc"));
    expect(chk.exitCode).toBe(0);
    expect(chk.parsed.diagnostics ?? []).toEqual([]);

    const rex = await startIsolatedRex({
      configPath: luaPath,
      tempDir: tmp,
      env: {
        FIXTURE_MODE: "argv",
        FIXTURE_CALL_COUNT_FILE: countFile,
        PATH: `${pathBinDir}:${process.env.PATH ?? ""}`,
      },
    });
    activeRexServers.push(rex);

    // 1. Exact argv with all flag styles, key=value, shell metacharacters, and -- before dash-leading positional.
    const fullRes = await rex.doAction("cli_full_flags", {
      eq: "-allowed-in-equals",
      sep: "$(echo no-shell); | &&",
      rep: ["alpha", "beta"],
      color: false,
      verbose: 3,
      quiet: true,
      envMap: { B_KEY: "two=2", A_KEY: "one" },
      target: "-dash-positional-safe-after-dd",
      extras: ["e1", "-e2"],
    });
    expect(fullRes.exitCode).toBe(0);
    expect(JSON.parse(unwrapRexStringStdout(fullRes.stdout))).toEqual([
      "build",
      "run",
      "--eq=-allowed-in-equals",
      "--sep",
      "$(echo no-shell); | &&",
      "--item",
      "alpha",
      "--item",
      "beta",
      "--no-color",
      "-v",
      "-v",
      "-v",
      "--quiet",
      "--define=A_KEY=one",
      "--define=B_KEY=two=2",
      "--",
      "-dash-positional-safe-after-dd",
      "e1",
      "-e2",
    ]);

    // Positive negatable-bool (--color) and omitted bool-only (quiet: false).
    const boolRes = await rex.doAction("cli_full_flags", {
      color: true,
      quiet: false,
    });
    expect(boolRes.exitCode).toBe(0);
    expect(JSON.parse(unwrapRexStringStdout(boolRes.stdout))).toEqual(["build", "run", "--color"]);

    // 2. Dash-boundary & key=value refusals BEFORE rex.exec (call count unchanged!).
    const countBeforeRefusals = await readCallCount(countFile);

    // '-'-leading value refused in --k v (separate) form.
    const badSepRes = await rex.doAction("cli_full_flags", { sep: "-evil-flag" });
    expect(badSepRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(badSepRes.stderr).error).toBe("invalid_args");

    // '-'-leading value refused in repeated form.
    const badRepRes = await rex.doAction("cli_full_flags", { rep: ["ok", "-bad"] });
    expect(badRepRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(badRepRes.stderr).error).toBe("invalid_args");

    // '-'-leading positional refused when double_dash is off.
    const badPosRes = await rex.doAction("cli_no_doubledash", { file: "-rf" });
    expect(badPosRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(badPosRes.stderr).error).toBe("invalid_args");

    // '=' refused in key=value keys.
    const badKvRes = await rex.doAction("cli_full_flags", {
      envMap: { "BAD=KEY": "val" },
    });
    expect(badKvRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(badKvRes.stderr).error).toBe("invalid_args");

    expect(await readCallCount(countFile)).toBe(countBeforeRefusals);

    // Safe non-dash positional works when doubleDash is false.
    const goodPosRes = await rex.doAction("cli_no_doubledash", { file: "readme.md" });
    expect(goodPosRes.exitCode).toBe(0);
    expect(JSON.parse(unwrapRexStringStdout(goodPosRes.stdout))).toEqual(["open", "readme.md"]);

    // 3. Non-zero exit -> exit_failed with exit_code (and canary never leaked).
    const argvCanary = "CANARY_ARGV_STDERR_AC6";
    const failRes = await rex.doAction("cli_exit_fail", { exitCode: 3, canary: argvCanary });
    expect(failRes.exitCode).not.toBe(0);
    expect(failRes.stderr).not.toContain(argvCanary);
    expect(parseLuaActionError(failRes.stderr)).toEqual({
      ok: false,
      error: "exit_failed",
      exit_code: 3,
    });

    // 4. Timeout on state-changing command -> unknown_outcome retryable=false.
    const sleepRes = await rex.doAction("cli_mut_sleep", { sleepMs: 10_000 });
    expect(sleepRes.exitCode).not.toBe(0);
    expect(parseLuaActionError(sleepRes.stderr)).toEqual({
      ok: false,
      error: "unknown_outcome",
      reason: "timeout",
      retryable: false,
    });

    // 5. All 4 command_strategy variants run live in Rex!
    for (const [actionName, kind] of [
      ["cli_strat_install", "install-prefix"],
      ["cli_strat_path", "path-lookup"],
      ["cli_strat_relative", "relative-to-lua"],
      ["cli_strat_explicit", "explicit"],
    ] as const) {
      const sRes = await rex.doAction(actionName, { tag: kind });
      expect(sRes.exitCode).toBe(0);
      expect(JSON.parse(unwrapRexStringStdout(sRes.stdout))).toEqual([kind, `--tag=${kind}`]);
    }

    await rex.stop();
    expect(rex.getLogs()).not.toContain(argvCanary);

    console.log(
      `AC-6 observation: isolated-rex verified all 6 flag styles, --, dash-refusals, key=value '=' refusal, exit_failed(3), mutating timeout=unknown_outcome, \\ddd escapes, and all 4 command strategies`,
    );
  }, 60_000);
});

type Task11Case = {
  readonly param: string;
  readonly value: unknown;
  readonly sent: string;
};

async function runTask11Cases(
  label: string,
  params: Record<string, unknown>,
  cases: readonly Task11Case[],
  components?: Record<string, unknown>,
): Promise<void> {
  const tmp = await createTempDir(`t11-${label}-`);
  const buildDoc = (openSchemas: boolean): Record<string, unknown> => ({
    openrpc: "1.4.1",
    info: {
      title: `Task 11 ${label}`,
      description: `Nested empty-table encoding test for ${label}.`,
      version: "1.0.0",
    },
    methods: [
      {
        name: "echo.request",
        summary: "Echo request stdin and argv",
        description: "Returns raw stdin bytes and argv array received by fixture-cli.",
        paramStructure: "by-name",
        "x-rex-mutating": false,
        params: Object.entries(params).map(([name, schema]) => ({
          name,
          description: `Optional param ${name}.`,
          required: false,
          schema: openSchemas ? {} : schema,
        })),
        result: {
          name: "result",
          description: "Captured stdin and argv.",
          schema: { type: "object" },
        },
        errors: [],
      },
    ],
    ...(components !== undefined ? { components: { schemas: components } } : {}),
  });

  const strictDoc = buildDoc(false);
  const openDoc = buildDoc(true);
  const strictDocPath = path.join(tmp, "strict.openrpc.json");
  const openDocPath = path.join(tmp, "open.openrpc.json");
  await writeFile(strictDocPath, `${JSON.stringify(strictDoc, null, 2)}\n`, "utf8");
  await writeFile(openDocPath, `${JSON.stringify(openDoc, null, 2)}\n`, "utf8");

  const resolved = parseOpenRpcDocument(strictDoc);
  const model = openRpcToCliModel(resolved, {
    inputId: "t11",
    command: FIXTURE_CLI_PATH,
  });
  const luaPath = path.join(tmp, "actions.lua");
  await writeFile(luaPath, generateRexLua([model]), "utf8");

  const check = await runRexConfigCheck(luaPath, path.join(tmp, "hc"));
  expect(check.exitCode, check.stderr).toBe(0);
  expect(check.parsed.diagnostics ?? []).toEqual([]);

  const rexOpen = await startIsolatedRex({
    configPath: luaPath,
    tempDir: path.join(tmp, "o"),
    env: { FIXTURE_DOC: openDocPath },
  });
  activeRexServers.push(rexOpen);

  const rexStrict = await startIsolatedRex({
    configPath: luaPath,
    tempDir: path.join(tmp, "s"),
    env: { FIXTURE_DOC: strictDocPath },
  });
  activeRexServers.push(rexStrict);

  for (const { param, value, sent } of cases) {
    const expectedLine = `{"jsonrpc":"2.0","id":1,"method":"echo.request","params":{${JSON.stringify(param)}:${sent}}}\n`;
    for (const [docKind, server] of [
      ["open", rexOpen],
      ["strict", rexStrict],
    ] as const) {
      const res = await server.doAction("t11_echo_request", { [param]: value });
      expect(res.exitCode, `${label}/${docKind}/${param}: ${res.stderr}`).toBe(0);
      const echo = JSON.parse(unwrapRexStringStdout(res.stdout)) as { rawStdin: string };
      expect(echo.rawStdin, `${label}/${docKind}/${param}`).toBe(expectedLine);
      console.log(
        `TASK-11 ${label} [${docKind} socket=${server.socketPath}] ${param}: ${echo.rawStdin.trimEnd()}`,
      );
    }
  }
}

describe("TASK-11: nested empty-table encoding through combinators and conditionals", () => {
  test("TASK-11 allOf: every conjunct that names the member decides", async () => {
    const O = { type: "object", properties: { items: {} } };
    const A = { type: "object", properties: { items: { type: "array" } } };
    const B = { type: "object", properties: { items: { type: "object" } } };
    await runTask11Cases(
      "allof",
      {
        allOfArrSecond: { allOf: [O, A] },
        allOfArrFirst: { allOf: [A, O] },
        allOfObj: { allOf: [O, B] },
        allOfRefs: {
          allOf: [
            { $ref: "#/components/schemas/OpenItems" },
            { $ref: "#/components/schemas/ArrItems" },
          ],
        },
        allOfElems: {
          type: "array",
          allOf: [{ items: {} }, { items: { type: "array" } }],
        },
      },
      [
        { param: "allOfArrSecond", value: { items: [] }, sent: '{"items":[]}' },
        { param: "allOfArrFirst", value: { items: [] }, sent: '{"items":[]}' },
        { param: "allOfObj", value: { items: {} }, sent: '{"items":{}}' },
        { param: "allOfRefs", value: { items: [] }, sent: '{"items":[]}' },
        { param: "allOfElems", value: [[]], sent: "[[]]" },
      ],
      { OpenItems: O, ArrItems: A },
    );
  }, 60_000);

  test("TASK-11 siblings: member named in properties, additionalProperties or items and a sibling combinator", async () => {
    await runTask11Cases(
      "sibs",
      {
        propsAnyOf: {
          type: "object",
          properties: { items: {} },
          anyOf: [{ properties: { items: { type: "array" } } }],
        },
        propsAllOf: {
          type: "object",
          properties: { items: {} },
          allOf: [{ properties: { items: { type: "array" } } }],
        },
        propsOneOf: {
          type: "object",
          properties: { kind: { type: "string" }, items: {} },
          oneOf: [
            {
              properties: { kind: { const: "list" }, items: { type: "array" } },
              required: ["kind"],
            },
            {
              properties: { kind: { const: "map" }, items: { type: "object" } },
              required: ["kind"],
            },
          ],
        },
        addlAllOf: {
          type: "object",
          additionalProperties: {},
          allOf: [{ properties: { items: { type: "array" } } }],
        },
        itemsAnyOf: {
          type: "array",
          items: {},
          anyOf: [{ items: { type: "array" } }],
        },
      },
      [
        { param: "propsAnyOf", value: { items: [] }, sent: '{"items":[]}' },
        { param: "propsAllOf", value: { items: [] }, sent: '{"items":[]}' },
        {
          param: "propsOneOf",
          value: { kind: "list", items: [] },
          sent: '{"items":[],"kind":"list"}',
        },
        {
          param: "propsOneOf",
          value: { kind: "map", items: {} },
          sent: '{"items":{},"kind":"map"}',
        },
        { param: "addlAllOf", value: { items: [] }, sent: '{"items":[]}' },
        { param: "itemsAnyOf", value: [[]], sent: "[[]]" },
      ],
    );
  }, 60_000);

  test("TASK-11 conditionals: if/then/else and schema-form dependencies", async () => {
    const ifThenSchema: unknown = JSON.parse(
      '{"type":"object","properties":{"kind":{"type":"string"},"items":{}},"if":{"properties":{"kind":{"const":"list"}},"required":["kind"]},"then":{"properties":{"items":{"type":"array"}}},"else":{"properties":{"items":{"type":"object"}}}}',
    );
    const ifElseSchema: unknown = JSON.parse(
      '{"type":"object","properties":{"kind":{"type":"string"},"items":{}},"if":{"properties":{"kind":{"const":"map"}},"required":["kind"]},"then":{"properties":{"items":{"type":"object"}}},"else":{"properties":{"items":{"type":"array"}}}}',
    );
    await runTask11Cases(
      "cond",
      {
        ifThen: ifThenSchema,
        ifElse: ifElseSchema,
        depSchema: {
          type: "object",
          properties: { kind: { type: "string" }, items: {} },
          dependencies: {
            kind: { properties: { items: { type: "array" } } },
          },
        },
      },
      [
        {
          param: "ifThen",
          value: { kind: "list", items: [] },
          sent: '{"items":[],"kind":"list"}',
        },
        {
          param: "ifThen",
          value: { kind: "map", items: {} },
          sent: '{"items":{},"kind":"map"}',
        },
        {
          param: "ifElse",
          value: { kind: "list", items: [] },
          sent: '{"items":[],"kind":"list"}',
        },
        {
          param: "ifElse",
          value: { kind: "map", items: {} },
          sent: '{"items":{},"kind":"map"}',
        },
        {
          param: "depSchema",
          value: { kind: "list", items: [] },
          sent: '{"items":[],"kind":"list"}',
        },
        { param: "depSchema", value: { items: [] }, sent: '{"items":{}}' },
      ],
    );
  }, 60_000);

  test("TASK-11 guaranteed: shapes guaranteed previously keep their exact bytes", async () => {
    await runTask11Cases(
      "guar",
      {
        props: {
          type: "object",
          properties: { items: { type: "array" }, dict: { type: "object" } },
        },
        addlArr: { type: "object", additionalProperties: { type: "array" } },
        addlObj: { type: "object", additionalProperties: { type: "object" } },
        itemsArr: { type: "array", items: { type: "array" } },
        itemsObj: { type: "array", items: { type: "object" } },
        tuple: {
          type: "array",
          items: [{ type: "string" }, { type: "array" }, { type: "object" }],
        },
        addlItems: {
          type: "array",
          items: [{ type: "string" }],
          additionalItems: { type: "array" },
        },
        holder: { $ref: "#/components/schemas/Holder" },
        list: { $ref: "#/components/schemas/List" },
        node: { $ref: "#/components/schemas/Node" },
        open: { type: "object" },
      },
      [
        { param: "props", value: { items: [], dict: {} }, sent: '{"dict":{},"items":[]}' },
        { param: "addlArr", value: { x: [] }, sent: '{"x":[]}' },
        { param: "addlObj", value: { x: {} }, sent: '{"x":{}}' },
        { param: "itemsArr", value: [[]], sent: "[[]]" },
        { param: "itemsObj", value: [{}], sent: "[{}]" },
        { param: "tuple", value: ["a", [], {}], sent: '["a",[],{}]' },
        { param: "addlItems", value: ["a", []], sent: '["a",[]]' },
        { param: "holder", value: { items: [], dict: {} }, sent: '{"dict":{},"items":[]}' },
        { param: "list", value: [], sent: "[]" },
        {
          param: "node",
          value: { children: [{ children: [{ children: [] }] }] },
          sent: '{"children":[{"children":[{"children":[]}]}]}',
        },
        { param: "open", value: { x: [] }, sent: '{"x":{}}' },
      ],
      {
        Holder: {
          type: "object",
          properties: {
            items: { $ref: "#/components/schemas/List" },
            dict: { type: "object" },
          },
        },
        List: { type: "array" },
        Node: {
          type: "object",
          properties: {
            children: {
              type: "array",
              items: { $ref: "#/components/schemas/Node" },
            },
          },
        },
      },
    );
  }, 60_000);
});
