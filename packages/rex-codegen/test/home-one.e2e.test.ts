import { expect, test } from "bun:test";
import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import Ajv from "ajv";
import { parseOpenRpcJson } from "../src/openrpc.ts";
import {
  checkedCmd,
  cleanupTempDir,
  cloneHomeOne,
  generateActions,
  IDENTITY_PROJECT,
  luaToolSkip,
  makeShortTempDir,
  parseLuaActionError,
  REPO_ROOT,
  REX_BIN,
  requireRexBin,
  requireToolVersion,
  runCmd,
  runRpc,
  stageChainConfig,
  stageIdentityConfig,
  startAgentContent,
  startIdentity,
  startIsolatedRex,
  unwrapRexStringStdout,
  verifyReleaseTiming,
} from "./helpers.ts";

const skipHomeOne =
  process.env.REQUIRE_HOME_ONE !== "1" &&
  (luaToolSkip(REX_BIN) || luaToolSkip(Bun.which("wrangler")));

test.skipIf(skipHomeOne)(
  "AC-3 drives the live Agent Content Worker and local R2 from Rex",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const dir = await makeShortTempDir("cg-agent-");
    try {
      const clone = await cloneHomeOne(dir);
      const agent = await startAgentContent(dir, clone);
      try {
        const doc = parseOpenRpcJson(await Bun.file(agent.document).text());
        const ajv = new Ajv({ strict: false });
        const good = await startIsolatedRex({
          configPath: agent.lua,
          tempDir: join(dir, "good"),
          env: agent.env,
        });
        try {
          const calls = [
            ["list_agents", {}, { agents: [{ name: "alpha" }] }],
            ["get_agent", { name: "alpha" }, { content: agent.agent }],
            ["list_kbs", {}, { kbs: [{ slug: "demo" }] }],
            ["get_kb", { slug: "demo" }, { content: agent.kb }],
          ] as const;
          for (const [method, params, expected] of calls) {
            const descriptor = doc.methods.find((entry) => entry.name === method);
            if (!descriptor?.result) throw new Error(`Missing result schema for ${method}`);
            const reply = await good.doAction(`agent_content_${method}`, params);
            expect(reply.exitCode, method).toBe(0);
            const result = JSON.parse(unwrapRexStringStdout(reply.stdout));
            expect(ajv.validate(descriptor.result.schema, result), method).toBe(true);
            expect(result).toMatchObject(expected);
          }
          const missing = { name: "absent" };
          const denied = await good.doAction("agent_content_get_agent", missing);
          expect(denied.exitCode).not.toBe(0);
          expect(parseLuaActionError(denied.stderr)).toMatchObject({
            error: "rpc_error",
            rpc_code: 404,
          });
          expect((await runRpc(agent.cli, "get_agent", missing, agent.env)).error).toMatchObject({
            code: 404,
            data: { trpcCode: "NOT_FOUND" },
          });
          console.log(
            `RECEIPT Agent Content Rex socket=${good.socketPath}; local R2 list/get agent and KB validated; Worker get_agent returned NOT_FOUND 404`,
          );
        } finally {
          await good.stop();
        }

        for (const token of [undefined, crypto.randomUUID()]) {
          const env = { ...agent.env, AGENT_CONTENT_MCP_TOKEN: token };
          const rex = await startIsolatedRex({
            configPath: agent.lua,
            tempDir: join(dir, token === undefined ? "unset" : "wrong"),
            env,
          });
          try {
            const result = await rex.doAction("agent_content_list_agents");
            expect(result.exitCode).not.toBe(0);
            const error = parseLuaActionError(result.stderr);
            if (token === undefined) {
              expect(error).toMatchObject({ error: "config_refused", reason: "missing_env_ref" });
            } else {
              expect(error).toMatchObject({ error: "rpc_error", rpc_code: 401 });
              const reply = await runRpc(agent.cli, "list_agents", {}, env);
              expect(reply.error?.code).toBe(401);
              expect(reply.error?.data?.trpcCode).toBeUndefined();
            }
          } finally {
            await rex.stop();
          }
        }
      } finally {
        await agent.worker.stop();
      }
    } finally {
      await cleanupTempDir(dir);
    }
  },
  480_000,
);

