import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import * as configModule from "../src/config.ts";
import {
  assertConfigSafeForBuild,
  type ConfigValidationResult,
  DEFAULT_INTERFACE,
  DEFAULT_MAX_RESPONSE_BYTES,
  defineConfig,
  type ResolvedHeaderSource,
  type ResolvedServiceConfig,
  type ResolvedServiceRequestResult,
  resolveServiceRequestConfig,
  validateConfig,
  validateDestinationUrl,
} from "../src/config.ts";
import * as pkgEntry from "../src/index.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");
const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");

function makeRuntimeToken(prefix = "rt"): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Buffer.from(bytes).toString("hex")}`;
}

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

describe("repository layout and package metadata", () => {
  test("root workspace package.json, LICENSE, and isolated linker defaults", async () => {
    const rootPkg = (await Bun.file(path.join(REPO_ROOT, "package.json")).json()) as {
      private?: boolean;
      workspaces?: string[];
    };
    expect(rootPkg.private).toBe(true);
    expect(rootPkg.workspaces).toEqual([
      "packages/action-network-client-generator",
      "packages/rex-codegen",
    ]);

    const licenseText = await Bun.file(path.join(REPO_ROOT, "LICENSE")).text();
    expect(licenseText).toContain("MIT License");

    const bunfigExists = await Bun.file(path.join(REPO_ROOT, "bunfig.toml")).exists();
    if (bunfigExists) {
      const bunfigText = await Bun.file(path.join(REPO_ROOT, "bunfig.toml")).text();
      expect(bunfigText).not.toMatch(/linker\s*=\s*["']hoisted["']/);
    }
  });

  test("package manifest declares name, bin, @trpc/server dep, zod peer, and optional hono peers", async () => {
    const pkg = (await Bun.file(path.join(PACKAGE_ROOT, "package.json")).json()) as {
      name?: string;
      bin?: Record<string, string>;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };

    expect(pkg.name).toBe("@hackerpug-ai/action-network-client-generator");
    expect(pkg.bin).toBeDefined();
    expect(Object.keys(pkg.bin ?? {})).toContain("action-network-client-generator");
    expect(pkg.dependencies?.["@trpc/server"]).toBe("^11.0.0");
    expect(pkg.peerDependencies?.zod).toBe("^4.0.0");
    expect(pkg.peerDependencies?.["@hono/zod-openapi"]).toBeDefined();
    expect(pkg.peerDependencies?.hono).toBeDefined();
    expect(pkg.peerDependenciesMeta?.["@hono/zod-openapi"]?.optional).toBe(true);
    expect(pkg.peerDependenciesMeta?.hono?.optional).toBe(true);
  });

  test("source files contain zero imports from home-one and src/contract.ts holds types only", async () => {
    const srcDir = path.join(PACKAGE_ROOT, "src");
    const entries = await readdir(srcDir);
    for (const entry of entries) {
      if (!entry.endsWith(".ts")) continue;
      const content = await Bun.file(path.join(srcDir, entry)).text();
      expect(content).not.toMatch(/home-one/);
      expect(content).not.toMatch(/\.\.\/\.\.\/\.\./);
    }

    const contractText = await Bun.file(path.join(srcDir, "contract.ts")).text();
    expect(contractText).not.toMatch(/\bexport\s+(?:function|const|class|let|var)\b/);
  });
});

describe("mode and interface validation", () => {
  test("omitted interface resolves to trpc at top level and per service", () => {
    const uuid = makeUuidV4();
    const input = defineConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid }],
    });

    const result = validateConfig(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(DEFAULT_INTERFACE).toBe("trpc");
    expect(result.config.mode).toBe("bundled");
    expect(result.config.interface).toBe("trpc");
    expect(result.config.services[0]?.interface).toBe("trpc");
  });

  test("accepts unbundled mode and explicit openapi interface at top level or per service", () => {
    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const result = validateConfig({
      mode: "unbundled",
      url: "https://example.com/api",
      services: [
        { uuid: uuidA },
        { uuid: uuidB, interface: "openapi", url: "https://api.example.com/v1" },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.mode).toBe("unbundled");
    expect(result.config.interface).toBe("trpc");
    expect(result.config.services[0]?.interface).toBe("trpc");
    expect(result.config.services[1]?.interface).toBe("openapi");
  });

  test("refuses invalid mode and any third interface form without echoing offending values", () => {
    const badMode = makeRuntimeToken("badmode");
    const badInterface = makeRuntimeToken("plainzod");
    const result = validateConfig({
      mode: badMode,
      interface: badInterface,
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4() }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(badMode);
    expect(serialized).not.toContain(badInterface);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "invalid_mode", field: "mode" }),
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "invalid_interface", field: "interface" }),
    );
  });
});

describe("service UUIDv4 rules", () => {
  test("accepts canonical lowercase UUIDv4 and refuses uppercase, non-v4, and duplicate UUIDs", () => {
    const valid = makeUuidV4();
    const uppercase = valid.toUpperCase();
    const v5Uuid = "550e8400-e29b-51d4-a716-446655440000";
    const badVariantUuid = "550e8400-e29b-41d4-0716-446655440000";

    const upperResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: uppercase }],
    });
    expect(upperResult.ok).toBe(false);
    if (!upperResult.ok) {
      expect(JSON.stringify(upperResult)).not.toContain(uppercase);
      expect(upperResult.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_service_uuid", field: "services[0].uuid" }),
      );
    }

    const v5Result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: v5Uuid }],
    });
    expect(v5Result.ok).toBe(false);
    if (!v5Result.ok) {
      expect(JSON.stringify(v5Result)).not.toContain(v5Uuid);
      expect(v5Result.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_service_uuid", field: "services[0].uuid" }),
      );
    }

    const variantResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: badVariantUuid }],
    });
    expect(variantResult.ok).toBe(false);
    if (!variantResult.ok) {
      expect(variantResult.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_service_uuid", field: "services[0].uuid" }),
      );
    }

    const dupResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: valid }, { uuid: valid }],
    });
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) {
      expect(JSON.stringify(dupResult)).not.toContain(valid);
      expect(dupResult.issues).toContainEqual(
        expect.objectContaining({ code: "duplicate_service_uuid", field: "services[1].uuid" }),
      );
    }
  });

  test("refuses empty services list", () => {
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "empty_services", field: "services" }),
    );
  });
});

describe("URL security and precedence rules", () => {
  test("accepts https://example.com/trpc and refuses http://example.com", () => {
    const accepted = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4() }],
    });
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.config.services[0]?.url).toEqual({
        kind: "value",
        value: "https://example.com/trpc",
      });
    }

    const refused = validateConfig({
      mode: "bundled",
      url: "http://example.com",
      services: [{ uuid: makeUuidV4() }],
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(JSON.stringify(refused)).not.toContain("http://example.com");
      expect(refused.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
    }
  });

  test("refuses loopback HTTP by default and allows it only with explicit opt-in, never remote HTTP", () => {
    const uuid = makeUuidV4();

    const deniedLoopback = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid }],
    });
    expect(deniedLoopback.ok).toBe(false);
    if (!deniedLoopback.ok) {
      expect(deniedLoopback.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
    }

    for (const loopbackUrl of [
      "http://127.0.0.1:8787/trpc",
      "http://localhost:8787/trpc",
      "http://[::1]:8787/trpc",
    ]) {
      const allowed = validateConfig({
        mode: "bundled",
        allowLoopbackHttp: true,
        url: loopbackUrl,
        services: [{ uuid }],
      });
      expect(allowed.ok).toBe(true);
    }

    const remoteHttpWithOptIn = validateConfig({
      mode: "bundled",
      allowLoopbackHttp: true,
      url: "http://example.com/trpc",
      services: [{ uuid }],
    });
    expect(remoteHttpWithOptIn.ok).toBe(false);
    if (!remoteHttpWithOptIn.ok) {
      expect(remoteHttpWithOptIn.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
    }

    const zeroAddrWithOptIn = validateDestinationUrl("http://0.0.0.0:8787/trpc", {
      allowLoopbackHttp: true,
    });
    expect(zeroAddrWithOptIn.ok).toBe(false);
    if (!zeroAddrWithOptIn.ok) {
      expect(zeroAddrWithOptIn.code).toBe("https_required");
    }
  });

  test("per-service url overrides general url and missing url on a service is refused", () => {
    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const okResult = validateConfig({
      mode: "bundled",
      url: "https://shared.example.com/trpc/",
      services: [{ uuid: uuidA }, { uuid: uuidB, url: "https://dedicated.example.com/api/trpc" }],
    });
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.config.services[0]?.url).toEqual({
        kind: "value",
        value: "https://shared.example.com/trpc",
      });
      expect(okResult.config.services[1]?.url).toEqual({
        kind: "value",
        value: "https://dedicated.example.com/api/trpc",
      });
    }

    const missingResult = validateConfig({
      mode: "unbundled",
      services: [{ uuid: uuidA }],
    });
    expect(missingResult.ok).toBe(false);
    if (!missingResult.ok) {
      expect(missingResult.issues).toContainEqual(
        expect.objectContaining({ code: "missing_service_url", field: "services[0].url" }),
      );
    }
  });

  test("refuses URL credentials, query/hash, path traversal, and validates env-ref URLs at runtime", () => {
    const secretPass = makeRuntimeToken("urlpass");
    const credResult = validateConfig({
      mode: "bundled",
      url: `https://user:${secretPass}@example.com/trpc`,
      services: [{ uuid: makeUuidV4() }],
    });
    expect(credResult.ok).toBe(false);
    if (!credResult.ok) {
      expect(JSON.stringify(credResult)).not.toContain(secretPass);
      expect(credResult.issues).toContainEqual(
        expect.objectContaining({ code: "url_credentials_forbidden", field: "url" }),
      );
    }

    const queryResult = validateDestinationUrl("https://example.com/trpc?batch=1");
    expect(queryResult.ok).toBe(false);
    if (!queryResult.ok) expect(queryResult.code).toBe("url_query_or_hash_forbidden");

    const hashResult = validateDestinationUrl("https://example.com/trpc#frag");
    expect(hashResult.ok).toBe(false);
    if (!hashResult.ok) expect(hashResult.code).toBe("url_query_or_hash_forbidden");

    const traversalResult = validateDestinationUrl("https://example.com/trpc/../admin");
    expect(traversalResult.ok).toBe(false);
    if (!traversalResult.ok) expect(traversalResult.code).toBe("url_path_traversal_forbidden");

    const envUrlConfig = validateConfig({
      mode: "bundled",
      url: { ref: "SERVICE_BASE_URL" },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(envUrlConfig.ok).toBe(true);
    if (!envUrlConfig.ok) return;

    const service = envUrlConfig.config.services[0];
    expect(service).toBeDefined();
    if (!service) return;

    const goodRuntime = resolveServiceRequestConfig(service, {
      env: { SERVICE_BASE_URL: "https://env.example.com/trpc" },
    });
    expect(goodRuntime.ok).toBe(true);
    if (goodRuntime.ok) expect(goodRuntime.url).toBe("https://env.example.com/trpc");

    const badRuntime = resolveServiceRequestConfig(service, {
      env: { SERVICE_BASE_URL: "http://example.com/trpc" },
    });
    expect(badRuntime.ok).toBe(false);
    if (!badRuntime.ok) {
      expect(JSON.stringify(badRuntime)).not.toContain("http://example.com");
      expect(badRuntime.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
    }
  });
});

