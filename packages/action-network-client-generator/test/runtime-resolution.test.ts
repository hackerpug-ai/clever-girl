import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { initTRPC } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { z } from "zod";
import { callServiceOperation, createClientRegistry } from "../src/client.ts";
import {
  type CleverGirlConfigInput,
  type ResolvedServiceConfig,
  type ResolveServiceRequestOptions,
  resolveServiceRequestConfig,
  validateConfig,
} from "../src/index.ts";
import { inspectTrpcRouter } from "../src/trpc.ts";

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

function makeEnvReadCounter(env: Readonly<Record<string, string | undefined>>): {
  readonly options: ResolveServiceRequestOptions;
  readonly getCount: () => number;
} {
  let reads = 0;
  const options: ResolveServiceRequestOptions = {};
  Object.defineProperty(options, "env", {
    enumerable: true,
    configurable: true,
    get() {
      reads += 1;
      return env;
    },
  });
  return { options, getCount: () => reads };
}

type AddressPlacement = {
  readonly label: string;
  readonly expectedField: "url" | "services[0].url";
  readonly buildConfig: (address: string) => CleverGirlConfigInput;
};

const ADDRESS_PLACEMENTS: readonly AddressPlacement[] = [
  {
    label: "shared url string",
    expectedField: "url",
    buildConfig: (address) => ({
      mode: "bundled",
      allowLoopbackHttp: true,
      url: address,
      services: [{ uuid: makeUuidV4() }],
    }),
  },
  {
    label: "shared url { value }",
    expectedField: "url",
    buildConfig: (address) => ({
      mode: "bundled",
      allowLoopbackHttp: true,
      url: { value: address },
      services: [{ uuid: makeUuidV4() }],
    }),
  },
  {
    label: "services[0].url string",
    expectedField: "services[0].url",
    buildConfig: (address) => ({
      mode: "bundled",
      allowLoopbackHttp: true,
      services: [{ uuid: makeUuidV4(), url: address }],
    }),
  },
  {
    label: "services[0].url { value }",
    expectedField: "services[0].url",
    buildConfig: (address) => ({
      mode: "bundled",
      allowLoopbackHttp: true,
      services: [{ uuid: makeUuidV4(), url: { value: address } }],
    }),
  },
];

