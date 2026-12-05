import { expect, test } from "bun:test";
import { chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import { fetchRequestHandler } from "../../action-network-client-generator/node_modules/@trpc/server/dist/adapters/fetch/index.mjs";
import { TRPCError } from "../../action-network-client-generator/node_modules/@trpc/server/dist/index.mjs";
import {
  createHonoItemsApp,
  createTrpcFixtureRouter,
  startHonoLoopbackServer,
  startTrpcLoopbackServer,
} from "../../action-network-client-generator/test/fixtures/loopback-services.ts";
import {
  AGENT_CALLS,
  checkConformance,
  cleanupTempDir,
  cloneHomeOne,
  compileNetworkModules,
  FIXTURE_CLI_PATH,
  generateActions,
  IDENTITY_CALLS,
  IDENTITY_PROJECT,
  LOOPBACK_MODULE,
  luaToolSkip,
  makeShortTempDir,
  NETWORK_CLI,
  parseLuaActionError,
  REX_BIN,
  readCallCount,
  requireRexBin,
  requireToolVersion,
  runCmd,
  runRexConfigCheck,
  stageChainConfig,
  stageIdentityConfig,
  startAgentContent,
  startIdentity,
  startIsolatedRex,
  unwrapRexStringStdout,
} from "./helpers.ts";

const missingChainTool = [REX_BIN, Bun.which("mise"), Bun.which("just"), Bun.which("python3")].some(
  luaToolSkip,
);

test.skipIf(missingChainTool)(
  "AC-1 runs the generated chain through one isolated Rex server",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const dir = await makeShortTempDir("cg-chain-");
    try {
      const config = await stageChainConfig(dir);
      const generated = await generateActions(config);
      expect(generated.exitCode, generated.stderr).toBe(0);

      const actionPaths = [
        "bundle.lua",
        ...["mise", "just", "fixture", "python", "hono", "hub", "outer", "session"].map(
          (name) => `clients/lua/${name}.actions.lua`,
        ),
      ];
      for (const file of actionPaths) {
        const checked = await runRexConfigCheck(join(dir, file), dir);
        expect(checked.exitCode, checked.stderr).toBe(0);
        expect(checked.parsed.diagnostics, file).toEqual([]);
        expect(checked.parsed.actions?.length, file).toBeGreaterThan(0);
      }

      const initial = [{ id: "item-live", name: "from-loopback", count: 2 }];
      const { app } = createHonoItemsApp(initial);
      const stalledRequests: string[] = [];
      using hono = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const name = new URL(request.url).pathname;
          if (name === "/items/slow") {
            stalledRequests.push(request.method);
            await Bun.sleep(12_000);
            return new Response(null, { status: 204 });
          }
          return app.fetch(request);
        },
      });
      const bundled = startHonoLoopbackServer({ initialItems: initial });
      const { router } = createTrpcFixtureRouter();
      const trpcRequests: string[] = [];
      using trpc = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req) {
          const pathname = new URL(req.url).pathname;
          trpcRequests.push(pathname);
          return fetchRequestHandler({
            endpoint: "/trpc",
            req,
            router,
            createContext: () => {
              if (pathname === "/trpc/notes.create") {
                throw new TRPCError({ code: "UNAUTHORIZED" });
              }
              return {};
            },
          });
        },
      });
      const device = crypto.randomUUID();
      const token = crypto.randomUUID();
      const sessionRequests: string[] = [];
      let active = false;
      using session = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        routes: {
          "/mint": {
            POST(request) {
              sessionRequests.push("mint");
              if (request.headers.get("authorization") !== `Bearer ${device}`)
                return new Response(null, { status: 401 });
              active = true;
              return Response.json({ token });
            },
          },
          "/use": {
            GET(request) {
              sessionRequests.push("use");
              if (!active || request.headers.get("authorization") !== `Bearer ${token}`)
                return new Response(null, { status: 401 });
              return Response.json(true);
            },
          },
          "/revoke": {
            POST(request) {
              sessionRequests.push("revoke");
              if (!active || request.headers.get("authorization") !== `Bearer ${token}`)
                return new Response(null, { status: 401 });
              active = false;
              return new Response(null, { status: 204 });
            },
          },
        },
      });

      try {
        const deviceFile = join(dir, "device");
        const sessionFile = join(dir, "session-token");
        const countFile = join(dir, "fixture-count");
        await Bun.write(deviceFile, device);
        await chmod(deviceFile, 0o600);
        const rex = await startIsolatedRex({
          configPath: join(dir, "bundle.lua"),
          tempDir: dir,
          env: {
            COUNTER_FILE: join(dir, "counter"),
            FIXTURE_CALL_COUNT_FILE: countFile,
            CHAIN_HONO_URL: hono.url.href,
            CHAIN_BUNDLED_HONO_URL: bundled.url,
            CHAIN_TRPC_URL: new URL("/trpc", trpc.url).href,
            CHAIN_SESSION_URL: session.url.href,
            CHAIN_DEVICE_FILE: deviceFile,
            CHAIN_SESSION_FILE: sessionFile,
          },
        });
        try {
          const success = async (action: string, args?: Record<string, unknown>) => {
            const result = await rex.doAction(action, args);
            expect(result.exitCode, `${action}: ${result.stderr}`).toBe(0);
            return unwrapRexStringStdout(result.stdout);
          };
          const failure = async (action: string, args?: Record<string, unknown>) => {
            const result = await rex.doAction(action, args);
            expect(result.exitCode, action).not.toBe(0);
            return parseLuaActionError(result.stderr);
          };
          const mise = await rex.doAction("mise_version");
          expect(mise.exitCode, mise.stderr).toBe(0);
          expect(mise.stdout).toContain("2026.11.10");
          const just = await rex.doAction("just_show", { message: "through Rex" });
          expect(just.exitCode, just.stderr).toBe(0);
          expect(just.stdout).toContain("through Rex");
          expect(JSON.parse(await success("fixture_health"))).toEqual({ ok: true });
          expect(await readCallCount(countFile)).toBe(1);
          expect(JSON.parse(await success("python_counter_add", { by: 7 }))).toEqual(7);
          expect(JSON.parse(await success("python_counter_get"))).toEqual(7);
          expect(JSON.parse(await success("hono_getitem", { id: "item-live" }))).toEqual(
            initial[0],
          );
          expect(
            JSON.parse(await success("hub_bundled_hono_getitem", { id: "item-live" })),
          ).toEqual(initial[0]);
          expect(JSON.parse(await success("hub_trpc_list_agents"))).toMatchObject({ count: 1 });
          expect(bundled.requestCount()).toBe(1);
          expect(await failure("hub_trpc_notes_create", { title: "protected note" })).toMatchObject(
            {
              error: "rpc_error",
              rpc_code: 401,
            },
          );
          expect(trpcRequests).toEqual(["/trpc/list_agents", "/trpc/notes.create"]);
          expect(await failure("hono_deleteitem", { id: "absent" })).toMatchObject({
            error: "rpc_error",
            rpc_code: 404,
          });
          expect(await failure("hono_deleteitem", { id: "slow" })).toMatchObject({
            error: "unknown_outcome",
            rpc_code: -32098,
            retryable: false,
          });
          expect(await failure("outer_deleteitem", { id: "slow" })).toMatchObject({
            error: "unknown_outcome",
            reason: "timeout",
            retryable: false,
          });
          expect(stalledRequests).toEqual(["DELETE", "DELETE"]);
          await success("session_mint");
          expect((await stat(sessionFile)).mode & 0o777).toBe(0o600);
          expect((await Bun.file(sessionFile).text()) === token).toBe(true);
          expect(await success("session_use")).toBe("true");
          expect(await success("session_revoke")).toBe("null");
          expect(await Bun.file(sessionFile).exists()).toBe(false);
          expect(await failure("session_use")).toMatchObject({
            error: "config_refused",
            rpc_code: -32092,
          });
          expect(sessionRequests).toEqual(["mint", "use", "revoke"]);
          console.log(
            `RECEIPT Rex socket=${rex.socketPath} diagnostics=0 files=${actionPaths.length} fixtureCalls=1 Python counter=7 bundled Hono+tRPC loopback requests=3; HTTP 404 and tRPC 401 mapped to rpc_error stalled requests=${stalledRequests.length} session HTTP sequence=${sessionRequests.join(",")}`,
          );
        } finally {
          await rex.stop();
        }
      } finally {
        bundled.stop();
      }
    } finally {
      await cleanupTempDir(dir);
    }
  },
  240_000,
);

