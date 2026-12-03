import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { buildClient, type inspectTrpcRouter } from "../src/index.ts";
import { makeTempDir, makeUuidV4, removeTempDirs, runCmd } from "./e2e-helpers.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const MAX_STDIN_BYTES = 16 * 1024 * 1024;
const AUTH_ENV_VAR = "RUNTIME_CHAR_AUTH_TOKEN";
const API_KEY_ENV_VAR = "RUNTIME_CHAR_API_KEY";

type RecordedRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly authorization: string | null;
  readonly apiKey: string | null;
};

const FIXTURE_ROUTER_BODY = [
  "export const router = t.router({",
  "  ping: t.procedure",
  '    .meta({ title: "Ping", description: "Echo optional note and tags", keywords: "ping" })',
  "    .input(z.object({",
  "      note: z.string().optional(),",
  "      tags: z.array(z.string()).optional(),",
  "    }))",
  "    .output(z.object({",
  "      pong: z.literal(true),",
  "      note: z.string().nullable(),",
  "      tags: z.array(z.string()),",
  "    }))",
  "    .query(({ input }) => ({",
  "      pong: true as const,",
  "      note: input.note ?? null,",
  "      tags: input.tags ?? [],",
  "    })),",
  "  submitItem: t.procedure",
  '    .meta({ title: "Submit item", description: "Validate and measure input", keywords: "submit" })',
  "    .input(z.object({",
  "      name: z.string().min(2),",
  "      count: z.number().int().min(1),",
  "      nested: z.object({ tags: z.array(z.string()) }).optional(),",
  "    }))",
  "    .output(z.object({",
  "      accepted: z.literal(true),",
  "      nameLength: z.number().int(),",
  "      count: z.number().int(),",
  "    }))",
  "    .mutation(({ input }) => ({",
  "      accepted: true as const,",
  "      nameLength: input.name.length,",
  "      count: input.count,",
  "    })),",
  "  failNotFound: t.procedure",
  '    .meta({ title: "Fail not found", description: "Always throws NOT_FOUND", keywords: "fail" })',
  "    .input(z.object({}))",
  "    .query(() => {",
  '      throw new TRPCError({ code: "NOT_FOUND", message: "missing" });',
  "    }),",
  "});",
].join("\n");

function makeRuntimeToken(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(16).toString("hex")}`;
}

function makeEnv(
  overrides: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env[AUTH_ENV_VAR];
  delete env[API_KEY_ENV_VAR];
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return env;
}

async function writeFixtureRouter(dir: string): Promise<string> {
  const modulePath = path.join(dir, "runtime-char-router.ts");
  const trpcServerImport = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
  const zodImport = path.resolve(PACKAGE_ROOT, "node_modules", "zod");
  const source = [
    `import { initTRPC, TRPCError } from ${JSON.stringify(trpcServerImport)};`,
    `import { z } from ${JSON.stringify(zodImport)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    FIXTURE_ROUTER_BODY,
    "",
  ].join("\n");
  await Bun.write(modulePath, source);
  return modulePath;
}

let server: Bun.Server<undefined> | undefined;
const requests: RecordedRequest[] = [];
let entryPath = "";
let serviceUuid = "";
let authToken = "";
let apiKey = "";