describe("bearer auth rules and inline-value guard", () => {
  test("omitted auth resolves to no Authorization header", () => {
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4() }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const service = result.config.services[0];
    expect(service?.auth).toBeUndefined();
    if (!service) return;

    const resolved = resolveServiceRequestConfig(service, { env: {} });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const headerKeys = Object.keys(resolved.headers).map((k) => k.toLowerCase());
    expect(headerKeys).not.toContain("authorization");
  });

  test("refuses literal { value } auth for a build unless allowInlineAuthValues is true, without echoing secret", () => {
    const token = makeRuntimeToken("bearer");
    const uuid = makeUuidV4();

    const refusedTopLevel = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token },
      services: [{ uuid }],
    });
    expect(refusedTopLevel.ok).toBe(false);
    if (!refusedTopLevel.ok) {
      expect(JSON.stringify(refusedTopLevel)).not.toContain(token);
      expect(refusedTopLevel.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      );
    }

    const refusedPerService = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid, auth: { value: token } }],
    });
    expect(refusedPerService.ok).toBe(false);
    if (!refusedPerService.ok) {
      expect(JSON.stringify(refusedPerService)).not.toContain(token);
      expect(refusedPerService.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "services[0].auth" }),
      );
    }

    const allowedWithFlag = validateConfig({
      mode: "bundled",
      allowInlineAuthValues: true,
      url: "https://example.com/trpc",
      services: [{ uuid, auth: { value: token } }],
    });
    expect(allowedWithFlag.ok).toBe(true);
    if (allowedWithFlag.ok) {
      expect(assertConfigSafeForBuild(allowedWithFlag.config).ok).toBe(true);
    }

    const allowedRuntimeOnly = validateConfig(
      {
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [{ uuid, auth: { value: token } }],
      },
      { target: "runtime" },
    );
    expect(allowedRuntimeOnly.ok).toBe(true);
    if (allowedRuntimeOnly.ok) {
      const buildCheck = assertConfigSafeForBuild(allowedRuntimeOnly.config);
      expect(buildCheck.ok).toBe(false);
      if (!buildCheck.ok) {
        expect(JSON.stringify(buildCheck)).not.toContain(token);
        expect(buildCheck.issues).toContainEqual(
          expect.objectContaining({ code: "inline_auth_forbidden", field: "services[0].auth" }),
        );
      }
    }
  });

  test("supports general and per-service { ref } auth, per-service override, explicit null opt-out, and fails closed when env var is missing", () => {
    const sharedToken = makeRuntimeToken("shared");
    const serviceToken = makeRuntimeToken("svc");
    const uuidShared = makeUuidV4();
    const uuidOverride = makeUuidV4();
    const uuidPublic = makeUuidV4();

    const parsed = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { ref: "SHARED_TOKEN" },
      services: [
        { uuid: uuidShared },
        { uuid: uuidOverride, auth: { ref: "SERVICE_TOKEN" } },
        { uuid: uuidPublic, auth: null },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const env = { SHARED_TOKEN: sharedToken, SERVICE_TOKEN: serviceToken };

    const s0 = parsed.config.services[0];
    const s1 = parsed.config.services[1];
    const s2 = parsed.config.services[2];
    expect(s0 && s1 && s2).toBeDefined();
    if (!s0 || !s1 || !s2) return;

    const r0 = resolveServiceRequestConfig(s0, { env });
    expect(r0.ok).toBe(true);
    if (r0.ok) expect(r0.headers.Authorization).toBe(`Bearer ${sharedToken}`);

    const r1 = resolveServiceRequestConfig(s1, { env });
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.headers.Authorization).toBe(`Bearer ${serviceToken}`);

    const r2 = resolveServiceRequestConfig(s2, { env });
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.headers.Authorization).toBeUndefined();

    const missingEnv = resolveServiceRequestConfig(s0, { env: {} });
    expect(missingEnv.ok).toBe(false);
    if (!missingEnv.ok) {
      expect(missingEnv.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "auth" }),
      );
    }
  });

  test("refuses CRLF in auth values and ambiguous { value, ref } objects without leaking values", () => {
    const token = makeRuntimeToken("crlf");
    const badAuthValue = `${token}\r\nX-Injected: yes`;

    const crlfResult = validateConfig(
      {
        mode: "bundled",
        url: "https://example.com/trpc",
        auth: { value: badAuthValue },
        services: [{ uuid: makeUuidV4() }],
      },
      { target: "runtime" },
    );
    expect(crlfResult.ok).toBe(false);
    if (!crlfResult.ok) {
      expect(JSON.stringify(crlfResult)).not.toContain(token);
      expect(crlfResult.issues).toContainEqual(
        expect.objectContaining({ code: "auth_crlf_forbidden", field: "auth" }),
      );
    }

    const ambiguousResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token, ref: "MY_TOKEN" },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(ambiguousResult.ok).toBe(false);
    if (!ambiguousResult.ok) {
      expect(JSON.stringify(ambiguousResult)).not.toContain(token);
      expect(ambiguousResult.issues).toContainEqual(
        expect.objectContaining({ code: "ambiguous_value_or_ref", field: "auth" }),
      );
    }
  });
});

describe("headers rules, precedence, Authorization refusal, and CRLF refusal", () => {
  test("refuses Authorization header (case-insensitive) in general or per-service headers, naming the header and never the value", () => {
    const secret = makeRuntimeToken("hdrsecret");
    const variants = ["authorization", "Authorization", "AUTHORIZATION", "AuThOrIzAtIoN"];

    for (const key of variants) {
      const topLevel = validateConfig({
        mode: "bundled",
        allowInlineAuthValues: true,
        url: "https://example.com/trpc",
        headers: { [key]: { value: `Bearer ${secret}` } },
        services: [{ uuid: makeUuidV4() }],
      });
      expect(topLevel.ok).toBe(false);
      if (!topLevel.ok) {
        const serialized = JSON.stringify(topLevel);
        expect(serialized).not.toContain(secret);
        expect(serialized.toLowerCase()).toContain("authorization");
        expect(topLevel.issues).toContainEqual(
          expect.objectContaining({
            code: "authorization_header_forbidden",
            field: "headers.authorization",
          }),
        );
      }

      const perService = validateConfig({
        mode: "bundled",
        allowInlineAuthValues: true,
        url: "https://example.com/trpc",
        services: [{ uuid: makeUuidV4(), headers: { [key]: { ref: "SOME_TOKEN" } } }],
      });
      expect(perService.ok).toBe(false);
      if (!perService.ok) {
        const serialized = JSON.stringify(perService);
        expect(serialized.toLowerCase()).toContain("authorization");
        expect(perService.issues).toContainEqual(
          expect.objectContaining({
            code: "authorization_header_forbidden",
            field: "services[0].headers.authorization",
          }),
        );
      }
    }
  });

  test("per-service header overrides general header (including case-insensitive match)", () => {
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      headers: {
        "X-Tenant": { value: "global-tenant" },
        "X-Shared": { value: "keep-me" },
      },
      services: [
        {
          uuid: makeUuidV4(),
          headers: {
            "x-tenant": { value: "service-tenant" },
            "X-Project": { ref: "PROJECT_ID" },
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const service = result.config.services[0];
    expect(service).toBeDefined();
    if (!service) return;

    const resolved = resolveServiceRequestConfig(service, {
      env: { PROJECT_ID: "proj-42" },
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    expect(resolved.headers["X-Shared"]).toBe("keep-me");
    expect(resolved.headers["X-Project"]).toBe("proj-42");
    expect(resolved.headers["x-tenant"]).toBe("service-tenant");
    expect(resolved.headers["X-Tenant"]).toBeUndefined();
  });

  test("refuses CR or LF in general, per-service, and runtime-resolved header values without echoing value", () => {
    const marker = makeRuntimeToken("injected");
    const crlfValues = [`ok\r\nX-Evil: ${marker}`, `ok\r${marker}`, `ok\n${marker}`];

    for (const badVal of crlfValues) {
      const topResult = validateConfig({
        mode: "bundled",
        url: "https://example.com/trpc",
        headers: { "X-Trace": { value: badVal } },
        services: [{ uuid: makeUuidV4() }],
      });
      expect(topResult.ok).toBe(false);
      if (!topResult.ok) {
        expect(JSON.stringify(topResult)).not.toContain(marker);
        expect(topResult.issues).toContainEqual(
          expect.objectContaining({ code: "header_crlf_forbidden", field: "headers.X-Trace" }),
        );
      }

      const svcResult = validateConfig({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [{ uuid: makeUuidV4(), headers: { "X-Trace": { value: badVal } } }],
      });
      expect(svcResult.ok).toBe(false);
      if (!svcResult.ok) {
        expect(JSON.stringify(svcResult)).not.toContain(marker);
        expect(svcResult.issues).toContainEqual(
          expect.objectContaining({
            code: "header_crlf_forbidden",
            field: "services[0].headers.X-Trace",
          }),
        );
      }
    }

    const refConfig = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4(), headers: { "X-Trace": { ref: "TRACE_HDR" } } }],
    });
    expect(refConfig.ok).toBe(true);
    if (!refConfig.ok) return;

    const service = refConfig.config.services[0];
    expect(service).toBeDefined();
    if (!service) return;

    const runtimeCrlf = resolveServiceRequestConfig(service, {
      env: { TRACE_HDR: `val\r\nX-Smuggled: ${marker}` },
    });
    expect(runtimeCrlf.ok).toBe(false);
    if (!runtimeCrlf.ok) {
      expect(JSON.stringify(runtimeCrlf)).not.toContain(marker);
      expect(runtimeCrlf.issues).toContainEqual(
        expect.objectContaining({ code: "header_crlf_forbidden", field: "headers.X-Trace" }),
      );
    }
  });

  test("refuses duplicate case-insensitive header keys in the same map and invalid header names", () => {
    const dupResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      headers: {
        "X-Trace": { value: "one" },
        "x-trace": { value: "two" },
      },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) {
      expect(dupResult.issues).toContainEqual(
        expect.objectContaining({ code: "duplicate_header_name" }),
      );
    }

    const secretKey = makeRuntimeToken("badkey");
    const badNameResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      headers: { [`X-${secretKey}\r\nBad`]: { value: "one" } },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(badNameResult.ok).toBe(false);
    if (!badNameResult.ok) {
      expect(JSON.stringify(badNameResult)).not.toContain(secretKey);
      expect(badNameResult.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_header_name", field: "headers" }),
      );
    }
  });
});