test.skipIf(skipHomeOne)(
  "AC-4 runs the six-file Identity example through local D1, enrollment, and Rex",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const dir = await makeShortTempDir("cg-id-");
    try {
      const clone = await cloneHomeOne(dir, true);
      const identity = await stageIdentityConfig(clone);
      for (const args of [[], ["--check"]]) {
        const generated = await generateActions(identity.config, ...args);
        expect(generated.exitCode, generated.stderr).toBe(0);
      }
      const status = await checkedCmd(["git", "status", "--porcelain", "--untracked-files=all"], {
        cwd: clone,
      });
      const files = [
        ".fallowrc.json",
        "generated/cli/index.ts",
        "generated/identity.openapi.json",
        "generated/identity.openrpc.json",
        "generated/lua/identity.actions.lua",
        "rex-codegen.toml",
      ];
      expect(status.stdout.trim().split("\n")).toEqual(
        files.map((file) => `?? apps/identity/${file}`),
      );
      console.log(`RECEIPT Home One copy ${clone} git status\n${status.stdout.trim()}`);
      const linter = join(REPO_ROOT, "node_modules/.bin/openrpc-linter");
      for (const args of [
        ["validate", identity.document],
        ["lint", identity.document, "-r", join(REPO_ROOT, "openrpc/rules.yml"), "--format", "json"],
      ]) {
        const result = await checkedCmd([linter, ...args]);
        if (args[0] === "lint") expect(JSON.parse(result.stdout) ?? []).toEqual([]);
        else expect(result.stderr).toBe("");
      }
      const discovered = await runRpc(identity.cli, "rpc.discover", {}, { PATH: process.env.PATH });
      expect(discovered.result).toEqual(await Bun.file(identity.document).json());
      const biome = join(identity.cwd, "node_modules/.bin/biome");
      await requireToolVersion(biome, ["--version"], "Version: 2.6.8");
      const devVars = join(identity.cwd, "tools/enroll-worker/.dev.vars");
      await expect(
        lstat(devVars),
        "enroll-worker .dev.vars before Identity test",
      ).rejects.toMatchObject({
        code: "ENOENT",
      });
      for (const check of ["test", "lint", "typecheck", "fallow"]) {
        const started = performance.now();
        const result = await runCmd(
          [process.execPath, "run", "--no-orphans", "--filter", "identity", check],
          { cwd: clone, timeoutMs: check === "test" ? 1_500_000 : 120_000 },
        );
        const timing =
          check === "test" ? ` elapsed_ms=${Math.round(performance.now() - started)}` : "";
        console.log(`RECEIPT Home One Identity ${check} exit=${result.exitCode}${timing}`);
        expect(
          result.exitCode,
          `Identity ${check}\n${result.stdout.slice(-4000)}\n${result.stderr.slice(-2000)}`,
        ).toBe(0);
      }
      const live = await startIdentity(dir, identity);
      const requests: string[] = [];
      const closeStatuses: number[] = [];
      using proxy = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const url = new URL(request.url);
          const destination = new URL(url.pathname + url.search, live.worker.url);
          requests.push(`${request.method} ${url.pathname}`);
          const headers = new Headers(request.headers);
          headers.delete("host");
          const response = await fetch(destination, {
            method: request.method,
            headers,
            body: request.body,
            redirect: "manual",
          });
          if (request.method === "DELETE" && url.pathname === "/bind") {
            closeStatuses.push(response.status);
          }
          const contentType = response.headers.get("content-type");
          return new Response(response.body ? await response.arrayBuffer() : null, {
            status: response.status,
            headers: contentType ? { "content-type": contentType } : {},
          });
        },
      });
      try {
        const env = { ...live.env, CHAIN_IDENTITY_URL: proxy.url.href };
        const rejected = await startIsolatedRex({
          configPath: identity.lua,
          tempDir: join(dir, "unset"),
          env: { ...env, IDENTITY_DEVICE_SECRET_FILE: "" },
        });
        try {
          const reply = await rejected.doAction("identity_bind", bindParams);
          expect(reply.exitCode).not.toBe(0);
          expect(parseLuaActionError(reply.stderr)).toMatchObject({
            error: "config_refused",
            reason: "missing_env_ref",
          });
          expect(requests).toEqual([]);
        } finally {
          await rejected.stop();
        }
        const rex = await startIsolatedRex({ configPath: identity.lua, tempDir: dir, env });
        try {
          const ok = async (method: string, params?: Record<string, unknown>) => {
            const reply = await rex.doAction(`identity_${method}`, params);
            expect(reply.exitCode, method).toBe(0);
            return JSON.parse(unwrapRexStringStdout(reply.stdout));
          };
          expect(await ok("health")).toEqual({ ok: true });
          const missing = await rex.doAction("identity_bind", {
            ...bindParams,
            project: "unknown-project",
          });
          expect(missing.exitCode).not.toBe(0);
          expect(parseLuaActionError(missing.stderr)).toMatchObject({
            error: "rpc_error",
            rpc_code: 404,
          });
          const bound = await ok("bind", bindParams);
          expect(typeof bound.instanceId).toBe("string");
          expect(bound.instanceId).toMatch(/^[\da-f-]{36}$/);
          for (const [file, token] of [
            [live.badgeFile, bound.badge],
            [live.refreshFile, bound.refreshToken],
          ] as const) {
            expect((await stat(file)).mode & 0o777).toBe(0o600);
            expect((await Bun.file(file).text()) === token).toBe(true);
          }
          expect(await ok("refresh")).toMatchObject({ ok: true });
          expect(await ok("close")).toBeNull();
          expect(closeStatuses, "Identity Worker DELETE /bind status").toEqual([204]);
          expect(await Bun.file(live.badgeFile).exists()).toBe(false);
          expect(await Bun.file(live.refreshFile).exists()).toBe(false);
          const refused = await rex.doAction("identity_refresh");
          expect(refused.exitCode).not.toBe(0);
          expect(parseLuaActionError(refused.stderr)).toMatchObject({
            error: "config_refused",
            rpc_code: -32092,
          });
          expect(requests).toEqual([
            "GET /health",
            "POST /bind",
            "POST /bind",
            "POST /refresh",
            "DELETE /bind",
          ]);
          console.log(
            `RECEIPT Identity Rex socket=${rex.socketPath}; Worker requests=${requests.join(",")}; DELETE /bind HTTP status=${closeStatuses[0]}; post-close refresh requests=0`,
          );
        } finally {
          await rex.stop();
        }
      } finally {
        await live.worker.stop();
      }
      await expect(lstat(devVars), "enroll-worker .dev.vars after live run").rejects.toMatchObject({
        code: "ENOENT",
      });
      console.log("RECEIPT enroll-worker .dev.vars absent before=true after=true");
    } finally {
      await cleanupTempDir(dir);
    }
  },
  2_730_000,
);

const bindParams = { project: IDENTITY_PROJECT, role: "implementer", roleVersion: "abcdef0" };

test.skipIf(skipHomeOne)(
  "AC-6 times generate and check and verifies release-only binaries",
  async () => {
    const dir = await makeShortTempDir("cg-timing-");
    try {
      const clone = await cloneHomeOne(dir, true);
      const identity = await stageIdentityConfig(clone);
      const chain = join(dir, "chain");
      const config = await stageChainConfig(chain);
      const chainDist = join(chain, "dist");
      const identityDist = join(identity.cwd, "dist");
      const chainBinaries = ["hono", "hub", "session"];
      await verifyReleaseTiming(config, chainDist, chainBinaries, ["generate", "--check"]);
      await verifyReleaseTiming(
        identity.config,
        identityDist,
        ["identity"],
        ["generate", "--check"],
      );
      await verifyReleaseTiming(config, chainDist, chainBinaries, ["--release"]);
      await verifyReleaseTiming(identity.config, identityDist, ["identity"], ["--release"]);
    } finally {
      await cleanupTempDir(dir);
    }
  },
  1_020_000,
);