test("AC-2 runs framing and every declared Hono and tRPC method in each packaging", async () => {
  const dir = await makeShortTempDir("cg-conform-");
  const token = crypto.randomUUID();
  const unbundled = startHonoLoopbackServer({ requiredBearerToken: token });
  const bundled = startHonoLoopbackServer();
  const trpc = startTrpcLoopbackServer();
  try {
    const config = join(dir, "loopback.config.toml");
    const q = JSON.stringify;
    const command = q([process.execPath, NETWORK_CLI, "module-run"]);
    const hono = `{ kind = "openapi", path = ${q(LOOPBACK_MODULE)}, export = "honoApp" }`;
    await Bun.write(
      config,
      `
[inputs.hono]
loader = "module"
command = ${command}
[inputs.hono.module_config]
target = "hono"
allow_loopback_http = true
url = { env = "CONFORM_HONO_URL" }
auth = { env = "CONFORM_HONO_TOKEN" }
source = ${hono}
[inputs.hub]
loader = "module"
command = ${command}
[inputs.hub.module_config]
packaging = "bundled"
target = "hub"
allow_loopback_http = true
[inputs.hub.module_config.services.hono]
url = { env = "CONFORM_HONO_URL" }
source = ${hono}
[inputs.hub.module_config.services.trpc]
url = { env = "CONFORM_TRPC_URL" }
source = { kind = "trpc", path = ${q(LOOPBACK_MODULE)}, export = "trpcRouter" }
[generates."bundle.lua"]
preset = "bundle"
`,
    );
    const generated = await generateActions(config);
    if (generated.exitCode !== 0) throw new Error(generated.stderr);
    const honoCalls = join(dir, "hono.calls.json");
    const unbundledCalls = join(dir, "hono-unbundled.calls.json");
    const trpcCalls = join(dir, "trpc.calls.json");
    const items = [
      { method: "createItem", params: { name: "conformance" }, expect: "ok" },
      { method: "listItems", expect: "ok" },
      { method: "getItem", params: { id: "item-conformance" }, expect: "ok" },
      { method: "deleteItem", params: { id: "item-conformance" }, expect: "ok" },
    ];
    await Bun.write(honoCalls, JSON.stringify(items));
    await Bun.write(
      unbundledCalls,
      JSON.stringify([
        ...items,
        {
          method: "listItems",
          expect: "error",
          expectCode: 401,
          env: { CONFORM_HONO_TOKEN: "incorrect" },
        },
      ]),
    );
    await Bun.write(
      trpcCalls,
      JSON.stringify([
        { method: "list_agents", expect: "ok" },
        { method: "get_agent", params: { name: "bun-implementer" }, expect: "ok" },
        { method: "list_kbs", expect: "ok" },
        { method: "get_kb", params: { slug: "bun" }, expect: "ok" },
        { method: "notes.create", params: { title: "conformance" }, expect: "ok" },
      ]),
    );
    for (const target of [
      {
        packaging: "unbundled",
        folder: "hono",
        service: "hono",
        url: unbundled.url,
        calls: unbundledCalls,
      },
      { packaging: "bundled", folder: "hub", service: "hono", url: bundled.url, calls: honoCalls },
      { packaging: "bundled", folder: "hub", service: "trpc", url: bundled.url, calls: trpcCalls },
    ] as const) {
      const dirForTarget = join(dir, target.folder);
      const report = await checkConformance({
        target: target.service,
        packaging: target.packaging,
        document: join(dirForTarget, `${target.service}.openrpc.json`),
        cli: [
          join(dirForTarget, "cli/index.ts"),
          ...(target.packaging === "bundled" ? [target.service] : []),
        ],
        calls: target.calls,
        report: join(dirForTarget, `${target.service}.conformance.json`),
        env: {
          PATH: process.env.PATH,
          CONFORM_HONO_URL: target.url,
          CONFORM_HONO_TOKEN: token,
          CONFORM_TRPC_URL: trpc.url,
        },
      });
      if (target.packaging === "unbundled") {
        expect(report.undeclared).toEqual([{ method: "listItems", code: 401 }]);
        console.log("RECEIPT undeclared Hono listItems HTTP 401 allowed and recorded");
      }
    }
    expect(unbundled.requestCount()).toBe(5);
    expect(bundled.requestCount()).toBe(4);
    expect(trpc.requestCount()).toBe(5);
    console.log(
      `RECEIPT loopback HTTP requests Hono unbundled=${unbundled.url} count=5 bundled=${bundled.url} count=4; tRPC bundled=${trpc.url} count=5`,
    );
  } finally {
    unbundled.stop();
    bundled.stop();
    trpc.stop();
  }
}, 330_000);