describe("response size caps, unknown fields, and TLS safety", () => {
  test("defaults maxResponseBytes to 64 KiB and allows per-service override above 8 MiB", () => {
    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: uuidA }, { uuid: uuidB, maxResponseBytes: 16 * 1024 * 1024 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(65_536);
    expect(result.config.services[0]?.maxResponseBytes).toBe(65_536);
    expect(result.config.services[1]?.maxResponseBytes).toBe(16 * 1024 * 1024);
  });

  test("refuses unknown top-level or service fields and NODE_TLS_REJECT_UNAUTHORIZED=0 at runtime", () => {
    const unknownResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      unexpectedFlag: true,
      services: [{ uuid: makeUuidV4() }],
    });
    expect(unknownResult.ok).toBe(false);
    if (!unknownResult.ok) {
      expect(unknownResult.issues).toContainEqual(
        expect.objectContaining({ code: "unknown_field", field: "unexpectedFlag" }),
      );
    }

    const valid = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4() }],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    const service = valid.config.services[0];
    expect(service).toBeDefined();
    if (!service) return;

    const tlsDenied = resolveServiceRequestConfig(service, {
      env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    });
    expect(tlsDenied.ok).toBe(false);
    if (!tlsDenied.ok) {
      expect(tlsDenied.issues).toContainEqual(
        expect.objectContaining({ code: "tls_verification_disabled" }),
      );
    }
  });

  test("enforces inline-auth guard on operationAuth and top-level auth even when services override", () => {
    const token = makeRuntimeToken("opsec");
    const uuid = makeUuidV4();

    const opInlineRefused = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid, operationAuth: { bind: { value: token } } }],
    });
    expect(opInlineRefused.ok).toBe(false);
    if (!opInlineRefused.ok) {
      expect(JSON.stringify(opInlineRefused)).not.toContain(token);
      expect(opInlineRefused.issues).toContainEqual(
        expect.objectContaining({
          code: "inline_auth_forbidden",
          field: "services[0].operationAuth.bind",
        }),
      );
    }

    const topAuthShadowed = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token },
      services: [{ uuid, auth: { ref: "SAFE_TOKEN" } }],
    });
    expect(topAuthShadowed.ok).toBe(false);
    if (!topAuthShadowed.ok) {
      expect(JSON.stringify(topAuthShadowed)).not.toContain(token);
      expect(topAuthShadowed.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      );
    }

    const opRefConfig = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [
        {
          uuid,
          operationAuth: {
            health: null,
            bind: { ref: "DEVICE_SECRET" },
          },
        },
      ],
    });
    expect(opRefConfig.ok).toBe(true);
    if (!opRefConfig.ok) return;
    const svc = opRefConfig.config.services[0];
    if (!svc) return;

    const healthReq = resolveServiceRequestConfig(svc, { env: {}, operation: "health" });
    expect(healthReq.ok).toBe(true);
    if (healthReq.ok) expect(healthReq.headers.Authorization).toBeUndefined();

    const bindReq = resolveServiceRequestConfig(svc, {
      env: { DEVICE_SECRET: token },
      operation: "bind",
    });
    expect(bindReq.ok).toBe(true);
    if (bindReq.ok) expect(bindReq.headers.Authorization).toBe(`Bearer ${token}`);
  });

  test("handles optional vs required header refs, per-service loopback opt-in, and encoded CRLF in URL paths", () => {
    const encodedCrlf = validateDestinationUrl("https://example.com/trpc%0d%0aX-Evil:1");
    expect(encodedCrlf.ok).toBe(false);
    if (!encodedCrlf.ok) expect(encodedCrlf.code).toBe("url_path_traversal_forbidden");

    const perServiceLoopback = validateConfig({
      mode: "bundled",
      services: [
        { uuid: makeUuidV4(), url: "http://127.0.0.1:8787/trpc", allowLoopbackHttp: true },
        { uuid: makeUuidV4(), url: "http://127.0.0.1:8788/trpc" },
      ],
    });
    expect(perServiceLoopback.ok).toBe(false);
    if (!perServiceLoopback.ok) {
      expect(perServiceLoopback.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "services[1].url" }),
      ]);
    }

    const headerRefCfg = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [
        {
          uuid: makeUuidV4(),
          headers: {
            "X-Optional-Project": { ref: "OPT_PROJECT", optional: true },
            "X-Required-Tenant": { ref: "REQ_TENANT" },
          },
        },
      ],
    });
    expect(headerRefCfg.ok).toBe(true);
    if (!headerRefCfg.ok) return;
    const svc = headerRefCfg.config.services[0];
    if (!svc) return;

    const missingRequired = resolveServiceRequestConfig(svc, { env: {} });
    expect(missingRequired.ok).toBe(false);
    if (!missingRequired.ok) {
      expect(missingRequired.issues).toEqual([
        expect.objectContaining({ code: "missing_env_var", field: "headers.X-Required-Tenant" }),
      ]);
    }

    const withRequiredOnly = resolveServiceRequestConfig(svc, {
      env: { REQ_TENANT: "acme" },
    });
    expect(withRequiredOnly.ok).toBe(true);
    if (withRequiredOnly.ok) {
      expect(withRequiredOnly.headers["X-Required-Tenant"]).toBe("acme");
      expect(withRequiredOnly.headers["X-Optional-Project"]).toBeUndefined();
    }
  });
});

