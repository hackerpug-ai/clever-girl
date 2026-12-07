import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { initTRPC } from "@trpc/server";
import { z } from "zod";
import {
  OpenRpcValidationError,
  parseOpenRpcDocument,
  parseOpenRpcJson,
} from "../../rex-codegen/src/openrpc.ts";
import * as pkgIndex from "../src/index.ts";
import {
  emitOpenRpc,
  emitOpenRpcFromFile,
  type OpenRpcDocument,
  OpenRpcTranslationError,
} from "../src/openrpc-emitter.ts";
import {
  readTrpcRouterForOpenRpc,
  TRPC_ERROR_CODE_HTTP_STATUS,
  unwrapTrpcOpenApiDocument,
} from "../src/trpc-openapi.ts";
import {
  HONO_SERVICE_INFO,
  honoApp,
  startHonoLoopbackServer,
  startTrpcLoopbackServer,
  TRPC_SERVICE_AUTH_SCHEMES,
  TRPC_SERVICE_INFO,
  trpcRouter,
} from "./fixtures/loopback-services.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "..", "..");
const CLI_PATH = path.join(PACKAGE_ROOT, "src", "cli.ts");
const LINTER_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "openrpc-linter");
const RULES_PATH = path.join(REPO_ROOT, "openrpc", "rules.yml");
const OPENRPC_FIXTURES_DIR = path.join(REPO_ROOT, "openrpc", "fixtures");
const TEST_FIXTURES_DIR = path.join(import.meta.dir, "fixtures");
const IDENTITY_OPENAPI_PATH = path.join(TEST_FIXTURES_DIR, "identity.openapi.json");
const TRPC_OPENAPI_PATH = path.join(TEST_FIXTURES_DIR, "trpc-openapi-3.1.1.json");
const LOOPBACK_SERVICES_PATH = path.join(TEST_FIXTURES_DIR, "loopback-services.ts");

type CmdResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