const skipLiveWorkers =
  process.env.REQUIRE_HOME_ONE !== "1" &&
  (luaToolSkip(Bun.which("wrangler")) || luaToolSkip(REX_BIN));

test.skipIf(skipLiveWorkers)(
  "AC-2 runs the conformance command against live Agent Content and Identity Workers",
  async () => {
    const dir = await makeShortTempDir("cg-worker-conform-");
    // Retain each printed conformance report for inspection.
    const reports = await makeShortTempDir("cg-reports-");
    try {
      const clone = await cloneHomeOne(dir, true);
      const agent = await startAgentContent(dir, clone);
      try {
        await checkConformance({
          target: "agent-content",
          packaging: "unbundled",
          document: agent.document,
          cli: agent.cli,
          calls: AGENT_CALLS,
          report: join(reports, "agent-content.json"),
          env: agent.env,
        });
      } finally {
        await agent.worker.stop();
      }
      const identity = await stageIdentityConfig(clone);
      const generated = await generateActions(identity.config);
      if (generated.exitCode !== 0) throw new Error(generated.stderr);
      const live = await startIdentity(dir, identity);
      try {
        await checkConformance({
          target: "identity",
          packaging: "unbundled",
          document: identity.document,
          cli: identity.cli,
          calls: IDENTITY_CALLS,
          report: join(reports, "identity.json"),
          env: live.env,
        });
      } finally {
        await live.worker.stop();
      }
    } finally {
      await cleanupTempDir(dir);
    }
  },
  810_000,
);