describe("public entry point boundary and prototype-safe lookups", () => {
  test("does not export an unguarded schema from package entry point or config module", () => {
    expect(Object.hasOwn(pkgEntry, "ConfigInputSchema")).toBe(false);
    expect(Object.hasOwn(configModule, "ConfigInputSchema")).toBe(false);

    const token = makeRuntimeToken("boundary");
    const unsafeConfig = {
      mode: "bundled",
      url: "http://example.com",
      auth: { value: token },
      headers: { authorization: { value: `Bearer ${token}` } },
      services: [{ uuid: makeUuidV4() }],
    };

    for (const exported of Object.values(pkgEntry)) {
      if (
        typeof exported === "object" &&
        exported !== null &&
        "safeParse" in exported &&
        typeof (exported as { safeParse?: unknown }).safeParse === "function"
      ) {
        const parsed = (exported as { safeParse: (v: unknown) => { success: boolean } }).safeParse(
          unsafeConfig,
        );
        expect(parsed.success).toBe(false);
      }
    }

    const viaEntry = pkgEntry.validateConfig(unsafeConfig);
    expect(viaEntry.ok).toBe(false);
    if (!viaEntry.ok) {
      expect(JSON.stringify(viaEntry)).not.toContain(token);
      expect(viaEntry.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
      expect(viaEntry.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      );
      expect(viaEntry.issues).toContainEqual(
        expect.objectContaining({
          code: "authorization_header_forbidden",
          field: "headers.authorization",
        }),
      );
    }
  });

  test("normalizes value-or-ref sources from own properties only, ignoring inherited prototype properties", () => {
    const token = makeRuntimeToken("ownval");
    const urlWithInheritedRef = Object.assign(Object.create({ ref: "INHERITED_URL" }), {
      value: "https://own.example.com/trpc",
    });
    const authWithInheritedRef = Object.assign(Object.create({ ref: "INHERITED_AUTH" }), {
      value: token,
    });
    const authWithInheritedValue = Object.assign(Object.create({ value: token }), {
      ref: "OWN_AUTH_ENV",
    });
    const headerWithInheritedRef = Object.assign(Object.create({ ref: "INHERITED_HDR" }), {
      value: "own-header-val",
    });
    const headerWithInheritedOptional = Object.assign(Object.create({ optional: true }), {
      ref: "OWN_REQ_HDR",
    });

    const inlineCheck = validateConfig({
      mode: "bundled",
      allowInlineAuthValues: true,
      url: urlWithInheritedRef,
      auth: authWithInheritedRef,
      headers: {
        "X-Own-Value": headerWithInheritedRef,
        "X-Own-Req": headerWithInheritedOptional,
      },
      services: [{ uuid: makeUuidV4() }, { uuid: makeUuidV4(), auth: authWithInheritedValue }],
    });

    expect(inlineCheck.ok).toBe(true);
    if (!inlineCheck.ok) return;

    const svc0 = inlineCheck.config.services[0];
    const svc1 = inlineCheck.config.services[1];
    expect(svc0 && svc1).toBeDefined();
    if (!svc0 || !svc1) return;

    expect(svc0.url).toEqual({ kind: "value", value: "https://own.example.com/trpc" });
    expect(svc0.auth).toEqual({ kind: "value", value: token });
    expect(svc0.headers["X-Own-Value"]).toEqual({ kind: "value", value: "own-header-val" });
    expect(svc0.headers["X-Own-Req"]).toEqual({
      kind: "ref",
      ref: "OWN_REQ_HDR",
      optional: false,
    });
    expect(svc1.auth).toEqual({ kind: "ref", ref: "OWN_AUTH_ENV" });
  });

  test("reads own string environment properties only and never throws on inherited prototype keys or non-string env entries", () => {
    const protoToken = makeRuntimeToken("prototok");
    const parsed = validateConfig({
      mode: "bundled",
      url: { ref: "constructor" },
      auth: { ref: "hasOwnProperty" },
      headers: {
        "X-Req-Proto": { ref: "isPrototypeOf" },
        "X-Opt-Proto": { ref: "hasOwnProperty", optional: true },
      },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const svc = parsed.config.services[0];
    if (!svc) return;

    const plainEnvResult = resolveServiceRequestConfig(svc, { env: {} });
    expect(plainEnvResult.ok).toBe(false);
    if (!plainEnvResult.ok) {
      expect(plainEnvResult.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "url" }),
      );
      expect(plainEnvResult.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "auth" }),
      );
      expect(plainEnvResult.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "headers.X-Req-Proto" }),
      );
      expect(plainEnvResult.issues.some((issue) => issue.field === "headers.X-Opt-Proto")).toBe(
        false,
      );
    }

    const optOnlyParsed = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      headers: { "X-Opt-Proto": { ref: "hasOwnProperty", optional: true } },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(optOnlyParsed.ok).toBe(true);
    if (!optOnlyParsed.ok) return;
    const optSvc = optOnlyParsed.config.services[0];
    if (!optSvc) return;
    const optRes = resolveServiceRequestConfig(optSvc, { env: {} });
    expect(optRes.ok).toBe(true);
    if (optRes.ok) {
      expect(optRes.headers["X-Opt-Proto"]).toBeUndefined();
    }

    const customProtoEnv = Object.create({
      PROTO_URL: "https://proto.example.com/trpc",
      PROTO_TOKEN: protoToken,
      PROTO_HDR: "from-proto",
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
    }) as Record<string, string | undefined>;
    const customProtoCfg = validateConfig({
      mode: "bundled",
      url: { ref: "PROTO_URL" },
      auth: { ref: "PROTO_TOKEN" },
      headers: { "X-Proto": { ref: "PROTO_HDR", optional: true } },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(customProtoCfg.ok).toBe(true);
    if (!customProtoCfg.ok) return;
    const customSvc = customProtoCfg.config.services[0];
    if (!customSvc) return;
    const customRes = resolveServiceRequestConfig(customSvc, { env: customProtoEnv });
    expect(customRes.ok).toBe(false);
    if (!customRes.ok) {
      expect(JSON.stringify(customRes)).not.toContain(protoToken);
      expect(customRes.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "url" }),
      );
      expect(customRes.issues).toContainEqual(
        expect.objectContaining({ code: "missing_env_var", field: "auth" }),
      );
      expect(customRes.issues.some((issue) => issue.code === "tls_verification_disabled")).toBe(
        false,
      );
    }

    const nonStringMarker = 987654321;
    const nonStringEnv = {
      BAD_URL: nonStringMarker,
      BAD_AUTH: nonStringMarker,
      BAD_HDR: nonStringMarker,
    } as unknown as Record<string, string | undefined>;
    const nonStringCfg = validateConfig({
      mode: "bundled",
      url: { ref: "BAD_URL" },
      auth: { ref: "BAD_AUTH" },
      headers: { "X-Bad": { ref: "BAD_HDR" } },
      services: [{ uuid: makeUuidV4() }],
    });
    expect(nonStringCfg.ok).toBe(true);
    if (!nonStringCfg.ok) return;
    const nonStringSvc = nonStringCfg.config.services[0];
    if (!nonStringSvc) return;
    const nonStringRes = resolveServiceRequestConfig(nonStringSvc, { env: nonStringEnv });
    expect(nonStringRes.ok).toBe(false);
    if (!nonStringRes.ok) {
      expect(JSON.stringify(nonStringRes)).not.toContain(String(nonStringMarker));
      expect(nonStringRes.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_url", field: "url" }),
      );
      expect(nonStringRes.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_auth_value", field: "auth" }),
      );
      expect(nonStringRes.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_header_value", field: "headers.X-Bad" }),
      );
    }
  });
});