describe("AC-12: normalized URL path validation at setup", () => {
  test("refuses the 4 unusual-separator literal HTTPS addresses in all 4 places (16 configs)", () => {
    const refusalAddresses = [
      String.raw`https://example.com\/trpc`,
      String.raw`https://example.com\\trpc`,
      String.raw`https://example.com\a%2fb`,
      "https:example.com://trpc",
    ] as const;

    // Sanity-check backslash escaping so no string silently collapsed.
    expect(refusalAddresses[0].split("\\").length - 1).toBe(1);
    expect(refusalAddresses[1].split("\\").length - 1).toBe(2);
    expect(refusalAddresses[2].split("\\").length - 1).toBe(1);
    expect(refusalAddresses[3].split("\\").length - 1).toBe(0);

    let checkedConfigs = 0;
    for (const address of refusalAddresses) {
      for (const placement of ADDRESS_PLACEMENTS) {
        checkedConfigs += 1;
        const result = validateConfig(placement.buildConfig(address));
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0]?.code).toBe("url_path_traversal_forbidden");
        expect(result.issues[0]?.field).toBe(placement.expectedField);
      }
    }
    expect(checkedConfigs).toBe(16);
  });

  test("round-trips the 210-address set across all 4 places (840 configs) with 140 accepted and 0 resolver refusals", () => {
    const origins = [
      "https://example.com",
      "https://example.com:8443",
      "https:///example.com",
      "https:example.com",
      "http://127.0.0.1:8787",
    ] as const;
    const separators = ["/", "\\", "\\/", "/\\", "\\\\", "//", "://"] as const;
    const tails = ["", "trpc", "trpc/", "a%2fb", "%zz", "../admin"] as const;

    const distinctAddresses = new Set<string>();
    for (const origin of origins) {
      for (const separator of separators) {
        for (const tail of tails) {
          distinctAddresses.add(`${origin}${separator}${tail}`);
        }
      }
    }
    expect(distinctAddresses.size).toBe(210);

    let configsBuilt = 0;
    let configsAccepted = 0;
    let resolverRefused = 0;
    let urlMismatches = 0;

    for (const address of distinctAddresses) {
      for (const placement of ADDRESS_PLACEMENTS) {
        configsBuilt += 1;
        const validated = validateConfig(placement.buildConfig(address));
        if (!validated.ok) continue;
        configsAccepted += 1;

        const service = validated.config.services[0];
        expect(service).toBeDefined();
        if (service === undefined) continue;

        const resolved = resolveServiceRequestConfig(service, { env: {} });
        if (!resolved.ok) {
          resolverRefused += 1;
          continue;
        }
        if (service.url.kind !== "value" || resolved.url !== service.url.value) {
          urlMismatches += 1;
        }
      }
    }

    expect(configsBuilt).toBe(840);
    expect(configsAccepted).toBe(140);
    expect(resolverRefused).toBe(0);
    expect(urlMismatches).toBe(0);
  });

  test("preserves clean addresses, raw dot-segment/double-slash refusals, and strict runtime re-check", () => {
    const cleanCases = [
      { address: "https://example.com", expectedUrl: "https://example.com" },
      { address: "https://example.com/trpc", expectedUrl: "https://example.com/trpc" },
      { address: String.raw`https://example.com\trpc`, expectedUrl: "https://example.com/trpc" },
    ] as const;

    let cleanCount = 0;
    let rootUrlCount = 0;
    let trpcUrlCount = 0;
    for (const { address, expectedUrl } of cleanCases) {
      for (const placement of ADDRESS_PLACEMENTS) {
        cleanCount += 1;
        const validated = validateConfig(placement.buildConfig(address));
        expect(validated.ok).toBe(true);
        if (!validated.ok) continue;
        const service = validated.config.services[0];
        expect(service).toBeDefined();
        if (service === undefined) continue;
        const resolved = resolveServiceRequestConfig(service, { env: {} });
        expect(resolved.ok).toBe(true);
        if (!resolved.ok) continue;
        expect(resolved.url).toBe(expectedUrl);
        if (resolved.url === "https://example.com") rootUrlCount += 1;
        if (resolved.url === "https://example.com/trpc") trpcUrlCount += 1;
      }
    }
    expect(cleanCount).toBe(12);
    expect(rootUrlCount).toBe(4);
    expect(trpcUrlCount).toBe(8);

    const forbiddenCases = [
      "https://example.com/trpc/../admin",
      "https://example.com//trpc",
    ] as const;
    let forbiddenCount = 0;
    for (const address of forbiddenCases) {
      for (const placement of ADDRESS_PLACEMENTS) {
        forbiddenCount += 1;
        const validated = validateConfig(placement.buildConfig(address));
        expect(validated.ok).toBe(false);
        if (validated.ok) continue;
        expect(validated.issues).toHaveLength(1);
        expect(validated.issues[0]?.code).toBe("url_path_traversal_forbidden");
        expect(validated.issues[0]?.field).toBe(placement.expectedField);
      }
    }
    expect(forbiddenCount).toBe(8);

    // Runtime re-check must stay strict for a post-validation mutation.
    const baseline = validateConfig({
      mode: "bundled",
      services: [{ uuid: makeUuidV4(), url: "https://example.com/trpc" }],
    });
    expect(baseline.ok).toBe(true);
    if (!baseline.ok) return;
    const baseService = baseline.config.services[0];
    expect(baseService).toBeDefined();
    if (baseService === undefined) return;

    const mutated = {
      ...baseService,
      url: { kind: "value" as const, value: "https://example.com//trpc" },
    };
    const mutatedResolved = resolveServiceRequestConfig(mutated, { env: {} });
    expect(mutatedResolved.ok).toBe(false);
    if (mutatedResolved.ok) return;
    expect(mutatedResolved.issues).toHaveLength(1);
    expect(mutatedResolved.issues[0]?.code).toBe("url_path_traversal_forbidden");
    expect(mutatedResolved.issues[0]?.field).toBe("url");
  });
});