beforeAll(async () => {
  const tmp = await makeTempDir("cg-runtime-char-");
  const routerPath = await writeFixtureRouter(tmp);
  const loaded = (await import(pathToFileURL(routerPath).href)) as {
    router: Parameters<typeof inspectTrpcRouter>[0];
  };

  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsed = new URL(req.url);
      requests.push({
        method: req.method,
        pathname: parsed.pathname,
        authorization: req.headers.get("authorization"),
        apiKey: req.headers.get("x-client-key"),
      });
      return fetchRequestHandler({
        endpoint: "/trpc",
        req,
        router: loaded.router as never,
        createContext: (() => ({})) as never,
        allowBatching: false,
      });
    },
  });

  const port = server.port;
  if (port === undefined) {
    throw new Error("Bun.serve did not bind a loopback port");
  }

  serviceUuid = makeUuidV4();
  authToken = makeRuntimeToken("auth");
  apiKey = makeRuntimeToken("key");

  const outDir = path.join(tmp, "out");
  const built = await buildClient({
    config: {
      mode: "bundled",
      binaryName: "runtime-char-client",
      url: `http://127.0.0.1:${port}/trpc`,
      allowLoopbackHttp: true,
      auth: { ref: AUTH_ENV_VAR },
      headers: {
        "x-client-key": { ref: API_KEY_ENV_VAR },
      },
      services: [
        {
          uuid: serviceUuid,
          name: "fixture",
          module: routerPath,
          exportName: "router",
        },
      ],
    },
    outDir,
    compile: false,
  });

  if (!built.ok) {
    throw new Error(`buildClient failed in characterization setup: ${JSON.stringify(built)}`);
  }
  const binaryName = built.binaries[0]?.name;
  if (binaryName === undefined) {
    throw new Error("buildClient returned no binaries");
  }
  entryPath = path.join(outDir, ".entries", `${binaryName}.ts`);
});

beforeEach(() => {
  requests.length = 0;
});

afterAll(async () => {
  server?.stop(true);
  await removeTempDirs();
});

function validEnv(): Record<string, string> {
  return makeEnv({
    [AUTH_ENV_VAR]: authToken,
    [API_KEY_ENV_VAR]: apiKey,
  });
}