async function runCmd(
  cmd: readonly string[],
  cwd = REPO_ROOT,
  timeoutMs = 60_000,
): Promise<CmdResult> {
  const controller = new AbortController();
  const proc = Bun.spawn([...cmd], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    signal: controller.signal,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function lintAndValidateWithStrictReader(
  jsonText: string,
  label: string,
): Promise<{
  readonly document: OpenRpcDocument;
  readonly diagnostics: readonly (readonly [string, string])[];
}> {
  const parsedStrict = parseOpenRpcJson(jsonText);
  expect(parsedStrict.openrpc).toBe("1.4.1");

  const exists = await Bun.file(LINTER_BIN).exists();
  if (!exists) {
    throw new Error(`Missing pinned openrpc-linter binary at ${LINTER_BIN}`);
  }

  let pairs: (readonly [string, string])[] = [];
  await withTempDir(`openrpc-check-${label}-`, async (dir) => {
    const filePath = path.join(dir, `${label}.openrpc.json`);
    await Bun.write(filePath, jsonText);

    const valRes = await runCmd([LINTER_BIN, "validate", filePath]);
    expect({
      label,
      step: "validate",
      exitCode: valRes.exitCode,
      stderr: valRes.stderr,
      stdout: valRes.stdout,
    }).toMatchObject({ exitCode: 0 });

    const lintRes = await runCmd([
      LINTER_BIN,
      "lint",
      filePath,
      "-r",
      RULES_PATH,
      "--format",
      "json",
    ]);
    expect({
      label,
      step: "lint",
      exitCode: lintRes.exitCode,
      stderr: lintRes.stderr,
    }).toMatchObject({ exitCode: 0 });

    const rawDiagnostics: unknown = JSON.parse(lintRes.stdout.trim()) ?? [];
    expect(Array.isArray(rawDiagnostics)).toBe(true);
    pairs = (rawDiagnostics as Array<{ ruleId?: unknown; severity?: unknown }>).map((d) => [
      String(d.ruleId ?? ""),
      String(d.severity ?? ""),
    ]);
  });

  return {
    document: JSON.parse(jsonText) as OpenRpcDocument,
    diagnostics: pairs,
  };
}

async function assertPassesLinterAndStrictReader(
  jsonText: string,
  label: string,
): Promise<OpenRpcDocument> {
  const { document, diagnostics } = await lintAndValidateWithStrictReader(jsonText, label);
  expect(diagnostics).toEqual([]);
  return document;
}

function makeWidgetsRestWithErrorDoc(): Record<string, unknown> {
  return {
    openapi: "3.1.1",
    info: { title: "Widgets", version: "1.0.0" },
    paths: {
      "/widgets": {
        get: {
          operationId: "getWidgets",
          summary: "Get widgets",
          description: "Read widgets from the REST endpoint",
          responses: {
            "200": {
              description: "Widgets",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      result: {
                        type: "object",
                        properties: {
                          data: { type: "array", items: { type: "string" } },
                        },
                        required: ["data"],
                      },
                    },
                    required: ["result"],
                  },
                },
              },
            },
            "400": {
              description: "Bad request",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      error: {
                        type: "object",
                        properties: {
                          code: { type: "string" },
                          message: { type: "string" },
                          data: { type: "object" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function expectTranslationError(fn: () => unknown): OpenRpcTranslationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(OpenRpcTranslationError);
    return error as OpenRpcTranslationError;
  }
  throw new Error("Expected OpenRpcTranslationError to be thrown, but translation succeeded");
}

function makeBaseOpenApiDoc(
  paths: Record<string, unknown>,
  extra?: {
    readonly openapi?: string;
    readonly components?: Record<string, unknown>;
    readonly servers?: readonly Record<string, unknown>[];
    readonly security?: readonly Record<string, readonly string[]>[];
  },
): Record<string, unknown> {
  return {
    openapi: extra?.openapi ?? "3.1.0",
    info: {
      title: "Rule Fixture",
      description: "Minimal OpenAPI fixture for OpenRPC translation rules.",
      version: "1.0.0",
    },
    ...(extra?.servers !== undefined ? { servers: extra.servers } : {}),
    ...(extra?.security !== undefined ? { security: extra.security } : {}),
    paths,
    ...(extra?.components !== undefined ? { components: extra.components } : {}),
  };
}

describe("AC-1: Translation goldens and per-rule pinned goldens/refusals", () => {
  test("emit-openrpc CLI and emitOpenRpc() produce byte-identical goldens on two runs matching openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json and pass T1 reader + negative cases", async () => {
    const identityOpenApi = (await Bun.file(IDENTITY_OPENAPI_PATH).json()) as Record<
      string,
      unknown
    >;

    // Programmatic emitOpenRpc() on two consecutive runs for all three sources.
    const idRun1 = emitOpenRpc({ kind: "openapi", document: identityOpenApi });
    const idRun2 = emitOpenRpc({ kind: "openapi", document: identityOpenApi });
    expect(idRun1.json).toBe(idRun2.json);

    const honoRun1 = emitOpenRpc({
      kind: "openapi-app",
      app: honoApp,
      info: HONO_SERVICE_INFO,
    });
    const honoRun2 = emitOpenRpc({
      kind: "openapi-app",
      app: honoApp,
      info: HONO_SERVICE_INFO,
    });
    expect(honoRun1.json).toBe(honoRun2.json);

    const trpcRun1 = emitOpenRpc(
      {
        kind: "trpc",
        router: trpcRouter,
        info: TRPC_SERVICE_INFO,
      },
      { authSchemes: TRPC_SERVICE_AUTH_SCHEMES },
    );
    const trpcRun2 = emitOpenRpc(
      {
        kind: "trpc",
        router: trpcRouter,
        info: TRPC_SERVICE_INFO,
      },
      { authSchemes: TRPC_SERVICE_AUTH_SCHEMES },
    );
    expect(trpcRun1.json).toBe(trpcRun2.json);

    // Byte-for-byte equality with committed openrpc/fixtures/*.openrpc.json.
    const goldenIdentity = await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "identity.openrpc.json"),
    ).text();
    const goldenHono = await Bun.file(path.join(OPENRPC_FIXTURES_DIR, "hono.openrpc.json")).text();
    const goldenTrpc = await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "trpc-router.openrpc.json"),
    ).text();

    expect(idRun1.json).toBe(goldenIdentity);
    expect(honoRun1.json).toBe(goldenHono);
    expect(trpcRun1.json).toBe(goldenTrpc);

    // CLI `emit-openrpc` produces byte-identical output on two runs (and passes `--check`).
    await withTempDir("emit-openrpc-cli-", async (dir) => {
      const idOut = path.join(dir, "identity.openrpc.json");
      const honoOut = path.join(dir, "hono.openrpc.json");
      const trpcOut = path.join(dir, "trpc-router.openrpc.json");

      for (let run = 0; run < 2; run += 1) {
        const cliId = await runCmd([
          "bun",
          CLI_PATH,
          "emit-openrpc",
          "--kind",
          "openapi",
          "--input",
          IDENTITY_OPENAPI_PATH,
          "--out",
          idOut,
        ]);
        expect({ run, step: "identity", ...cliId }).toMatchObject({ exitCode: 0 });
        expect(await Bun.file(idOut).text()).toBe(goldenIdentity);

        const cliHono = await runCmd([
          "bun",
          CLI_PATH,
          "emit-openrpc",
          "--kind",
          "openapi",
          "--input",
          LOOPBACK_SERVICES_PATH,
          "--export",
          "honoApp",
          "--title",
          HONO_SERVICE_INFO.title,
          "--doc-version",
          HONO_SERVICE_INFO.version,
          "--description",
          HONO_SERVICE_INFO.description,
          "--out",
          honoOut,
        ]);
        expect({ run, step: "hono", ...cliHono }).toMatchObject({ exitCode: 0 });
        expect(await Bun.file(honoOut).text()).toBe(goldenHono);

        const cliTrpc = await runCmd([
          "bun",
          CLI_PATH,
          "emit-openrpc",
          "--kind",
          "trpc",
          "--input",
          LOOPBACK_SERVICES_PATH,
          "--export",
          "trpcRouter",
          "--title",
          TRPC_SERVICE_INFO.title,
          "--doc-version",
          TRPC_SERVICE_INFO.version,
          "--description",
          TRPC_SERVICE_INFO.description,
          "--auth-scheme",
          "bearer",
          "--out",
          trpcOut,
        ]);
        expect({ run, step: "trpc", ...cliTrpc }).toMatchObject({ exitCode: 0 });
        expect(await Bun.file(trpcOut).text()).toBe(goldenTrpc);
      }

      // --check passes when up to date and fails on drift.
      const checkOk = await runCmd([
        "bun",
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "openapi",
        "--input",
        IDENTITY_OPENAPI_PATH,
        "--out",
        idOut,
        "--check",
      ]);
      expect(checkOk.exitCode).toBe(0);

      await Bun.write(idOut, "{}\n");
      const checkDrift = await runCmd([
        "bun",
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "openapi",
        "--input",
        IDENTITY_OPENAPI_PATH,
        "--out",
        idOut,
        "--check",
      ]);
      expect(checkDrift.exitCode).toBe(1);
      expect(await Bun.file(idOut).text()).toBe("{}\n");
      expect(checkDrift.stderr).toBe(`OpenRPC drift detected: ${idOut}\n`);
      expect(checkDrift.stdout).toBe("");
    });

    // All three regenerated goldens pass T1's strict reader and openrpc-linter validate + lint.
    await assertPassesLinterAndStrictReader(goldenIdentity, "golden-identity");
    await assertPassesLinterAndStrictReader(goldenHono, "golden-hono");
    await assertPassesLinterAndStrictReader(goldenTrpc, "golden-trpc");

    // T1 negative-cases.json still passes under T1's reader.
    const negFixture = (await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "negative-cases.json"),
    ).json()) as {
      readonly validate_failures: readonly {
        readonly id: string;
        readonly readerExpects: string;
        readonly document: unknown;
      }[];
      readonly lint_failures: readonly {
        readonly id: string;
        readonly readerExpects: string;
        readonly document: unknown;
      }[];
      readonly reader_only_failures: readonly { readonly id: string; readonly document: unknown }[];
    };
    for (const item of negFixture.reader_only_failures) {
      expect(() => parseOpenRpcDocument(item.document)).toThrow(OpenRpcValidationError);
    }
    for (const item of [...negFixture.validate_failures, ...negFixture.lint_failures]) {
      if (item.readerExpects === "reject") {
        expect(() => parseOpenRpcDocument(item.document)).toThrow(OpenRpcValidationError);
      } else {
        expect(parseOpenRpcDocument(item.document).methods.length).toBeGreaterThan(0);
      }
    }

    // Confirm the real loopback Hono and tRPC fixture servers handle live requests matching the contracts.
    const honoServer = startHonoLoopbackServer();
    const trpcServer = startTrpcLoopbackServer();
    try {
      const listRes = await fetch(`${honoServer.url}/items`);
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as Array<{ id: string }>;
      expect(listBody.length).toBeGreaterThan(0);

      const delRes = await fetch(`${honoServer.url}/items/${listBody[0]?.id ?? "item-1"}`, {
        method: "DELETE",
      });
      expect(delRes.status).toBe(204);
      expect(honoServer.requestCount()).toBe(2);

      const trpcListRes = await fetch(`${trpcServer.url}/list_agents`);
      expect(trpcListRes.status).toBe(200);
      const trpcListBody = (await trpcListRes.json()) as {
        result?: { data?: { count?: number } };
      };
      expect(trpcListBody.result?.data?.count).toBe(1);

      const trpcCreateRes = await fetch(`${trpcServer.url}/notes.create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "loopback-smoke" }),
      });
      expect(trpcCreateRes.status).toBe(200);
      const trpcCreateBody = (await trpcCreateRes.json()) as {
        result?: { data?: { id?: string } };
      };
      expect(trpcCreateBody.result?.data?.id).toBe("note-1");
      expect(trpcServer.requestCount()).toBe(2);

      console.log(
        `AC-1 observation: emit-openrpc CLI (${CLI_PATH}) + emitOpenRpc() matched openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json byte-for-byte across 2 runs; loopback Hono (${honoServer.url}, requests=${honoServer.requestCount()}) + tRPC (${trpcServer.url}, requests=${trpcServer.requestCount()}) live; T1 reader + ${negFixture.reader_only_failures.length + negFixture.validate_failures.length + negFixture.lint_failures.length} negative cases verified`,
      );
    } finally {
      honoServer.stop();
      trpcServer.stop();
    }
  }, 60_000);

  test("pins one small golden or one refusal for all 13 rules across AC2-AC4", async () => {
    // 1. A 204 -> result schema { type: "null" }
    const doc204 = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc({
        "/widgets/{id}": {
          delete: {
            operationId: "deleteWidget",
            summary: "Delete widget",
            description: "Delete a widget with HTTP 204.",
            parameters: [
              {
                name: "id",
                in: "path",
                required: true,
                schema: { type: "string", minLength: 1 },
              },
            ],
            responses: {
              "204": { description: "Widget deleted." },
              "404": { description: "Not found" },
            },
          },
        },
      }),
    });
    const checked204 = await assertPassesLinterAndStrictReader(doc204.json, "rule-204");
    expect(checked204.methods[0]?.result.schema).toEqual({ type: "null" });

    // 2. A 3.0 nullable (primitive, enum, $ref, no-type)
    const docNullable = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc(
        {
          "/records": {
            get: {
              operationId: "getRecord",
              summary: "Get nullable record",
              description: "Exercises OpenAPI 3.0 nullable conversion.",
              responses: {
                "200": {
                  description: "Record response.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        properties: {
                          label: { type: "string", nullable: true },
                          state: { type: "string", enum: ["on", "off"], nullable: true },
                          tag: { $ref: "#/components/schemas/Tag", nullable: true },
                          raw: { allOf: [{ type: "object" }], nullable: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        {
          openapi: "3.0.3",
          components: {
            schemas: {
              Tag: { type: "string", minLength: 1 },
            },
          },
        },
      ),
    });
    const checkedNullable = await assertPassesLinterAndStrictReader(
      docNullable.json,
      "rule-nullable",
    );
    const nullableProps = (
      checkedNullable.methods[0]?.result.schema as
        | { properties?: Record<string, unknown> }
        | undefined
    )?.properties;
    expect(nullableProps?.label).toEqual({ type: ["string", "null"] });
    expect(nullableProps?.state).toEqual({
      anyOf: [{ type: "string", enum: ["on", "off"] }, { type: "null" }],
    });
    expect(nullableProps?.tag).toEqual({
      anyOf: [{ $ref: "#/components/schemas/Tag" }, { type: "null" }],
    });
    expect(nullableProps?.raw).toEqual({
      anyOf: [{ allOf: [{ type: "object" }] }, { type: "null" }],
    });

    // 3. A 2020-12 tuple (prefixItems -> items[] + additionalItems)
    const docTuple = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc({
        "/coords": {
          get: {
            operationId: "getCoords",
            summary: "Get coordinate tuple",
            description: "Exercises Draft 2020-12 prefixItems conversion.",
            responses: {
              "200": {
                description: "Coordinate pair.",
                content: {
                  "application/json": {
                    schema: {
                      type: "array",
                      prefixItems: [{ type: "number" }, { type: "number" }],
                      items: false,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    });
    const checkedTuple = await assertPassesLinterAndStrictReader(docTuple.json, "rule-tuple");
    expect(checkedTuple.methods[0]?.result.schema).toEqual({
      type: "array",
      items: [{ type: "number" }, { type: "number" }],
      additionalItems: false,
    });

    // 4. A recursive Zod type (wrapped recursive schema emits #/definitions/__schema0 -> hoisted!)
    type TreeNode = { label: string; next?: TreeNode };
    const treeNodeSchema: z.ZodType<TreeNode> = z.lazy(() =>
      z.object({
        label: z.string().min(1),
        next: treeNodeSchema.optional(),
      }),
    );
    const tRec = initTRPC.meta<{ title: string; description: string }>().create();
    const recRouter = tRec.router({
      "tree.get": tRec.procedure
        .meta({ title: "Get tree", description: "Return a recursive tree structure." })
        .output(z.object({ root: treeNodeSchema }))
        .query(() => ({ root: { label: "root" } })),
    });
    const docRec = emitOpenRpc({
      kind: "trpc",
      router: recRouter,
      info: { title: "Recursive", version: "1.0.0" },
    });
    expect(docRec.json).not.toContain("#/definitions");
    expect(docRec.json).not.toContain("#/$defs");
    expect(docRec.json).toContain("#/components/schemas/tree_get____schema0");
    const checkedRec = await assertPassesLinterAndStrictReader(docRec.json, "rule-recursive-zod");
    expect(checkedRec.components?.schemas?.tree_get____schema0).toBeDefined();

    // 5. A schema shared by two methods
    const docShared = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc(
        {
          "/alpha": {
            get: {
              operationId: "getAlpha",
              summary: "Get alpha",
              description: "Return shared DTO from alpha.",
              responses: {
                "200": {
                  description: "Alpha DTO.",
                  content: {
                    "application/json": { schema: { $ref: "#/components/schemas/SharedDto" } },
                  },
                },
              },
            },
          },
          "/beta": {
            get: {
              operationId: "getBeta",
              summary: "Get beta",
              description: "Return shared DTO from beta.",
              responses: {
                "200": {
                  description: "Beta DTO.",
                  content: {
                    "application/json": { schema: { $ref: "#/components/schemas/SharedDto" } },
                  },
                },
              },
            },
          },
        },
        {
          components: {
            schemas: {
              SharedDto: {
                type: "object",
                required: ["id"],
                additionalProperties: false,
                properties: { id: { type: "string" } },
              },
            },
          },
        },
      ),
    });
    const checkedShared = await assertPassesLinterAndStrictReader(docShared.json, "rule-shared");
    expect(checkedShared.methods.map((m) => m.name)).toEqual(["getAlpha", "getBeta"]);
    expect(checkedShared.methods[0]?.result.schema).toEqual({
      $ref: "#/components/schemas/SharedDto",
    });
    expect(checkedShared.methods[1]?.result.schema).toEqual({
      $ref: "#/components/schemas/SharedDto",
    });
    expect(checkedShared.components?.schemas?.SharedDto).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    });

    // 6. A body with minProperties (not flattened -> single `body` param)
    const docMinProps = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc({
        "/widgets/{id}": {
          patch: {
            operationId: "patchWidget",
            summary: "Patch widget",
            description: "Patch at least one widget property.",
            parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    minProperties: 1,
                    properties: {
                      name: { type: "string" },
                      count: { type: "integer" },
                    },
                  },
                },
              },
            },
            responses: { "204": { description: "Patched." } },
          },
        },
      }),
    });
    const checkedMinProps = await assertPassesLinterAndStrictReader(
      docMinProps.json,
      "rule-minprops",
    );
    expect(checkedMinProps.methods[0]?.params.map((p) => p.name)).toEqual(["id", "body"]);
    expect(checkedMinProps.methods[0]?.params[1]?.["x-http-in"]).toBe("body");
    expect(
      (checkedMinProps.methods[0]?.params[1]?.schema as Record<string, unknown> | undefined)
        ?.minProperties,
    ).toBe(1);

    // 7. A path/query clash -> refusal naming both locations
    const clashErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/widgets/{id}": {
            get: {
              operationId: "getWidget",
              summary: "Get widget",
              description: "Clashes path and query id.",
              parameters: [
                { name: "id", in: "path", required: true, schema: { type: "string" } },
                { name: "id", in: "query", required: false, schema: { type: "string" } },
              ],
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(clashErr.message).toContain("path");
    expect(clashErr.message).toContain("query");
    expect(clashErr.message).toContain("id");

    // 8. A body-property clash -> body kept whole as `body`
    const docBodyClash = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc({
        "/widgets/{id}": {
          put: {
            operationId: "replaceWidget",
            summary: "Replace widget",
            description: "Body has id property clashing with path param id.",
            parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["id", "name"],
                    properties: {
                      id: { type: "string" },
                      name: { type: "string" },
                    },
                  },
                },
              },
            },
            responses: { "204": { description: "Replaced." } },
          },
        },
      }),
    });
    const checkedBodyClash = await assertPassesLinterAndStrictReader(
      docBodyClash.json,
      "rule-body-clash",
    );
    expect(checkedBodyClash.methods[0]?.params.map((p) => p.name)).toEqual(["id", "body"]);
    expect(checkedBodyClash.methods[0]?.params[1]?.["x-http-in"]).toBe("body");

    // 9. A cookie param -> refusal
    const cookieErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/session": {
            get: {
              operationId: "getSession",
              summary: "Get session",
              description: "Cookie param must be refused.",
              parameters: [{ name: "sid", in: "cookie", schema: { type: "string" } }],
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(cookieErr.message.toLowerCase()).toContain("cookie");

    // 10. A text/plain body -> refusal
    const textPlainErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/notes": {
            post: {
              operationId: "postNote",
              summary: "Post plain text note",
              description: "Non-JSON body must be refused.",
              requestBody: {
                required: true,
                content: {
                  "text/plain": { schema: { type: "string" } },
                },
              },
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(textPlainErr.message).toContain("text/plain");

    // 11. An `rpc.`-prefixed operationId -> refusal
    const rpcPrefixErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/ping": {
            get: {
              operationId: "rpc.ping",
              summary: "Ping",
              description: "Reserved rpc. prefix must fail.",
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(rpcPrefixErr.message).toContain("rpc.");

    // 12. An @trpc/openapi operation with no summary -> refusal naming the operation
    const trpcOpenApiDoc = structuredClone(
      (await Bun.file(TRPC_OPENAPI_PATH).json()) as Record<string, unknown>,
    );
    const getAgentOp = (
      (trpcOpenApiDoc.paths as Record<string, Record<string, Record<string, unknown>>>)[
        "/get_agent"
      ] as Record<string, Record<string, unknown>>
    ).get;
    if (getAgentOp !== undefined) {
      delete getAgentOp.summary;
    }
    const noSummaryErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: trpcOpenApiDoc }, { trpcOpenApi: true }),
    );
    expect(noSummaryErr.message).toContain("get_agent");

    // 13. An unevaluatedProperties schema -> refusal
    const unevalErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/strict": {
            get: {
              operationId: "getStrict",
              summary: "Get strict object",
              description: "unevaluatedProperties must fail.",
              responses: {
                "200": {
                  description: "Strict.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        properties: { a: { type: "string" } },
                        unevaluatedProperties: false,
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      }),
    );
    expect(unevalErr.message).toContain("unevaluatedProperties");
  }, 60_000);
});

describe("AC-2: Document shape, sorting, HTTP verbs, naming, x-http, x-rex-mutating, x-rex-auth", () => {
  test("emits 1.4.1, sorted methods, no servers[], by-name, ordered path/query/header/body, skips HEAD/OPTIONS/TRACE and subscriptions, enforces x-rex-mutating override and rpc. refusal", async () => {
    const doc = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc(
        {
          "/z/{orgId}": {
            head: {
              operationId: "headOrg",
              summary: "Head org",
              description: "Skipped HEAD.",
              responses: { "204": { description: "OK." } },
            },
            options: {
              operationId: "optionsOrg",
              summary: "Options org",
              description: "Skipped OPTIONS.",
              responses: { "204": { description: "OK." } },
            },
            trace: {
              operationId: "traceOrg",
              summary: "Trace org",
              description: "Skipped TRACE.",
              responses: { "204": { description: "OK." } },
            },
            post: {
              operationId: "zSearch",
              summary: "Read-only POST search",
              description: "Explicit x-rex-mutating false overrides POST default.",
              "x-rex-mutating": false,
              security: [{ api_key: [] }],
              parameters: [
                { name: "X-Custom", in: "header", required: false, schema: { type: "string" } },
                { name: "q", in: "query", required: false, schema: { type: "string" } },
                { name: "orgId", in: "path", required: true, schema: { type: "string" } },
              ],
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      required: ["filter"],
                      properties: { filter: { type: "string" } },
                    },
                  },
                },
              },
              responses: {
                "200": {
                  description: "Search results.",
                  content: {
                    "application/json": { schema: { type: "array", items: { type: "string" } } },
                  },
                },
              },
            },
          },
          "/a": {
            get: {
              operationId: "aRead",
              summary: "Read A",
              description: "Default GET is non-mutating.",
              responses: {
                "200": {
                  description: "Read payload.",
                  content: { "application/json": { schema: { type: "string" } } },
                },
              },
            },
            patch: {
              operationId: "mPatch",
              summary: "Patch A",
              description: "Default PATCH is mutating.",
              responses: { "204": { description: "Patched." } },
            },
          },
        },
        {
          servers: [{ url: "https://api.example.com" }],
          components: {
            securitySchemes: { api_key: { type: "http", scheme: "bearer" } },
          },
        },
      ),
    });

    const parsed = await assertPassesLinterAndStrictReader(doc.json, "ac2-shape");
    expect(parsed.openrpc).toBe("1.4.1");
    expect("servers" in parsed).toBe(false);
    expect(parsed.methods.map((m) => m.name)).toEqual(["aRead", "mPatch", "zSearch"]);

    const zSearch = parsed.methods[2];
    expect(zSearch?.paramStructure).toBe("by-name");
    expect(zSearch?.["x-rex-mutating"]).toBe(false);
    expect(zSearch?.["x-rex-auth"]).toEqual(["api_key"]);
    expect(zSearch?.["x-http"]).toEqual({ method: "POST", path: "/z/{orgId}", protocol: "rest" });
    expect(zSearch?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["orgId", "path"],
      ["q", "query"],
      ["X-Custom", "header"],
      ["filter", "body"],
    ]);
    expect(zSearch?.result.description).toBe("Search results.");
    expect(parsed.methods[0]?.["x-rex-mutating"]).toBe(false);
    expect(parsed.methods[1]?.["x-rex-mutating"]).toBe(true);

    // Non-boolean x-rex-mutating fails translation.
    const badMutErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/bad": {
            post: {
              operationId: "badMut",
              summary: "Bad mutating",
              description: "Non-boolean x-rex-mutating must fail.",
              "x-rex-mutating": "false",
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(badMutErr.message).toContain("x-rex-mutating");

    // Invalid operationId (not matching ^[A-Za-z][A-Za-z0-9_]*$) fails translation.
    expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/bad-id": {
            get: {
              operationId: "123-bad",
              summary: "Bad id",
              description: "Invalid operationId must fail.",
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );

    // Credential-bearing OpenAPI servers[].url fails translation without leaking password.
    const credSecret = "super-secret-url-pass-999";
    const credUrlErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc(
          {
            "/ok": {
              get: {
                operationId: "okOp",
                summary: "OK",
                description: "OK op.",
                responses: { "204": { description: "OK." } },
              },
            },
          },
          { servers: [{ url: `https://user:${credSecret}@api.example.com` }] },
        ),
      }),
    );
    expect(credUrlErr.message).not.toContain(credSecret);

    // tRPC subscriptions are skipped; rpc.* procedure fails translation; query=false, mutation=true.
    const t = initTRPC.meta<{ title: string; description: string }>().create();
    const subRouter = t.router({
      events: t.procedure
        .meta({ title: "Events", description: "Subscription should be skipped." })
        .subscription(async function* () {
          yield "tick";
        }),
      ping: t.procedure
        .meta({ title: "Ping", description: "Read-only query." })
        .output(z.object({ ok: z.boolean() }))
        .query(() => ({ ok: true })),
      write: t.procedure
        .meta({ title: "Write", description: "State-changing mutation." })
        .input(z.object({ value: z.string() }))
        .output(z.object({ saved: z.boolean() }))
        .mutation(() => ({ saved: true })),
    });
    const trpcRes = emitOpenRpc({
      kind: "trpc",
      router: subRouter,
      info: { title: "SubTest", version: "1.0.0" },
    });
    const parsedSub = await assertPassesLinterAndStrictReader(trpcRes.json, "ac2-trpc-sub");
    expect(parsedSub.methods.map((m) => m.name)).toEqual(["ping", "write"]);
    expect(parsedSub.methods[0]?.["x-rex-mutating"]).toBe(false);
    expect(parsedSub.methods[0]?.["x-http"]).toEqual({
      method: "GET",
      path: "/ping",
      protocol: "trpc",
    });
    expect(parsedSub.methods[1]?.["x-rex-mutating"]).toBe(true);
    expect(parsedSub.methods[1]?.["x-http"]).toEqual({
      method: "POST",
      path: "/write",
      protocol: "trpc",
    });

    const rpcTrpcRouter = t.router({
      rpc: t.router({
        bad: t.procedure
          .meta({ title: "Bad", description: "Reserved rpc prefix." })
          .query(() => "no"),
      }),
    });
    const rpcTrpcErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "trpc",
        router: rpcTrpcRouter,
        info: { title: "RpcBad", version: "1.0.0" },
      }),
    );
    expect(rpcTrpcErr.message).toContain("rpc.");

    // F-TASK-05-4 regression: a REST endpoint whose JSON response happens to have a { result: { data } }
    // shape without any tRPC source signal must stay protocol: "rest" and preserve its full response schema.
    const restEnvelopeDoc = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc({
        "/widgets": {
          get: {
            operationId: "listWidgets",
            summary: "List widgets",
            description: "List widget IDs from a REST envelope.",
            responses: {
              "200": {
                description: "Widget IDs wrapped in a REST result object.",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      required: ["result"],
                      properties: {
                        result: {
                          type: "object",
                          required: ["data"],
                          properties: {
                            data: { type: "array", items: { type: "string" } },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    });
    const parsedRestEnvelope = await assertPassesLinterAndStrictReader(
      restEnvelopeDoc.json,
      "ac2-rest-envelope",
    );
    expect(parsedRestEnvelope.methods[0]?.["x-http"]).toEqual({
      method: "GET",
      path: "/widgets",
      protocol: "rest",
    });
    expect(parsedRestEnvelope.methods[0]?.result.schema).toEqual({
      type: "object",
      required: ["result"],
      properties: {
        result: {
          type: "object",
          required: ["data"],
          properties: {
            data: { type: "array", items: { type: "string" } },
          },
        },
      },
    });

    // F-TASK-05-6 regression: an OpenAPI 3.1.1 REST endpoint with both a { result: { data } } 200
    // body and an { error: { code, message, data } } 400 body stays protocol: "rest" without the option.
    const widgetsRestDoc = emitOpenRpc({
      kind: "openapi",
      document: makeWidgetsRestWithErrorDoc(),
    });
    const parsedWidgetsRest = await assertPassesLinterAndStrictReader(
      widgetsRestDoc.json,
      "ac2-widgets-rest-with-error",
    );
    expect(parsedWidgetsRest.methods[0]?.["x-http"]).toEqual({
      method: "GET",
      path: "/widgets",
      protocol: "rest",
    });
    expect(parsedWidgetsRest.methods[0]?.result.schema).toEqual({
      type: "object",
      required: ["result"],
      properties: {
        result: {
          type: "object",
          required: ["data"],
          properties: {
            data: { type: "array", items: { type: "string" } },
          },
        },
      },
    });

    console.log(
      "AC-2 observation: verified OpenAPI + tRPC document shape, sorting, param ordering, x-http (including REST result.data and error-envelope preservation without trpcOpenApi), x-rex-mutating, x-rex-auth, verb/subscription skipping, and rpc. refusal",
    );
  }, 60_000);
});

describe("AC-3: Draft-07 conversion, definitions/$defs hoisting, collision detection, and open results", () => {
  test("hoists definitions/$defs to <method>__<name>, rewrites all refs, rejects conflicting hoisted names, converts 3.0 bounds/nullable/tuples, strips non-Draft-07 annotations, refuses forbidden keywords, and opens result schemas at every depth", async () => {
    // Hoisting + OpenAPI 3.0 boolean exclusiveMinimum/Maximum + stripping $schema/discriminator/xml/externalDocs/example + nested additionalProperties:false opening.
    const doc = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc(
        {
          "/metrics": {
            post: {
              operationId: "recordMetric",
              summary: "Record metric",
              description: "Tests Draft-07 schema conversion and hoisting.",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: {
                      $schema: "https://json-schema.org/draft/2020-12/schema",
                      type: "object",
                      required: ["score", "pair"],
                      $defs: {
                        Score: {
                          type: "number",
                          minimum: 0,
                          exclusiveMinimum: true,
                          maximum: 100,
                          exclusiveMaximum: true,
                          example: 42,
                          xml: { name: "score" },
                          externalDocs: { url: "https://example.com/score" },
                        },
                      },
                      properties: {
                        score: { $ref: "#/$defs/Score" },
                        pair: {
                          type: "array",
                          prefixItems: [{ type: "string" }, { type: "integer" }],
                          items: { type: "boolean" },
                        },
                      },
                    },
                  },
                },
              },
              responses: {
                "200": {
                  description: "Recorded metric.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        additionalProperties: false,
                        discriminator: { propertyName: "kind" },
                        example: { kind: "ok" },
                        properties: {
                          nested: {
                            type: "object",
                            additionalProperties: false,
                            properties: {
                              leaf: {
                                type: "object",
                                additionalProperties: false,
                                properties: { value: { type: "string" } },
                              },
                            },
                          },
                          shared: { $ref: "#/components/schemas/Envelope" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        {
          components: {
            schemas: {
              Envelope: {
                type: "object",
                additionalProperties: false,
                properties: {
                  inner: {
                    type: "object",
                    additionalProperties: false,
                    properties: { ok: { type: "boolean" } },
                  },
                },
              },
            },
          },
        },
      ),
    });

    const parsed = await assertPassesLinterAndStrictReader(doc.json, "ac3-draft07");
    expect(doc.json).not.toContain("#/$defs");
    expect(doc.json).not.toContain("#/definitions");
    expect(doc.json).not.toContain('"$schema"');
    expect(doc.json).not.toContain('"discriminator"');
    expect(doc.json).not.toContain('"xml"');
    expect(doc.json).not.toContain('"externalDocs"');
    expect(doc.json).not.toContain('"example"');
    expect(doc.json).not.toContain('"additionalProperties": false');

    expect(parsed.components?.schemas?.recordMetric__Score).toEqual({
      type: "number",
      exclusiveMinimum: 0,
      exclusiveMaximum: 100,
    });
    expect(parsed.components?.schemas?.Envelope).toEqual({
      type: "object",
      properties: {
        inner: {
          type: "object",
          properties: { ok: { type: "boolean" } },
        },
      },
    });
    expect(parsed.methods[0]?.params[0]?.schema).toEqual({
      $ref: "#/components/schemas/recordMetric__Score",
    });
    expect(parsed.methods[0]?.params[1]?.schema).toEqual({
      type: "array",
      items: [{ type: "string" }, { type: "integer" }],
      additionalItems: { type: "boolean" },
    });

    // Hoisted name collision with a different schema fails translation naming both.
    const collisionErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc(
          {
            "/collide": {
              post: {
                operationId: "collide",
                summary: "Collide hoisted schema",
                description: "Hoisted collide__Item conflicts with existing component schema.",
                requestBody: {
                  required: true,
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        $defs: {
                          Item: { type: "integer" },
                        },
                        properties: {
                          item: { $ref: "#/$defs/Item" },
                        },
                      },
                    },
                  },
                },
                responses: {
                  "200": {
                    description: "Conflicting component.",
                    content: {
                      "application/json": {
                        schema: { $ref: "#/components/schemas/collide__Item" },
                      },
                    },
                  },
                },
              },
            },
          },
          {
            components: {
              schemas: {
                collide__Item: { type: "string" },
              },
            },
          },
        ),
      }),
    );
    expect(collisionErr.message).toContain("collide__Item");
    expect(collisionErr.message).toContain("collide");

    // Forbidden keywords: unevaluatedProperties, $dynamicRef, $anchor, $id all fail translation.
    for (const [kw, schema] of [
      ["unevaluatedProperties", { type: "object", unevaluatedProperties: false }],
      ["$dynamicRef", { $dynamicRef: "#meta" }],
      ["$anchor", { type: "string", $anchor: "my_anchor" }],
      ["$id", { type: "string", $id: "https://example.com/s.json" }],
    ] as const) {
      const err = expectTranslationError(() =>
        emitOpenRpc({
          kind: "openapi",
          document: makeBaseOpenApiDoc({
            "/forbid": {
              get: {
                operationId: "forbid",
                summary: "Forbid keyword",
                description: `Must fail on ${kw}.`,
                responses: {
                  "200": {
                    description: "Forbidden.",
                    content: { "application/json": { schema } },
                  },
                },
              },
            },
          }),
        }),
      );
      expect(err.message).toContain(kw);
    }

    // YAML input via Bun.YAML.parse works in openapi-text mode.
    const yamlText = [
      'openapi: "3.1.0"',
      "info:",
      '  title: "YAML Service"',
      '  version: "1.0.0"',
      "paths:",
      "  /ping:",
      "    get:",
      '      operationId: "ping"',
      '      summary: "Ping YAML"',
      '      description: "Ping parsed from YAML."',
      "      responses:",
      '        "200":',
      '          description: "Pong."',
      "          content:",
      "            application/json:",
      "              schema:",
      '                type: "string"',
    ].join("\n");
    const yamlRes = emitOpenRpc({ kind: "openapi-text", text: yamlText, format: "yaml" });
    const parsedYaml = await assertPassesLinterAndStrictReader(yamlRes.json, "ac3-yaml");
    expect(parsedYaml.methods[0]?.name).toBe("ping");

    // F-TASK-05-1: Closed OpenAPI components shared between a request body and a 200 result
    // must keep the input component closed while the result resolves to an opened representation.
    const sharedClosedDoc = emitOpenRpc({
      kind: "openapi",
      document: makeBaseOpenApiDoc(
        {
          "/shared-closed": {
            post: {
              operationId: "echoSharedClosed",
              summary: "Echo shared closed payload",
              description: "Uses the same closed component in request body and 200 result.",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ClosedPayload" },
                  },
                },
              },
              responses: {
                "200": {
                  description: "Echoed payload.",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ClosedPayload" },
                    },
                  },
                },
              },
            },
          },
          "/shared-recursive": {
            post: {
              operationId: "echoSharedTree",
              summary: "Echo shared recursive tree",
              description: "Uses the same closed recursive component in request and result.",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ClosedTree" },
                  },
                },
              },
              responses: {
                "200": {
                  description: "Echoed tree.",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ClosedTree" },
                    },
                  },
                },
              },
            },
          },
          "/result-only": {
            get: {
              operationId: "getResultOnly",
              summary: "Get result-only component",
              description: "References a result-only component that keeps its exact pointer.",
              responses: {
                "200": {
                  description: "Result-only payload.",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ResultOnlyWrapper" },
                    },
                  },
                },
              },
            },
          },
        },
        {
          components: {
            schemas: {
              ClosedChild: {
                type: "object",
                additionalProperties: false,
                properties: {
                  code: { type: "string" },
                },
                required: ["code"],
              },
              ClosedPayload: {
                type: "object",
                minProperties: 1,
                additionalProperties: false,
                properties: {
                  name: { type: "string" },
                  meta: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      tag: { type: "string" },
                    },
                  },
                  child: { $ref: "#/components/schemas/ClosedChild" },
                },
              },
              ClosedTree: {
                type: "object",
                minProperties: 1,
                additionalProperties: false,
                properties: {
                  label: { type: "string" },
                  next: { $ref: "#/components/schemas/ClosedTree" },
                },
              },
              ResultOnlyWrapper: {
                type: "object",
                additionalProperties: false,
                properties: {
                  ok: { type: "boolean" },
                  child: { $ref: "#/components/schemas/ClosedChild" },
                },
                required: ["ok"],
              },
            },
          },
        },
      ),
    });
    const parsedSharedClosed = await assertPassesLinterAndStrictReader(
      sharedClosedDoc.json,
      "ac3-shared-closed",
    );
    const sharedSchemas = parsedSharedClosed.components?.schemas ?? {};
    const resolveComponentRef = (
      schema: Record<string, unknown> | boolean | undefined,
    ): Record<string, unknown> => {
      expect(typeof schema === "object" && schema !== null && typeof schema.$ref === "string").toBe(
        true,
      );
      const ref = (schema as { $ref: string }).$ref;
      expect(ref.startsWith("#/components/schemas/")).toBe(true);
      const name = ref.slice("#/components/schemas/".length);
      const target = sharedSchemas[name];
      expect(typeof target === "object" && target !== null).toBe(true);
      return target as Record<string, unknown>;
    };

    const echoShared = parsedSharedClosed.methods.find((m) => m.name === "echoSharedClosed");
    expect(echoShared?.params.map((p) => p.name)).toEqual(["body"]);
    expect(echoShared?.params[0]?.schema).toEqual({
      $ref: "#/components/schemas/ClosedPayload",
    });
    const inputPayload = resolveComponentRef(echoShared?.params[0]?.schema);
    expect(inputPayload.minProperties).toBe(1);
    expect(inputPayload.additionalProperties).toBe(false);
    expect(
      (inputPayload.properties as Record<string, Record<string, unknown>>).meta
        ?.additionalProperties,
    ).toBe(false);
    const inputChild = resolveComponentRef(
      (inputPayload.properties as Record<string, Record<string, unknown>>).child,
    );
    expect(inputChild.additionalProperties).toBe(false);

    const outputPayload = resolveComponentRef(echoShared?.result.schema);
    expect(outputPayload.minProperties).toBe(1);
    expect(outputPayload.additionalProperties).toBeUndefined();
    expect(
      (outputPayload.properties as Record<string, Record<string, unknown>>).meta
        ?.additionalProperties,
    ).toBeUndefined();
    const outputChild = resolveComponentRef(
      (outputPayload.properties as Record<string, Record<string, unknown>>).child,
    );
    expect(outputChild.additionalProperties).toBeUndefined();
    expect(echoShared?.result.schema).not.toEqual(echoShared?.params[0]?.schema);

    const echoTree = parsedSharedClosed.methods.find((m) => m.name === "echoSharedTree");
    expect(echoTree?.params[0]?.schema).toEqual({ $ref: "#/components/schemas/ClosedTree" });
    const inputTree = resolveComponentRef(echoTree?.params[0]?.schema);
    expect(inputTree.additionalProperties).toBe(false);
    expect((inputTree.properties as Record<string, Record<string, unknown>>).next).toEqual({
      $ref: "#/components/schemas/ClosedTree",
    });

    const outputTree = resolveComponentRef(echoTree?.result.schema);
    expect(outputTree.additionalProperties).toBeUndefined();
    expect((outputTree.properties as Record<string, unknown>).next).toEqual(
      echoTree?.result.schema,
    );

    const resultOnlyMethod = parsedSharedClosed.methods.find((m) => m.name === "getResultOnly");
    expect(resultOnlyMethod?.result.schema).toEqual({
      $ref: "#/components/schemas/ResultOnlyWrapper",
    });
    const resultOnlyObj = resolveComponentRef(resultOnlyMethod?.result.schema);
    expect(resultOnlyObj.additionalProperties).toBeUndefined();
    const resultOnlyChild = resolveComponentRef(
      (resultOnlyObj.properties as Record<string, Record<string, unknown>>).child,
    );
    expect(resultOnlyChild.additionalProperties).toBeUndefined();
    expect((sharedSchemas.ClosedChild as Record<string, unknown>).additionalProperties).toBe(false);

    console.log(
      "AC-3 observation: verified Draft-07 conversion, hoisting, collision refusal, forbidden keywords, result opening (preserving closed shared input components), and YAML parsing against T1 strict reader + openrpc-linter",
    );
  }, 60_000);
});