describe("own-property security opt-ins (absent, inherited, and own)", () => {
  test("refuses loopback HTTP and inline auth when opt-ins are absent on root and service", () => {
    const token = makeRuntimeToken("absent-optin");
    const uuid = makeUuidV4();

    const absentRootLoopback = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid }],
    });
    expect(absentRootLoopback.ok).toBe(false);
    if (!absentRootLoopback.ok) {
      expect(absentRootLoopback.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "url" }),
      ]);
    }

    const absentServiceLoopback = validateConfig({
      mode: "bundled",
      services: [{ uuid, url: "http://127.0.0.1:8787/trpc" }],
    });
    expect(absentServiceLoopback.ok).toBe(false);
    if (!absentServiceLoopback.ok) {
      expect(absentServiceLoopback.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "services[0].url" }),
      ]);
    }

    const absentInlineAuth = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token },
      services: [{ uuid }],
    });
    expect(absentInlineAuth.ok).toBe(false);
    if (!absentInlineAuth.ok) {
      expect(JSON.stringify(absentInlineAuth)).not.toContain(token);
      expect(absentInlineAuth.issues).toEqual([
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      ]);
    }
  });

  test("refuses loopback HTTP and inline auth when opt-ins are only inherited through prototype", () => {
    const token = makeRuntimeToken("inherited-optin");
    const uuid = makeUuidV4();

    const absentRootLoopback = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid }],
    });
    const inheritedRootLoopbackInput = Object.assign(Object.create({ allowLoopbackHttp: true }), {
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid }],
    });
    expect(Object.hasOwn(inheritedRootLoopbackInput, "allowLoopbackHttp")).toBe(false);
    const inheritedRootLoopback = validateConfig(inheritedRootLoopbackInput);
    expect(inheritedRootLoopback.ok).toBe(false);
    if (!inheritedRootLoopback.ok && !absentRootLoopback.ok) {
      expect(inheritedRootLoopback.issues).toEqual(absentRootLoopback.issues);
      expect(inheritedRootLoopback.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "url" }),
      );
    }

    const absentServiceLoopback = validateConfig({
      mode: "bundled",
      services: [{ uuid, url: "http://127.0.0.1:8787/trpc" }],
    });
    const inheritedService = Object.assign(Object.create({ allowLoopbackHttp: true }), {
      uuid,
      url: "http://127.0.0.1:8787/trpc",
    });
    expect(Object.hasOwn(inheritedService, "allowLoopbackHttp")).toBe(false);
    const inheritedServiceLoopback = validateConfig({
      mode: "bundled",
      services: [inheritedService],
    });
    expect(inheritedServiceLoopback.ok).toBe(false);
    if (!inheritedServiceLoopback.ok && !absentServiceLoopback.ok) {
      expect(inheritedServiceLoopback.issues).toEqual(absentServiceLoopback.issues);
      expect(inheritedServiceLoopback.issues).toContainEqual(
        expect.objectContaining({ code: "https_required", field: "services[0].url" }),
      );
    }

    const absentInlineAuth = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token },
      services: [{ uuid }],
    });
    const inheritedInlineAuthInput = Object.assign(Object.create({ allowInlineAuthValues: true }), {
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { value: token },
      services: [{ uuid }],
    });
    expect(Object.hasOwn(inheritedInlineAuthInput, "allowInlineAuthValues")).toBe(false);
    const inheritedInlineAuth = validateConfig(inheritedInlineAuthInput);
    expect(inheritedInlineAuth.ok).toBe(false);
    if (!inheritedInlineAuth.ok && !absentInlineAuth.ok) {
      expect(JSON.stringify(inheritedInlineAuth)).not.toContain(token);
      expect(inheritedInlineAuth.issues).toEqual(absentInlineAuth.issues);
      expect(inheritedInlineAuth.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      );
    }

    const inheritedInlineServiceAuth = validateConfig(
      Object.assign(Object.create({ allowInlineAuthValues: true }), {
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          {
            uuid,
            auth: { value: token },
            operationAuth: { bind: { value: token } },
          },
        ],
      }),
    );
    expect(inheritedInlineServiceAuth.ok).toBe(false);
    if (!inheritedInlineServiceAuth.ok) {
      expect(JSON.stringify(inheritedInlineServiceAuth)).not.toContain(token);
      expect(inheritedInlineServiceAuth.issues).toContainEqual(
        expect.objectContaining({ code: "inline_auth_forbidden", field: "services[0].auth" }),
      );
      expect(inheritedInlineServiceAuth.issues).toContainEqual(
        expect.objectContaining({
          code: "inline_auth_forbidden",
          field: "services[0].operationAuth.bind",
        }),
      );
    }
  });

  test("accepts loopback HTTP and inline auth when opt-ins are supplied as own true properties", () => {
    const token = makeRuntimeToken("own-optin");
    const uuid = makeUuidV4();

    const ownRootLoopbackInput = {
      mode: "bundled" as const,
      url: "http://127.0.0.1:8787/trpc",
      allowLoopbackHttp: true,
      services: [{ uuid }],
    };
    expect(Object.hasOwn(ownRootLoopbackInput, "allowLoopbackHttp")).toBe(true);
    const ownRootLoopback = validateConfig(ownRootLoopbackInput);
    expect(ownRootLoopback.ok).toBe(true);
    if (ownRootLoopback.ok) {
      expect(ownRootLoopback.config.allowLoopbackHttp).toBe(true);
      expect(ownRootLoopback.config.services[0]?.allowLoopbackHttp).toBe(true);
      expect(ownRootLoopback.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }

    const ownService = {
      uuid,
      url: "http://127.0.0.1:8787/trpc",
      allowLoopbackHttp: true,
    };
    expect(Object.hasOwn(ownService, "allowLoopbackHttp")).toBe(true);
    const ownServiceLoopback = validateConfig({
      mode: "bundled",
      services: [ownService],
    });
    expect(ownServiceLoopback.ok).toBe(true);
    if (ownServiceLoopback.ok) {
      expect(ownServiceLoopback.config.allowLoopbackHttp).toBe(false);
      expect(ownServiceLoopback.config.services[0]?.allowLoopbackHttp).toBe(true);
      expect(ownServiceLoopback.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }

    const ownInlineAuthInput = {
      mode: "bundled" as const,
      url: "https://example.com/trpc",
      auth: { value: token },
      allowInlineAuthValues: true,
      services: [{ uuid }],
    };
    expect(Object.hasOwn(ownInlineAuthInput, "allowInlineAuthValues")).toBe(true);
    const ownInlineAuth = validateConfig(ownInlineAuthInput);
    expect(ownInlineAuth.ok).toBe(true);
    if (ownInlineAuth.ok) {
      expect(ownInlineAuth.config.allowInlineAuthValues).toBe(true);
      expect(ownInlineAuth.config.services[0]?.auth).toEqual({
        kind: "value",
        value: token,
      });
      expect(assertConfigSafeForBuild(ownInlineAuth.config).ok).toBe(true);
    }
  });

  test("treats inherited opt-ins of any value as absent and enforces own-property checks across helper boundaries", () => {
    const token = makeRuntimeToken("edge-optin");
    const uuid = makeUuidV4();

    // Inherited non-boolean flags count as absent (not invalid_boolean)
    const inheritedBadTypesRoot = Object.assign(
      Object.create({ allowLoopbackHttp: "not-a-boolean", allowInlineAuthValues: 42 }),
      {
        mode: "bundled",
        url: "https://example.com/trpc",
        auth: { ref: "SAFE_TOKEN" },
        services: [Object.assign(Object.create({ allowLoopbackHttp: "also-bad" }), { uuid })],
      },
    );
    const inheritedBadTypesResult = validateConfig(inheritedBadTypesRoot);
    expect(inheritedBadTypesResult.ok).toBe(true);
    if (inheritedBadTypesResult.ok) {
      expect(inheritedBadTypesResult.config.allowLoopbackHttp).toBe(false);
      expect(inheritedBadTypesResult.config.allowInlineAuthValues).toBe(false);
      expect(inheritedBadTypesResult.config.services[0]?.allowLoopbackHttp).toBe(false);
    }

    // Own non-boolean opt-ins are still refused as invalid_boolean
    const ownBadTypesResult = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      allowLoopbackHttp: "true",
      allowInlineAuthValues: 1,
      services: [{ uuid, allowLoopbackHttp: "yes" }],
    });
    expect(ownBadTypesResult.ok).toBe(false);
    if (!ownBadTypesResult.ok) {
      expect(ownBadTypesResult.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_boolean", field: "allowLoopbackHttp" }),
      );
      expect(ownBadTypesResult.issues).toContainEqual(
        expect.objectContaining({ code: "invalid_boolean", field: "allowInlineAuthValues" }),
      );
      expect(ownBadTypesResult.issues).toContainEqual(
        expect.objectContaining({
          code: "invalid_boolean",
          field: "services[0].allowLoopbackHttp",
        }),
      );
    }

    // Inherited false on service counts as absent (inherits root's own true), whereas own false overrides
    const serviceInheritedFalse = Object.assign(Object.create({ allowLoopbackHttp: false }), {
      uuid,
    });
    const rootOwnTrueServiceInheritedFalse = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      allowLoopbackHttp: true,
      services: [serviceInheritedFalse],
    });
    expect(rootOwnTrueServiceInheritedFalse.ok).toBe(true);
    if (rootOwnTrueServiceInheritedFalse.ok) {
      expect(rootOwnTrueServiceInheritedFalse.config.services[0]?.allowLoopbackHttp).toBe(true);
      expect(rootOwnTrueServiceInheritedFalse.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }

    const rootOwnTrueServiceOwnFalse = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      allowLoopbackHttp: true,
      services: [{ uuid, allowLoopbackHttp: false }],
    });
    expect(rootOwnTrueServiceOwnFalse.ok).toBe(false);
    if (!rootOwnTrueServiceOwnFalse.ok) {
      expect(rootOwnTrueServiceOwnFalse.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "services[0].url" }),
      ]);
    }

    // Inherited options on validateDestinationUrl, validateConfig, assertConfigSafeForBuild, and resolveServiceRequestConfig
    const inheritedUrlOpt = Object.create({ allowLoopbackHttp: true }) as {
      allowLoopbackHttp?: boolean;
    };
    const urlCheck = validateDestinationUrl("http://127.0.0.1:8787/trpc", inheritedUrlOpt);
    expect(urlCheck.ok).toBe(false);
    if (!urlCheck.ok) {
      expect(urlCheck.code).toBe("https_required");
    }

    const inheritedTargetOpt = Object.create({ target: "runtime" }) as {
      target?: "build" | "runtime";
    };
    const inheritedTargetResult = validateConfig(
      {
        mode: "bundled",
        url: "https://example.com/trpc",
        auth: { value: token },
        services: [{ uuid }],
      },
      inheritedTargetOpt,
    );
    expect(inheritedTargetResult.ok).toBe(false);
    if (!inheritedTargetResult.ok) {
      expect(JSON.stringify(inheritedTargetResult)).not.toContain(token);
      expect(inheritedTargetResult.issues).toEqual([
        expect.objectContaining({ code: "inline_auth_forbidden", field: "auth" }),
      ]);
    }

    const runtimeCfg = validateConfig(
      {
        mode: "bundled",
        url: "https://example.com/trpc",
        auth: { value: token },
        services: [{ uuid }],
      },
      { target: "runtime" },
    );
    expect(runtimeCfg.ok).toBe(true);
    if (runtimeCfg.ok) {
      const { allowInlineAuthValues: _dropped, ...rest } = runtimeCfg.config;
      const forgedResolved = Object.assign(Object.create({ allowInlineAuthValues: true }), rest);
      const buildGuard = assertConfigSafeForBuild(forgedResolved);
      expect(buildGuard.ok).toBe(false);
      if (!buildGuard.ok) {
        expect(JSON.stringify(buildGuard)).not.toContain(token);
        expect(buildGuard.issues).toEqual([
          expect.objectContaining({ code: "inline_auth_forbidden", field: "services[0].auth" }),
        ]);
      }
    }

    const loopbackCfg = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      allowLoopbackHttp: true,
      services: [{ uuid }],
    });
    expect(loopbackCfg.ok).toBe(true);
    if (loopbackCfg.ok && loopbackCfg.config.services[0]) {
      const { allowLoopbackHttp: _droppedFlag, ...svcRest } = loopbackCfg.config.services[0];
      const forgedService = Object.assign(Object.create({ allowLoopbackHttp: true }), svcRest);
      const reqCheck = resolveServiceRequestConfig(forgedService, { env: {} });
      expect(reqCheck.ok).toBe(false);
      if (!reqCheck.ok) {
        expect(reqCheck.issues).toContainEqual(
          expect.objectContaining({ code: "https_required", field: "url" }),
        );
      }
    }

    // JSON __proto__ payload must be rejected and never grant opt-ins. Only the top-level
    // object gets the key, which JSON.parse keeps as an own property.
    const configJson = JSON.stringify({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid }],
    });
    const jsonProtoPayload: unknown = JSON.parse(
      `{"__proto__":{"allowLoopbackHttp":true},${configJson.slice(1)}`,
    );
    const jsonProtoResult = validateConfig(jsonProtoPayload);
    expect(jsonProtoResult.ok).toBe(false);
    if (!jsonProtoResult.ok) {
      expect(jsonProtoResult.issues).toContainEqual(
        expect.objectContaining({ code: "unknown_field", field: "__proto__" }),
      );
    }

    // Prototype getter for opt-ins is never invoked; non-enumerable own opt-in is honored
    let getterCalls = 0;
    const protoWithGetter = {};
    Object.defineProperty(protoWithGetter, "allowLoopbackHttp", {
      get() {
        getterCalls += 1;
        return true;
      },
      enumerable: true,
    });
    const getterInheritedResult = validateConfig(
      Object.assign(Object.create(protoWithGetter), {
        mode: "bundled",
        url: "http://127.0.0.1:8787/trpc",
        services: [{ uuid }],
      }),
    );
    expect(getterInheritedResult.ok).toBe(false);
    expect(getterCalls).toBe(0);

    const nonEnumOwnConfig: Record<string, unknown> = {
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      auth: { value: token },
      services: [{ uuid }],
    };
    Object.defineProperty(nonEnumOwnConfig, "allowLoopbackHttp", { value: true });
    Object.defineProperty(nonEnumOwnConfig, "allowInlineAuthValues", { value: true });
    expect(Object.hasOwn(nonEnumOwnConfig, "allowLoopbackHttp")).toBe(true);
    expect(Object.hasOwn(nonEnumOwnConfig, "allowInlineAuthValues")).toBe(true);
    const nonEnumOwnResult = validateConfig(nonEnumOwnConfig);
    expect(nonEnumOwnResult.ok).toBe(true);
    if (nonEnumOwnResult.ok) {
      expect(nonEnumOwnResult.config.allowLoopbackHttp).toBe(true);
      expect(nonEnumOwnResult.config.allowInlineAuthValues).toBe(true);
      expect(nonEnumOwnResult.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }
  });

  test("validates shared loopback URL per consuming service effective opt-in", () => {
    const uuidOptedIn = makeUuidV4();
    const uuidPlain = makeUuidV4();

    // Sole consuming service supplies own allowLoopbackHttp: true for root loopback URL
    const soleOptedIn = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid: uuidOptedIn, allowLoopbackHttp: true }],
    });
    expect(soleOptedIn.ok).toBe(true);
    if (soleOptedIn.ok) {
      expect(soleOptedIn.config.allowLoopbackHttp).toBe(false);
      expect(soleOptedIn.config.services[0]?.allowLoopbackHttp).toBe(true);
      expect(soleOptedIn.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }

    // Object { value } form of shared loopback URL also honors service own opt-in
    const soleOptedInValueObj = validateConfig({
      mode: "bundled",
      url: { value: "http://127.0.0.1:8787/trpc" },
      services: [{ uuid: uuidOptedIn, allowLoopbackHttp: true }],
    });
    expect(soleOptedInValueObj.ok).toBe(true);
    if (soleOptedInValueObj.ok) {
      expect(soleOptedInValueObj.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
    }

    // Opted-in consumer plus non-opted-in consumer: non-opted-in service must still be refused
    const mixedConsumers = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid: uuidOptedIn, allowLoopbackHttp: true }, { uuid: uuidPlain }],
    });
    expect(mixedConsumers.ok).toBe(false);
    if (!mixedConsumers.ok) {
      expect(mixedConsumers.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "services[1].url" }),
      ]);
    }

    // Opted-in consumer plus consumer that only inherits allowLoopbackHttp: true must be refused
    const inheritedConsumer = Object.assign(Object.create({ allowLoopbackHttp: true }), {
      uuid: uuidPlain,
    });
    expect(Object.hasOwn(inheritedConsumer, "allowLoopbackHttp")).toBe(false);
    const mixedWithInherited = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [{ uuid: uuidOptedIn, allowLoopbackHttp: true }, inheritedConsumer],
    });
    expect(mixedWithInherited.ok).toBe(false);
    if (!mixedWithInherited.ok) {
      expect(mixedWithInherited.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "services[1].url" }),
      ]);
    }

    // Sole consumer inheriting allowLoopbackHttp: true must still be refused on url
    const soleInherited = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [Object.assign(Object.create({ allowLoopbackHttp: true }), { uuid: uuidPlain })],
    });
    expect(soleInherited.ok).toBe(false);
    if (!soleInherited.ok) {
      expect(soleInherited.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "url" }),
      ]);
    }

    // Opted-in consumer of shared loopback URL alongside sibling with its own HTTPS URL succeeds
    const optedInPlusHttpsSibling = validateConfig({
      mode: "bundled",
      url: "http://127.0.0.1:8787/trpc",
      services: [
        { uuid: uuidOptedIn, allowLoopbackHttp: true },
        { uuid: uuidPlain, url: "https://remote.example.com/trpc" },
      ],
    });
    expect(optedInPlusHttpsSibling.ok).toBe(true);
    if (optedInPlusHttpsSibling.ok) {
      expect(optedInPlusHttpsSibling.config.allowLoopbackHttp).toBe(false);
      expect(optedInPlusHttpsSibling.config.services[0]?.url).toEqual({
        kind: "value",
        value: "http://127.0.0.1:8787/trpc",
      });
      expect(optedInPlusHttpsSibling.config.services[1]?.url).toEqual({
        kind: "value",
        value: "https://remote.example.com/trpc",
      });
      expect(optedInPlusHttpsSibling.config.services[1]?.allowLoopbackHttp).toBe(false);
    }

    // Shared remote HTTP URL is still refused even with service allowLoopbackHttp: true
    const remoteSharedWithServiceOptIn = validateConfig({
      mode: "bundled",
      url: "http://example.com/trpc",
      services: [{ uuid: uuidOptedIn, allowLoopbackHttp: true }],
    });
    expect(remoteSharedWithServiceOptIn.ok).toBe(false);
    if (!remoteSharedWithServiceOptIn.ok) {
      expect(remoteSharedWithServiceOptIn.issues).toEqual([
        expect.objectContaining({ code: "https_required", field: "url" }),
      ]);
    }
  });

  test("refuses own non-enumerable Authorization header in global, per-service, and runtime headers", () => {
    const secret = makeRuntimeToken("nonenum-auth");
    const uuid = makeUuidV4();

    for (const key of ["Authorization", "authorization", "AuThOrIzAtIoN"]) {
      const globalHeaders: Record<string, unknown> = {};
      Object.defineProperty(globalHeaders, key, {
        value: { ref: "NONENUM_TOKEN" },
        enumerable: false,
      });
      expect(Object.hasOwn(globalHeaders, key)).toBe(true);

      const globalResult = validateConfig({
        mode: "bundled",
        url: "https://example.com/trpc",
        headers: globalHeaders,
        services: [{ uuid }],
      });
      expect(globalResult.ok).toBe(false);
      if (!globalResult.ok) {
        expect(JSON.stringify(globalResult).toLowerCase()).toContain("authorization");
        expect(globalResult.issues).toContainEqual(
          expect.objectContaining({
            code: "authorization_header_forbidden",
            field: "headers.authorization",
          }),
        );
      }

      const serviceHeaders: Record<string, unknown> = {};
      Object.defineProperty(serviceHeaders, key, {
        value: { ref: "NONENUM_SERVICE_TOKEN" },
        enumerable: false,
      });
      expect(Object.hasOwn(serviceHeaders, key)).toBe(true);

      const serviceResult = validateConfig({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [{ uuid, headers: serviceHeaders }],
      });
      expect(serviceResult.ok).toBe(false);
      if (!serviceResult.ok) {
        expect(JSON.stringify(serviceResult).toLowerCase()).toContain("authorization");
        expect(serviceResult.issues).toContainEqual(
          expect.objectContaining({
            code: "authorization_header_forbidden",
            field: "services[0].headers.authorization",
          }),
        );
      }
    }

    // Non-enumerable Authorization with inline value never leaks secret text
    const globalValueHeaders: Record<string, unknown> = {};
    Object.defineProperty(globalValueHeaders, "Authorization", {
      value: { value: `Bearer ${secret}` },
      enumerable: false,
    });
    const valueResult = validateConfig({
      mode: "bundled",
      allowInlineAuthValues: true,
      url: "https://example.com/trpc",
      headers: globalValueHeaders,
      services: [{ uuid }],
    });
    expect(valueResult.ok).toBe(false);
    if (!valueResult.ok) {
      expect(JSON.stringify(valueResult)).not.toContain(secret);
      expect(valueResult.issues).toContainEqual(
        expect.objectContaining({
          code: "authorization_header_forbidden",
          field: "headers.authorization",
        }),
      );
    }

    // Non-enumerable headers property itself containing Authorization is also refused
    const configWithNonEnumHeaders: Record<string, unknown> = {
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid }],
    };
    Object.defineProperty(configWithNonEnumHeaders, "headers", {
      value: { Authorization: { ref: "HIDDEN_PROP_TOKEN" } },
      enumerable: false,
    });
    const hiddenPropResult = validateConfig(configWithNonEnumHeaders);
    expect(hiddenPropResult.ok).toBe(false);
    if (!hiddenPropResult.ok) {
      expect(hiddenPropResult.issues).toContainEqual(
        expect.objectContaining({
          code: "authorization_header_forbidden",
          field: "headers.authorization",
        }),
      );
    }

    // Runtime resolver also refuses an own non-enumerable Authorization entry
    const valid = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid }],
    });
    expect(valid.ok).toBe(true);
    if (valid.ok && valid.config.services[0]) {
      const forgedHeaders: Record<
        string,
        { readonly kind: "ref"; readonly ref: string; readonly optional: boolean }
      > = {};
      Object.defineProperty(forgedHeaders, "Authorization", {
        value: { kind: "ref", ref: "RUNTIME_TOKEN", optional: false },
        enumerable: false,
      });
      const runtimeRes = resolveServiceRequestConfig(
        { ...valid.config.services[0], headers: forgedHeaders },
        { env: { RUNTIME_TOKEN: secret } },
      );
      expect(runtimeRes.ok).toBe(false);
      if (!runtimeRes.ok) {
        expect(JSON.stringify(runtimeRes)).not.toContain(secret);
        expect(runtimeRes.issues).toContainEqual(
          expect.objectContaining({
            code: "authorization_header_forbidden",
            field: "headers.authorization",
          }),
        );
      }
    }
  });
});