test.skipIf(skipLiveWorkers || missingChainTool)(
  "AC-5 scans generated sources, documents, binaries, Rex failures and logs, and conformance reports",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const dir = await makeShortTempDir("cg-secret-");
    try {
      const clone = await cloneHomeOne(dir, true);
      const agent = await startAgentContent(dir, clone);
      const captures: [string, string][] = [];
      try {
        await checkConformance({
          target: "agent-content",
          packaging: "unbundled",
          document: agent.document,
          cli: agent.cli,
          calls: AGENT_CALLS,
          report: join(dir, "agent-content-report.json"),
          env: agent.env,
        });
        await compileNetworkModules(agent.config);
        const rex = await startIsolatedRex({
          configPath: agent.lua,
          tempDir: join(dir, "agent-rex"),
          env: agent.env,
        });
        try {
          expect((await rex.doAction("agent_content_list_agents")).exitCode).toBe(0);
          const missing = await rex.doAction("agent_content_get_agent", { name: "absent" });
          expect(missing.exitCode).not.toBe(0);
          expect(missing.stderr.includes(agent.token)).toBe(false);
          expect(parseLuaActionError(missing.stderr)).toMatchObject({
            error: "rpc_error",
            rpc_code: 404,
          });
          captures.push(["Agent Content Rex error", missing.stderr]);
        } finally {
          await rex.stop();
          captures.push(["Agent Content Rex server log", rex.getLogs()]);
        }
      } finally {
        await agent.worker.stop();
      }

      const identity = await stageIdentityConfig(clone);
      const release = await generateActions(identity.config);
      expect(release.exitCode, release.stderr).toBe(0);
      await compileNetworkModules(identity.config);
      const live = await startIdentity(dir, identity);
      const stderrCanary = crypto.randomUUID();
      const identitySecrets: string[] = [];
      const conformanceSecrets: string[] = [];
      try {
        const rex = await startIsolatedRex({
          configPath: identity.lua,
          tempDir: dir,
          env: live.env,
        });
        try {
          const args = { project: IDENTITY_PROJECT, role: "implementer", roleVersion: "abcdef0" };
          const bound = await rex.doAction("identity_bind", args);
          expect(bound.exitCode).toBe(0);
          for (const file of [live.badgeFile, live.refreshFile]) {
            const secret = await Bun.file(file).text();
            expect(secret.length).toBeGreaterThan(0);
            identitySecrets.push(secret);
          }
          expect((await rex.doAction("identity_close")).exitCode).toBe(0);
          const refused = await rex.doAction("identity_refresh");
          expect(refused.exitCode).not.toBe(0);
          expect(
            [live.secret, ...identitySecrets].some((secret) => refused.stderr.includes(secret)),
          ).toBe(false);
          expect(parseLuaActionError(refused.stderr)).toMatchObject({
            error: "config_refused",
            rpc_code: -32092,
          });
          captures.push(["Identity Rex error", refused.stderr]);
        } finally {
          await rex.stop();
          captures.push(["Identity Rex server log", rex.getLogs()]);
        }
        using conformanceProxy = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          async fetch(request) {
            const { pathname, search } = new URL(request.url);
            const headers = new Headers(request.headers);
            headers.delete("host");
            const response = await fetch(new URL(pathname + search, live.worker.url), {
              method: request.method,
              headers,
              body: request.body,
              redirect: "manual",
            });
            const contentType = response.headers.get("content-type");
            const forwarded = new Response(response.body ? await response.arrayBuffer() : null, {
              status: response.status,
              headers: contentType ? { "content-type": contentType } : {},
            });
            if (request.method === "POST" && pathname === "/bind" && forwarded.ok) {
              // Observe conformance's own bind before close removes its credential files.
              const { badge, refreshToken } = (await forwarded.clone().json()) as {
                badge?: unknown;
                refreshToken?: unknown;
              };
              for (const credential of [badge, refreshToken]) {
                if (typeof credential !== "string" || credential.length === 0) {
                  throw new Error("Identity conformance bind did not issue both credentials");
                }
                conformanceSecrets.push(credential);
              }
            }
            return forwarded;
          },
        });
        await checkConformance({
          target: "identity",
          packaging: "unbundled",
          document: identity.document,
          cli: identity.cli,
          calls: IDENTITY_CALLS,
          report: join(dir, "identity-report.json"),
          env: {
            ...live.env,
            CHAIN_IDENTITY_URL: conformanceProxy.url.href,
            IDENTITY_BADGE_FILE: join(dir, "conformance-badge"),
            IDENTITY_REFRESH_TOKEN_FILE: join(dir, "conformance-refresh"),
          },
        });
        expect(conformanceSecrets.length).toBe(2);
        console.log("RECEIPT observed both credentials from the live Identity conformance bind");
      } finally {
        await live.worker.stop();
      }

      const fixtureDir = join(dir, "stderr-fixture");
      const fixtureConfig = join(fixtureDir, "rex-codegen.toml");
      const doc = join(fixtureDir, "stderr.openrpc.json");
      await Bun.write(
        doc,
        JSON.stringify({
          openrpc: "1.4.1",
          info: { title: "CLI stderr probe", version: "1.0.0" },
          methods: [
            {
              name: "drive.readonly",
              summary: "Drive the process error",
              description: "Return a nonzero exit and write a test canary to stderr.",
              paramStructure: "by-name",
              params: [
                { name: "mode", required: true, schema: { type: "string" } },
                { name: "canary", required: true, schema: { type: "string" } },
              ],
              result: { name: "output", description: "Probe output", schema: {} },
              "x-rex-mutating": false,
            },
          ],
        }),
      );
      await Bun.write(
        fixtureConfig,
        `
[inputs.stderr]
loader = "openrpc"
path = "stderr.openrpc.json"
command = ${JSON.stringify(FIXTURE_CLI_PATH)}
[generates."actions.lua"]
preset = "bundle"
`,
      );
      const emitted = await generateActions(fixtureConfig);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
      const params = { mode: "nonzero-exit", canary: stderrCanary };
      const direct = await runCmd([process.execPath, FIXTURE_CLI_PATH], {
        stdinText: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "drive.readonly", params })}\n`,
        env: { FIXTURE_DOC: doc },
      });
      expect(direct.exitCode).toBe(7);
      expect(direct.stderr.includes(stderrCanary)).toBe(true);
      const rex = await startIsolatedRex({
        configPath: join(fixtureDir, "actions.lua"),
        tempDir: fixtureDir,
        env: { FIXTURE_DOC: doc },
      });
      try {
        const reply = await rex.doAction("stderr_drive_readonly", params);
        expect(reply.exitCode).not.toBe(0);
        expect(reply.stderr.includes(stderrCanary)).toBe(false);
        expect(parseLuaActionError(reply.stderr)).toMatchObject({
          error: "service_unavailable",
          exit_code: 7,
        });
        captures.push(["fixture Rex error", reply.stderr]);
      } finally {
        await rex.stop();
        captures.push(["fixture Rex server log", rex.getLogs()]);
      }

      const chainDir = join(dir, "chain");
      const chain = await stageChainConfig(chainDir);
      const chainGenerated = await generateActions(chain);
      expect(chainGenerated.exitCode, chainGenerated.stderr).toBe(0);
      await compileNetworkModules(chain);
      const canaries = [
        agent.token,
        live.secret,
        live.enrollToken,
        live.enrollReadyProof,
        stderrCanary,
        ...identitySecrets,
        ...conformanceSecrets,
      ];
      expect(canaries.every((value) => value.length > 0)).toBe(true);
      const globs = [
        [chainDir, "**/*"],
        [dir, "agent-generated/**/*"],
        [identity.cwd, "generated/**/*"],
        [identity.cwd, "dist/*"],
        [fixtureDir, "*.lua"],
        [fixtureDir, "*.json"],
      ] as const;
      const paths = [
        identity.config,
        join(identity.cwd, ".fallowrc.json"),
        agent.config,
        fixtureConfig,
        join(dir, "agent-content-report.json"),
        join(dir, "identity-report.json"),
      ];
      for (const [cwd, pattern] of globs) {
        for await (const file of new Bun.Glob(pattern).scan(cwd)) paths.push(join(cwd, file));
      }
      for (const file of paths) {
        const binary = Buffer.from(await Bun.file(file).arrayBuffer());
        expect(
          canaries.some((canary) => binary.includes(canary)),
          file,
        ).toBe(false);
      }
      for (const [label, captured] of captures) {
        expect(
          canaries.some((canary) => captured.includes(canary)),
          label,
        ).toBe(false);
      }
      console.log(
        `RECEIPT scanned ${paths.length} artifact files and ${captures.length} Rex error/log captures; observed real stderr exit=7; canary matches=0`,
      );
    } finally {
      await cleanupTempDir(dir);
    }
  },
  1_110_000,
);