describe("AC-4: Params, body flattening, reserved headers, results, errors, and sanitized excerpts", () => {
  test("preserves body on dependencies/patternProperties, strips reserved headers before schema read, merges 2xx in order, emits closed ErrorObjects, maps tRPC meta.errors, and sanitizes rejected excerpts", async () => {
    // Reserved headers (Authorization, Accept, Content-Type, module-managed X-Tenant) stripped in any case BEFORE reading schema (even invalid schema on Authorization).
    const doc = emitOpenRpc(
      {
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/records": {
            post: {
              operationId: "upsertRecord",
              summary: "Upsert record",
              description:
                "Tests header stripping, multi-2xx anyOf, and explicit vs wildcard errors.",
              parameters: [
                {
                  name: "AuThOrIzAtIoN",
                  in: "header",
                  required: true,
                  schema: { unevaluatedProperties: false },
                },
                {
                  name: "ACCEPT",
                  in: "header",
                  required: false,
                  schema: { $id: "should-never-be-read" },
                },
                {
                  name: "content-type",
                  in: "header",
                  required: false,
                  schema: { $anchor: "ignored" },
                },
                {
                  name: "x-tenant",
                  in: "header",
                  required: true,
                  schema: { $dynamicRef: "#ignored" },
                },
                {
                  name: "X-Trace-Id",
                  in: "header",
                  required: false,
                  schema: { type: "string", minLength: 1 },
                },
              ],
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: { a: { type: "string" }, b: { type: "string" } },
                      dependencies: { a: ["b"] },
                    },
                  },
                },
              },
              responses: {
                "201": {
                  description: "Created.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        required: ["created"],
                        properties: { created: { type: "boolean" } },
                      },
                    },
                  },
                },
                "200": {
                  description: "Updated.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        required: ["updated"],
                        properties: { updated: { type: "boolean" } },
                      },
                    },
                  },
                },
                "400": { description: "Bad input" },
                "409": { description: "Conflict" },
                "4XX": { description: "Wildcard 4XX ignored" },
                "5XX": { description: "Wildcard 5XX ignored" },
                default: { description: "Default ignored" },
              },
            },
          },
          "/pattern": {
            post: {
              operationId: "postPattern",
              summary: "Post pattern body",
              description: "Body with patternProperties stays whole.",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      patternProperties: { "^x_": { type: "string" } },
                    },
                  },
                },
              },
              responses: { "204": { description: "Accepted." } },
            },
          },
          "/accepted": {
            post: {
              operationId: "acceptWork",
              summary: "Accept work without response content",
              description: "Non-204 success response omitting content yields null result.",
              responses: { "202": { description: "Queued with no body." } },
            },
          },
          "/empty-content": {
            post: {
              operationId: "emptyContent",
              summary: "Success response with empty content map",
              description: "200 response with empty content object yields null result.",
              responses: { "200": { description: "No media declared.", content: {} } },
            },
          },
        }),
      },
      { reservedHeaderNames: ["X-Tenant"] },
    );

    const parsed = await assertPassesLinterAndStrictReader(doc.json, "ac4-params-errors");
    const upsert = parsed.methods.find((m) => m.name === "upsertRecord");
    expect(upsert?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["X-Trace-Id", "header"],
      ["body", "body"],
    ]);
    // 2xx in ascending order: 200 before 201!
    expect(upsert?.result.schema).toEqual({
      anyOf: [
        { type: "object", required: ["updated"], properties: { updated: { type: "boolean" } } },
        { type: "object", required: ["created"], properties: { created: { type: "boolean" } } },
      ],
    });
    // Only explicit 4xx/5xx become closed ErrorObjects; default, 4XX, 5XX produce none.
    expect(upsert?.errors).toEqual([
      { code: 400, message: "Bad input" },
      { code: 409, message: "Conflict" },
    ]);

    const postPattern = parsed.methods.find((m) => m.name === "postPattern");
    expect(postPattern?.params.map((p) => p.name)).toEqual(["body"]);
    // U-TASK-05-1: focused AC-4 assertions for 204 and non-204 no-content success responses.
    expect(postPattern?.result.schema).toEqual({ type: "null" });

    const acceptWork = parsed.methods.find((m) => m.name === "acceptWork");
    expect(acceptWork?.result.schema).toEqual({ type: "null" });

    const emptyContent = parsed.methods.find((m) => m.name === "emptyContent");
    expect(emptyContent?.result.schema).toEqual({ type: "null" });

    // F-TASK-05-2: A 2xx response mixing JSON and non-JSON media (e.g. text/plain) fails translation.
    const mixedMediaErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/mixed-media": {
            get: {
              operationId: "getMixedMedia",
              summary: "Get mixed media",
              description: "Declares application/json alongside text/plain on 200.",
              responses: {
                "200": {
                  description: "Mixed response.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        properties: { ok: { type: "boolean" } },
                      },
                    },
                    "text/plain": {
                      schema: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        }),
      }),
    );
    expect(mixedMediaErr.code).toBe("unsupported_media_type");
    expect(mixedMediaErr.message).toContain("text/plain");

    // tRPC methods: always 400, 404, 500; 401 when service has auth; meta.errors added; no .output() -> {}.
    const t = initTRPC
      .meta<{ title: string; description: string; errors?: readonly string[] }>()
      .create();
    const typedErrRouter = t.router({
      typed: t.procedure
        .meta({
          title: "Typed proc",
          description: "Typed procedure declaring meta.errors.",
          errors: ["CONFLICT", "TOO_MANY_REQUESTS"],
        })
        .output(z.object({ ok: z.boolean() }))
        .query(() => ({ ok: true })),
    });
    const noAuthDoc = emitOpenRpc({
      kind: "trpc",
      router: typedErrRouter,
      info: { title: "NoAuth", version: "1.0.0" },
    });
    const parsedNoAuth = await assertPassesLinterAndStrictReader(noAuthDoc.json, "ac4-trpc-noauth");
    expect(parsedNoAuth.methods[0]?.errors?.map((e) => e.code)).toEqual([400, 404, 409, 429, 500]);

    const withAuthDoc = emitOpenRpc(
      {
        kind: "trpc",
        router: typedErrRouter,
        info: { title: "WithAuth", version: "1.0.0" },
      },
      { authSchemes: ["bearer"] },
    );
    const parsedWithAuth = await assertPassesLinterAndStrictReader(
      withAuthDoc.json,
      "ac4-trpc-auth",
    );
    expect(parsedWithAuth.methods[0]?.errors?.map((e) => e.code)).toEqual([
      400, 401, 404, 409, 429, 500,
    ]);
    expect(TRPC_ERROR_CODE_HTTP_STATUS.CONFLICT).toBe(409);

    const untypedRouter = t.router({
      untyped: t.procedure
        .meta({
          title: "Untyped proc",
          description: "No .output() yields empty schema {}.",
        })
        .query(() => ({ anything: true })),
    });
    const untypedDoc = emitOpenRpc({
      kind: "trpc",
      router: untypedRouter,
      info: { title: "Untyped", version: "1.0.0" },
    });
    expect(untypedDoc.warnings.some((w) => w.includes("untyped"))).toBe(true);
    const parsedUntyped = await assertPassesLinterAndStrictReader(
      untypedDoc.json,
      "ac4-trpc-untyped",
    );
    expect(parsedUntyped.methods[0]?.result.schema).toEqual({});

    // Rejected source excerpts are sanitized (control chars stripped, long values clamped).
    const rawBadId = `bad\r\n\u0000\tinjected_${"x".repeat(200)}`;
    const sanitizedErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "openapi",
        document: makeBaseOpenApiDoc({
          "/evil": {
            get: {
              operationId: rawBadId,
              summary: "Evil",
              description: "Invalid operationId with control chars.",
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      }),
    );
    expect(sanitizedErr.message).not.toContain("\r");
    expect(sanitizedErr.message).not.toContain("\n");
    expect(sanitizedErr.message).not.toContain("\u0000");
    expect(sanitizedErr.message.length).toBeLessThan(260);

    console.log(
      "AC-4 observation: verified body flattening rules, header stripping, ascending 2xx merging, 204/202/empty-content null results, mixed JSON+text/plain response refusal, closed ErrorObjects, tRPC meta.errors, and sanitized excerpts",
    );
  }, 60_000);
});