describe("AC-13: unknown symbol keys refused at run time", () => {
  test("refuses all 16 own-symbol-keyed copies with unknown_field on <invalid_key> and 0 env reads", () => {
    const token = `sym-tok-${crypto.randomBytes(16).toString("hex")}`;
    const env = {
      SVC_BASE_URL: "https://example.com/trpc",
      SVC_TOKEN: token,
    };

    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid: makeUuidV4(),
          url: { ref: "SVC_BASE_URL" },
          auth: { ref: "SVC_TOKEN" },
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const baseService = validated.config.services[0];
    expect(baseService).toBeDefined();
    if (baseService === undefined) return;
    expect(Object.getOwnPropertySymbols(baseService)).toHaveLength(0);

    const symbolKeys: readonly symbol[] = [
      Symbol("injected"),
      Symbol(),
      Symbol.for("url"),
      Symbol.toStringTag,
    ];
    const enumerabilities = [true, false] as const;
    const values = [token, undefined] as const;

    let testedCopies = 0;
    for (const key of symbolKeys) {
      for (const enumerable of enumerabilities) {
        for (const value of values) {
          testedCopies += 1;
          const copy = { ...baseService } as Record<PropertyKey, unknown>;
          Object.defineProperty(copy, key, {
            value,
            enumerable,
            configurable: true,
            writable: true,
          });
          expect(Object.hasOwn(copy, key)).toBe(true);

          const counter = makeEnvReadCounter(env);
          const result = resolveServiceRequestConfig(
            copy as unknown as ResolvedServiceConfig,
            counter.options,
          );
          expect(result.ok).toBe(false);
          expect(counter.getCount()).toBe(0);
          if (result.ok) continue;
          expect(result.issues).toHaveLength(1);
          expect(result.issues[0]?.code).toBe("unknown_field");
          expect(result.issues[0]?.field).toBe("<invalid_key>");
          const serialized = JSON.stringify(result);
          expect(serialized).not.toContain("injected");
          expect(serialized).not.toContain(token);
        }
      }
    }
    expect(testedCopies).toBe(16);
  });

  test("preserves unaltered service, own string key refusal, inherited symbol acceptance, and null refusal", () => {
    const token = `sym-ctrl-${crypto.randomBytes(16).toString("hex")}`;
    const env = {
      SVC_BASE_URL: "https://example.com/trpc",
      SVC_TOKEN: token,
    };

    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid: makeUuidV4(),
          url: { ref: "SVC_BASE_URL" },
          auth: { ref: "SVC_TOKEN" },
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const baseService = validated.config.services[0];
    expect(baseService).toBeDefined();
    if (baseService === undefined) return;
    expect(Object.getOwnPropertySymbols(baseService)).toHaveLength(0);

    // 1. Unaltered service resolves and reads options.env at least once.
    const cleanCounter = makeEnvReadCounter(env);
    const cleanRes = resolveServiceRequestConfig(baseService, cleanCounter.options);
    expect(cleanRes.ok).toBe(true);
    expect(cleanCounter.getCount()).toBeGreaterThanOrEqual(1);
    if (!cleanRes.ok) return;
    expect(cleanRes.url).toBe("https://example.com/trpc");
    expect(cleanRes.headers.Authorization).toBe(`Bearer ${token}`);

    // 2. Copy with own string key `injected` is refused with unknown_field on `injected` and 0 env reads.
    const stringCopy = { ...baseService, injected: true };
    const stringCounter = makeEnvReadCounter(env);
    const stringRes = resolveServiceRequestConfig(stringCopy, stringCounter.options);
    expect(stringRes.ok).toBe(false);
    expect(stringCounter.getCount()).toBe(0);
    if (stringRes.ok) return;
    expect(stringRes.issues).toHaveLength(1);
    expect(stringRes.issues[0]?.code).toBe("unknown_field");
    expect(stringRes.issues[0]?.field).toBe("injected");
    expect(JSON.stringify(stringRes)).not.toContain(token);

    // 3. Copy that only inherits a symbol key resolves with ok: true.
    const inheritedKey = Symbol("injected");
    const inheritedCopy = Object.assign(Object.create({ [inheritedKey]: true }), baseService);
    expect(inheritedKey in inheritedCopy).toBe(true);
    expect(Object.hasOwn(inheritedCopy, inheritedKey)).toBe(false);
    const inheritedCounter = makeEnvReadCounter(env);
    const inheritedRes = resolveServiceRequestConfig(inheritedCopy, inheritedCounter.options);
    expect(inheritedRes.ok).toBe(true);
    if (!inheritedRes.ok) return;
    expect(inheritedRes.url).toBe("https://example.com/trpc");
    expect(inheritedRes.headers.Authorization).toBe(`Bearer ${token}`);

    // 4. null service is refused with invalid_config on $ and 0 env reads.
    const nullCounter = makeEnvReadCounter(env);
    const nullRes = resolveServiceRequestConfig(
      null as unknown as Parameters<typeof resolveServiceRequestConfig>[0],
      nullCounter.options,
    );
    expect(nullRes.ok).toBe(false);
    expect(nullCounter.getCount()).toBe(0);
    if (nullRes.ok) return;
    expect(nullRes.issues).toHaveLength(1);
    expect(nullRes.issues[0]?.code).toBe("invalid_config");
    expect(nullRes.issues[0]?.field).toBe("$");
    expect(JSON.stringify(nullRes)).not.toContain(token);
  });
});

type HeaderSpec = {
  readonly name: string;
  readonly enumerable: boolean;
  readonly value: unknown;
};

