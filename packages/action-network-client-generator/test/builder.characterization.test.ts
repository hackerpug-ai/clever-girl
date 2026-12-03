import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { luaTargetsFor } from "../src/builder.ts";
import {
  actionArgsJsonSchema,
  buildClient,
  type NormalizedOperation,
  type NormalizedServiceContract,
  type ResolvedServiceConfig,
  resolveCompileArgs,
} from "../src/index.ts";
import { fromProgramJsonSchema, toProgramJsonSchema } from "../src/json-schema.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const RUNTIME_CLI_PATH = path.resolve(PACKAGE_ROOT, "src", "runtime-cli.ts");

const UUID_ALPHA = "11111111-1111-4111-8111-111111111111";
const UUID_BETA = "22222222-2222-4222-8222-222222222222";

const tempDirs: string[] = [];
const envRestores: Array<() => void> = [];

afterEach(async () => {
  while (envRestores.length > 0) {
    envRestores.pop()?.();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function setTempEnv(name: string, value: string): void {
  const hadOwn = Object.hasOwn(process.env, name);
  const previous = process.env[name];
  process.env[name] = value;
  envRestores.push(() => {
    if (hadOwn && previous !== undefined) {
      process.env[name] = previous;
    } else {
      delete process.env[name];
    }
  });
}

function makeRuntimeToken(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(16).toString("hex")}`;
}

function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Lists every directory (trailing `/`) and file under `root`, relative to `root`, sorted. */
async function listTree(root: string, rel = ""): Promise<string[]> {
  const dir = rel.length === 0 ? root : path.join(root, rel);
  const entries = await readdir(dir, { withFileTypes: true });
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  const out: string[] = [];
  for (const entry of sorted) {
    const childRel = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(`${childRel}/`);
      out.push(...(await listTree(root, childRel)));
    } else {
      out.push(childRel);
    }
  }
  return out;
}

async function writeTrpcRouter(dir: string, filename: string, body: string): Promise<string> {
  const modulePath = path.join(dir, filename);
  const trpcServerImport = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
  const zodImport = path.resolve(PACKAGE_ROOT, "node_modules", "zod");
  const source = [
    `import { initTRPC } from ${JSON.stringify(trpcServerImport)};`,
    `import { z } from ${JSON.stringify(zodImport)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    body,
    "",
  ].join("\n");
  await Bun.write(modulePath, source);
  return modulePath;
}

const STANDARD_ROUTER_BODY = [
  "export const router = t.router({",
  "  getItem: t.procedure",
  '    .meta({ title: "Get item", description: "Fetch one item", keywords: "get item" })',
  "    .input(z.object({",
  "      id: z.string(),",
  "      limit: z.number().int().default(10),",
  "      tags: z.array(z.string()).optional(),",
  "    }))",
  "    .output(z.object({",
  "      id: z.string(),",
  "      name: z.string(),",
  "    }))",
  '    .query(({ input }) => ({ id: input.id, name: "item" })),',
  "  stampItem: t.procedure",
  '    .meta({ title: "Stamp item", description: "Return a Date output", keywords: "stamp item" })',
  "    .input(z.object({ id: z.string() }))",
  "    .output(z.object({ id: z.string(), createdAt: z.date() }))",
  "    .mutation(({ input }) => ({ id: input.id, createdAt: new Date(0) })),",
  "});",
].join("\n");

const EXPECTED_RUN_ACTION_LUA = [
  "local function run_action(cmd, uuid, op, args, timeout_sec, uncertain_on_lost_output)",
  "  local argv = {}",
  "  for i = 1, #cmd do",
  "    argv[#argv + 1] = cmd[i]",
  "  end",
  '  argv[#argv + 1] = "call"',
  "  argv[#argv + 1] = uuid",
  "  argv[#argv + 1] = op",
  '  local payload = rex.json.encode(args or {}) .. "\\n"',
  "  local r = rex.exec(argv, { stdin = payload, timeout = timeout_sec })",
  "  if r == nil then",
  '    error("{\\"ok\\":false,\\"error\\":\\"service_unavailable\\",\\"reason\\":\\"exec_failed\\"}", 0)',
  "  end",
  "  if r.timed_out then",
  "    if uncertain_on_lost_output then",
  '      error("{\\"ok\\":false,\\"error\\":\\"unknown_outcome\\",\\"reason\\":\\"timeout\\",\\"retryable\\":false}", 0)',
  "    end",
  '    error("{\\"ok\\":false,\\"error\\":\\"service_unavailable\\",\\"reason\\":\\"timeout\\"}", 0)',
  "  end",
  "  if not r.ok then",
  '    local msg = ""',
  '    if type(r.stderr) == "string" then',
  '      msg = r.stderr:gsub("[\\r\\n]+", " "):gsub("^%s+", ""):gsub("%s+$", "")',
  "    end",
  '    if msg == "" then',
  "      if uncertain_on_lost_output then",
  '        msg = "{\\"ok\\":false,\\"error\\":\\"unknown_outcome\\",\\"reason\\":\\"empty_stderr\\",\\"retryable\\":false}"',
  "      else",
  '        msg = "{\\"ok\\":false,\\"error\\":\\"service_unavailable\\",\\"reason\\":\\"empty_stderr\\"}"',
  "      end",
  "    end",
  "    error(msg, 0)",
  "  end",
  '  if type(r.stdout) ~= "string" or r.stdout:gsub("%s+$", "") == "" then',
  "    if uncertain_on_lost_output then",
  '      error("{\\"ok\\":false,\\"error\\":\\"unknown_outcome\\",\\"reason\\":\\"empty_stdout\\",\\"retryable\\":false}", 0)',
  "    end",
  '    error("{\\"ok\\":false,\\"error\\":\\"service_unavailable\\",\\"reason\\":\\"empty_stdout\\"}", 0)',
  "  end",
  '  return (r.stdout:gsub("%s+$", ""))',
  "end",
].join("\n");

function expectedStandardActionsLua(
  prefix: string,
  cmdVar: string,
  timeoutVar: string,
  uuid: string,
): string {
  return [
    "rex.action({",
    `  name = "${prefix}_get_item",`,
    '  title = "Get item",',
    '  description = "Fetch one item",',
    '  category = "Action network",',
    '  keywords = "get item",',
    "  args = {",
    '    ["properties"] = {',
    '      ["id"] = {',
    '        ["type"] = "string",',
    "      },",
    '      ["limit"] = {',
    '        ["default"] = 10,',
    '        ["maximum"] = 9007199254740991,',
    '        ["minimum"] = -9007199254740991,',
    '        ["type"] = "integer",',
    "      },",
    '      ["tags"] = {',
    '        ["items"] = {',
    '          ["type"] = "string",',
    "        },",
    '        ["type"] = "array",',
    "      },",
    "    },",
    '    ["required"] = {',
    '      "id",',
    "    },",
    '    ["type"] = "object",',
    "  },",
    "  run = function(_ctx, args)",
    `    return run_action(${cmdVar}, "${uuid}", "getItem", args, ${timeoutVar}, false)`,
    "  end,",
    "})",
    "",
    "rex.action({",
    `  name = "${prefix}_stamp_item",`,
    '  title = "Stamp item",',
    '  description = "Return a Date output",',
    '  category = "Action network",',
    '  keywords = "stamp item",',
    "  args = {",
    '    ["properties"] = {',
    '      ["id"] = {',
    '        ["type"] = "string",',
    "      },",
    "    },",
    '    ["required"] = {',
    '      "id",',
    "    },",
    '    ["type"] = "object",',
    "  },",
    "  run = function(_ctx, args)",
    `    return run_action(${cmdVar}, "${uuid}", "stampItem", args, ${timeoutVar}, true)`,
    "  end,",
    "})",
  ].join("\n");
}

function expectedEntryText(spec: unknown): string {
  return [
    `import { runRuntimeProgram } from ${JSON.stringify(RUNTIME_CLI_PATH)};`,
    "",
    `const spec = ${JSON.stringify(spec)};`,
    "",
    "runRuntimeProgram(spec)",
    "  .then((code) => {",
    "    process.exitCode = code;",
    "  })",
    "  .catch(() => {",
    '    process.stderr.write(JSON.stringify({ ok: false, error: "runtime_failure" }) + "\\n");',
    "    process.exitCode = 1;",
    "  });",
    "",
  ].join("\n");
}

describe("builder characterization", () => {
  test("resolveCompileArgs returns exact argv without and with target", () => {
    expect(resolveCompileArgs("/tmp/entry.ts", "/tmp/bin/client")).toEqual([
      "bun",
      "build",
      "--compile",
      "--outfile",
      "/tmp/bin/client",
      "/tmp/entry.ts",
    ]);

    expect(resolveCompileArgs("/tmp/entry.ts", "/tmp/bin/client", "bun-linux-x64")).toEqual([
      "bun",
      "build",
      "--compile",
      "--target=bun-linux-x64",
      "--outfile",
      "/tmp/bin/client",
      "/tmp/entry.ts",
    ]);
  });

  test("buildClient returns exact invalid_config failure for refused config and duplicate unbundled names", async () => {
    const tmp = await makeTempDir("cg-char-invalid-");
    const validRouter = await writeTrpcRouter(tmp, "valid-router.ts", STANDARD_ROUTER_BODY);

    const invalidConfig = await buildClient({
      config: {
        mode: "bogus" as never,
        services: [],
      },
      outDir: path.join(tmp, "out-invalid"),
      compile: false,
    });
    expect(invalidConfig).toEqual({
      ok: false,
      error: "invalid_config",
      message: "Configuration was refused",
      issues: [
        {
          code: "invalid_mode",
          field: "mode",
          message: 'Mode must be "bundled" or "unbundled"',
        },
        {
          code: "empty_services",
          field: "services",
          message: "Configuration must declare at least one service",
        },
      ],
    });

    const duplicateBinary = await buildClient({
      config: {
        mode: "unbundled",
        url: "https://api.example.com/trpc",
        services: [
          { uuid: UUID_ALPHA, binaryName: "Shared-Client", module: validRouter },
          { uuid: UUID_BETA, binaryName: "shared-client", module: validRouter },
        ],
      },
      outDir: path.join(tmp, "out-dup"),
      compile: false,
    });
    expect(duplicateBinary).toEqual({
      ok: false,
      error: "invalid_config",
      message: "Configuration was refused",
      issues: [
        {
          code: "duplicate_binary_name",
          field: "services[1].binaryName",
          message: "Program name must be unique across unbundled services, ignoring letter case",
        },
      ],
    });
  });

  test("buildClient returns exact contract_read_failed, compile_failed, and generation_failed results", async () => {
    const tmp = await makeTempDir("cg-char-fail-");
    const validRouter = await writeTrpcRouter(tmp, "valid-router.ts", STANDARD_ROUTER_BODY);
    const badInputRouter = await writeTrpcRouter(
      tmp,
      "bad-input-router.ts",
      [
        "export const router = t.router({",
        "  badInput: t.procedure",
        "    .input(z.object({ at: z.date() }))",
        "    .query(() => ({ ok: true })),",
        "});",
      ].join("\n"),
    );
    const emptyModule = path.join(tmp, "empty-module.ts");
    await Bun.write(emptyModule, "export const somethingElse = 42;\n");

    const missingModule = await buildClient({
      config: {
        mode: "bundled",
        url: "https://api.example.com/trpc",
        services: [{ uuid: UUID_ALPHA, name: "alpha" }],
      },
      outDir: path.join(tmp, "out-no-module"),
      compile: false,
    });
    expect(missingModule).toEqual({
      ok: false,
      error: "contract_read_failed",
      message: `Service ${UUID_ALPHA} needs a module to read its contract`,
    });

    const missingExport = await buildClient({
      config: {
        mode: "bundled",
        url: "https://api.example.com/trpc",
        services: [
          { uuid: UUID_ALPHA, name: "alpha", module: emptyModule, exportName: "myRouter" },
        ],
      },
      outDir: path.join(tmp, "out-no-export"),
      compile: false,
    });
    expect(missingExport).toEqual({
      ok: false,
      error: "contract_read_failed",
      message: `Module ${emptyModule} has no export "myRouter"`,
    });

    const compileFailed = await buildClient({
      config: {
        mode: "bundled",
        url: "https://api.example.com/trpc",
        services: [{ uuid: UUID_ALPHA, name: "alpha", module: validRouter }],
      },
      outDir: path.join(tmp, "out-compile-fail"),
      compile: true,
      target: "bun-not-a-real-target",
    });
    expect(compileFailed).toEqual({
      ok: false,
      error: "compile_failed",
      message:
        'error: Unsupported target "not" in "bun-not-a-real-target"\nTo see the supported targets:\n  https://bun.com/docs/bundler/executables',
    });

    const generationFailed = await buildClient({
      config: {
        mode: "bundled",
        url: "https://api.example.com/trpc",
        services: [{ uuid: UUID_ALPHA, name: "alpha", module: badInputRouter }],
      },
      outDir: path.join(tmp, "out-gen-fail"),
      compile: false,
    });
    expect(generationFailed).toEqual({
      ok: false,
      error: "generation_failed",
      message: "Date cannot be represented in JSON Schema",
    });
  });

  test("compile:false and writeLua:false write exact tree, embedded spec without credentials, and bundled Lua", async () => {
    const tmp = await makeTempDir("cg-char-bundled-");
    const routerPath = await writeTrpcRouter(tmp, "router.ts", STANDARD_ROUTER_BODY);
    const tokenValue = makeRuntimeToken("bearer");
    const headerValue = makeRuntimeToken("apikey");
    setTempEnv("CHAR_TEST_TOKEN", tokenValue);
    setTempEnv("CHAR_TEST_KEY", headerValue);

    const sharedConfig = {
      mode: "bundled" as const,
      url: "https://api.example.com/trpc",
      userAgent: "char-agent/2.0",
      auth: { ref: "CHAR_TEST_TOKEN" },
      headers: {
        "x-api-key": { ref: "CHAR_TEST_KEY", optional: true },
      },
      services: [
        { uuid: UUID_ALPHA, name: "alpha", module: routerPath },
        { uuid: UUID_BETA, module: routerPath },
      ],
    };

    const expectedSpec = {
      userAgent: "char-agent/2.0",
      services: [
        {
          service: {
            uuid: UUID_ALPHA,
            name: "alpha",
            interface: "trpc",
            url: { kind: "value", value: "https://api.example.com/trpc" },
            allowLoopbackHttp: false,
            auth: { kind: "ref", ref: "CHAR_TEST_TOKEN" },
            headers: {
              "x-api-key": { kind: "ref", ref: "CHAR_TEST_KEY", optional: true },
            },
            maxResponseBytes: 65536,
            timeoutMs: 10000,
            module: routerPath,
          },
          operations: [
            {
              name: "getItem",
              actionName: "get_item",
              mutating: false,
              transport: {
                interface: "trpc",
                procedure: "getItem",
                procedureType: "query",
              },
              inputJsonSchema: {
                properties: {
                  id: { type: "string" },
                  limit: {
                    default: 10,
                    maximum: 9007199254740991,
                    minimum: -9007199254740991,
                    type: "integer",
                  },
                  tags: { items: { type: "string" }, type: "array" },
                },
                required: ["id"],
                type: "object",
              },
              outputJsonSchema: {
                additionalProperties: false,
                properties: {
                  id: { type: "string" },
                  name: { type: "string" },
                },
                required: ["id", "name"],
                type: "object",
              },
            },
            {
              name: "stampItem",
              actionName: "stamp_item",
              mutating: true,
              transport: {
                interface: "trpc",
                procedure: "stampItem",
                procedureType: "mutation",
              },
              inputJsonSchema: {
                properties: {
                  id: { type: "string" },
                },
                required: ["id"],
                type: "object",
              },
            },
          ],
        },
        {
          service: {
            uuid: UUID_BETA,
            interface: "trpc",
            url: { kind: "value", value: "https://api.example.com/trpc" },
            allowLoopbackHttp: false,
            auth: { kind: "ref", ref: "CHAR_TEST_TOKEN" },
            headers: {
              "x-api-key": { kind: "ref", ref: "CHAR_TEST_KEY", optional: true },
            },
            maxResponseBytes: 65536,
            timeoutMs: 10000,
            module: routerPath,
          },
          operations: [
            {
              name: "getItem",
              actionName: "get_item",
              mutating: false,
              transport: {
                interface: "trpc",
                procedure: "getItem",
                procedureType: "query",
              },
              inputJsonSchema: {
                properties: {
                  id: { type: "string" },
                  limit: {
                    default: 10,
                    maximum: 9007199254740991,
                    minimum: -9007199254740991,
                    type: "integer",
                  },
                  tags: { items: { type: "string" }, type: "array" },
                },
                required: ["id"],
                type: "object",
              },
              outputJsonSchema: {
                additionalProperties: false,
                properties: {
                  id: { type: "string" },
                  name: { type: "string" },
                },
                required: ["id", "name"],
                type: "object",
              },
            },
            {
              name: "stampItem",
              actionName: "stamp_item",
              mutating: true,
              transport: {
                interface: "trpc",
                procedure: "stampItem",
                procedureType: "mutation",
              },
              inputJsonSchema: {
                properties: {
                  id: { type: "string" },
                },
                required: ["id"],
                type: "object",
              },
            },
          ],
        },
      ],
    };

    const outWithLua = path.join(tmp, "out-with-lua");
    const builtWithLua = await buildClient({
      config: sharedConfig,
      outDir: outWithLua,
      compile: false,
    });
    const bundledBinPath = path.join(outWithLua, "bin", "action-network-client");
    const expectedBundledLua = [
      "-- Generated by @hackerpug-ai/action-network-client-generator. Do not edit by hand.",
      "-- Targets: 2.",
      "",
      `local CMD_1 = { ${JSON.stringify(bundledBinPath)} }`,
      "local TIMEOUT_1 = 10",
      `local CMD_2 = { ${JSON.stringify(bundledBinPath)} }`,
      "local TIMEOUT_2 = 10",
      "",
      EXPECTED_RUN_ACTION_LUA,
      "",
      expectedStandardActionsLua("alpha", "CMD_1", "TIMEOUT_1", UUID_ALPHA),
      "",
      expectedStandardActionsLua("22222222", "CMD_2", "TIMEOUT_2", UUID_BETA),
      "",
    ].join("\n");

    expect(builtWithLua).toEqual({
      ok: true,
      binaries: [
        {
          name: "action-network-client",
          path: bundledBinPath,
          serviceUuids: [UUID_ALPHA, UUID_BETA],
        },
      ],
      luaFiles: [
        {
          path: path.join(outWithLua, "lua", "actions.lua"),
          content: expectedBundledLua,
          sha256: sha256Hex(expectedBundledLua),
        },
      ],
    });
    expect(await listTree(outWithLua)).toEqual([
      ".entries/",
      ".entries/action-network-client.ts",
      "bin/",
      "lua/",
      "lua/actions.lua",
    ]);
    expect(await Bun.file(path.join(outWithLua, "lua", "actions.lua")).text()).toBe(
      expectedBundledLua,
    );

    const entryText = await Bun.file(
      path.join(outWithLua, ".entries", "action-network-client.ts"),
    ).text();
    expect(entryText).toBe(expectedEntryText(expectedSpec));
    expect(entryText.includes(tokenValue)).toBe(false);
    expect(entryText.includes(headerValue)).toBe(false);

    const outNoLua = path.join(tmp, "out-no-lua");
    const builtNoLua = await buildClient({
      config: sharedConfig,
      outDir: outNoLua,
      compile: false,
      writeLua: false,
    });
    const noLuaBinPath = path.join(outNoLua, "bin", "action-network-client");
    const expectedNoLuaContent = [
      "-- Generated by @hackerpug-ai/action-network-client-generator. Do not edit by hand.",
      "-- Targets: 2.",
      "",
      `local CMD_1 = { ${JSON.stringify(noLuaBinPath)} }`,
      "local TIMEOUT_1 = 10",
      `local CMD_2 = { ${JSON.stringify(noLuaBinPath)} }`,
      "local TIMEOUT_2 = 10",
      "",
      EXPECTED_RUN_ACTION_LUA,
      "",
      expectedStandardActionsLua("alpha", "CMD_1", "TIMEOUT_1", UUID_ALPHA),
      "",
      expectedStandardActionsLua("22222222", "CMD_2", "TIMEOUT_2", UUID_BETA),
      "",
    ].join("\n");

    expect(builtNoLua).toEqual({
      ok: true,
      binaries: [
        {
          name: "action-network-client",
          path: noLuaBinPath,
          serviceUuids: [UUID_ALPHA, UUID_BETA],
        },
      ],
      luaFiles: [
        {
          path: path.join(outNoLua, "lua", "actions.lua"),
          content: expectedNoLuaContent,
          sha256: sha256Hex(expectedNoLuaContent),
        },
      ],
    });
    expect(await listTree(outNoLua)).toEqual([
      ".entries/",
      ".entries/action-network-client.ts",
      "bin/",
    ]);
    expect(await Bun.file(path.join(outNoLua, ".entries", "action-network-client.ts")).text()).toBe(
      expectedEntryText(expectedSpec),
    );
  });

  test("unbundled compile:false pins whole Lua with default paths, distinct commandPath, and uuid-slice program name", async () => {
    const tmp = await makeTempDir("cg-char-unbundled-");
    const routerPath = await writeTrpcRouter(tmp, "router.ts", STANDARD_ROUTER_BODY);

    const unbundledConfig = {
      mode: "unbundled" as const,
      url: "https://api.example.com/trpc",
      services: [
        { uuid: UUID_ALPHA, name: "alpha", module: routerPath },
        { uuid: UUID_BETA, module: routerPath },
      ],
    };

    const outDefault = path.join(tmp, "out-default");
    const builtDefault = await buildClient({
      config: unbundledConfig,
      outDir: outDefault,
      compile: false,
    });
    const alphaBinDefault = path.join(outDefault, "bin", "action-network-client-alpha");
    const betaBinDefault = path.join(outDefault, "bin", "action-network-client-22222222");
    const expectedDefaultLua = [
      "-- Generated by @hackerpug-ai/action-network-client-generator. Do not edit by hand.",
      "-- Targets: 2.",
      "",
      `local CMD_1 = { ${JSON.stringify(alphaBinDefault)} }`,
      "local TIMEOUT_1 = 10",
      `local CMD_2 = { ${JSON.stringify(betaBinDefault)} }`,
      "local TIMEOUT_2 = 10",
      "",
      EXPECTED_RUN_ACTION_LUA,
      "",
      expectedStandardActionsLua("alpha", "CMD_1", "TIMEOUT_1", UUID_ALPHA),
      "",
      expectedStandardActionsLua("22222222", "CMD_2", "TIMEOUT_2", UUID_BETA),
      "",
    ].join("\n");

    expect(builtDefault).toEqual({
      ok: true,
      binaries: [
        {
          name: "action-network-client-alpha",
          path: alphaBinDefault,
          serviceUuids: [UUID_ALPHA],
        },
        {
          name: "action-network-client-22222222",
          path: betaBinDefault,
          serviceUuids: [UUID_BETA],
        },
      ],
      luaFiles: [
        {
          path: path.join(outDefault, "lua", "actions.lua"),
          content: expectedDefaultLua,
          sha256: sha256Hex(expectedDefaultLua),
        },
      ],
    });
    expect(await listTree(outDefault)).toEqual([
      ".entries/",
      ".entries/action-network-client-22222222.ts",
      ".entries/action-network-client-alpha.ts",
      "bin/",
      "lua/",
      "lua/actions.lua",
    ]);

    const outCustomCmd = path.join(tmp, "out-custom-cmd");
    const builtCustomCmd = await buildClient({
      config: unbundledConfig,
      outDir: outCustomCmd,
      compile: false,
      commandPath: "/opt/rex/custom-client",
    });
    const alphaBinCustom = path.join(outCustomCmd, "bin", "action-network-client-alpha");
    const betaBinCustom = path.join(outCustomCmd, "bin", "action-network-client-22222222");
    const expectedCustomCmdLua = [
      "-- Generated by @hackerpug-ai/action-network-client-generator. Do not edit by hand.",
      "-- Targets: 2.",
      "",
      'local CMD_1 = { "/opt/rex/custom-client" }',
      "local TIMEOUT_1 = 10",
      'local CMD_2 = { "/opt/rex/custom-client" }',
      "local TIMEOUT_2 = 10",
      "",
      EXPECTED_RUN_ACTION_LUA,
      "",
      expectedStandardActionsLua("alpha", "CMD_1", "TIMEOUT_1", UUID_ALPHA),
      "",
      expectedStandardActionsLua("22222222", "CMD_2", "TIMEOUT_2", UUID_BETA),
      "",
    ].join("\n");

    expect(builtCustomCmd).toEqual({
      ok: true,
      binaries: [
        {
          name: "action-network-client-alpha",
          path: alphaBinCustom,
          serviceUuids: [UUID_ALPHA],
        },
        {
          name: "action-network-client-22222222",
          path: betaBinCustom,
          serviceUuids: [UUID_BETA],
        },
      ],
      luaFiles: [
        {
          path: path.join(outCustomCmd, "lua", "actions.lua"),
          content: expectedCustomCmdLua,
          sha256: sha256Hex(expectedCustomCmdLua),
        },
      ],
    });
  });

  test("actionArgsJsonSchema returns exact whole sorted JSON Schema for input and output io modes", () => {
    const inputOperation: NormalizedOperation = {
      name: "getItem",
      actionName: "get_item",
      title: "Get item",
      description: "Fetch one item",
      keywords: "get item",
      mutating: false,
      transport: {
        interface: "trpc",
        procedure: "getItem",
        procedureType: "query",
      },
      inputSchema: z.object({
        id: z.string(),
        limit: z.number().int().default(10),
        tags: z.array(z.string()).optional(),
      }),
      outputSchema: z.object({
        ok: z.literal(true),
        note: z.string().nullable(),
      }),
    };

    const expectedInputSchema = {
      properties: {
        id: { type: "string" },
        limit: {
          default: 10,
          maximum: 9007199254740991,
          minimum: -9007199254740991,
          type: "integer",
        },
        tags: {
          items: { type: "string" },
          type: "array",
        },
      },
      required: ["id"],
      type: "object",
    };

    const inputResult = actionArgsJsonSchema(inputOperation, "input");
    expect(inputResult).toEqual(expectedInputSchema);
    expect(JSON.stringify(inputResult)).toBe(JSON.stringify(expectedInputSchema));
    expect(actionArgsJsonSchema(inputOperation)).toEqual(expectedInputSchema);

    // actionArgsJsonSchema always reads operation.inputSchema even when io is "output".
    const expectedInputAsOutputSchema = {
      additionalProperties: false,
      properties: {
        id: { type: "string" },
        limit: {
          default: 10,
          maximum: 9007199254740991,
          minimum: -9007199254740991,
          type: "integer",
        },
        tags: {
          items: { type: "string" },
          type: "array",
        },
      },
      required: ["id", "limit"],
      type: "object",
    };
    const inputAsOutputResult = actionArgsJsonSchema(inputOperation, "output");
    expect(inputAsOutputResult).toEqual(expectedInputAsOutputSchema);
    expect(JSON.stringify(inputAsOutputResult)).toBe(JSON.stringify(expectedInputAsOutputSchema));

    const outputOnlyOperation: NormalizedOperation = {
      ...inputOperation,
      inputSchema: z.object({
        ok: z.literal(true),
        count: z.number().int().default(0),
        note: z.string().nullable(),
      }),
    };
    const expectedOutputSchema = {
      additionalProperties: false,
      properties: {
        count: {
          default: 0,
          maximum: 9007199254740991,
          minimum: -9007199254740991,
          type: "integer",
        },
        note: {
          type: ["string", "null"],
        },
        ok: {
          const: true,
          type: "boolean",
        },
      },
      required: ["ok", "count", "note"],
      type: "object",
    };
    const outputResult = actionArgsJsonSchema(outputOnlyOperation, "output");
    expect(outputResult).toEqual(expectedOutputSchema);
    expect(JSON.stringify(outputResult)).toBe(JSON.stringify(expectedOutputSchema));
  });
});

describe("program json-schema round trip", () => {
  test("toProgramJsonSchema strips $schema, sorts keys, and distinguishes input vs output io", () => {
    const schema = z.object({
      id: z.string(),
      count: z.number().int().default(3),
      note: z.string().nullable(),
      tags: z.array(z.string()).optional(),
    });

    const inputJson = toProgramJsonSchema(schema, "input");
    const expectedInput = {
      properties: {
        count: {
          default: 3,
          maximum: 9007199254740991,
          minimum: -9007199254740991,
          type: "integer",
        },
        id: { type: "string" },
        note: { type: ["string", "null"] },
        tags: { items: { type: "string" }, type: "array" },
      },
      required: ["id", "note"],
      type: "object",
    };
    expect(inputJson).toEqual(expectedInput);
    expect(JSON.stringify(inputJson)).toBe(JSON.stringify(expectedInput));
    expect(toProgramJsonSchema(schema)).toEqual(expectedInput);

    const outputJson = toProgramJsonSchema(schema, "output");
    const expectedOutput = {
      additionalProperties: false,
      properties: {
        count: {
          default: 3,
          maximum: 9007199254740991,
          minimum: -9007199254740991,
          type: "integer",
        },
        id: { type: "string" },
        note: { type: ["string", "null"] },
        tags: { items: { type: "string" }, type: "array" },
      },
      required: ["id", "count", "note"],
      type: "object",
    };
    expect(outputJson).toEqual(expectedOutput);
    expect(JSON.stringify(outputJson)).toBe(JSON.stringify(expectedOutput));
  });

  test("fromProgramJsonSchema reconstructs validators and falls back to z.unknown for undefined or unsupported schemas", () => {
    const source = z.object({
      id: z.string(),
      count: z.number().int().default(3),
    });

    const roundTrippedInput = fromProgramJsonSchema(toProgramJsonSchema(source, "input"));
    expect(roundTrippedInput.safeParse({ id: "a" }).success).toBe(true);
    expect(roundTrippedInput.safeParse({ id: 123 }).success).toBe(false);

    const roundTrippedOutput = fromProgramJsonSchema(toProgramJsonSchema(source, "output"));
    expect(roundTrippedOutput.safeParse({ id: "a", count: 3 }).success).toBe(true);
    expect(roundTrippedOutput.safeParse({ id: "a", count: 3, extra: true }).success).toBe(false);

    const fromUndefined = fromProgramJsonSchema(undefined);
    expect(fromUndefined.safeParse({ any: "value" })).toEqual({
      success: true,
      data: { any: "value" },
    });

    const unsupportedJson = JSON.parse(
      '{"type":"object","if":{"properties":{"a":{"const":1}}},"then":{"required":["b"]}}',
    );
    expect(() => z.fromJSONSchema(unsupportedJson)).toThrow();
    const unsupported = fromProgramJsonSchema(unsupportedJson);
    expect(unsupported.safeParse("anything")).toEqual({
      success: true,
      data: "anything",
    });
  });
});

describe("luaTargetsFor", () => {
  const makeService = (uuid: string, name?: string): ResolvedServiceConfig => ({
    uuid,
    ...(name !== undefined ? { name } : {}),
    interface: "trpc",
    url: { kind: "value", value: "https://api.example.com/trpc" },
    allowLoopbackHttp: false,
    headers: {},
    maxResponseBytes: 65536,
    timeoutMs: 10000,
  });

  const emptyContract: NormalizedServiceContract = {
    interface: "trpc",
    operations: [],
  };

  test("maps bundled, unbundled, commandPath override, and DEFAULT_BINARY_NAME fallback without I/O", () => {
    const svcA = makeService(UUID_ALPHA, "alpha");
    const svcB = makeService(UUID_BETA);
    const contracts = new Map<string, NormalizedServiceContract>([
      [UUID_ALPHA, emptyContract],
      [UUID_BETA, emptyContract],
    ]);

    expect(
      luaTargetsFor(
        [svcA, svcB],
        [{ name: "my-bundle", services: [svcA, svcB] }],
        contracts,
        "/out",
        undefined,
      ),
    ).toEqual([
      { service: svcA, contract: emptyContract, command: ["/out/bin/my-bundle"] },
      { service: svcB, contract: emptyContract, command: ["/out/bin/my-bundle"] },
    ]);

    expect(
      luaTargetsFor(
        [svcA, svcB],
        [
          { name: "client-alpha", services: [svcA] },
          { name: "client-22222222", services: [svcB] },
        ],
        contracts,
        "/out",
        undefined,
      ),
    ).toEqual([
      { service: svcA, contract: emptyContract, command: ["/out/bin/client-alpha"] },
      { service: svcB, contract: emptyContract, command: ["/out/bin/client-22222222"] },
    ]);

    expect(
      luaTargetsFor(
        [svcA, svcB],
        [
          { name: "client-alpha", services: [svcA] },
          { name: "client-22222222", services: [svcB] },
        ],
        contracts,
        "/out",
        "/opt/rex/override",
      ),
    ).toEqual([
      { service: svcA, contract: emptyContract, command: ["/opt/rex/override"] },
      { service: svcB, contract: emptyContract, command: ["/opt/rex/override"] },
    ]);

    // Service absent from groups falls back to <outDir>/bin/<DEFAULT_BINARY_NAME>.
    expect(luaTargetsFor([svcA], [], contracts, "/out", undefined)).toEqual([
      { service: svcA, contract: emptyContract, command: ["/out/bin/action-network-client"] },
    ]);

    expect(() =>
      luaTargetsFor([svcA], [{ name: "a", services: [svcA] }], new Map(), "/out", undefined),
    ).toThrow(`No contract for service ${UUID_ALPHA}`);
  });
});