describe("AC-5: Metadata preservation in trpc mode and @trpc/openapi 3.1.1 unwrapping", () => {
  test("trpc mode keeps every .meta() field and Zod bound on the Agent-Content-shaped router, and openapi mode unwraps @trpc/openapi 3.1.1 documents while refusing missing summary/description", async () => {
    // 1. Native trpc mode on Agent-Content-shaped router preserves .meta() and Zod bounds.
    const procs = readTrpcRouterForOpenRpc(trpcRouter);
    expect(procs.map((p) => p.name)).toContain("get_agent");
    expect(procs.map((p) => p.name)).toContain("get_kb");
    expect(procs.map((p) => p.name)).toContain("list_agents");
    expect(procs.map((p) => p.name)).toContain("list_kbs");

    const emittedTrpc = emitOpenRpc(
      {
        kind: "trpc",
        router: trpcRouter,
        info: TRPC_SERVICE_INFO,
      },
      { authSchemes: TRPC_SERVICE_AUTH_SCHEMES },
    );
    const parsedTrpc = await assertPassesLinterAndStrictReader(emittedTrpc.json, "ac5-trpc");
    const getAgent = parsedTrpc.methods.find((m) => m.name === "get_agent");
    expect(getAgent?.summary).toBe("Get an agent prompt");
    expect(getAgent?.description).toBe("Return one page of an agent prompt by name.");
    expect(getAgent?.["x-rex-keywords"]).toEqual(["agent-content", "get", "agent", "prompt"]);

    const nameParam = getAgent?.params.find((p) => p.name === "name");
    const offsetParam = getAgent?.params.find((p) => p.name === "offset");
    const limitParam = getAgent?.params.find((p) => p.name === "limit");
    expect(nameParam?.schema).toMatchObject({ type: "string", minLength: 1, maxLength: 128 });
    expect(offsetParam?.schema).toMatchObject({ type: "integer", minimum: 0 });
    expect(limitParam?.schema).toMatchObject({ type: "integer", minimum: 1, maximum: 40000 });

    // 2. OpenAPI mode with trpcOpenApi: true unwraps @trpc/openapi 3.1.1 ({result:{data}} -> data; GET ?input= -> properties).
    const rawTrpcOpenApi = (await Bun.file(TRPC_OPENAPI_PATH).json()) as Record<string, unknown>;
    const unwrapped = unwrapTrpcOpenApiDocument(rawTrpcOpenApi);
    expect(unwrapped.trpcOperations.has("GET /get_agent")).toBe(true);
    expect(unwrapped.trpcOperations.has("GET /list_agents")).toBe(true);
    expect(unwrapped.trpcOperations.has("POST /notes.create")).toBe(true);

    const emittedFromOpenApi = emitOpenRpc(
      { kind: "openapi", document: rawTrpcOpenApi },
      { trpcOpenApi: true },
    );
    const parsedFromOpenApi = await assertPassesLinterAndStrictReader(
      emittedFromOpenApi.json,
      "ac5-trpc-openapi",
    );

    const oaGetAgent = parsedFromOpenApi.methods.find((m) => m.name === "get_agent");
    expect(oaGetAgent?.["x-http"]).toEqual({
      method: "GET",
      path: "/get_agent",
      protocol: "trpc",
    });
    expect(oaGetAgent?.params.map((p) => [p.name, p.required, p["x-http-in"]])).toEqual([
      ["name", true, "query"],
      ["offset", false, "query"],
      ["limit", false, "query"],
    ]);
    expect(oaGetAgent?.result.schema).toEqual({ $ref: "#/components/schemas/AgentPage" });

    const oaListAgents = parsedFromOpenApi.methods.find((m) => m.name === "list_agents");
    expect(oaListAgents?.params).toEqual([]);
    expect(
      (oaListAgents?.result.schema as { required?: readonly string[] } | undefined)?.required,
    ).toEqual(["snapshot_id", "published_at", "count", "agents"]);

    const oaNotesCreate = parsedFromOpenApi.methods.find((m) => m.name === "notes.create");
    expect(oaNotesCreate?.["x-http"]).toEqual({
      method: "POST",
      path: "/notes.create",
      protocol: "trpc",
    });
    expect(oaNotesCreate?.["x-rex-mutating"]).toBe(true);
    expect(oaNotesCreate?.result.schema).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string", minLength: 1 } },
    });

    // 3. Missing summary OR missing description fails translation naming the operation (nothing invented).
    const noDescDoc = structuredClone(rawTrpcOpenApi);
    const listOp = (
      (noDescDoc.paths as Record<string, Record<string, Record<string, unknown>>>)[
        "/list_agents"
      ] as Record<string, Record<string, unknown>>
    ).get;
    if (listOp !== undefined) delete listOp.description;
    const noDescErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: noDescDoc }, { trpcOpenApi: true }),
    );
    expect(noDescErr.message).toContain("list_agents");

    const tBare = initTRPC.create();
    const bareRouter = tBare.router({
      noMetaOp: tBare.procedure.query(() => ({ ok: true })),
    });
    const noMetaErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "trpc",
        router: bareRouter,
        info: { title: "Bare", version: "1.0.0" },
      }),
    );
    expect(noMetaErr.message).toContain("noMetaOp");

    // 4. Plain REST OpenAPI (3.1.0 and 3.1.1) with a { result: { data } } response without the option
    // stays protocol: "rest" with its full response schema intact.
    for (const version of ["3.1.0", "3.1.1"] as const) {
      const plainRestDoc = {
        openapi: version,
        info: {
          title: "Widget REST API",
          description: "Plain REST service with a result.data envelope.",
          version: "1.0.0",
        },
        paths: {
          "/widgets": {
            get: {
              operationId: "listWidgets",
              summary: "List widgets",
              description: "List widget identifiers.",
              responses: {
                "200": {
                  description: "Widget IDs.",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        required: ["result"],
                        properties: {
                          result: {
                            type: "object",
                            required: ["data"],
                            properties: {
                              data: { type: "array", items: { type: "string" } },
                            },
                          },
                        },
                      },
                    },
                  },
                },
                "400": { description: "Bad request" },
                "500": { description: "Internal error" },
              },
            },
          },
        },
      };
      const emittedPlainRest = emitOpenRpc({ kind: "openapi", document: plainRestDoc });
      const parsedPlainRest = await assertPassesLinterAndStrictReader(
        emittedPlainRest.json,
        `ac5-plain-rest-${version}`,
      );
      expect(parsedPlainRest.methods[0]?.["x-http"]).toEqual({
        method: "GET",
        path: "/widgets",
        protocol: "rest",
      });
      expect(parsedPlainRest.methods[0]?.result.schema).toEqual({
        type: "object",
        required: ["result"],
        properties: {
          result: {
            type: "object",
            required: ["data"],
            properties: {
              data: { type: "array", items: { type: "string" } },
            },
          },
        },
      });
    }

    // 5. Genuine POST-only @trpc/openapi 3.1.1 output with trpcOpenApi: true IS unwrapped.
    const postOnlyTrpcOpenApi = {
      openapi: "3.1.1",
      info: {
        title: "Post-Only tRPC OpenAPI",
        description: "Generated @trpc/openapi 3.1.1 document with a tRPC error envelope.",
        version: "1.0.0",
      },
      paths: {
        "/items.create": {
          post: {
            operationId: "items.create",
            summary: "Create an item",
            description: "Create an item over tRPC HTTP POST.",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["name"],
                    properties: { name: { type: "string", minLength: 1 } },
                  },
                },
              },
            },
            responses: {
              "200": {
                description: "Created item payload.",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      required: ["result"],
                      properties: {
                        result: {
                          type: "object",
                          required: ["data"],
                          properties: {
                            data: {
                              type: "object",
                              required: ["id"],
                              properties: { id: { type: "string" } },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              default: {
                description: "tRPC error response",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      required: ["error"],
                      properties: {
                        error: {
                          type: "object",
                          required: ["code", "message", "data"],
                          properties: {
                            code: { type: "integer" },
                            message: { type: "string" },
                            data: {
                              type: "object",
                              properties: {
                                code: { type: "string" },
                                httpStatus: { type: "integer" },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    const unwrappedPostOnly = unwrapTrpcOpenApiDocument(postOnlyTrpcOpenApi);
    expect(unwrappedPostOnly.trpcOperations.has("POST /items.create")).toBe(true);
    const emittedPostOnly = emitOpenRpc(
      { kind: "openapi", document: postOnlyTrpcOpenApi },
      { trpcOpenApi: true },
    );
    const parsedPostOnly = await assertPassesLinterAndStrictReader(
      emittedPostOnly.json,
      "ac5-trpc-post-only",
    );
    expect(parsedPostOnly.methods[0]?.["x-http"]).toEqual({
      method: "POST",
      path: "/items.create",
      protocol: "trpc",
    });
    expect(parsedPostOnly.methods[0]?.result.schema).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    });

    // 6a. Without the option, committed trpc-openapi-3.1.1.json is REST and fails on dotted notes.create.
    const noOptFixtureErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: rawTrpcOpenApi }),
    );
    expect(noOptFixtureErr.code).toBe("invalid_method_name");
    expect(noOptFixtureErr.message).toContain("notes.create");

    // 6b. Copy without /notes.create with explicit x-trpc / x-http markers stays REST without the option.
    const markedCopy = structuredClone(rawTrpcOpenApi);
    markedCopy["x-trpc"] = true;
    const markedPaths = markedCopy.paths as Record<string, Record<string, Record<string, unknown>>>;
    delete markedPaths["/notes.create"];
    const markedGetAgent = markedPaths["/get_agent"]?.get;
    if (markedGetAgent !== undefined) {
      markedGetAgent["x-trpc"] = true;
      markedGetAgent["x-http"] = { protocol: "trpc" };
    }
    const emittedMarkedRest = emitOpenRpc({ kind: "openapi", document: markedCopy });
    const parsedMarkedRest = await assertPassesLinterAndStrictReader(
      emittedMarkedRest.json,
      "ac5-marked-rest-no-option",
    );
    expect(parsedMarkedRest.methods.map((m) => m.name)).toEqual(["get_agent", "list_agents"]);
    for (const method of parsedMarkedRest.methods) {
      expect(method["x-http"].protocol).toBe("rest");
      expect(method.params.map((p) => [p.name, p["x-http-in"]])).toEqual([["input", "query"]]);
      expect((method.result.schema as { required?: readonly string[] }).required).toEqual([
        "result",
      ]);
    }

    // 6c. F-TASK-05-6's input with trpcOpenApi: true unwraps to protocol: "trpc" and array result.
    const emittedWidgetsTrpc = emitOpenRpc(
      { kind: "openapi", document: makeWidgetsRestWithErrorDoc() },
      { trpcOpenApi: true },
    );
    const parsedWidgetsTrpc = await assertPassesLinterAndStrictReader(
      emittedWidgetsTrpc.json,
      "ac5-widgets-trpc-option",
    );
    expect(parsedWidgetsTrpc.methods[0]?.["x-http"]).toEqual({
      method: "GET",
      path: "/widgets",
      protocol: "trpc",
    });
    expect(parsedWidgetsTrpc.methods[0]?.result.schema).toEqual({
      type: "array",
      items: { type: "string" },
    });

    // 6d. Under trpcOpenApi: true, PUT/PATCH/DELETE fail with trpc_openapi_verb and non-envelope
    // or non-JSON 2xx responses fail with trpc_openapi_envelope, each naming the operation.
    const putWidgetsDoc = makeWidgetsRestWithErrorDoc();
    const putPaths = putWidgetsDoc.paths as Record<string, Record<string, unknown>>;
    putPaths["/widgets"] = {
      ...putPaths["/widgets"],
      put: {
        operationId: "putWidgets",
        summary: "Replace widgets",
        description: "PUT is invalid under trpcOpenApi mode.",
        responses: {
          "200": {
            description: "Replaced.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["result"],
                  properties: {
                    result: {
                      type: "object",
                      required: ["data"],
                      properties: { data: { type: "boolean" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    const putVerbErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: putWidgetsDoc }, { trpcOpenApi: true }),
    );
    expect(putVerbErr.code).toBe("trpc_openapi_verb");
    expect(putVerbErr.message).toContain("PUT /widgets");

    for (const badVerb of ["patch", "delete"] as const) {
      const badVerbDoc = makeWidgetsRestWithErrorDoc();
      const badVerbPaths = badVerbDoc.paths as Record<string, Record<string, unknown>>;
      badVerbPaths["/widgets"] = {
        ...badVerbPaths["/widgets"],
        [badVerb]: {
          operationId: `${badVerb}Widgets`,
          summary: `${badVerb.toUpperCase()} widgets`,
          description: `${badVerb.toUpperCase()} is invalid under trpcOpenApi mode.`,
          responses: {
            "200": {
              description: "OK.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["result"],
                    properties: { result: { type: "object", properties: {} } },
                  },
                },
              },
            },
          },
        },
      };
      const verbErr = expectTranslationError(() =>
        emitOpenRpc({ kind: "openapi", document: badVerbDoc }, { trpcOpenApi: true }),
      );
      expect(verbErr.code).toBe("trpc_openapi_verb");
      expect(verbErr.message).toContain(`${badVerb.toUpperCase()} /widgets`);
    }

    // Empty { result: {} } envelope -> { type: "null" }, and non-plain GET input stays one `input` param.
    const voidAndNonPlainDoc = makeWidgetsRestWithErrorDoc();
    const voidGet = (
      voidAndNonPlainDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (voidGet !== undefined) {
      voidGet.parameters = [
        {
          name: "input",
          in: "query",
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                minProperties: 1,
                properties: { tag: { type: "string" } },
              },
            },
          },
        },
      ];
      voidGet.responses = {
        "200": {
          description: "Empty tRPC envelope.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["result"],
                properties: {
                  result: { type: "object", properties: {} },
                },
              },
            },
          },
        },
      };
    }
    const emittedVoidAndNonPlain = emitOpenRpc(
      { kind: "openapi", document: voidAndNonPlainDoc },
      { trpcOpenApi: true },
    );
    const parsedVoidAndNonPlain = await assertPassesLinterAndStrictReader(
      emittedVoidAndNonPlain.json,
      "ac5-void-and-non-plain-input",
    );
    expect(parsedVoidAndNonPlain.methods[0]?.["x-http"].protocol).toBe("trpc");
    expect(parsedVoidAndNonPlain.methods[0]?.result.schema).toEqual({ type: "null" });
    expect(parsedVoidAndNonPlain.methods[0]?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["input", "query"],
    ]);
    expect(parsedVoidAndNonPlain.methods[0]?.params[0]?.schema).toMatchObject({
      type: "object",
      minProperties: 1,
    });

    // Non-JSON media alongside a matching tRPC JSON envelope is still refused by AC-4 unsupported_media_type.
    const mixedTrpcMediaDoc = makeWidgetsRestWithErrorDoc();
    const mixedGet = (
      mixedTrpcMediaDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (mixedGet !== undefined) {
      const resp200 = (mixedGet.responses as Record<string, Record<string, unknown>>)["200"];
      if (
        resp200 !== undefined &&
        typeof resp200.content === "object" &&
        resp200.content !== null
      ) {
        (resp200.content as Record<string, unknown>)["text/plain"] = {
          schema: { type: "string" },
        };
      }
    }
    const mixedMediaErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: mixedTrpcMediaDoc }, { trpcOpenApi: true }),
    );
    expect(mixedMediaErr.code).toBe("unsupported_media_type");

    const badEnvelopeDoc = makeWidgetsRestWithErrorDoc();
    const badEnvGet = (
      badEnvelopeDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (badEnvGet !== undefined) {
      badEnvGet.responses = {
        "200": {
          description: "Raw array, not a tRPC envelope.",
          content: {
            "application/json": {
              schema: { type: "array", items: { type: "string" } },
            },
          },
        },
      };
    }
    const badEnvErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: badEnvelopeDoc }, { trpcOpenApi: true }),
    );
    expect(badEnvErr.code).toBe("trpc_openapi_envelope");
    expect(badEnvErr.message).toContain("GET /widgets");

    const noContentDoc = makeWidgetsRestWithErrorDoc();
    const noContentGet = (
      noContentDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (noContentGet !== undefined) {
      noContentGet.responses = { "200": { description: "No content" } };
    }
    const noContentErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: noContentDoc }, { trpcOpenApi: true }),
    );
    expect(noContentErr.code).toBe("trpc_openapi_envelope");
    expect(noContentErr.message).toContain("GET /widgets");

    const textOnlyDoc = makeWidgetsRestWithErrorDoc();
    const textOnlyGet = (
      textOnlyDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (textOnlyGet !== undefined) {
      textOnlyGet.responses = {
        "200": {
          description: "Plain text only",
          content: { "text/plain": { schema: { type: "string" } } },
        },
      };
    }
    const textOnlyErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: textOnlyDoc }, { trpcOpenApi: true }),
    );
    expect(textOnlyErr.code).toBe("trpc_openapi_envelope");
    expect(textOnlyErr.message).toContain("GET /widgets");

    // 6e. trpcOpenApi: true with a native tRPC router fails with invalid_option (API & fromFile).
    const invalidOptErr = expectTranslationError(() =>
      emitOpenRpc(
        { kind: "trpc", router: trpcRouter, info: TRPC_SERVICE_INFO },
        { trpcOpenApi: true },
      ),
    );
    expect(invalidOptErr.code).toBe("invalid_option");
    let fromFileOptErr: unknown;
    try {
      await emitOpenRpcFromFile(LOOPBACK_SERVICES_PATH, {
        kind: "trpc",
        exportName: "trpcRouter",
        trpcOpenApi: true,
      });
    } catch (error) {
      fromFileOptErr = error;
    }
    expect(fromFileOptErr).toBeInstanceOf(OpenRpcTranslationError);
    expect((fromFileOptErr as OpenRpcTranslationError).code).toBe("invalid_option");

    // 6f. CLI checks via real child processes.
    const cliTrpcOpenApiRes = await runCmd([
      process.execPath,
      CLI_PATH,
      "emit-openrpc",
      "--kind",
      "openapi",
      "--trpc-openapi",
      "--input",
      TRPC_OPENAPI_PATH,
    ]);
    expect({
      exitCode: cliTrpcOpenApiRes.exitCode,
      stderr: cliTrpcOpenApiRes.stderr,
    }).toEqual({ exitCode: 0, stderr: "" });
    expect(cliTrpcOpenApiRes.stdout).toBe(emittedFromOpenApi.json);

    // Kind inferred from .json also permits --trpc-openapi.
    const cliInferredKindRes = await runCmd([
      process.execPath,
      CLI_PATH,
      "emit-openrpc",
      "--trpc-openapi",
      "--input",
      TRPC_OPENAPI_PATH,
    ]);
    expect({
      exitCode: cliInferredKindRes.exitCode,
      stderr: cliInferredKindRes.stderr,
    }).toEqual({ exitCode: 0, stderr: "" });
    expect(cliInferredKindRes.stdout).toBe(emittedFromOpenApi.json);

    await withTempDir("openrpc-cli-trpc-opt-refusal-", async (dir) => {
      const outFile = path.join(dir, "x.json");
      const cliRefuseRes = await runCmd([
        process.execPath,
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "trpc",
        "--trpc-openapi",
        "--input",
        LOOPBACK_SERVICES_PATH,
        "--out",
        outFile,
      ]);
      expect(cliRefuseRes.exitCode).toBe(1);
      expect(cliRefuseRes.stderr).toContain("--trpc-openapi requires --kind openapi");
      expect(await Bun.file(outFile).exists()).toBe(false);
    });

    const cliGenerateUnknownFlagRes = await runCmd([
      process.execPath,
      CLI_PATH,
      "generate",
      "--trpc-openapi",
    ]);
    expect(cliGenerateUnknownFlagRes.exitCode).toBe(1);
    expect(cliGenerateUnknownFlagRes.stderr).toContain("Unknown flag: --trpc-openapi");

    // 6g. F-TASK-05-8 regression: path-level GET `input` query parameter inheritance and operation-level
    // overrides unwrap identically to operation-level declarations without leaking wrapper `input`.
    const plainPageInputParam = {
      name: "input",
      in: "query",
      required: true,
      schema: {
        type: "object",
        properties: { page: { type: "integer", minimum: 1 } },
        required: ["page"],
      },
    };
    const opPlacementDoc = makeWidgetsRestWithErrorDoc();
    const opPlacementGet = (
      opPlacementDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    expect(opPlacementGet).toBeDefined();
    if (opPlacementGet !== undefined) {
      opPlacementGet.parameters = [structuredClone(plainPageInputParam)];
    }

    const pathPlacementDoc = makeWidgetsRestWithErrorDoc();
    const pathPlacementItem = (pathPlacementDoc.paths as Record<string, Record<string, unknown>>)[
      "/widgets"
    ];
    expect(pathPlacementItem).toBeDefined();
    if (pathPlacementItem !== undefined) {
      pathPlacementItem.parameters = [structuredClone(plainPageInputParam)];
    }

    const emittedOpPlacement = emitOpenRpc(
      { kind: "openapi", document: opPlacementDoc },
      { trpcOpenApi: true },
    );
    const emittedPathPlacement = emitOpenRpc(
      { kind: "openapi", document: pathPlacementDoc },
      { trpcOpenApi: true },
    );
    const parsedOpPlacement = await assertPassesLinterAndStrictReader(
      emittedOpPlacement.json,
      "ac5-f-task-05-8-op-placement",
    );
    const parsedPathPlacement = await assertPassesLinterAndStrictReader(
      emittedPathPlacement.json,
      "ac5-f-task-05-8-path-placement",
    );
    expect(parsedPathPlacement.methods[0]?.params).toEqual(parsedOpPlacement.methods[0]?.params);
    expect(parsedPathPlacement.methods[0]?.params).toEqual([
      {
        name: "page",
        required: true,
        "x-http-in": "query",
        schema: { type: "integer", minimum: 1 },
      },
    ]);

    // Operation-level `input` overrides path-level `input`, while sibling path-level header is preserved.
    const overrideInputDoc = makeWidgetsRestWithErrorDoc();
    const overridePathItem = (overrideInputDoc.paths as Record<string, Record<string, unknown>>)[
      "/widgets"
    ];
    expect(overridePathItem).toBeDefined();
    if (overridePathItem !== undefined) {
      overridePathItem.parameters = [
        structuredClone(plainPageInputParam),
        { name: "X-Trace", in: "header", required: false, schema: { type: "string" } },
      ];
      (overridePathItem.get as Record<string, unknown>).parameters = [
        {
          name: "input",
          in: "query",
          required: true,
          schema: {
            type: "object",
            properties: { cursor: { type: "string", minLength: 1 } },
            required: ["cursor"],
          },
        },
      ];
    }
    const emittedOverrideInput = emitOpenRpc(
      { kind: "openapi", document: overrideInputDoc },
      { trpcOpenApi: true },
    );
    const parsedOverrideInput = await assertPassesLinterAndStrictReader(
      emittedOverrideInput.json,
      "ac5-f-task-05-8-override-plain",
    );
    expect(parsedOverrideInput.methods[0]?.params).toEqual([
      {
        name: "cursor",
        required: true,
        "x-http-in": "query",
        schema: { type: "string", minLength: 1 },
      },
      {
        name: "X-Trace",
        required: false,
        "x-http-in": "header",
        schema: { type: "string" },
      },
    ]);

    // Operation-level non-plain `input` overrides path-level plain `input` and stays one `input` param.
    const overrideNonPlainDoc = makeWidgetsRestWithErrorDoc();
    const overrideNonPlainPath = (
      overrideNonPlainDoc.paths as Record<string, Record<string, unknown>>
    )["/widgets"];
    expect(overrideNonPlainPath).toBeDefined();
    if (overrideNonPlainPath !== undefined) {
      overrideNonPlainPath.parameters = [structuredClone(plainPageInputParam)];
      (overrideNonPlainPath.get as Record<string, unknown>).parameters = [
        {
          name: "input",
          in: "query",
          required: true,
          schema: {
            type: "object",
            minProperties: 1,
            properties: { filter: { type: "string" } },
          },
        },
      ];
    }
    const emittedOverrideNonPlain = emitOpenRpc(
      { kind: "openapi", document: overrideNonPlainDoc },
      { trpcOpenApi: true },
    );
    const parsedOverrideNonPlain = await assertPassesLinterAndStrictReader(
      emittedOverrideNonPlain.json,
      "ac5-f-task-05-8-override-non-plain",
    );
    expect(parsedOverrideNonPlain.methods[0]?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["input", "query"],
    ]);
    expect(parsedOverrideNonPlain.methods[0]?.params[0]?.schema).toMatchObject({
      type: "object",
      minProperties: 1,
    });

    // Path-level $ref parameter + sibling POST on the same path item both work cleanly.
    const refAndPostPathDoc = makeWidgetsRestWithErrorDoc();
    refAndPostPathDoc.components = {
      parameters: {
        WidgetsInput: structuredClone(plainPageInputParam),
      },
    };
    const refPathItem = (refAndPostPathDoc.paths as Record<string, Record<string, unknown>>)[
      "/widgets"
    ];
    expect(refPathItem).toBeDefined();
    if (refPathItem !== undefined) {
      refPathItem.parameters = [
        { $ref: "#/components/parameters/WidgetsInput" },
        { name: "X-Trace", in: "header", required: false, schema: { type: "string" } },
      ];
      refPathItem.post = {
        operationId: "createWidget",
        summary: "Create widget",
        description: "Create a widget via tRPC POST.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["label"],
                properties: { label: { type: "string", minLength: 1 } },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Created widget.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["result"],
                  properties: {
                    result: {
                      type: "object",
                      required: ["data"],
                      properties: { data: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      };
    }
    const emittedRefAndPost = emitOpenRpc(
      { kind: "openapi", document: refAndPostPathDoc },
      { trpcOpenApi: true },
    );
    const parsedRefAndPost = await assertPassesLinterAndStrictReader(
      emittedRefAndPost.json,
      "ac5-f-task-05-8-ref-and-post",
    );
    const getMethod = parsedRefAndPost.methods.find((m) => m.name === "getWidgets");
    const postMethod = parsedRefAndPost.methods.find((m) => m.name === "createWidget");
    expect(getMethod?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["page", "query"],
      ["X-Trace", "header"],
    ]);
    expect(postMethod?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["input", "query"],
      ["X-Trace", "header"],
      ["label", "body"],
    ]);

    // 6h. F-TASK-05-9 regression: empty-result envelope accepts genuine empty objects (including
    // Zod's additionalProperties: false form) and refuses non-empty or incompatible result schemas
    // with trpc_openapi_envelope naming the operation and status.
    const strictEmptyControlDoc = makeWidgetsRestWithErrorDoc();
    const strictEmptyGet = (
      strictEmptyControlDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    expect(strictEmptyGet).toBeDefined();
    if (strictEmptyGet !== undefined) {
      strictEmptyGet.responses = {
        "200": {
          description: "Strict empty tRPC envelope.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["result"],
                additionalProperties: false,
                properties: {
                  result: {
                    type: "object",
                    properties: {},
                    additionalProperties: false,
                  },
                },
              },
            },
          },
        },
      };
    }
    const emittedStrictEmpty = emitOpenRpc(
      { kind: "openapi", document: strictEmptyControlDoc },
      { trpcOpenApi: true },
    );
    const parsedStrictEmpty = await assertPassesLinterAndStrictReader(
      emittedStrictEmpty.json,
      "ac5-f-task-05-9-strict-empty-control",
    );
    expect(parsedStrictEmpty.methods[0]?.result.schema).toEqual({ type: "null" });

    const invalidEnvelopeSchemas: readonly {
      readonly label: string;
      readonly schema: Record<string, unknown>;
    }[] = [
      {
        label: "status-with-no-properties",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              required: ["status"],
              additionalProperties: { type: "string" },
            },
          },
        },
      },
      {
        label: "enumerated-nonempty-result",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              enum: [{ status: "ok" }],
            },
          },
        },
      },
      {
        label: "empty-properties-with-required-status",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              properties: {},
              required: ["status"],
            },
          },
        },
      },
      {
        label: "empty-properties-with-min-properties",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              properties: {},
              minProperties: 1,
            },
          },
        },
      },
      {
        label: "const-nonempty-result",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              const: { status: "ok" },
            },
          },
        },
      },
      {
        label: "unconstrained-object-result",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
            },
          },
        },
      },
      {
        label: "data-envelope-requiring-extra-key",
        schema: {
          type: "object",
          required: ["result"],
          properties: {
            result: {
              type: "object",
              properties: { data: { type: "string" } },
              required: ["data", "status"],
            },
          },
        },
      },
      {
        label: "outer-envelope-requiring-extra-key",
        schema: {
          type: "object",
          required: ["result", "extra"],
          properties: {
            result: {
              type: "object",
              properties: { data: { type: "string" } },
              required: ["data"],
            },
          },
        },
      },
    ];

    for (const testCase of invalidEnvelopeSchemas) {
      const invalidDoc = makeWidgetsRestWithErrorDoc();
      const invalidGet = (
        invalidDoc.paths as Record<string, Record<string, Record<string, unknown>>>
      )["/widgets"]?.get;
      expect(invalidGet).toBeDefined();
      if (invalidGet !== undefined) {
        invalidGet.responses = {
          "200": {
            description: `Invalid envelope (${testCase.label}).`,
            content: {
              "application/json": {
                schema: testCase.schema,
              },
            },
          },
        };
      }
      const envErr = expectTranslationError(() =>
        emitOpenRpc({ kind: "openapi", document: invalidDoc }, { trpcOpenApi: true }),
      );
      expect({ label: testCase.label, code: envErr.code }).toEqual({
        label: testCase.label,
        code: "trpc_openapi_envelope",
      });
      expect(envErr.message).toContain("GET /widgets");
      expect(envErr.message).toContain("200");
    }

    // 6i. F-TASK-05-10 regression: flattening a tRPC GET `input` wrapper marks inner required
    // properties as required ONLY when the wrapper explicitly sets `required: true` (omitted and
    // `false` leave every flattened property optional).
    for (const wrapperRequired of [undefined, false, true] as const) {
      const wrapperDoc = structuredClone(rawTrpcOpenApi);
      const getAgentOp = (
        wrapperDoc.paths as Record<string, Record<string, Record<string, unknown>>>
      )["/get_agent"]?.get;
      expect(getAgentOp).toBeDefined();
      const inputParam = (getAgentOp?.parameters as Record<string, unknown>[] | undefined)?.[0];
      expect(inputParam).toBeDefined();
      if (inputParam !== undefined) {
        if (wrapperRequired === undefined) {
          delete inputParam.required;
        } else {
          inputParam.required = wrapperRequired;
        }
      }
      const emittedWrapper = emitOpenRpc(
        { kind: "openapi", document: wrapperDoc },
        { trpcOpenApi: true },
      );
      const parsedWrapper = await assertPassesLinterAndStrictReader(
        emittedWrapper.json,
        `ac5-f-task-05-10-wrapper-required-${String(wrapperRequired)}`,
      );
      const getAgentMethod = parsedWrapper.methods.find((m) => m.name === "get_agent");
      expect(getAgentMethod?.params.map((p) => [p.name, p.required, p["x-http-in"]])).toEqual([
        ["name", wrapperRequired === true, "query"],
        ["offset", false, "query"],
        ["limit", false, "query"],
      ]);
    }

    // Path-level GET `input` with omitted `required` also leaves flattened properties optional.
    const pathOptionalInputDoc = makeWidgetsRestWithErrorDoc();
    const pathOptionalItem = (
      pathOptionalInputDoc.paths as Record<string, Record<string, unknown>>
    )["/widgets"];
    expect(pathOptionalItem).toBeDefined();
    if (pathOptionalItem !== undefined) {
      const omittedReqInput = structuredClone(plainPageInputParam) as Record<string, unknown>;
      delete omittedReqInput.required;
      pathOptionalItem.parameters = [omittedReqInput];
    }
    const emittedPathOptionalInput = emitOpenRpc(
      { kind: "openapi", document: pathOptionalInputDoc },
      { trpcOpenApi: true },
    );
    const parsedPathOptionalInput = await assertPassesLinterAndStrictReader(
      emittedPathOptionalInput.json,
      "ac5-f-task-05-10-path-optional",
    );
    expect(parsedPathOptionalInput.methods[0]?.params).toEqual([
      {
        name: "page",
        required: false,
        "x-http-in": "query",
        schema: { type: "integer", minimum: 1 },
      },
    ]);

    // 6j. F-TASK-05-11 regression: explicit tRPC translation requires `required: ["result"]` on
    // the outer envelope and `required: ["data"]` on the inner data envelope, refusing omitted or
    // empty `required` declarations at either level separately and together.
    const missingRequiredEnvelopeCases: readonly {
      readonly label: string;
      readonly mutate: (schema: Record<string, unknown>) => void;
    }[] = [
      {
        label: "missing-outer-required-only",
        mutate: (schema) => {
          delete schema.required;
        },
      },
      {
        label: "missing-inner-required-only",
        mutate: (schema) => {
          const resultObj = (schema.properties as Record<string, Record<string, unknown>>).result;
          if (resultObj !== undefined) delete resultObj.required;
        },
      },
      {
        label: "missing-both-outer-and-inner-required",
        mutate: (schema) => {
          delete schema.required;
          const resultObj = (schema.properties as Record<string, Record<string, unknown>>).result;
          if (resultObj !== undefined) delete resultObj.required;
        },
      },
      {
        label: "empty-outer-required-array",
        mutate: (schema) => {
          schema.required = [];
        },
      },
      {
        label: "empty-inner-required-array",
        mutate: (schema) => {
          const resultObj = (schema.properties as Record<string, Record<string, unknown>>).result;
          if (resultObj !== undefined) resultObj.required = [];
        },
      },
    ];

    for (const reqCase of missingRequiredEnvelopeCases) {
      const reqDoc = structuredClone(rawTrpcOpenApi);
      const resp200 = (
        (reqDoc.paths as Record<string, Record<string, Record<string, unknown>>>)["/get_agent"]?.get
          ?.responses as Record<string, Record<string, unknown>> | undefined
      )?.["200"];
      const jsonSchema = ((
        resp200?.content as Record<string, Record<string, unknown>> | undefined
      )?.["application/json"]?.schema ?? undefined) as Record<string, unknown> | undefined;
      expect(jsonSchema).toBeDefined();
      if (jsonSchema !== undefined) {
        reqCase.mutate(jsonSchema);
      }
      const reqErr = expectTranslationError(() =>
        emitOpenRpc({ kind: "openapi", document: reqDoc }, { trpcOpenApi: true }),
      );
      expect({ label: reqCase.label, code: reqErr.code }).toEqual({
        label: reqCase.label,
        code: "trpc_openapi_envelope",
      });
      expect(reqErr.message).toContain("GET /get_agent");
      expect(reqErr.message).toContain("200");
    }

    // Empty-result `{ result: {} }` envelope also refuses omitted or empty outer `required`.
    for (const outerRequired of [undefined, []] as const) {
      const optionalEmptyEnvDoc = makeWidgetsRestWithErrorDoc();
      const optionalEmptyGet = (
        optionalEmptyEnvDoc.paths as Record<string, Record<string, Record<string, unknown>>>
      )["/widgets"]?.get;
      expect(optionalEmptyGet).toBeDefined();
      if (optionalEmptyGet !== undefined) {
        optionalEmptyGet.responses = {
          "200": {
            description: "Optional outer result on empty envelope.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  ...(outerRequired !== undefined ? { required: outerRequired } : {}),
                  properties: {
                    result: { type: "object", properties: {} },
                  },
                },
              },
            },
          },
        };
      }
      const emptyOuterErr = expectTranslationError(() =>
        emitOpenRpc({ kind: "openapi", document: optionalEmptyEnvDoc }, { trpcOpenApi: true }),
      );
      expect(emptyOuterErr.code).toBe("trpc_openapi_envelope");
      expect(emptyOuterErr.message).toContain("GET /widgets");
      expect(emptyOuterErr.message).toContain("200");
    }

    // 6k. F-TASK-05-12 regression: flattening GET `input` detects collisions against sibling
    // top-level query parameters (in either order, across path/operation levels, and via $ref)
    // and refuses with `param_name_clash` naming both source locations instead of silently
    // overwriting one declaration during merge.
    for (const placement of ["after-input", "before-input"] as const) {
      const clashDoc = structuredClone(rawTrpcOpenApi);
      const getAgentOp = (
        clashDoc.paths as Record<string, Record<string, Record<string, unknown>>>
      )["/get_agent"]?.get;
      expect(getAgentOp).toBeDefined();
      if (getAgentOp !== undefined) {
        const existingParams = (getAgentOp.parameters as unknown[]) ?? [];
        const siblingNameParam = { name: "name", in: "query", schema: { type: "boolean" } };
        getAgentOp.parameters =
          placement === "after-input"
            ? [...existingParams, siblingNameParam]
            : [siblingNameParam, ...existingParams];
      }
      const clashErr = expectTranslationError(() =>
        emitOpenRpc({ kind: "openapi", document: clashDoc }, { trpcOpenApi: true }),
      );
      expect({ placement, code: clashErr.code }).toEqual({
        placement,
        code: "param_name_clash",
      });
      expect(clashErr.message).toContain("name");
      expect(clashErr.message).toContain("input");
      expect(clashErr.message).toContain("query");
      expect(clashErr.message).toContain("GET /get_agent");
    }

    // Cross-level collisions (path-level `input` vs op-level sibling, and path-level sibling vs op-level `input`).
    const pathInputVsOpSiblingDoc = makeWidgetsRestWithErrorDoc();
    const pathInputVsOpItem = (
      pathInputVsOpSiblingDoc.paths as Record<string, Record<string, unknown>>
    )["/widgets"];
    if (pathInputVsOpItem !== undefined) {
      pathInputVsOpItem.parameters = [structuredClone(plainPageInputParam)];
      (pathInputVsOpItem.get as Record<string, unknown>).parameters = [
        { name: "page", in: "query", schema: { type: "string" } },
      ];
    }
    const pathVsOpErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: pathInputVsOpSiblingDoc }, { trpcOpenApi: true }),
    );
    expect(pathVsOpErr.code).toBe("param_name_clash");
    expect(pathVsOpErr.message).toContain("page");
    expect(pathVsOpErr.message).toContain("path-level");
    expect(pathVsOpErr.message).toContain("operation-level");
    expect(pathVsOpErr.message).toContain("input");

    const pathSiblingVsOpInputDoc = makeWidgetsRestWithErrorDoc();
    const pathSiblingVsOpItem = (
      pathSiblingVsOpInputDoc.paths as Record<string, Record<string, unknown>>
    )["/widgets"];
    if (pathSiblingVsOpItem !== undefined) {
      pathSiblingVsOpItem.parameters = [{ name: "page", in: "query", schema: { type: "string" } }];
      (pathSiblingVsOpItem.get as Record<string, unknown>).parameters = [
        structuredClone(plainPageInputParam),
      ];
    }
    const opVsPathErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: pathSiblingVsOpInputDoc }, { trpcOpenApi: true }),
    );
    expect(opVsPathErr.code).toBe("param_name_clash");
    expect(opVsPathErr.message).toContain("page");
    expect(opVsPathErr.message).toContain("operation-level");
    expect(opVsPathErr.message).toContain("path-level");
    expect(opVsPathErr.message).toContain("input");

    // $ref sibling query parameter colliding with flattened `input` property is also refused.
    const refSiblingClashDoc = structuredClone(rawTrpcOpenApi);
    (refSiblingClashDoc.components as Record<string, unknown>).parameters = {
      SiblingName: { name: "name", in: "query", schema: { type: "boolean" } },
    };
    const refClashGet = (
      refSiblingClashDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/get_agent"]?.get;
    if (refClashGet !== undefined) {
      refClashGet.parameters = [
        ...((refClashGet.parameters as unknown[]) ?? []),
        { $ref: "#/components/parameters/SiblingName" },
      ];
    }
    const refSiblingErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: refSiblingClashDoc }, { trpcOpenApi: true }),
    );
    expect(refSiblingErr.code).toBe("param_name_clash");
    expect(refSiblingErr.message).toContain("name");
    expect(refSiblingErr.message).toContain("input");

    // Duplicate same-scope query parameter inside operation.parameters (without flattening) is also refused.
    const dupSameScopeDoc = makeWidgetsRestWithErrorDoc();
    const dupSameScopeGet = (
      dupSameScopeDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (dupSameScopeGet !== undefined) {
      dupSameScopeGet.parameters = [
        { name: "tag", in: "query", schema: { type: "string" } },
        { name: "tag", in: "query", schema: { type: "boolean" } },
      ];
    }
    const dupSameScopeRestErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: dupSameScopeDoc }),
    );
    expect(dupSameScopeRestErr.code).toBe("param_name_clash");
    expect(dupSameScopeRestErr.message).toContain("tag");

    // Positive controls: non-plain `input` does NOT flatten so sibling `name` query param does not clash,
    // and a stripped `Authorization` header does not clash with a flattened `Authorization` query property.
    const nonPlainWithSiblingDoc = makeWidgetsRestWithErrorDoc();
    const nonPlainWithSiblingGet = (
      nonPlainWithSiblingDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (nonPlainWithSiblingGet !== undefined) {
      nonPlainWithSiblingGet.parameters = [
        {
          name: "input",
          in: "query",
          required: true,
          schema: {
            type: "object",
            minProperties: 1,
            properties: { name: { type: "string" } },
          },
        },
        { name: "name", in: "query", schema: { type: "boolean" } },
      ];
    }
    const emittedNonPlainSibling = emitOpenRpc(
      { kind: "openapi", document: nonPlainWithSiblingDoc },
      { trpcOpenApi: true },
    );
    const parsedNonPlainSibling = await assertPassesLinterAndStrictReader(
      emittedNonPlainSibling.json,
      "ac5-f-task-05-12-non-plain-sibling-ok",
    );
    expect(parsedNonPlainSibling.methods[0]?.params.map((p) => [p.name, p["x-http-in"]])).toEqual([
      ["input", "query"],
      ["name", "query"],
    ]);

    const strippedHeaderControlDoc = makeWidgetsRestWithErrorDoc();
    const strippedHeaderControlGet = (
      strippedHeaderControlDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (strippedHeaderControlGet !== undefined) {
      strippedHeaderControlGet.parameters = [
        { name: "Authorization", in: "header", schema: { type: "string" } },
        {
          name: "input",
          in: "query",
          required: true,
          schema: {
            type: "object",
            required: ["Authorization"],
            properties: { Authorization: { type: "string" } },
          },
        },
      ];
    }
    const emittedStrippedHeaderControl = emitOpenRpc(
      { kind: "openapi", document: strippedHeaderControlDoc },
      { trpcOpenApi: true },
    );
    const parsedStrippedHeaderControl = await assertPassesLinterAndStrictReader(
      emittedStrippedHeaderControl.json,
      "ac5-f-task-05-12-stripped-header-ok",
    );
    expect(parsedStrippedHeaderControl.methods[0]?.params).toEqual([
      {
        name: "Authorization",
        required: true,
        "x-http-in": "query",
        schema: { type: "string" },
      },
    ]);

    console.log(
      `AC-5 observation: verified trpc metadata+bounds preservation, explicit trpcOpenApi option on ${TRPC_OPENAPI_PATH} + POST-only + widgets docs (CLI & API), path-level GET input inheritance & override, explicit input.required (omitted/false/true), mandatory outer/inner envelope required & strict empty/data validation, flattened query collision refusal, REST-by-default without option (including dotted name refusal & marked copy), verb/envelope/invalid_option/CLI refusals, and missing-metadata refusal`,
    );
  }, 60_000);
});