describe("canonical URL size parity and name-first runtime header checks", () => {
  // Each "é" is 2 raw UTF-8 bytes and 6 canonical bytes ("%C3%A9") after URL normalization.
  const HTTPS_BASE = "https://example.com/"; // 20 bytes: 338 é → canonical exactly 2048 bytes
  const LOOPBACK_BASE = "http://127.0.0.1:8787/"; // 22 bytes: 337 é → canonical 2044 bytes
  const rawUrlFor = (base: string, count: number) => `${base}${"é".repeat(count)}`;
  const canonicalUrlFor = (base: string, count: number) => `${base}${"%C3%A9".repeat(count)}`;
  const HTTPS_SIZE_CLASSES = [
    { count: 338, accepted: true },
    { count: 339, accepted: false },
    { count: 400, accepted: false },
  ] as const;

  type Summary = {
    readonly ok: boolean;
    readonly url?: unknown;
    readonly issues?: readonly { readonly code: string; readonly field: string }[];
  };

  function summarizeConfig(result: ConfigValidationResult): Summary {
    return result.ok
      ? { ok: true, url: result.config.services[0]?.url }
      : { ok: false, issues: result.issues.map(({ code, field }) => ({ code, field })) };
  }

  function summarizeRequest(result: ResolvedServiceRequestResult): Summary {
    return result.ok
      ? { ok: true, url: result.url }
      : { ok: false, issues: result.issues.map(({ code, field }) => ({ code, field })) };
  }

  function validatedHttpsService(): ResolvedServiceConfig {
    const valid = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid: makeUuidV4() }],
    });
    if (!valid.ok || valid.config.services[0] === undefined) {
      throw new Error("valid fixture refused");
    }
    return valid.config.services[0];
  }

  test("applies the 2048-byte cap to the canonical HTTPS URL in shared and service scope with and without loopback opt-ins", () => {
    for (const { count, accepted } of HTTPS_SIZE_CLASSES) {
      const rawUrl = rawUrlFor(HTTPS_BASE, count);
      const canonical = canonicalUrlFor(HTTPS_BASE, count);
      expect(Buffer.byteLength(rawUrl)).toBeLessThanOrEqual(2048);
      expect(Buffer.byteLength(canonical) <= 2048).toBe(accepted);

      const cases = [
        {
          label: "shared, no opt-in",
          field: "url",
          input: { mode: "bundled", url: rawUrl, services: [{ uuid: makeUuidV4() }] },
        },
        {
          label: "shared { value }, no opt-in",
          field: "url",
          input: { mode: "bundled", url: { value: rawUrl }, services: [{ uuid: makeUuidV4() }] },
        },
        {
          label: "shared, consumer own opt-in",
          field: "url",
          input: {
            mode: "bundled",
            url: rawUrl,
            services: [{ uuid: makeUuidV4(), allowLoopbackHttp: true }],
          },
        },
        {
          label: "shared, root own opt-in",
          field: "url",
          input: {
            mode: "bundled",
            allowLoopbackHttp: true,
            url: rawUrl,
            services: [{ uuid: makeUuidV4() }],
          },
        },
        {
          label: "service, no opt-in",
          field: "services[0].url",
          input: { mode: "bundled", services: [{ uuid: makeUuidV4(), url: rawUrl }] },
        },
        {
          label: "service, own opt-in",
          field: "services[0].url",
          input: {
            mode: "bundled",
            services: [{ uuid: makeUuidV4(), url: rawUrl, allowLoopbackHttp: true }],
          },
        },
        {
          label: "service, root own opt-in",
          field: "services[0].url",
          input: {
            mode: "bundled",
            allowLoopbackHttp: true,
            services: [{ uuid: makeUuidV4(), url: rawUrl }],
          },
        },
      ];

      const observed = cases.map(({ label, input }) => ({
        label,
        ...summarizeConfig(validateConfig(input)),
      }));
      const expected = cases.map(({ label, field }) =>
        accepted
          ? { label, ok: true, url: { kind: "value", value: canonical } }
          : { label, ok: false, issues: [{ code: "invalid_url", field }] },
      );
      expect({ count, observed }).toEqual({ count, observed: expected });

      for (const allowLoopbackHttp of [false, true]) {
        const direct = validateDestinationUrl(rawUrl, { allowLoopbackHttp });
        expect({
          count,
          allowLoopbackHttp,
          ok: direct.ok,
          value: direct.ok ? direct.url : direct.code,
        }).toEqual({
          count,
          allowLoopbackHttp,
          ok: accepted,
          value: accepted ? canonical : "invalid_url",
        });
      }
    }
  });

  test("checks a shared loopback URL's canonical size once at the root before per-consumer permission", () => {
    const optedIn = { uuid: makeUuidV4(), allowLoopbackHttp: true };
    const plain = { uuid: makeUuidV4() };

    const overCap = rawUrlFor(LOOPBACK_BASE, 400);
    expect(Buffer.byteLength(overCap)).toBeLessThanOrEqual(2048);
    for (const services of [[optedIn], [optedIn, plain], [plain]]) {
      const result = validateConfig({ mode: "bundled", url: overCap, services });
      expect(summarizeConfig(result)).toEqual({
        ok: false,
        issues: [{ code: "invalid_url", field: "url" }],
      });
    }

    const underCap = rawUrlFor(LOOPBACK_BASE, 337);
    const underCapCanonical = canonicalUrlFor(LOOPBACK_BASE, 337);
    expect(Buffer.byteLength(underCapCanonical)).toBeLessThanOrEqual(2048);
    expect(
      summarizeConfig(validateConfig({ mode: "bundled", url: underCap, services: [optedIn] })),
    ).toEqual({ ok: true, url: { kind: "value", value: underCapCanonical } });
    expect(
      summarizeConfig(
        validateConfig({ mode: "bundled", url: underCap, services: [optedIn, plain] }),
      ),
    ).toEqual({ ok: false, issues: [{ code: "https_required", field: "services[1].url" }] });
    expect(
      summarizeConfig(validateConfig({ mode: "bundled", url: underCap, services: [plain] })),
    ).toEqual({ ok: false, issues: [{ code: "https_required", field: "url" }] });
  });

  test("applies the same canonical size and transport rules to runtime literals, env references, and validated destinations", () => {
    const base = validatedHttpsService();

    for (const { count, accepted } of HTTPS_SIZE_CLASSES) {
      const rawUrl = rawUrlFor(HTTPS_BASE, count);
      const canonical = canonicalUrlFor(HTTPS_BASE, count);
      const expected = accepted
        ? { ok: true, url: canonical }
        : { ok: false, issues: [{ code: "invalid_url", field: "url" }] };

      for (const allowLoopbackHttp of [false, true]) {
        const literal = resolveServiceRequestConfig(
          { ...base, allowLoopbackHttp, url: { kind: "value", value: rawUrl } },
          { env: {} },
        );
        const reference = resolveServiceRequestConfig(
          { ...base, allowLoopbackHttp, url: { kind: "ref", ref: "CANONICAL_BASE_URL" } },
          { env: { CANONICAL_BASE_URL: rawUrl } },
        );
        expect({ count, allowLoopbackHttp, literal: summarizeRequest(literal) }).toEqual({
          count,
          allowLoopbackHttp,
          literal: expected,
        });
        expect({ count, allowLoopbackHttp, reference: summarizeRequest(reference) }).toEqual({
          count,
          allowLoopbackHttp,
          reference: expected,
        });
      }

      // A destination accepted by config validation is accepted by the runtime resolver.
      for (const input of [
        { mode: "bundled", url: rawUrl, services: [{ uuid: makeUuidV4() }] },
        { mode: "bundled", services: [{ uuid: makeUuidV4(), url: rawUrl }] },
      ]) {
        const validated = validateConfig(input);
        expect(validated.ok).toBe(accepted);
        if (validated.ok && validated.config.services[0]) {
          expect(
            summarizeRequest(
              resolveServiceRequestConfig(validated.config.services[0], { env: {} }),
            ),
          ).toEqual({ ok: true, url: canonical });
        }
      }
    }

    // Transport rule at runtime: loopback HTTP only with the service's own opt-in.
    for (const allowLoopbackHttp of [false, true]) {
      const expected = allowLoopbackHttp
        ? { ok: true, url: "http://127.0.0.1:8787/trpc" }
        : { ok: false, issues: [{ code: "https_required", field: "url" }] };
      const literal = resolveServiceRequestConfig(
        {
          ...base,
          allowLoopbackHttp,
          url: { kind: "value", value: "http://127.0.0.1:8787/trpc/" },
        },
        { env: {} },
      );
      const reference = resolveServiceRequestConfig(
        { ...base, allowLoopbackHttp, url: { kind: "ref", ref: "LOOPBACK_BASE_URL" } },
        { env: { LOOPBACK_BASE_URL: "http://127.0.0.1:8787/trpc/" } },
      );
      expect(summarizeRequest(literal)).toEqual(expected);
      expect(summarizeRequest(reference)).toEqual(expected);
    }
  });

  test("runtime refuses an own Authorization header name before reading or omitting an undefined value", () => {
    const base = validatedHttpsService();

    for (const enumerable of [true, false]) {
      for (const key of ["Authorization", "authorization", "AUTHORIZATION"]) {
        const headers: Record<string, ResolvedHeaderSource> = {};
        Object.defineProperty(headers, key, { value: undefined, enumerable });
        expect(Object.hasOwn(headers, key)).toBe(true);

        const runtime = resolveServiceRequestConfig({ ...base, headers }, { env: {} });
        expect({ enumerable, key, runtime: summarizeRequest(runtime) }).toEqual({
          enumerable,
          key,
          runtime: {
            ok: false,
            issues: [{ code: "authorization_header_forbidden", field: "headers.authorization" }],
          },
        });

        const raw = validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          headers,
          services: [{ uuid: makeUuidV4() }],
        });
        expect({ enumerable, key, raw: summarizeConfig(raw) }).toEqual({
          enumerable,
          key,
          raw: {
            ok: false,
            issues: [{ code: "authorization_header_forbidden", field: "headers.authorization" }],
          },
        });
      }
    }
  });

  test("runtime applies the raw config's name-only header rules before reading any value", () => {
    const base = validatedHttpsService();

    const invalidName: Record<string, ResolvedHeaderSource> = {};
    Object.defineProperty(invalidName, "bad header", { value: undefined, enumerable: false });
    expect(
      summarizeRequest(resolveServiceRequestConfig({ ...base, headers: invalidName }, { env: {} })),
    ).toEqual({ ok: false, issues: [{ code: "invalid_header_name", field: "headers" }] });

    const duplicate: Record<string, ResolvedHeaderSource> = {
      "X-Tenant": { kind: "value", value: "alpha" },
      "x-tenant": { kind: "value", value: "beta" },
    };
    expect(
      summarizeRequest(resolveServiceRequestConfig({ ...base, headers: duplicate }, { env: {} })),
    ).toEqual({
      ok: false,
      issues: [{ code: "duplicate_header_name", field: "headers.x-tenant" }],
    });

    // A valid name with an undefined source is refused by the strict validated-service boundary.
    const optionalGap: Record<string, ResolvedHeaderSource> = {};
    Object.defineProperty(optionalGap, "X-Trace", { value: undefined, enumerable: true });
    expect(
      summarizeRequest(resolveServiceRequestConfig({ ...base, headers: optionalGap }, { env: {} })),
    ).toEqual({
      ok: false,
      issues: [{ code: "invalid_value_or_ref", field: "headers.X-Trace" }],
    });
  });
});