describe("runtime program characterization", () => {
  test("exits 1 with missing_arguments for no args, one arg, only call, call plus one arg, and before reading stdin", async () => {
    const valid = validEnv();
    const expected = {
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"invalid_request","reason":"missing_arguments"}\n',
    };

    expect(await runCmd(["bun", entryPath], { env: valid })).toEqual(expected);
    expect(await runCmd(["bun", entryPath, "call"], { env: valid })).toEqual(expected);
    expect(await runCmd(["bun", entryPath, serviceUuid], { env: valid })).toEqual(expected);
    expect(await runCmd(["bun", entryPath, "call", serviceUuid], { env: valid })).toEqual(expected);
    expect(await runCmd(["bun", entryPath], { env: valid, stdinText: "{not-json" })).toEqual(
      expected,
    );
    expect(requests).toEqual([]);
  });

  test("shifts one optional leading call word, runs with or without call, and ignores extra trailing args", async () => {
    const valid = validEnv();

    const withCall = await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
      env: valid,
      stdinText: JSON.stringify({ note: "with-call", tags: {} }),
    });
    expect(withCall).toEqual({
      exitCode: 0,
      stdout: '{"pong":true,"note":"with-call","tags":[]}\n',
      stderr: "",
    });

    const withoutCall = await runCmd(["bun", entryPath, serviceUuid, "ping"], {
      env: valid,
      stdinText: JSON.stringify({ note: "without-call" }),
    });
    expect(withoutCall).toEqual({
      exitCode: 0,
      stdout: '{"pong":true,"note":"without-call","tags":[]}\n',
      stderr: "",
    });

    const extraArg = await runCmd(["bun", entryPath, "call", serviceUuid, "ping", "ignored"], {
      env: valid,
      stdinText: JSON.stringify({ note: "extra-arg" }),
    });
    expect(extraArg).toEqual({
      exitCode: 0,
      stdout: '{"pong":true,"note":"extra-arg","tags":[]}\n',
      stderr: "",
    });

    // Only one leading "call" is shifted; a second "call" is treated as the service uuid.
    const doubleCall = await runCmd(["bun", entryPath, "call", "call", "ping"], {
      env: valid,
      stdinText: "{}",
    });
    expect(doubleCall).toEqual({
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"unknown_service","reason":"unknown_uuid"}\n',
    });

    expect(requests).toEqual([
      {
        method: "GET",
        pathname: "/trpc/ping",
        authorization: `Bearer ${authToken}`,
        apiKey,
      },
      {
        method: "GET",
        pathname: "/trpc/ping",
        authorization: `Bearer ${authToken}`,
        apiKey,
      },
      {
        method: "GET",
        pathname: "/trpc/ping",
        authorization: `Bearer ${authToken}`,
        apiKey,
      },
    ]);
  });

  test("treats empty, whitespace-only, and closed stdin as an empty object input", async () => {
    const valid = validEnv();
    const expectedPing = {
      exitCode: 0,
      stdout: '{"pong":true,"note":null,"tags":[]}\n',
      stderr: "",
    };

    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
        env: valid,
        stdinText: "",
      }),
    ).toEqual(expectedPing);
    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
        env: valid,
        stdinText: "  \n\t \r\n",
      }),
    ).toEqual(expectedPing);
    expect(await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], { env: valid })).toEqual(
      expectedPing,
    );
    expect(requests).toHaveLength(3);

    // Empty stdin becomes {}, which triggers invalid_input on an operation with required fields.
    const emptyForRequired = await runCmd(["bun", entryPath, "call", serviceUuid, "submitItem"], {
      env: valid,
      stdinText: "",
    });
    expect(emptyForRequired).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"invalid_input","validationIssues":[{"path":"count","message":"Invalid input: expected number, received undefined"},{"path":"name","message":"Invalid input: expected string, received undefined"}]}\n',
    });
    expect(requests).toHaveLength(3);
  });

  test("exits 1 with invalid_json on malformed stdin before checking service or config", async () => {
    const expected = {
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"invalid_request","reason":"invalid_json"}\n',
    };

    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
        env: validEnv(),
        stdinText: "{not-json",
      }),
    ).toEqual(expected);
    expect(
      await runCmd(["bun", entryPath, "call", makeUuidV4(), "ping"], {
        env: makeEnv(),
        stdinText: "{not-json",
      }),
    ).toEqual(expected);
    expect(requests).toEqual([]);
  });

  test("accepts stdin up to 16 MiB (including multi-chunk UTF-8) and exits 1 with request_too_large above 16 MiB bytes", async () => {
    const valid = validEnv();
    const prefix = '{"name":"';
    const suffix = '","count":1}';
    const exactFillLen = MAX_STDIN_BYTES - Buffer.byteLength(prefix + suffix, "utf8");

    const exact16MiB = await runCmd(["bun", entryPath, "call", serviceUuid, "submitItem"], {
      env: valid,
      stdinText: `${prefix}${"a".repeat(exactFillLen)}${suffix}`,
    });
    expect(exact16MiB).toEqual({
      exitCode: 0,
      stdout: `{"accepted":true,"nameLength":${exactFillLen},"count":1}\n`,
      stderr: "",
    });

    // Multi-byte UTF-8 spanning multiple pipe chunks (~240 KiB, 2- and 4-byte code points).
    const utf8Text = "café🚀".repeat(25_000);
    const multiChunkUtf8 = await runCmd(["bun", entryPath, "call", serviceUuid, "submitItem"], {
      env: valid,
      stdinText: JSON.stringify({ name: utf8Text, count: 2 }),
    });
    expect(multiChunkUtf8).toEqual({
      exitCode: 0,
      stdout: `{"accepted":true,"nameLength":${utf8Text.length},"count":2}\n`,
      stderr: "",
    });
    expect(requests).toHaveLength(2);

    const expectedTooLarge = {
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"invalid_request","reason":"request_too_large"}\n',
    };

    // 16 MiB + 1 ASCII byte.
    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "submitItem"], {
        env: valid,
        stdinText: `${prefix}${"a".repeat(exactFillLen + 1)}${suffix}`,
      }),
    ).toEqual(expectedTooLarge);

    // Fewer than 16M UTF-16 code units, but 16 MiB + 1 UTF-8 bytes ("é" is 2 bytes).
    const utf8OverBytes = `${prefix}${"é".repeat(Math.floor(exactFillLen / 2) + 1)}${suffix}`;
    expect(utf8OverBytes.length).toBeLessThan(MAX_STDIN_BYTES);
    expect(Buffer.byteLength(utf8OverBytes, "utf8")).toBe(MAX_STDIN_BYTES + 1);
    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "submitItem"], {
        env: valid,
        stdinText: utf8OverBytes,
      }),
    ).toEqual(expectedTooLarge);

    // Size refusal happens before JSON parsing and service lookup.
    expect(
      await runCmd(["bun", entryPath, "call", makeUuidV4(), "ping"], {
        env: valid,
        stdinText: "x".repeat(MAX_STDIN_BYTES + 1),
      }),
    ).toEqual(expectedTooLarge);
    expect(requests).toHaveLength(2);
  });

  test("exits 1 with config_refused listing issue code and field only, without leaking credentials", async () => {
    const missingAuth = await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
      env: makeEnv({ [API_KEY_ENV_VAR]: apiKey }),
      stdinText: "{}",
    });
    expect(missingAuth).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"config_refused","issues":[{"code":"missing_env_var","field":"auth"}]}\n',
    });

    const multipleIssues = await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
      env: makeEnv({ NODE_TLS_REJECT_UNAUTHORIZED: "0" }),
      stdinText: "{}",
    });
    expect(multipleIssues).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"config_refused","issues":[{"code":"tls_verification_disabled","field":"env.NODE_TLS_REJECT_UNAUTHORIZED"},{"code":"missing_env_var","field":"headers.x-client-key"},{"code":"missing_env_var","field":"auth"}]}\n',
    });

    const crlfSecret = makeRuntimeToken("secret");
    const crlfRefused = await runCmd(["bun", entryPath, "call", serviceUuid, "ping"], {
      env: makeEnv({
        [AUTH_ENV_VAR]: `${crlfSecret}\r\nX-Injected: 1`,
        [API_KEY_ENV_VAR]: apiKey,
      }),
      stdinText: "{}",
    });
    expect(crlfRefused).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"config_refused","issues":[{"code":"auth_crlf_forbidden","field":"auth"}]}\n',
    });
    expect(requests).toEqual([]);
  });

  test("exits 1 with invalid_input including validationIssues and takes precedence over config_refused", async () => {
    const multipleValidationIssues = await runCmd(
      ["bun", entryPath, "call", serviceUuid, "submitItem"],
      {
        env: validEnv(),
        stdinText: JSON.stringify({ name: "a", count: "two", nested: { tags: [123] } }),
      },
    );
    expect(multipleValidationIssues).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"invalid_input","validationIssues":[{"path":"count","message":"Invalid input: expected number, received string"},{"path":"name","message":"Too small: expected string to have >=2 characters"},{"path":"nested.tags[0]","message":"Invalid input: expected string, received number"}]}\n',
    });

    // Input validation runs before runtime config resolution.
    const invalidInputBeatsConfigRefused = await runCmd(
      ["bun", entryPath, "call", serviceUuid, "submitItem"],
      {
        env: makeEnv(),
        stdinText: JSON.stringify({ count: 0 }),
      },
    );
    expect(invalidInputBeatsConfigRefused).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        '{"ok":false,"error":"invalid_input","validationIssues":[{"path":"count","message":"Too small: expected number to be >=1"},{"path":"name","message":"Invalid input: expected string, received undefined"}]}\n',
    });
    expect(requests).toEqual([]);
  });

  test("exits 1 with exact unknown_service, unknown_operation, and service_error status output", async () => {
    const valid = validEnv();

    expect(
      await runCmd(["bun", entryPath, "call", makeUuidV4(), "ping"], {
        env: valid,
        stdinText: "{}",
      }),
    ).toEqual({
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"unknown_service","reason":"unknown_uuid"}\n',
    });

    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "noSuchOp"], {
        env: valid,
        stdinText: "{}",
      }),
    ).toEqual({
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"unknown_operation","reason":"unknown_name"}\n',
    });
    expect(requests).toEqual([]);

    expect(
      await runCmd(["bun", entryPath, "call", serviceUuid, "failNotFound"], {
        env: valid,
        stdinText: "{}",
      }),
    ).toEqual({
      exitCode: 1,
      stdout: "",
      stderr: '{"ok":false,"error":"service_error","reason":"NOT_FOUND","status":404}\n',
    });
    expect(requests).toHaveLength(1);
  });
});