describe("AC-6: identity.openapi.json matches home-one 15c1580f8 contracts.ts and http.ts", () => {
  test("identity.openapi.json and its emitted OpenRPC golden match health, bind (instanceId required, jobKey included), refresh, close (204 -> null), and errors 400/401/404/409/429/500", async () => {
    const emitted = await emitOpenRpcFromFile(IDENTITY_OPENAPI_PATH, { kind: "openapi" });
    const doc = await assertPassesLinterAndStrictReader(emitted.json, "ac6-identity");

    const identityGoldenPath = path.join(OPENRPC_FIXTURES_DIR, "identity.openrpc.json");
    const committedIdentityGolden = await Bun.file(identityGoldenPath).text();
    expect(committedIdentityGolden).toBe(emitted.json);

    expect(doc.methods.map((m) => m.name)).toEqual(["bind", "close", "health", "refresh"]);

    const health = doc.methods.find((m) => m.name === "health");
    expect(health?.["x-http"]).toEqual({ method: "GET", path: "/health", protocol: "rest" });
    expect(health?.["x-rex-mutating"]).toBe(false);
    expect(health?.["x-rex-auth"]).toBeUndefined();
    expect(health?.errors?.map((e) => e.code)).toEqual([429, 500]);

    const bind = doc.methods.find((m) => m.name === "bind");
    expect(bind?.["x-http"]).toEqual({ method: "POST", path: "/bind", protocol: "rest" });
    expect(bind?.["x-rex-mutating"]).toBe(true);
    expect(bind?.["x-rex-auth"]).toEqual(["device_secret"]);
    expect(bind?.params.map((p) => p.name)).toEqual([
      "role",
      "roleVersion",
      "harness",
      "parent",
      "project",
      "repo",
      "jobKey",
    ]);
    const jobKeyParam = bind?.params.find((p) => p.name === "jobKey");
    expect(jobKeyParam?.required).toBe(false);
    expect(jobKeyParam?.["x-http-in"]).toBe("body");
    expect(jobKeyParam?.schema).toMatchObject({
      type: "string",
      pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$",
    });
    expect(bind?.result.schema).toEqual({ $ref: "#/components/schemas/BindOutput" });
    expect(bind?.errors?.map((e) => e.code)).toEqual([400, 401, 404, 409, 429, 500]);

    const bindOutput = doc.components?.schemas?.BindOutput as {
      required?: readonly string[];
      properties?: Record<string, unknown>;
    };
    expect(bindOutput.required).toContain("instanceId");
    expect(bindOutput.properties?.instanceId).toBeDefined();

    const close = doc.methods.find((m) => m.name === "close");
    expect(close?.["x-http"]).toEqual({ method: "DELETE", path: "/bind", protocol: "rest" });
    expect(close?.["x-rex-mutating"]).toBe(true);
    expect(close?.["x-rex-auth"]).toEqual(["badge"]);
    expect(close?.result.schema).toEqual({ type: "null" });
    expect(close?.errors?.map((e) => e.code)).toEqual([400, 401, 404, 409, 429, 500]);

    const refresh = doc.methods.find((m) => m.name === "refresh");
    expect(refresh?.["x-http"]).toEqual({ method: "POST", path: "/refresh", protocol: "rest" });
    expect(refresh?.["x-rex-mutating"]).toBe(true);
    expect(refresh?.["x-rex-auth"]).toEqual(["refresh_token"]);
    expect(refresh?.result.schema).toEqual({ $ref: "#/components/schemas/RefreshOutput" });
    expect(refresh?.errors?.map((e) => e.code)).toEqual([400, 401, 404, 409, 429, 500]);

    console.log(
      `AC-6 observation: verified ${IDENTITY_OPENAPI_PATH} === committed ${identityGoldenPath} -> methods=${doc.methods.map((m) => m.name).join(",")} bind.params=${bind?.params.length ?? 0} (includes jobKey, BindOutput.instanceId required, close DELETE /bind 204->null, errors 400/401/404/409/429/500)`,
    );
  }, 60_000);
});