function makeCountingHeaders(specs: readonly HeaderSpec[]): {
  readonly headers: Record<string, unknown>;
  readonly counts: Readonly<Record<string, number>>;
} {
  const counts: Record<string, number> = Object.create(null) as Record<string, number>;
  const headers: Record<string, unknown> = {};
  for (const spec of specs) {
    counts[spec.name] = 0;
    Object.defineProperty(headers, spec.name, {
      enumerable: spec.enumerable,
      configurable: true,
      get() {
        counts[spec.name] = (counts[spec.name] ?? 0) + 1;
        return spec.value;
      },
    });
  }
  return { headers, counts };
}

function makeSymbolFixture(): {
  readonly baseService: import("../src/index.ts").ResolvedServiceConfig;
  readonly token: string;
} {
  const token = `hdr-tok-${crypto.randomBytes(16).toString("hex")}`;
  const validated = validateConfig({
    mode: "bundled",
    services: [
      {
        uuid: makeUuidV4(),
        url: { ref: "SVC_BASE_URL" },
        auth: { ref: "SVC_TOKEN" },
      },
    ],
  });
  if (!validated.ok) throw new Error("fixture config must validate");
  const baseService = validated.config.services[0];
  if (baseService === undefined) throw new Error("fixture service must exist");
  return { baseService, token };
}