describe("runtime resolver validated-service trust boundary", () => {
  test("resolves a validated service and refuses post-validation copies before any environment lookup", () => {
    const uuid = makeUuidV4();
    const validated = pkgEntry.validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [{ uuid }],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const service = validated.config.services[0];
    expect(service).toBeDefined();
    if (!service) return;

    // Unaltered service resolves cleanly with empty env and hits the live TLS check with NODE_TLS_REJECT_UNAUTHORIZED=0.
    const resolvedClean = pkgEntry.resolveServiceRequestConfig(service, { env: {} });
    expect(resolvedClean.ok).toBe(true);
    if (resolvedClean.ok) {
      expect(resolvedClean.url).toBe("https://example.com/trpc");
      const headerKeys = Object.keys(resolvedClean.headers).map((k) => k.toLowerCase());
      expect(headerKeys).not.toContain("authorization");
    }

    const resolvedTlsDisabled = pkgEntry.resolveServiceRequestConfig(service, {
      env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    });
    expect(resolvedTlsDisabled.ok).toBe(false);
    if (!resolvedTlsDisabled.ok) {
      expect(resolvedTlsDisabled.issues).toEqual([
        expect.objectContaining({
          code: "tls_verification_disabled",
          field: "env.NODE_TLS_REJECT_UNAUTHORIZED",
        }),
      ]);
    }

    // Four copies altered after validation:
    // (i) literal url source with value key omitted
    const omittedUrlSource = { kind: "value" };
    expect(Object.hasOwn(omittedUrlSource, "value")).toBe(false);
    const copyOmittedUrlValue = {
      ...service,
      url: omittedUrlSource,
    } as unknown as ResolvedServiceConfig;

    // (ii) literal url source with own value: undefined
    const undefinedUrlSource = { kind: "value", value: undefined };
    expect(Object.hasOwn(undefinedUrlSource, "value")).toBe(true);
    const copyUndefinedUrlValue = {
      ...service,
      url: undefinedUrlSource,
    } as unknown as ResolvedServiceConfig;

    // (iii) added own key `injected: true`
    const copyInjectedKey = {
      ...service,
      injected: true,
    } as unknown as ResolvedServiceConfig;
    expect(Object.hasOwn(copyInjectedKey, "injected")).toBe(true);

    // (iv) headers holding own entry `X-Trace` with an undefined source
    const headersWithUndefined: Record<string, unknown> = { "X-Trace": undefined };
    expect(Object.hasOwn(headersWithUndefined, "X-Trace")).toBe(true);
    const copyUndefinedHeader = {
      ...service,
      headers: headersWithUndefined,
    } as unknown as ResolvedServiceConfig;

    const alteredCases = [
      {
        label: "(i) omitted literal url value",
        input: copyOmittedUrlValue,
        expected: { code: "invalid_url", field: "url" },
      },
      {
        label: "(ii) undefined literal url value",
        input: copyUndefinedUrlValue,
        expected: { code: "invalid_url", field: "url" },
      },
      {
        label: "(iii) added own key injected",
        input: copyInjectedKey,
        expected: { code: "unknown_field", field: "injected" },
      },
      {
        label: "(iv) header X-Trace with undefined source",
        input: copyUndefinedHeader,
        expected: { code: "invalid_value_or_ref", field: "headers.X-Trace" },
      },
    ] as const;

    const environments: readonly {
      readonly name: string;
      readonly env: Readonly<Record<string, string | undefined>>;
    }[] = [
      { name: "empty", env: {} },
      { name: "tls_disabled", env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" } },
    ];

    for (const { name, env } of environments) {
      for (const { label, input, expected } of alteredCases) {
        const result = pkgEntry.resolveServiceRequestConfig(input, { env });
        expect({ env: name, label, ok: result.ok }).toEqual({ env: name, label, ok: false });
        if (!result.ok) {
          const compact = result.issues.map(({ code, field }) => ({ code, field }));
          expect({ env: name, label, issues: compact }).toEqual({
            env: name,
            label,
            issues: [expected],
          });
          expect(
            result.issues.some(
              (issue) =>
                issue.code === "tls_verification_disabled" || issue.code === "missing_env_var",
            ),
          ).toBe(false);
        }
      }
    }
  });

  test("keeps the validated-service schema private, accepts full validated services, and enforces own-property strict rules before env reads", () => {
    expect(Object.hasOwn(pkgEntry, "ResolvedServiceSchema")).toBe(false);
    expect(Object.hasOwn(configModule, "ResolvedServiceSchema")).toBe(false);

    const uuid = makeUuidV4();
    const token = makeRuntimeToken("fullsvc");
    const fullValidated = pkgEntry.validateConfig({
      mode: "unbundled",
      interface: "openapi",
      allowLoopbackHttp: true,
      url: "http://127.0.0.1:8787/api",
      auth: { ref: "FULL_SVC_TOKEN" },
      headers: {
        "X-Static": { value: "static-ok" },
        "X-Opt": { ref: "FULL_SVC_OPT", optional: true },
        "X-Req": { ref: "FULL_SVC_REQ" },
      },
      maxResponseBytes: 128 * 1024,
      timeoutMs: 15_000,
      services: [
        {
          uuid,
          name: "billing-api",
          actionPrefix: "billing",
          binaryName: "billing-client",
          module: "./src/billing.ts",
          exportName: "billingApp",
          operationAuth: {
            health: null,
            charge: { ref: "CHARGE_TOKEN" },
          },
        },
      ],
    });
    expect(fullValidated.ok).toBe(true);
    if (!fullValidated.ok) return;
    const fullService = fullValidated.config.services[0];
    expect(fullService).toBeDefined();
    if (!fullService) return;

    const fullResolved = pkgEntry.resolveServiceRequestConfig(fullService, {
      env: { FULL_SVC_TOKEN: token, FULL_SVC_REQ: "req-val" },
    });
    expect(fullResolved.ok).toBe(true);
    if (fullResolved.ok) {
      expect(fullResolved.url).toBe("http://127.0.0.1:8787/api");
      expect(fullResolved.headers.Authorization).toBe(`Bearer ${token}`);
      expect(fullResolved.headers["X-Static"]).toBe("static-ok");
      expect(fullResolved.headers["X-Req"]).toBe("req-val");
      expect(fullResolved.headers["X-Opt"]).toBeUndefined();
    }

    // Inherited unknown keys on the service count as absent and do not block resolution.
    const withInheritedExtra = Object.assign(Object.create({ injected: true }), fullService);
    const inheritedExtraResult = pkgEntry.resolveServiceRequestConfig(withInheritedExtra, {
      env: { FULL_SVC_TOKEN: token, FULL_SVC_REQ: "req-val" },
    });
    expect(inheritedExtraResult.ok).toBe(true);

    // Non-enumerable own unknown key on the service IS refused before any env lookup.
    const withNonEnumExtra = { ...fullService };
    Object.defineProperty(withNonEnumExtra, "injected", { value: true, enumerable: false });
    const nonEnumExtraResult = pkgEntry.resolveServiceRequestConfig(withNonEnumExtra, {
      env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    });
    expect(nonEnumExtraResult.ok).toBe(false);
    if (!nonEnumExtraResult.ok) {
      expect(nonEnumExtraResult.issues.map(({ code, field }) => ({ code, field }))).toEqual([
        { code: "unknown_field", field: "injected" },
      ]);
    }

    // Prototype-only url.value counts as absent and is refused with invalid_url before env reads.
    const protoUrlSource = Object.assign(Object.create({ value: "https://example.com/trpc" }), {
      kind: "value",
    });
    const protoUrlResult = pkgEntry.resolveServiceRequestConfig(
      { ...fullService, url: protoUrlSource } as unknown as ResolvedServiceConfig,
      { env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" } },
    );
    expect(protoUrlResult.ok).toBe(false);
    if (!protoUrlResult.ok) {
      expect(protoUrlResult.issues.map(({ code, field }) => ({ code, field }))).toEqual([
        { code: "invalid_url", field: "url" },
      ]);
    }

    // Other invalid validated-service fields are all refused by the strict schema before env reads.
    const tlsOffEnv = { NODE_TLS_REJECT_UNAUTHORIZED: "0" };
    const secretVal = makeRuntimeToken("strictsec");
    const protoHeaderOptional = Object.assign(Object.create({ optional: true }), {
      kind: "ref",
      ref: "HDR_ENV",
    });

    const malformedCases = [
      {
        label: "null service",
        input: null as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_config", field: "$" },
      },
      {
        label: "invalid uuid",
        input: { ...fullService, uuid: "not-a-uuid" },
        expected: { code: "invalid_service_uuid", field: "uuid" },
      },
      {
        label: "invalid interface",
        input: { ...fullService, interface: "grpc" } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_interface", field: "interface" },
      },
      {
        label: "missing url",
        input: { ...fullService, url: undefined } as unknown as ResolvedServiceConfig,
        expected: { code: "missing_service_url", field: "url" },
      },
      {
        label: "unknown key inside url source",
        input: {
          ...fullService,
          url: { kind: "value", value: "https://example.com/trpc", extra: 1 },
        } as unknown as ResolvedServiceConfig,
        expected: { code: "unknown_field", field: "url.extra" },
      },
      {
        label: "invalid url env ref name",
        input: {
          ...fullService,
          url: { kind: "ref", ref: "123-BAD" },
        } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_env_var_name", field: "url" },
      },
      {
        label: "own non-boolean allowLoopbackHttp",
        input: { ...fullService, allowLoopbackHttp: "true" } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_boolean", field: "allowLoopbackHttp" },
      },
      {
        label: "non-object headers",
        input: { ...fullService, headers: null } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_config", field: "headers" },
      },
      {
        label: "header ref with inherited-only optional",
        input: {
          ...fullService,
          headers: { "X-Opt": protoHeaderOptional },
        } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_boolean", field: "headers.X-Opt.optional" },
      },
      {
        label: "header literal with CRLF",
        input: {
          ...fullService,
          headers: { "X-Bad": { kind: "value", value: `ok\r\nX-Leak: ${secretVal}` } },
        },
        expected: { code: "header_crlf_forbidden", field: "headers.X-Bad" },
      },
      {
        label: "auth literal with CRLF",
        input: {
          ...fullService,
          auth: { kind: "value", value: `${secretVal}\r\nX-Leak: 1` },
        },
        expected: { code: "auth_crlf_forbidden", field: "auth" },
      },
      {
        label: "auth literal with omitted value",
        input: {
          ...fullService,
          auth: { kind: "value" },
        } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_value_or_ref", field: "auth" },
      },
      {
        label: "operationAuth with undefined entry",
        input: {
          ...fullService,
          operationAuth: { bind: undefined },
        } as unknown as ResolvedServiceConfig,
        expected: { code: "invalid_value_or_ref", field: "operationAuth.bind" },
      },
      {
        label: "operationAuth with invalid op name",
        input: {
          ...fullService,
          operationAuth: { "bad op": null },
        },
        expected: { code: "invalid_operation_name", field: "operationAuth" },
      },
      {
        label: "invalid maxResponseBytes",
        input: { ...fullService, maxResponseBytes: 0 },
        expected: { code: "invalid_max_response_bytes", field: "maxResponseBytes" },
      },
      {
        label: "invalid timeoutMs",
        input: { ...fullService, timeoutMs: -1 },
        expected: { code: "invalid_timeout_ms", field: "timeoutMs" },
      },
    ] as const;

    for (const { label, input, expected } of malformedCases) {
      const res = pkgEntry.resolveServiceRequestConfig(input, { env: tlsOffEnv });
      expect({ label, ok: res.ok }).toEqual({ label, ok: false });
      if (!res.ok) {
        expect(JSON.stringify(res)).not.toContain(secretVal);
        expect({
          label,
          issues: res.issues.map(({ code, field }) => ({ code, field })),
        }).toEqual({ label, issues: [expected] });
      }
    }
  });
});