describe("AC-7: Linter zero diagnostics, strict reader, index.ts exports, and zero service-specific strings in emitter src", () => {
  test("all three committed openrpc/fixtures goldens pass openrpc-linter validate & lint (0 diagnostics) + T1 reader; index.ts retains all prior exports and grows; new/edited src/*.ts contain no forbidden service strings", async () => {
    for (const fixtureName of [
      "identity.openrpc.json",
      "hono.openrpc.json",
      "trpc-router.openrpc.json",
    ]) {
      const text = await Bun.file(path.join(OPENRPC_FIXTURES_DIR, fixtureName)).text();
      await assertPassesLinterAndStrictReader(text, `ac7-${fixtureName}`);
    }

    // Non-empty untyped schema must still trigger exactly one schema-type warn diagnostic.
    const nonEmptyUntypedDoc = (await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "hono.openrpc.json"),
    ).json()) as { methods: Array<{ result: { schema: unknown } }> };
    const firstMethod = nonEmptyUntypedDoc.methods[0];
    expect(firstMethod).toBeDefined();
    if (firstMethod !== undefined) {
      firstMethod.result.schema = { properties: { a: { type: "string" } } };
    }
    await withTempDir("openrpc-check-ac7-schema-type-", async (dir) => {
      const filePath = path.join(dir, "non-empty-untyped.openrpc.json");
      await Bun.write(filePath, `${JSON.stringify(nonEmptyUntypedDoc, null, 2)}\n`);

      const lintRes = await runCmd([
        LINTER_BIN,
        "lint",
        filePath,
        "-r",
        RULES_PATH,
        "--format",
        "json",
      ]);
      expect({
        step: "lint-non-empty-untyped",
        exitCode: lintRes.exitCode,
        stderr: lintRes.stderr,
      }).toMatchObject({ exitCode: 0 });

      const parsedDiagnostics: unknown = JSON.parse(lintRes.stdout.trim()) ?? [];
      expect(Array.isArray(parsedDiagnostics)).toBe(true);
      const pairs = (parsedDiagnostics as Array<{ ruleId?: unknown; severity?: unknown }>).map(
        (d) => [d.ruleId, d.severity],
      );
      expect(pairs).toEqual([["schema-type", "warn"]]);
    });

    // F-TASK-05-7: an OpenAPI 3.1.1 source whose 200 schema is { minLength: 1 } (untyped valid
    // Draft-07) translates without refusal or invented type; validate exits 0, T1's reader accepts
    // it, result.schema stays { minLength: 1 }, and lint reports exactly [["schema-type", "warn"]].
    const untypedSourceDoc = makeWidgetsRestWithErrorDoc();
    const untypedGetOp = (
      untypedSourceDoc.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/widgets"]?.get;
    if (untypedGetOp !== undefined) {
      untypedGetOp.responses = {
        "200": {
          description: "Widgets",
          content: {
            "application/json": {
              schema: { minLength: 1 },
            },
          },
        },
        "400": {
          description: "Bad request",
        },
      };
    }
    const emittedUntypedSource = emitOpenRpc({ kind: "openapi", document: untypedSourceDoc });
    const checkedUntypedSource = await lintAndValidateWithStrictReader(
      emittedUntypedSource.json,
      "ac7-f-task-05-7-untyped-minlength",
    );
    expect(checkedUntypedSource.document.methods[0]?.result.schema).toEqual({ minLength: 1 });
    expect(checkedUntypedSource.diagnostics).toEqual([["schema-type", "warn"]]);

    // F-TASK-05-5: colliding method summaries would trigger unique-method-summary warn under
    // openrpc/rules.yml, so both OpenAPI and tRPC emitters refuse them with an actionable error.
    const dupSummaryOpenApi = structuredClone(
      (await Bun.file(IDENTITY_OPENAPI_PATH).json()) as Record<string, unknown>,
    );
    const dupPaths = dupSummaryOpenApi.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const bindSummary = dupPaths["/bind"]?.post?.summary;
    expect(typeof bindSummary).toBe("string");
    if (dupPaths["/health"]?.get !== undefined) {
      dupPaths["/health"].get.summary = bindSummary;
    }
    const dupOpenApiErr = expectTranslationError(() =>
      emitOpenRpc({ kind: "openapi", document: dupSummaryOpenApi }),
    );
    expect(dupOpenApiErr.code).toBe("duplicate_method_summary");
    expect(dupOpenApiErr.message).toContain("bind");
    expect(dupOpenApiErr.message).toContain("health");

    const tDup = initTRPC.create();
    const dupSummaryRouter = tDup.router({
      alpha: tDup.procedure
        .meta({ title: "Shared action summary", description: "First action." })
        .output(z.object({ ok: z.boolean() }))
        .query(() => ({ ok: true })),
      beta: tDup.procedure
        .meta({ title: "Shared action summary", description: "Second action." })
        .output(z.object({ ok: z.boolean() }))
        .query(() => ({ ok: true })),
    });
    const dupTrpcErr = expectTranslationError(() =>
      emitOpenRpc({
        kind: "trpc",
        router: dupSummaryRouter,
        info: { title: "DupSummary", version: "1.0.0" },
      }),
    );
    expect(dupTrpcErr.code).toBe("duplicate_method_summary");
    expect(dupTrpcErr.message).toContain("alpha");
    expect(dupTrpcErr.message).toContain("beta");

    // Verify pinned openrpc/rules.yml itself flags duplicate summaries with unique-method-summary warn.
    const dupSummaryDoc = (await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "identity.openrpc.json"),
    ).json()) as { methods: Array<{ name: string; summary: string }> };
    const bindMethodEntry = dupSummaryDoc.methods.find((m) => m.name === "bind");
    const healthMethodEntry = dupSummaryDoc.methods.find((m) => m.name === "health");
    expect(bindMethodEntry).toBeDefined();
    expect(healthMethodEntry).toBeDefined();
    if (bindMethodEntry !== undefined && healthMethodEntry !== undefined) {
      healthMethodEntry.summary = bindMethodEntry.summary;
    }
    await withTempDir("openrpc-check-ac7-unique-summary-", async (dir) => {
      const filePath = path.join(dir, "dup-summary.openrpc.json");
      await Bun.write(filePath, `${JSON.stringify(dupSummaryDoc, null, 2)}\n`);

      const lintRes = await runCmd([
        LINTER_BIN,
        "lint",
        filePath,
        "-r",
        RULES_PATH,
        "--format",
        "json",
      ]);
      expect({
        step: "lint-dup-summary",
        exitCode: lintRes.exitCode,
        stderr: lintRes.stderr,
      }).toMatchObject({ exitCode: 0 });

      const parsedDiagnostics: unknown = JSON.parse(lintRes.stdout.trim()) ?? [];
      expect(Array.isArray(parsedDiagnostics)).toBe(true);
      const pairs = (parsedDiagnostics as Array<{ ruleId?: unknown; severity?: unknown }>).map(
        (d) => [d.ruleId, d.severity],
      );
      expect(pairs).toEqual([["unique-method-summary", "warn"]]);
    });

    // Legacy exports in src/index.ts stay intact and new emitter exports are present.
    for (const exportName of [
      "buildClient",
      "resolveCompileArgs",
      "callServiceOperation",
      "createClientRegistry",
      "readBoundedStream",
      "validateConfig",
      "defineConfig",
      "resolveServiceRequestConfig",
      "fromLua",
      "generateLua",
      "generateServiceLua",
      "actionArgsJsonSchema",
      "luaString",
      "runRuntimeProgram",
      "createRuntimeRegistry",
      "inspectTrpcRouter",
      "actionNameSegment",
      // New TASK-05 exports:
      "emitOpenRpc",
      "emitOpenRpcFromFile",
      "OpenRpcTranslationError",
      "formatOpenRpcJson",
      "readTrpcRouterForOpenRpc",
      "unwrapTrpcOpenApiDocument",
    ]) {
      expect(Object.hasOwn(pkgIndex, exportName)).toBe(true);
    }

    // Check every src/*.ts file: zero forbidden strings in code; zero anywhere in TASK-05's src files.
    const srcDir = path.join(PACKAGE_ROOT, "src");
    const srcFiles = (await readdir(srcDir)).filter((name) => name.endsWith(".ts")).sort();
    const task05SrcFiles = new Set(["trpc-openapi.ts", "openrpc-emitter.ts", "cli.ts", "index.ts"]);
    for (const fileName of srcFiles) {
      const raw = await Bun.file(path.join(srcDir, fileName)).text();
      const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
      for (const forbidden of ["home-one", "identity", "badge", "refresh"]) {
        expect(withoutComments.toLowerCase()).not.toContain(forbidden);
        if (task05SrcFiles.has(fileName)) {
          expect(raw.toLowerCase()).not.toContain(forbidden);
        }
      }
    }

    console.log(
      `AC-7 observation: verified 3/3 openrpc/fixtures goldens via ${LINTER_BIN} (0 diagnostics) + T1 reader, non-empty untyped result schema & F-TASK-05-7 {minLength:1} source -> [["schema-type","warn"]], duplicate summary refused + pinned rule -> [["unique-method-summary","warn"]], index.ts export growth, and zero forbidden strings across ${srcFiles.length} src/*.ts files`,
    );
  }, 60_000);
});