describe("AC-14: header names checked before header values at run time", () => {
  test("refuses all 12 invalid/forbidden/duplicate header-name copies with 0 value reads and 0 env reads", () => {
    const { baseService, token } = makeSymbolFixture();
    const env = {
      SVC_BASE_URL: "https://example.com/trpc",
      SVC_TOKEN: token,
    };
    const validSource = { kind: "value" as const, value: token };

    expect(Object.getOwnPropertyNames(baseService.headers)).toHaveLength(0);

    const otherCases = [
      { name: "Authorization", code: "authorization_header_forbidden" as const },
      { name: "X Trace", code: "invalid_header_name" as const },
      { name: "x-trace", code: "duplicate_header_name" as const },
    ] as const;
    const orders = ["x-trace-first", "other-first"] as const;
    const enumerabilities = [true, false] as const;

    let testedCopies = 0;
    for (const other of otherCases) {
      for (const order of orders) {
        for (const otherEnumerable of enumerabilities) {
          testedCopies += 1;
          const xTraceSpec: HeaderSpec = { name: "X-Trace", enumerable: true, value: validSource };
          const otherSpec: HeaderSpec = {
            name: other.name,
            enumerable: otherEnumerable,
            value: validSource,
          };
          const specs =
            order === "x-trace-first" ? [xTraceSpec, otherSpec] : [otherSpec, xTraceSpec];
          const { headers, counts } = makeCountingHeaders(specs);

          expect(Object.getOwnPropertyNames(headers)).toEqual(specs.map((s) => s.name));
          expect(Object.getOwnPropertyDescriptor(headers, other.name)?.enumerable).toBe(
            otherEnumerable,
          );

          const copy = { ...baseService, headers };
          const envCounter = makeEnvReadCounter(env);
          const result = resolveServiceRequestConfig(
            copy as unknown as ResolvedServiceConfig,
            envCounter.options,
          );

          expect(result.ok).toBe(false);
          expect(counts["X-Trace"]).toBe(0);
          expect(counts[other.name]).toBe(0);
          expect(envCounter.getCount()).toBe(0);
          if (result.ok) continue;

          expect(result.issues).toHaveLength(1);
          expect(result.issues[0]?.code).toBe(other.code);
          const expectedField =
            other.name === "Authorization"
              ? "headers.authorization"
              : other.name === "X Trace"
                ? "headers"
                : order === "x-trace-first"
                  ? "headers.x-trace"
                  : "headers.X-Trace";
          expect(result.issues[0]?.field).toBe(expectedField);
          expect(JSON.stringify(result)).not.toContain(token);
        }
      }
    }
    expect(testedCopies).toBe(12);
  });

  test("handles unaltered service, valid enumerable+non-enumerable headers, mixed failing map, and undefined value", () => {
    const { baseService, token } = makeSymbolFixture();
    const env = {
      SVC_BASE_URL: "https://example.com/trpc",
      SVC_TOKEN: token,
    };
    const validSource = { kind: "value" as const, value: token };

    // 1. Unaltered service resolves.
    const cleanEnvCounter = makeEnvReadCounter(env);
    const cleanRes = resolveServiceRequestConfig(baseService, cleanEnvCounter.options);
    expect(cleanRes.ok).toBe(true);
    if (!cleanRes.ok) return;
    expect(cleanRes.url).toBe("https://example.com/trpc");
    expect(cleanRes.headers.Authorization).toBe(`Bearer ${token}`);

    // 2. (a) Valid X-Trace + valid non-enumerable X-Span -> ok: true, exactly 1 read each, >=1 env read.
    const validMap = makeCountingHeaders([
      { name: "X-Trace", enumerable: true, value: validSource },
      { name: "X-Span", enumerable: false, value: validSource },
    ]);
    const validEnvCounter = makeEnvReadCounter(env);
    const validRes = resolveServiceRequestConfig(
      { ...baseService, headers: validMap.headers } as unknown as ResolvedServiceConfig,
      validEnvCounter.options,
    );
    expect(validRes.ok).toBe(true);
    expect(validMap.counts["X-Trace"]).toBe(1);
    expect(validMap.counts["X-Span"]).toBe(1);
    expect(validEnvCounter.getCount()).toBeGreaterThanOrEqual(1);
    if (!validRes.ok) return;
    expect(validRes.url).toBe("https://example.com/trpc");
    expect(validRes.headers.Authorization).toBe(`Bearer ${token}`);
    expect(validRes.headers["X-Trace"]).toBe(token);
    expect(validRes.headers["X-Span"]).toBe(token);

    // 3. (b) Mixed map: X Trace, X-Trace (undefined), Authorization -> exactly 2 issues, 0 value reads, 0 env reads.
    const mixedMap = makeCountingHeaders([
      { name: "X Trace", enumerable: true, value: validSource },
      { name: "X-Trace", enumerable: true, value: undefined },
      { name: "Authorization", enumerable: true, value: validSource },
    ]);
    const mixedEnvCounter = makeEnvReadCounter(env);
    const mixedRes = resolveServiceRequestConfig(
      { ...baseService, headers: mixedMap.headers } as unknown as ResolvedServiceConfig,
      mixedEnvCounter.options,
    );
    expect(mixedRes.ok).toBe(false);
    expect(mixedMap.counts["X Trace"]).toBe(0);
    expect(mixedMap.counts["X-Trace"]).toBe(0);
    expect(mixedMap.counts.Authorization).toBe(0);
    expect(mixedEnvCounter.getCount()).toBe(0);
    if (mixedRes.ok) return;
    expect(mixedRes.issues.map((i) => ({ code: i.code, field: i.field }))).toEqual([
      { code: "invalid_header_name", field: "headers" },
      { code: "authorization_header_forbidden", field: "headers.authorization" },
    ]);
    expect(JSON.stringify(mixedRes)).not.toContain(token);

    // 4. (c) X-Trace (undefined) + valid X-Span -> exactly 1 issue invalid_value_or_ref on headers.X-Trace, 0 env reads.
    const undefMap = makeCountingHeaders([
      { name: "X-Trace", enumerable: true, value: undefined },
      { name: "X-Span", enumerable: true, value: validSource },
    ]);
    const undefEnvCounter = makeEnvReadCounter(env);
    const undefRes = resolveServiceRequestConfig(
      { ...baseService, headers: undefMap.headers } as unknown as ResolvedServiceConfig,
      undefEnvCounter.options,
    );
    expect(undefRes.ok).toBe(false);
    expect(undefEnvCounter.getCount()).toBe(0);
    if (undefRes.ok) return;
    expect(undefRes.issues).toHaveLength(1);
    expect(undefRes.issues[0]?.code).toBe("invalid_value_or_ref");
    expect(undefRes.issues[0]?.field).toBe("headers.X-Trace");
    expect(JSON.stringify(undefRes)).not.toContain(token);
  });
});

type RecordedRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly authorization: string | null;
  readonly headers: Readonly<Record<string, string>>;
};

function createRuntimeFixtureRouter() {
  const t = initTRPC.create({ isDev: false });
  return t.router({
    status: t.procedure
      .meta({ title: "Status", description: "Read status", keywords: "status health" })
      .input(z.object({ label: z.string().optional() }))
      .output(
        z.object({
          ok: z.literal(true),
          label: z.string(),
          items: z.array(z.string()),
          note: z.string().nullable(),
        }),
      )
      .query(({ input }) => ({
        ok: true as const,
        label: input.label ?? "ready",
        items: [],
        note: null,
      })),
  });
}

const activeServers: Bun.Server<undefined>[] = [];
function stopServers(): void {
  while (activeServers.length > 0) activeServers.pop()?.stop(true);
}

afterEach(stopServers);