describe("TASK-09: Strip repeated reserved headers before duplicate-parameter check", () => {
  type ReservedHeaderCase = {
    readonly id: string;
    readonly scope: "operation" | "path";
    readonly parameters: readonly Record<string, unknown>[];
    readonly componentsParameters?: Record<string, Record<string, unknown>>;
    readonly reservedHeaderNames?: readonly string[];
    readonly expectedParams: [string, string][];
  };

  function buildWidgetsHeaderDoc(spec: {
    readonly scope: "operation" | "path";
    readonly parameters: readonly Record<string, unknown>[];
    readonly pathParameters?: readonly Record<string, unknown>[];
    readonly componentsParameters?: Record<string, Record<string, unknown>>;
  }): Record<string, unknown> {
    const doc = makeWidgetsRestWithErrorDoc();
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    const pathItem = paths["/widgets"];
    if (pathItem === undefined) {
      throw new Error("Expected /widgets path item in makeWidgetsRestWithErrorDoc()");
    }
    if (spec.scope === "path") {
      pathItem.parameters = spec.parameters;
    } else {
      if (spec.pathParameters !== undefined) {
        pathItem.parameters = spec.pathParameters;
      }
      const getOp = pathItem.get as Record<string, unknown> | undefined;
      if (getOp === undefined) {
        throw new Error("Expected GET /widgets operation in makeWidgetsRestWithErrorDoc()");
      }
      getOp.parameters = spec.parameters;
    }
    if (spec.componentsParameters !== undefined) {
      doc.components = { parameters: spec.componentsParameters };
    }
    return doc;
  }

  const repeatedReservedHeaderCases: readonly ReservedHeaderCase[] = [
    {
      id: "op-auth-repeat",
      scope: "operation",
      parameters: [
        { name: "Authorization", in: "header", schema: { type: "string" } },
        { name: "authorization", in: "header", schema: { type: "string" } },
      ],
      expectedParams: [],
    },
    {
      id: "op-accept-content-type-repeat",
      scope: "operation",
      parameters: [
        { name: "Accept", in: "header", schema: { type: "string" } },
        { name: "ACCEPT", in: "header", schema: { type: "string" } },
        { name: "content-type", in: "header", schema: { type: "string" } },
        { name: "Content-Type", in: "header", schema: { type: "string" } },
      ],
      expectedParams: [],
    },
    {
      id: "op-managed-repeat",
      scope: "operation",
      parameters: [
        { name: "X-Managed", in: "header", schema: { type: "string" } },
        { name: "x-managed", in: "header", schema: { type: "string" } },
      ],
      reservedHeaderNames: ["X-Managed"],
      expectedParams: [],
    },
    {
      id: "path-auth-repeat",
      scope: "path",
      parameters: [
        { name: "Authorization", in: "header", schema: { type: "string" } },
        { name: "AUTHORIZATION", in: "header", schema: { type: "string" } },
      ],
      expectedParams: [],
    },
    {
      id: "op-ref-auth-plus-inline-forbidden-schema",
      scope: "operation",
      componentsParameters: {
        Auth: { name: "Authorization", in: "header", schema: { type: "string" } },
      },
      parameters: [
        { $ref: "#/components/parameters/Auth" },
        {
          name: "authorization",
          in: "header",
          schema: { unevaluatedProperties: false },
        },
      ],
      expectedParams: [],
    },
    {
      id: "op-auth-repeat-plus-trace",
      scope: "operation",
      parameters: [
        { name: "Authorization", in: "header", schema: { type: "string" } },
        { name: "authorization", in: "header", schema: { type: "string" } },
        { name: "X-Trace-Id", in: "header", schema: { type: "string" } },
      ],
      expectedParams: [["X-Trace-Id", "header"]],
    },
  ];

  test("TASK-09 AC-1: REST translation strips repeated reserved headers before duplicate check", async () => {
    for (const c of repeatedReservedHeaderCases) {
      const doc = buildWidgetsHeaderDoc(c);
      const emitted = emitOpenRpc(
        { kind: "openapi", document: doc },
        c.reservedHeaderNames !== undefined
          ? { reservedHeaderNames: c.reservedHeaderNames }
          : undefined,
      );
      const parsed = await assertPassesLinterAndStrictReader(emitted.json, `task09-ac1-${c.id}`);
      const method = parsed.methods[0];
      expect(method?.["x-http"]?.protocol).toEqual("rest");
      expect(method?.params.map((p) => [p.name, p["x-http-in"]])).toEqual(c.expectedParams);
    }

    console.log(
      `TASK-09 AC-1 observation: verified ${repeatedReservedHeaderCases.length}/6 repeated reserved-header cases in REST mode via ${LINTER_BIN} (validate exit 0, lint -r ${RULES_PATH} === []) + T1 strict reader`,
    );
  }, 60_000);

  test("TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check", async () => {
    for (const c of repeatedReservedHeaderCases) {
      const doc = buildWidgetsHeaderDoc(c);
      const emitted = emitOpenRpc(
        { kind: "openapi", document: doc },
        {
          trpcOpenApi: true,
          ...(c.reservedHeaderNames !== undefined
            ? { reservedHeaderNames: c.reservedHeaderNames }
            : {}),
        },
      );
      const parsed = await assertPassesLinterAndStrictReader(emitted.json, `task09-ac2-${c.id}`);
      const method = parsed.methods[0];
      expect(method?.["x-http"]?.protocol).toEqual("trpc");
      expect(method?.params.map((p) => [p.name, p["x-http-in"]])).toEqual(c.expectedParams);
    }

    console.log(
      `TASK-09 AC-2 observation: verified ${repeatedReservedHeaderCases.length}/6 repeated reserved-header cases in trpcOpenApi mode via ${LINTER_BIN} (validate exit 0, lint -r ${RULES_PATH} === []) + T1 strict reader`,
    );
  }, 60_000);

  test("TASK-09 AC-3: repeated non-reserved headers remain refused in REST and trpcOpenApi modes", () => {
    const refusedCases: readonly {
      readonly id: string;
      readonly pathParameters?: readonly Record<string, unknown>[];
      readonly parameters: readonly Record<string, unknown>[];
      readonly reservedHeaderNames?: readonly string[];
      readonly expectedName: string;
    }[] = [
      {
        id: "op-x-foo-repeat",
        parameters: [
          { name: "X-Foo", in: "header", schema: { type: "string" } },
          { name: "x-foo", in: "header", schema: { type: "string" } },
        ],
        expectedName: "x-foo",
      },
      {
        id: "op-x-managed-unreserved",
        parameters: [
          { name: "X-Managed", in: "header", schema: { type: "string" } },
          { name: "x-managed", in: "header", schema: { type: "string" } },
        ],
        expectedName: "x-managed",
      },
      {
        id: "op-x-trace-id-repeat-with-other-managed",
        parameters: [
          { name: "X-Trace-Id", in: "header", schema: { type: "string" } },
          { name: "X-Trace-Id", in: "header", schema: { type: "string" } },
        ],
        reservedHeaderNames: ["X-Managed"],
        expectedName: "X-Trace-Id",
      },
      {
        id: "inherited-query-plus-op-x-foo-repeat",
        pathParameters: [{ name: "limit", in: "query", schema: { type: "string" } }],
        parameters: [
          { name: "X-Foo", in: "header", schema: { type: "string" } },
          { name: "x-foo", in: "header", schema: { type: "string" } },
        ],
        expectedName: "x-foo",
      },
    ];

    for (const trpcOpenApi of [false, true] as const) {
      for (const c of refusedCases) {
        const doc = buildWidgetsHeaderDoc({
          scope: "operation",
          parameters: c.parameters,
          ...(c.pathParameters !== undefined ? { pathParameters: c.pathParameters } : {}),
        });
        const err = expectTranslationError(() =>
          emitOpenRpc(
            { kind: "openapi", document: doc },
            {
              ...(trpcOpenApi ? { trpcOpenApi: true } : {}),
              ...(c.reservedHeaderNames !== undefined
                ? { reservedHeaderNames: c.reservedHeaderNames }
                : {}),
            },
          ),
        );
        expect(err.code).toBe("param_name_clash");
        expect(err.message).toContain(c.expectedName);
        expect(err.message.toLowerCase()).toContain(c.expectedName.toLowerCase());
      }
    }

    console.log(
      `TASK-09 AC-3 observation: verified ${refusedCases.length} non-reserved duplicate-header cases (including inherited path query param forcing tRPC merge rewrite) refused with param_name_clash in both REST and trpcOpenApi modes (${refusedCases.length * 2}/${refusedCases.length * 2} real OpenAPI document refusals)`,
    );
  });
});

describe("Characterization pins (U5): OpenAPI emitter, tRPC router, and emit-openrpc --check refusals", () => {
  test("SN-3: emitOpenRpc refuses duplicate method names, external $refs, missing/non-2xx responses, missing param/body schemas, and boolean exclusiveMinimum without minimum", () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly expectedCode: string;
      readonly expectedOperation: string;
      readonly doc: Record<string, unknown>;
    }> = [
      {
        label: "duplicate operationId",
        expectedCode: "duplicate_method_name",
        expectedOperation: "same",
        doc: makeBaseOpenApiDoc({
          "/first": {
            get: {
              operationId: "same",
              summary: "First operation",
              description: "First operation sharing operationId.",
              responses: { "204": { description: "OK." } },
            },
          },
          "/second": {
            get: {
              operationId: "same",
              summary: "Second operation",
              description: "Second operation sharing operationId.",
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      },
      {
        label: "external parameter $ref",
        expectedCode: "unsupported_ref",
        expectedOperation: "extParamOp",
        doc: makeBaseOpenApiDoc({
          "/ext": {
            get: {
              operationId: "extParamOp",
              summary: "External parameter ref",
              description: "Uses an external parameter $ref.",
              parameters: [{ $ref: "https://x/y" }],
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      },
      {
        label: "operation with no responses",
        expectedCode: "missing_responses",
        expectedOperation: "noRespOp",
        doc: makeBaseOpenApiDoc({
          "/no-resp": {
            get: {
              operationId: "noRespOp",
              summary: "No responses",
              description: "Omits responses object entirely.",
            },
          },
        }),
      },
      {
        label: "operation with only a 404 response",
        expectedCode: "missing_success_response",
        expectedOperation: "only404Op",
        doc: makeBaseOpenApiDoc({
          "/only-404": {
            get: {
              operationId: "only404Op",
              summary: "Only 404",
              description: "Declares only a 404 error response.",
              responses: { "404": { description: "Not found." } },
            },
          },
        }),
      },
      {
        label: "query parameter with no schema",
        expectedCode: "missing_param_schema",
        expectedOperation: "noParamSchemaOp",
        doc: makeBaseOpenApiDoc({
          "/no-param-schema": {
            get: {
              operationId: "noParamSchemaOp",
              summary: "Missing param schema",
              description: "Declares a query parameter with no schema.",
              parameters: [{ name: "q", in: "query" }],
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      },
      {
        label: "JSON body with no schema",
        expectedCode: "missing_body_schema",
        expectedOperation: "noBodySchemaOp",
        doc: makeBaseOpenApiDoc({
          "/no-body-schema": {
            post: {
              operationId: "noBodySchemaOp",
              summary: "Missing body schema",
              description: "Declares a JSON requestBody with no schema.",
              requestBody: {
                required: true,
                content: { "application/json": {} },
              },
              responses: { "204": { description: "OK." } },
            },
          },
        }),
      },
      {
        label: "boolean exclusiveMinimum without minimum",
        expectedCode: "invalid_exclusive_bound",
        expectedOperation: "badExclMinOp",
        doc: makeBaseOpenApiDoc(
          {
            "/bad-excl-min": {
              get: {
                operationId: "badExclMinOp",
                summary: "Invalid exclusiveMinimum",
                description: "Uses OpenAPI 3.0 boolean exclusiveMinimum without minimum.",
                parameters: [
                  {
                    name: "n",
                    in: "query",
                    schema: { type: "number", exclusiveMinimum: true },
                  },
                ],
                responses: { "204": { description: "OK." } },
              },
            },
          },
          { openapi: "3.0.3" },
        ),
      },
    ];

    for (const tc of cases) {
      const err = expectTranslationError(() => emitOpenRpc({ kind: "openapi", document: tc.doc }));
      expect(err.code, tc.label).toBe(tc.expectedCode);
      expect(err.operation, tc.label).toBe(tc.expectedOperation);
      expect(err.message, tc.label).toContain(tc.expectedOperation);
    }
  });

  test("SN-3: emit-openrpc CLI refuses cyclic components.parameters $ref within 10s", async () => {
    const cyclicDoc = makeBaseOpenApiDoc(
      {
        "/cyclic": {
          get: {
            operationId: "cyclicParamOp",
            summary: "Cyclic parameter ref",
            description: "References cyclic components.parameters entries.",
            parameters: [{ $ref: "#/components/parameters/LoopA" }],
            responses: { "204": { description: "OK." } },
          },
        },
      },
      {
        components: {
          parameters: {
            LoopA: { $ref: "#/components/parameters/LoopB" },
            LoopB: { $ref: "#/components/parameters/LoopA" },
          },
        },
      },
    );

    await withTempDir("sn3-cyclic-param-", async (dir) => {
      const inputPath = path.join(dir, "cyclic.openapi.json");
      await Bun.write(inputPath, `${JSON.stringify(cyclicDoc, null, 2)}\n`);
      const res = await runCmd(
        ["bun", CLI_PATH, "emit-openrpc", "--kind", "openapi", "--input", inputPath],
        REPO_ROOT,
        10_000,
      );
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe("");
      expect(res.stderr).toBe(
        'Cyclic $ref "#/components/parameters/LoopA" in operation "cyclicParamOp"\n',
      );
    });
  }, 20_000);

  test("SN-4: emitOpenRpc refuses unknown tRPC meta.errors, non-Zod validators, non-boolean meta.deprecated, bad meta.keywords, and subscription-only routers", () => {
    const t = initTRPC.meta<Record<string, unknown>>().create();
    const info = { title: "Bad tRPC", version: "1.0.0" };

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly expectedCode: string;
      readonly expectedMessage: string;
      readonly router: ReturnType<typeof t.router>;
    }> = [
      {
        label: "unknown meta.errors code",
        expectedCode: "invalid_meta_errors",
        expectedMessage: 'tRPC procedure "badErr" declares unknown meta.errors code "NOT_A_CODE"',
        router: t.router({
          badErr: t.procedure
            .meta({
              title: "Bad error",
              description: "Declares an unknown tRPC error code.",
              errors: ["NOT_A_CODE"],
            })
            .query(() => "ok"),
        }),
      },
      {
        label: "plain-function input validator",
        expectedCode: "unsupported_input_validator",
        expectedMessage: 'tRPC procedure "badInput" uses a non-Zod input validator',
        router: t.router({
          badInput: t.procedure
            .meta({
              title: "Bad input",
              description: "Uses a plain function as input validator.",
            })
            .input((val: unknown) => val)
            .query(() => "ok"),
        }),
      },
      {
        label: "plain-function output validator",
        expectedCode: "unsupported_output_validator",
        expectedMessage: 'tRPC procedure "badOutput" uses a non-Zod output validator',
        router: t.router({
          badOutput: t.procedure
            .meta({
              title: "Bad output",
              description: "Uses a plain function as output validator.",
            })
            .output((val: unknown) => val)
            .query(() => "ok"),
        }),
      },
      {
        label: "non-boolean meta.deprecated",
        expectedCode: "invalid_deprecated",
        expectedMessage: 'tRPC procedure "badDeprecated" meta.deprecated must be a boolean',
        router: t.router({
          badDeprecated: t.procedure
            .meta({
              title: "Bad deprecated",
              description: "Sets meta.deprecated to a string.",
              deprecated: "yes",
            })
            .query(() => "ok"),
        }),
      },
      {
        label: "non-string-list meta.keywords",
        expectedCode: "invalid_keywords",
        expectedMessage: 'tRPC procedure "badKeywords" has invalid meta.keywords: "[array]"',
        router: t.router({
          badKeywords: t.procedure
            .meta({
              title: "Bad keywords",
              description: "Sets meta.keywords to an array containing a number.",
              keywords: [123],
            })
            .query(() => "ok"),
        }),
      },
      {
        label: "subscription-only router",
        expectedCode: "empty_router",
        expectedMessage: "tRPC router declares no query or mutation procedures",
        router: t.router({
          onlySub: t.procedure
            .meta({
              title: "Only subscription",
              description: "Subscriptions are skipped, leaving zero procedures.",
            })
            .subscription(async function* () {
              yield "tick";
            }),
        }),
      },
    ];

    for (const tc of cases) {
      const err = expectTranslationError(() =>
        emitOpenRpc({ kind: "trpc", router: tc.router, info }),
      );
      expect(err.code, tc.label).toBe(tc.expectedCode);
      expect(err.message, tc.label).toBe(tc.expectedMessage);
    }
  });

  test("SN-8: emit-openrpc --check preserves drifted file, refuses missing --out file without creating it, and refuses --check without --out", async () => {
    await withTempDir("sn8-emit-check-", async (dir) => {
      const driftedOut = path.join(dir, "drifted.openrpc.json");
      await Bun.write(driftedOut, "{}\n");
      const driftRes = await runCmd([
        "bun",
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "openapi",
        "--input",
        IDENTITY_OPENAPI_PATH,
        "--out",
        driftedOut,
        "--check",
      ]);
      expect(driftRes.exitCode).toBe(1);
      expect(driftRes.stdout).toBe("");
      expect(driftRes.stderr).toBe(`OpenRPC drift detected: ${driftedOut}\n`);
      expect(await Bun.file(driftedOut).text()).toBe("{}\n");

      const missingOut = path.join(dir, "missing.openrpc.json");
      const missingRes = await runCmd([
        "bun",
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "openapi",
        "--input",
        IDENTITY_OPENAPI_PATH,
        "--out",
        missingOut,
        "--check",
      ]);
      expect(missingRes.exitCode).toBe(1);
      expect(missingRes.stdout).toBe("");
      expect(missingRes.stderr).toBe(`OpenRPC drift detected: ${missingOut}\n`);
      expect(await Bun.file(missingOut).exists()).toBe(false);

      const noOutRes = await runCmd([
        "bun",
        CLI_PATH,
        "emit-openrpc",
        "--kind",
        "openapi",
        "--input",
        IDENTITY_OPENAPI_PATH,
        "--check",
      ]);
      expect(noOutRes.exitCode).not.toBe(0);
      expect(noOutRes.stdout).toBe("");
      expect(noOutRes.stderr).toContain("--check requires --out <path>");
    });
  }, 30_000);
});