function startCountingTrpcServer(): {
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly requests: RecordedRequest[];
  readonly router: ReturnType<typeof createRuntimeFixtureRouter>;
} {
  const router = createRuntimeFixtureRouter();
  const requests: RecordedRequest[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsedUrl = new URL(req.url);
      const headerMap: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        headerMap[k] = v;
      });
      requests.push({
        method: req.method,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        authorization: req.headers.get("authorization"),
        headers: headerMap,
      });
      return fetchRequestHandler({
        endpoint: "/trpc",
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
    throw new Error("Bun.serve did not bind a loopback port");
  }
  activeServers.push(server);
  return { server, port, requests, router };
}

describe("AC-10: runtime destination resolution and client enforcement", () => {
  test("refuses omitted, undefined, and empty literal url values in resolver and client with 0 HTTP requests", async () => {
    const fixture = startCountingTrpcServer();
    const contract = inspectTrpcRouter(fixture.router);

    const validated = validateConfig({
      mode: "bundled",
      services: [{ uuid: makeUuidV4(), url: "https://example.com/trpc" }],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const baseService = validated.config.services[0];
    expect(baseService).toBeDefined();
    if (baseService === undefined) return;

    const unmodified = resolveServiceRequestConfig(baseService, { env: {} });
    expect(unmodified.ok).toBe(true);
    if (unmodified.ok) {
      expect(unmodified.url).toBe("https://example.com/trpc");
    }

    const badUrlSources = [
      { kind: "value" },
      { kind: "value", value: undefined },
      { kind: "value", value: "" },
    ] as const;

    for (const badUrl of badUrlSources) {
      const mutated = {
        ...baseService,
        url: badUrl,
      };

      const resolved = resolveServiceRequestConfig(mutated as unknown as ResolvedServiceConfig);
      expect(resolved.ok).toBe(false);
      if (!resolved.ok) {
        expect(resolved.issues).toHaveLength(1);
        expect(resolved.issues[0]?.code).toBe("invalid_url");
        expect(resolved.issues[0]?.field).toBe("url");
      }

      const registry = createClientRegistry({
        services: [{ config: mutated as unknown as ResolvedServiceConfig, contract }],
      });
      const callResult = await callServiceOperation(
        registry,
        baseService.uuid,
        "status",
        {},
        {
          env: {},
        },
      );
      expect(callResult.ok).toBe(false);
      if (!callResult.ok) {
        expect(callResult.issues?.some((i) => i.code === "invalid_url" && i.field === "url")).toBe(
          true,
        );
      }
    }

    expect(fixture.requests).toHaveLength(0);
  });

  test("resolves loopback env ref with /trpc prefix and refuses unset ref with missing_env_var and 0 extra requests", async () => {
    const fixture = startCountingTrpcServer();
    const contract = inspectTrpcRouter(fixture.router);
    const uuid = makeUuidV4();

    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid,
          url: { ref: "SVC_BASE_URL" },
          allowLoopbackHttp: true,
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const service = validated.config.services[0];
    expect(service).toBeDefined();
    if (service === undefined) return;

    const registry = createClientRegistry({
      services: [{ config: service, contract }],
    });

    const okCall = await callServiceOperation(
      registry,
      uuid,
      "status",
      { label: "env-ref" },
      { env: { SVC_BASE_URL: `http://127.0.0.1:${fixture.port}/trpc` } },
    );
    expect(okCall).toEqual({
      ok: true,
      data: { ok: true, label: "env-ref", items: [], note: null },
    });
    console.log(
      `AC-10 observation: loopback tRPC fixture on port ${fixture.port} recorded ${fixture.requests.length} request(s): ${fixture.requests[0]?.method ?? "none"} ${fixture.requests[0]?.pathname ?? "none"}`,
    );
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.requests[0]?.pathname).toBe("/trpc/status");
    expect(fixture.requests[0]?.method).toBe("GET");

    const missingCall = await callServiceOperation(
      registry,
      uuid,
      "status",
      { label: "missing" },
      { env: {} },
    );
    expect(missingCall.ok).toBe(false);
    if (!missingCall.ok) {
      expect(
        missingCall.issues?.some((i) => i.code === "missing_env_var" && i.field === "url"),
      ).toBe(true);
    }
    expect(fixture.requests).toHaveLength(1);
  });

  test("enforces the exact 2048-byte canonical URL cap across shared, per-service, runtime literal, and runtime env ref", () => {
    const prefix = "https://example.com/";
    const atCapUrl = `${prefix}${"a".repeat(2048 - prefix.length)}`;
    expect(new TextEncoder().encode(atCapUrl).length).toBe(2048);

    // Raw UTF-8 length is 20 + 1000 = 1020 (< 2048), canonical percent-encoded length is 20 + 3000 = 3020 (> 2048).
    const overCapUrl = `${prefix}${"é".repeat(500)}`;
    expect(new TextEncoder().encode(overCapUrl).length).toBeLessThan(2048);
    expect(new TextEncoder().encode(new URL(overCapUrl).href).length).toBeGreaterThan(2048);

    // 1. At-cap shared url
    const atCapShared = validateConfig({
      mode: "bundled",
      url: atCapUrl,
      services: [{ uuid: makeUuidV4() }],
    });
    expect(atCapShared.ok).toBe(true);
    if (atCapShared.ok) {
      const svc = atCapShared.config.services[0];
      expect(svc?.url).toEqual({ kind: "value", value: atCapUrl });
    }

    // 2. At-cap per-service url
    const atCapService = validateConfig({
      mode: "bundled",
      services: [{ uuid: makeUuidV4(), url: atCapUrl }],
    });
    expect(atCapService.ok).toBe(true);
    if (atCapService.ok) {
      const svc = atCapService.config.services[0];
      expect(svc?.url).toEqual({ kind: "value", value: atCapUrl });
      if (svc !== undefined) {
        // 3. At-cap runtime literal
        const litResolved = resolveServiceRequestConfig(svc, { env: {} });
        expect(litResolved.ok).toBe(true);
        if (litResolved.ok) {
          expect(litResolved.url).toBe(atCapUrl);
          expect(new TextEncoder().encode(litResolved.url).length).toBe(2048);
        }
      }
    }

    // 4. At-cap runtime env ref
    const refValidated = validateConfig({
      mode: "bundled",
      services: [{ uuid: makeUuidV4(), url: { ref: "CAP_URL" } }],
    });
    expect(refValidated.ok).toBe(true);
    if (!refValidated.ok) return;
    const refService = refValidated.config.services[0];
    expect(refService).toBeDefined();
    if (refService === undefined) return;

    const atCapRefResolved = resolveServiceRequestConfig(refService, {
      env: { CAP_URL: atCapUrl },
    });
    expect(atCapRefResolved.ok).toBe(true);
    if (atCapRefResolved.ok) {
      expect(atCapRefResolved.url).toBe(atCapUrl);
      expect(new TextEncoder().encode(atCapRefResolved.url).length).toBe(2048);
    }

    // Over-cap in all 4 places -> invalid_url
    const overShared = validateConfig({
      mode: "bundled",
      url: overCapUrl,
      services: [{ uuid: makeUuidV4() }],
    });
    expect(overShared.ok).toBe(false);
    if (!overShared.ok) {
      expect(overShared.issues.some((i) => i.code === "invalid_url" && i.field === "url")).toBe(
        true,
      );
    }

    const overService = validateConfig({
      mode: "bundled",
      services: [{ uuid: makeUuidV4(), url: overCapUrl }],
    });
    expect(overService.ok).toBe(false);
    if (!overService.ok) {
      expect(
        overService.issues.some((i) => i.code === "invalid_url" && i.field === "services[0].url"),
      ).toBe(true);
    }

    const overLiteral = resolveServiceRequestConfig({
      ...refService,
      url: { kind: "value", value: overCapUrl },
    });
    expect(overLiteral.ok).toBe(false);
    if (!overLiteral.ok) {
      expect(overLiteral.issues.some((i) => i.code === "invalid_url" && i.field === "url")).toBe(
        true,
      );
    }

    const overRef = resolveServiceRequestConfig(refService, {
      env: { CAP_URL: overCapUrl },
    });
    expect(overRef.ok).toBe(false);
    if (!overRef.ok) {
      expect(overRef.issues.some((i) => i.code === "invalid_url" && i.field === "url")).toBe(true);
    }
  });
});

describe("AC-11: runtime headers and Authorization enforcement", () => {
  test("refuses all 12 own Authorization header combinations in resolver and client with 0 HTTP requests and no token leak", async () => {
    const fixture = startCountingTrpcServer();
    const contract = inspectTrpcRouter(fixture.router);
    const uuid = makeUuidV4();
    const reservedToken = `reserved-auth-${crypto.randomBytes(16).toString("hex")}`;
    const env = { RESERVED_HEADER: reservedToken };

    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid,
          url: `http://127.0.0.1:${fixture.port}/trpc`,
          allowLoopbackHttp: true,
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const baseService = validated.config.services[0];
    expect(baseService).toBeDefined();
    if (baseService === undefined) return;

    const names = ["Authorization", "authorization", "AUTHORIZATION"] as const;
    const enumerabilities = [true, false] as const;
    const values = [
      { kind: "ref" as const, ref: "RESERVED_HEADER", optional: false },
      undefined,
    ] as const;

    let combinations = 0;
    for (const name of names) {
      for (const enumerable of enumerabilities) {
        for (const value of values) {
          combinations += 1;
          const headers: Record<string, unknown> = {};
          Object.defineProperty(headers, name, {
            value,
            enumerable,
            configurable: true,
            writable: true,
          });
          expect(Object.hasOwn(headers, name)).toBe(true);

          const copy = {
            ...baseService,
            headers,
          };

          const resolved = resolveServiceRequestConfig(copy as unknown as ResolvedServiceConfig, {
            env,
          });
          expect(resolved.ok).toBe(false);
          if (!resolved.ok) {
            expect(resolved.issues).toHaveLength(1);
            expect(resolved.issues[0]?.code).toBe("authorization_header_forbidden");
            expect(resolved.issues[0]?.field).toBe("headers.authorization");
            expect(JSON.stringify(resolved)).not.toContain(reservedToken);
          }

          const registry = createClientRegistry({
            services: [{ config: copy as unknown as ResolvedServiceConfig, contract }],
          });
          const callRes = await callServiceOperation(registry, uuid, "status", {}, { env });
          expect(callRes.ok).toBe(false);
          if (!callRes.ok) {
            expect(
              callRes.issues?.some(
                (i) =>
                  i.code === "authorization_header_forbidden" &&
                  i.field === "headers.authorization",
              ),
            ).toBe(true);
            expect(JSON.stringify(callRes)).not.toContain(reservedToken);
          }
        }
      }
    }

    expect(combinations).toBe(12);
    expect(fixture.requests).toHaveLength(0);
  });

  test("attaches Bearer token only from auth ref, refuses unset auth ref, and sends no Authorization when auth is omitted", async () => {
    const fixture = startCountingTrpcServer();
    const contract = inspectTrpcRouter(fixture.router);
    const uuidAuthed = makeUuidV4();
    const uuidOpen = makeUuidV4();
    const bearerToken = `bearer-tok-${crypto.randomBytes(16).toString("hex")}`;

    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid: uuidAuthed,
          url: `http://127.0.0.1:${fixture.port}/trpc`,
          allowLoopbackHttp: true,
          auth: { ref: "SVC_TOKEN" },
        },
        {
          uuid: uuidOpen,
          url: `http://127.0.0.1:${fixture.port}/trpc`,
          allowLoopbackHttp: true,
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const [authedSvc, openSvc] = validated.config.services;
    expect(authedSvc).toBeDefined();
    expect(openSvc).toBeDefined();
    if (authedSvc === undefined || openSvc === undefined) return;

    const registry = createClientRegistry({
      services: [
        { config: authedSvc, contract },
        { config: openSvc, contract },
      ],
    });

    // 1. Authed service with SVC_TOKEN set
    const call1 = await callServiceOperation(
      registry,
      uuidAuthed,
      "status",
      { label: "with-token" },
      { env: { SVC_TOKEN: bearerToken } },
    );
    expect(call1).toEqual({
      ok: true,
      data: { ok: true, label: "with-token", items: [], note: null },
    });
    expect(JSON.stringify(call1)).not.toContain(bearerToken);
    console.log(
      `AC-11 observation: loopback tRPC fixture on port ${fixture.port} recorded ${fixture.requests.length} request(s); authorization header present=${fixture.requests[0]?.authorization !== null}`,
    );
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.requests[0]?.authorization).toBe(`Bearer ${bearerToken}`);

    // 2. Authed service with SVC_TOKEN unset -> refused, 0 extra requests
    const call2 = await callServiceOperation(
      registry,
      uuidAuthed,
      "status",
      { label: "missing-token" },
      { env: {} },
    );
    expect(call2.ok).toBe(false);
    if (!call2.ok) {
      expect(call2.issues?.some((i) => i.code === "missing_env_var" && i.field === "auth")).toBe(
        true,
      );
      expect(JSON.stringify(call2)).not.toContain(bearerToken);
    }
    expect(fixture.requests).toHaveLength(1);

    // 3. Open service with auth omitted -> succeeds with Authorization === null
    const call3 = await callServiceOperation(
      registry,
      uuidOpen,
      "status",
      { label: "no-auth" },
      { env: {} },
    );
    expect(call3).toEqual({
      ok: true,
      data: { ok: true, label: "no-auth", items: [], note: null },
    });
    expect(fixture.requests).toHaveLength(2);
    expect(fixture.requests[1]?.authorization).toBeNull();
  });
});
