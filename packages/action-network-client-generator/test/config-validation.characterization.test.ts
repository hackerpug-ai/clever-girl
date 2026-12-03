import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import {
  MAX_ALLOWED_RESPONSE_BYTES,
  MAX_TIMEOUT_MS,
  type ResolvedServiceConfig,
  resolveServiceRequestConfig,
  validateConfig,
  validateDestinationUrl,
} from "../src/config.ts";

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

function makeRuntimeToken(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(16).toString("hex")}`;
}

describe("validateConfig characterization: unpinned fields", () => {
  test("returns exact refusal for each unpinned top-level and per-service field", () => {
    const uuid = makeUuidV4();
    const base = (
      topOverrides: Record<string, unknown> = {},
      serviceOverrides: Record<string, unknown> = {},
    ) => ({
      mode: "bundled",
      url: "https://example.com/trpc",
      ...topOverrides,
      services: [{ uuid, ...serviceOverrides }],
    });

    const cases: readonly {
      readonly label: string;
      readonly input: unknown;
      readonly options?: { readonly target?: "build" | "runtime" };
      readonly expected: ReturnType<typeof validateConfig>;
    }[] = [
      {
        label: "null root input",
        input: null,
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_config",
              field: "$",
              message: "Configuration must be a valid object",
            },
          ],
        },
      },
      {
        label: "non-array services",
        input: { mode: "bundled", url: "https://example.com/trpc", services: "none" },
        expected: {
          ok: false,
          issues: [
            {
              code: "empty_services",
              field: "services",
              message: "Configuration must declare at least one service",
            },
          ],
        },
      },
      {
        label: "userAgent with CRLF",
        input: base({ userAgent: "client\r\nX-Injected: 1" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_user_agent",
              field: "userAgent",
              message: "userAgent must be non-empty printable ASCII without CR or LF",
            },
          ],
        },
      },
      {
        label: "userAgent with non-ASCII character",
        input: base({ userAgent: "client-é" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_user_agent",
              field: "userAgent",
              message: "userAgent must be non-empty printable ASCII without CR or LF",
            },
          ],
        },
      },
      {
        label: "userAgent longer than 256 characters",
        input: base({ userAgent: "a".repeat(257) }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_user_agent",
              field: "userAgent",
              message: "userAgent must be non-empty printable ASCII without CR or LF",
            },
          ],
        },
      },
      {
        label: "top-level binaryName with path separator",
        input: base({ binaryName: "dir/client" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_binary_name",
              field: "binaryName",
              message: "Binary name must be a plain filename without path separators",
            },
          ],
        },
      },
      {
        label: "service name with uppercase letters",
        input: base({}, { name: "BadName" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_service_name",
              field: "services[0].name",
              message: "Service name must be a lowercase slug",
            },
          ],
        },
      },
      {
        label: "service interface set to unsupported protocol",
        input: base({}, { interface: "grpc" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_interface",
              field: "services[0].interface",
              message: 'Interface must be "trpc" or "openapi"',
            },
          ],
        },
      },
      {
        label: "service actionPrefix with uppercase and hyphen",
        input: base({}, { actionPrefix: "Bad-Prefix" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_action_prefix",
              field: "services[0].actionPrefix",
              message: "Action prefix must contain only lowercase letters, digits, and _",
            },
          ],
        },
      },
      {
        label: "service binaryName with parent path traversal",
        input: base({}, { binaryName: "../evil" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_binary_name",
              field: "services[0].binaryName",
              message: "Binary name must be a plain filename without path separators",
            },
          ],
        },
      },
      {
        label: "service module empty string",
        input: base({}, { module: "" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_module_path",
              field: "services[0].module",
              message: "Module path must be a non-empty string without control characters",
            },
          ],
        },
      },
      {
        label: "service module with NUL control character",
        input: base({}, { module: "./mod\x00.ts" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_module_path",
              field: "services[0].module",
              message: "Module path must be a non-empty string without control characters",
            },
          ],
        },
      },
      {
        label: "service exportName starting with digit",
        input: base({}, { exportName: "1bad" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_export_name",
              field: "services[0].exportName",
              message: "Export name must be a valid JavaScript identifier",
            },
          ],
        },
      },
      {
        label: "service unknown field with unsafe key characters",
        input: base({}, { "bad key": true }),
        expected: {
          ok: false,
          issues: [
            {
              code: "unknown_field",
              field: "services[0].<invalid_key>",
              message: "Unrecognized configuration field",
            },
          ],
        },
      },
      {
        label: "url empty object",
        input: base({ url: {} }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_value_or_ref",
              field: "url",
              message: "Field must be either { value } or { ref }",
            },
          ],
        },
      },
      {
        label: "url object with non-string value",
        input: base({ url: { value: 42 } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_value_or_ref",
              field: "url",
              message: "Field must be either { value } or { ref }",
            },
          ],
        },
      },
      {
        label: "url object with invalid env var ref",
        input: base({ url: { ref: "9BAD" } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_env_var_name",
              field: "url",
              message: "Environment variable name must match [A-Za-z_][A-Za-z0-9_]*",
            },
          ],
        },
      },
      {
        label: "auth object with invalid env var ref",
        input: base({ auth: { ref: "9BAD" } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_env_var_name",
              field: "auth",
              message: "Environment variable name must match [A-Za-z_][A-Za-z0-9_]*",
            },
          ],
        },
      },
      {
        label: "auth ref with unsupported optional key",
        input: base({ auth: { ref: "OK_REF", optional: true } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "unknown_field",
              field: "auth.optional",
              message: "Unrecognized configuration field",
            },
          ],
        },
      },
      {
        label: "auth literal empty string at runtime target",
        input: base({ auth: { value: "" } }),
        options: { target: "runtime" },
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_auth_value",
              field: "auth",
              message: "Bearer auth value must be a non-empty token without whitespace or controls",
            },
          ],
        },
      },
      {
        label: "auth literal empty string at build target emits both invalid and inline refusals",
        input: base({ auth: { value: "" } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_auth_value",
              field: "auth",
              message: "Bearer auth value must be a non-empty token without whitespace or controls",
            },
            {
              code: "inline_auth_forbidden",
              field: "auth",
              message:
                "Literal { value } auth is forbidden for builds unless allowInlineAuthValues is true",
            },
          ],
        },
      },
      {
        label: "top-level headers non-object",
        input: base({ headers: "bad" }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_config",
              field: "headers",
              message: "Configuration must be a valid object",
            },
          ],
        },
      },
      {
        label: "service headers non-object",
        input: base({}, { headers: [] }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_config",
              field: "services[0].headers",
              message: "Configuration must be a valid object",
            },
          ],
        },
      },
      {
        label: "header literal empty string",
        input: base({ headers: { "X-Empty": { value: "" } } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_header_value",
              field: "headers.X-Empty",
              message: "Header value must be non-empty printable ASCII within byte limits",
            },
          ],
        },
      },
      {
        label: "header ref with non-boolean optional",
        input: base({ headers: { "X-Opt": { ref: "OK_REF", optional: "yes" } } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_boolean",
              field: "headers.X-Opt.optional",
              message: "Field must be a boolean",
            },
          ],
        },
      },
      {
        label: "header ref with invalid env var name",
        input: base({ headers: { "X-Bad": { ref: "bad-name" } } }),
        expected: {
          ok: false,
          issues: [
            {
              code: "invalid_env_var_name",
              field: "headers.X-Bad",
              message: "Environment variable name must match [A-Za-z_][A-Za-z0-9_]*",
            },
          ],
        },
      },
    ];

    for (const { label, input, options, expected } of cases) {
      expect({ label, result: validateConfig(input, options) }).toEqual({
        label,
        result: expected,
      });
    }
  });

  test("returns duplicate_service_name when two services share a name", () => {
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [
        { uuid: makeUuidV4(), name: "billing" },
        { uuid: makeUuidV4(), name: "billing" },
      ],
    });
    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "duplicate_service_name",
          field: "services[1].name",
          message: "Service name must be unique within the configuration",
        },
      ],
    });
  });

  test("emits two identical invalid_user_agent issues when userAgent is empty string", () => {
    // Suspicious behavior pinned as-is: both .min(1) and .refine(isPrintableHeaderValue) fail on "".
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      userAgent: "",
      services: [{ uuid: makeUuidV4() }],
    });
    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "invalid_user_agent",
          field: "userAgent",
          message: "userAgent must be non-empty printable ASCII without CR or LF",
        },
        {
          code: "invalid_user_agent",
          field: "userAgent",
          message: "userAgent must be non-empty printable ASCII without CR or LF",
        },
      ],
    });
  });
});

describe("validateConfig characterization: raw maxResponseBytes, timeoutMs, and operationAuth refusals", () => {
  test("refuses invalid maxResponseBytes at top level and per service", () => {
    const uuid = makeUuidV4();
    const badValues: readonly unknown[] = [0, -1, 1.5, MAX_ALLOWED_RESPONSE_BYTES + 1, "65536"];
    const expectedMessage = "maxResponseBytes must be a positive integer within the allowed cap";

    for (const bad of badValues) {
      expect(
        validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          maxResponseBytes: bad,
          services: [{ uuid }],
        }),
      ).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_max_response_bytes",
            field: "maxResponseBytes",
            message: expectedMessage,
          },
        ],
      });

      expect(
        validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          services: [{ uuid, maxResponseBytes: bad }],
        }),
      ).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_max_response_bytes",
            field: "services[0].maxResponseBytes",
            message: expectedMessage,
          },
        ],
      });
    }
  });

  test("refuses invalid timeoutMs at top level and per service", () => {
    const uuid = makeUuidV4();
    const badValues: readonly unknown[] = [0, -10, 10.5, MAX_TIMEOUT_MS + 1, "1000"];
    const expectedMessage = "timeoutMs must be a positive integer within the allowed cap";

    for (const bad of badValues) {
      expect(
        validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          timeoutMs: bad,
          services: [{ uuid }],
        }),
      ).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_timeout_ms",
            field: "timeoutMs",
            message: expectedMessage,
          },
        ],
      });

      expect(
        validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          services: [{ uuid, timeoutMs: bad }],
        }),
      ).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_timeout_ms",
            field: "services[0].timeoutMs",
            message: expectedMessage,
          },
        ],
      });
    }
  });

  test("refuses operationAuth at top level as unknown_field and invalid or forbidden operationAuth keys per service", () => {
    const uuid = makeUuidV4();

    expect(
      validateConfig({
        mode: "bundled",
        url: "https://example.com/trpc",
        operationAuth: { ping: null },
        services: [{ uuid }],
      }),
    ).toEqual({
      ok: false,
      issues: [
        {
          code: "unknown_field",
          field: "operationAuth",
          message: "Unrecognized configuration field",
        },
      ],
    });

    const badOpAuthMaps: readonly {
      readonly label: string;
      readonly operationAuth: unknown;
      readonly expectedCode: "invalid_operation_name" | "invalid_config";
      readonly expectedMessage: string;
    }[] = [
      {
        label: "space in operation key",
        operationAuth: { "bad op": null },
        expectedCode: "invalid_operation_name",
        expectedMessage: "Operation name must be a valid identifier",
      },
      {
        label: "forbidden constructor key",
        operationAuth: { constructor: null },
        expectedCode: "invalid_operation_name",
        expectedMessage: "Operation name must be a valid identifier",
      },
      {
        label: "forbidden prototype key",
        operationAuth: { prototype: null },
        expectedCode: "invalid_operation_name",
        expectedMessage: "Operation name must be a valid identifier",
      },
      {
        label: "forbidden __proto__ own key",
        operationAuth: JSON.parse('{"__proto__":null}') as unknown,
        expectedCode: "invalid_operation_name",
        expectedMessage: "Operation name must be a valid identifier",
      },
      {
        label: "non-object operationAuth array",
        operationAuth: [],
        expectedCode: "invalid_config",
        expectedMessage: "Configuration must be a valid object",
      },
    ];

    for (const { label, operationAuth, expectedCode, expectedMessage } of badOpAuthMaps) {
      expect({
        label,
        result: validateConfig({
          mode: "bundled",
          url: "https://example.com/trpc",
          services: [{ uuid, operationAuth }],
        }),
      }).toEqual({
        label,
        result: {
          ok: false,
          issues: [
            {
              code: expectedCode,
              field: "services[0].operationAuth",
              message: expectedMessage,
            },
          ],
        },
      });
    }
  });

  test("normalizes an own undefined operationAuth entry to null in validateConfig", () => {
    // Suspicious behavior pinned as-is: validateAndNormalizeAuthInput treats undefined as absent
    // and validateAndNormalizeOperationAuthInput writes resolved ?? null, opting the operation out
    // of auth; resolveServiceRequestConfig rejects undefined operationAuth entries instead.
    const uuid = makeUuidV4();
    const result = validateConfig({
      mode: "bundled",
      url: "https://example.com/trpc",
      auth: { ref: "ROOT_TOKEN" },
      services: [{ uuid, operationAuth: { ping: undefined } }],
    });
    expect(result).toEqual({
      ok: true,
      config: {
        mode: "bundled",
        interface: "trpc",
        allowLoopbackHttp: false,
        allowInlineAuthValues: false,
        maxResponseBytes: 65_536,
        timeoutMs: 10_000,
        userAgent: "action-network-client/0.1.0",
        services: [
          {
            uuid,
            interface: "trpc",
            url: { kind: "value", value: "https://example.com/trpc" },
            allowLoopbackHttp: false,
            auth: { kind: "ref", ref: "ROOT_TOKEN" },
            operationAuth: { ping: null },
            headers: {},
            maxResponseBytes: 65_536,
            timeoutMs: 10_000,
          },
        ],
      },
    });
  });
});

describe("validateConfig characterization: combined issues and exact ResolvedConfig", () => {
  test("returns exact ordered issue list for one config with six bad schema fields", () => {
    const result = validateConfig({
      mode: "standalone",
      maxResponseBytes: 0,
      timeoutMs: MAX_TIMEOUT_MS + 1,
      userAgent: "bad\r\nagent",
      binaryName: "dir/bin",
      url: "https://example.com/trpc",
      services: [
        {
          uuid: makeUuidV4(),
          actionPrefix: "Bad-Prefix",
        },
      ],
    });

    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "invalid_mode",
          field: "mode",
          message: 'Mode must be "bundled" or "unbundled"',
        },
        {
          code: "invalid_max_response_bytes",
          field: "maxResponseBytes",
          message: "maxResponseBytes must be a positive integer within the allowed cap",
        },
        {
          code: "invalid_timeout_ms",
          field: "timeoutMs",
          message: "timeoutMs must be a positive integer within the allowed cap",
        },
        {
          code: "invalid_user_agent",
          field: "userAgent",
          message: "userAgent must be non-empty printable ASCII without CR or LF",
        },
        {
          code: "invalid_binary_name",
          field: "binaryName",
          message: "Binary name must be a plain filename without path separators",
        },
        {
          code: "invalid_action_prefix",
          field: "services[0].actionPrefix",
          message: "Action prefix must contain only lowercase letters, digits, and _",
        },
      ],
    });
  });

  test("returns exact ordered issue list when six transform-stage rules fail together", () => {
    const dupUuid = makeUuidV4();
    const result = validateConfig({
      mode: "bundled",
      url: "http://example.com/trpc",
      auth: { ref: "9BAD_AUTH" },
      headers: { "X-Empty": { value: "" } },
      services: [
        { uuid: dupUuid, name: "dup-svc", operationAuth: { "bad op": null } },
        { uuid: dupUuid, name: "dup-svc" },
      ],
    });

    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "https_required",
          field: "url",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
        {
          code: "invalid_env_var_name",
          field: "auth",
          message: "Environment variable name must match [A-Za-z_][A-Za-z0-9_]*",
        },
        {
          code: "invalid_header_value",
          field: "headers.X-Empty",
          message: "Header value must be non-empty printable ASCII within byte limits",
        },
        {
          code: "invalid_operation_name",
          field: "services[0].operationAuth",
          message: "Operation name must be a valid identifier",
        },
        {
          code: "duplicate_service_uuid",
          field: "services[1].uuid",
          message: "Service uuid must be unique within the configuration",
        },
        {
          code: "duplicate_service_name",
          field: "services[1].name",
          message: "Service name must be unique within the configuration",
        },
      ],
    });
  });

  test("returns exact ResolvedConfig for one full valid config with top-level defaults and per-service overrides", () => {
    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();

    const result = validateConfig({
      mode: "unbundled",
      url: "https://shared.example.com/trpc/",
      auth: { ref: "SHARED_TOKEN" },
      headers: {
        "X-Global": { value: "g1" },
        "X-Override": { value: "from-root" },
      },
      binaryName: "shared-client",
      services: [
        { uuid: uuidA, name: "alpha" },
        {
          uuid: uuidB,
          name: "beta",
          interface: "openapi",
          url: "http://127.0.0.1:8787/api/",
          allowLoopbackHttp: true,
          auth: { ref: "BETA_TOKEN" },
          operationAuth: {
            health: null,
            charge: { ref: "CHARGE_TOKEN" },
          },
          headers: {
            "x-override": { ref: "BETA_OVERRIDE" },
            "X-Optional": { ref: "BETA_OPT", optional: true },
          },
          maxResponseBytes: 131_072,
          timeoutMs: 25_000,
          actionPrefix: "beta_api",
          binaryName: "beta-client",
          module: "./src/beta.ts",
          exportName: "betaApp",
        },
      ],
    });

    expect(result).toEqual({
      ok: true,
      config: {
        mode: "unbundled",
        interface: "trpc",
        allowLoopbackHttp: false,
        allowInlineAuthValues: false,
        maxResponseBytes: 65_536,
        timeoutMs: 10_000,
        userAgent: "action-network-client/0.1.0",
        binaryName: "shared-client",
        services: [
          {
            uuid: uuidA,
            name: "alpha",
            interface: "trpc",
            url: { kind: "value", value: "https://shared.example.com/trpc" },
            allowLoopbackHttp: false,
            auth: { kind: "ref", ref: "SHARED_TOKEN" },
            headers: {
              "X-Global": { kind: "value", value: "g1" },
              "X-Override": { kind: "value", value: "from-root" },
            },
            maxResponseBytes: 65_536,
            timeoutMs: 10_000,
          },
          {
            uuid: uuidB,
            name: "beta",
            interface: "openapi",
            url: { kind: "value", value: "http://127.0.0.1:8787/api" },
            allowLoopbackHttp: true,
            auth: { kind: "ref", ref: "BETA_TOKEN" },
            operationAuth: {
              health: null,
              charge: { kind: "ref", ref: "CHARGE_TOKEN" },
            },
            headers: {
              "X-Global": { kind: "value", value: "g1" },
              "x-override": { kind: "ref", ref: "BETA_OVERRIDE", optional: false },
              "X-Optional": { kind: "ref", ref: "BETA_OPT", optional: true },
            },
            maxResponseBytes: 131_072,
            timeoutMs: 25_000,
            actionPrefix: "beta_api",
            binaryName: "beta-client",
            module: "./src/beta.ts",
            exportName: "betaApp",
          },
        ],
      },
    });
  });
});

describe("validateDestinationUrl characterization: whole-result table", () => {
  test("returns exact whole results across valid, credentialed, query/hash, http, traversal, and malformed URLs", () => {
    const runtimePass = makeRuntimeToken("urlpw");
    const cases: readonly {
      readonly label: string;
      readonly input: string;
      readonly options?: { readonly allowLoopbackHttp?: boolean };
      readonly expected: ReturnType<typeof validateDestinationUrl>;
    }[] = [
      // Valid HTTPS and loopback HTTP
      {
        label: "bare https origin",
        input: "https://example.com",
        expected: { ok: true, url: "https://example.com" },
      },
      {
        label: "https root trailing slash stripped",
        input: "https://example.com/",
        expected: { ok: true, url: "https://example.com" },
      },
      {
        label: "https path trailing slash stripped",
        input: "https://example.com/trpc/",
        expected: { ok: true, url: "https://example.com/trpc" },
      },
      {
        label: "https port and nested path trailing slash stripped",
        input: "https://example.com:8443/api/v1/",
        expected: { ok: true, url: "https://example.com:8443/api/v1" },
      },
      {
        label: "https non-ASCII path percent-encoded within cap",
        input: "https://example.com/café",
        expected: { ok: true, url: "https://example.com/caf%C3%A9" },
      },
      {
        label: "loopback 127.0.0.1 with opt-in",
        input: "http://127.0.0.1:8787/trpc/",
        options: { allowLoopbackHttp: true },
        expected: { ok: true, url: "http://127.0.0.1:8787/trpc" },
      },
      {
        label: "loopback localhost with opt-in",
        input: "http://localhost:8787/trpc",
        options: { allowLoopbackHttp: true },
        expected: { ok: true, url: "http://localhost:8787/trpc" },
      },
      {
        label: "loopback IPv6 ::1 with opt-in",
        input: "http://[::1]:8787/trpc",
        options: { allowLoopbackHttp: true },
        expected: { ok: true, url: "http://[::1]:8787/trpc" },
      },

      // Credentialed URLs
      {
        label: "embedded username only",
        input: "https://user@example.com/trpc",
        expected: {
          ok: false,
          code: "url_credentials_forbidden",
          message: "URL must not contain embedded username or password credentials",
        },
      },
      {
        label: "embedded username and password",
        input: `https://user:${runtimePass}@example.com/trpc`,
        expected: {
          ok: false,
          code: "url_credentials_forbidden",
          message: "URL must not contain embedded username or password credentials",
        },
      },
      {
        label: "embedded password only",
        input: `https://:${runtimePass}@example.com/trpc`,
        expected: {
          ok: false,
          code: "url_credentials_forbidden",
          message: "URL must not contain embedded username or password credentials",
        },
      },

      // Query or hash
      {
        label: "non-empty query string",
        input: "https://example.com/trpc?a=1",
        expected: {
          ok: false,
          code: "url_query_or_hash_forbidden",
          message: "URL must not contain a query string or fragment",
        },
      },
      {
        label: "trailing empty question mark",
        input: "https://example.com/trpc?",
        expected: {
          ok: false,
          code: "url_query_or_hash_forbidden",
          message: "URL must not contain a query string or fragment",
        },
      },
      {
        label: "non-empty fragment",
        input: "https://example.com/trpc#frag",
        expected: {
          ok: false,
          code: "url_query_or_hash_forbidden",
          message: "URL must not contain a query string or fragment",
        },
      },
      {
        label: "trailing empty hash",
        input: "https://example.com/trpc#",
        expected: {
          ok: false,
          code: "url_query_or_hash_forbidden",
          message: "URL must not contain a query string or fragment",
        },
      },

      // HTTP non-loopback, disallowed loopback, and non-HTTP schemes
      {
        label: "loopback without opt-in",
        input: "http://127.0.0.1:8787/trpc",
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },
      {
        label: "loopback with explicit false opt-in",
        input: "http://localhost:8787/trpc",
        options: { allowLoopbackHttp: false },
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },
      {
        label: "http remote host without opt-in",
        input: "http://example.com/trpc",
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },
      {
        label: "http remote host with opt-in",
        input: "http://example.com/trpc",
        options: { allowLoopbackHttp: true },
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },
      {
        label: "http 0.0.0.0 with opt-in",
        input: "http://0.0.0.0:8787/trpc",
        options: { allowLoopbackHttp: true },
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },
      {
        label: "ftp scheme",
        input: "ftp://example.com/trpc",
        expected: {
          ok: false,
          code: "https_required",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
      },

      // Path traversal and forbidden path sequences
      {
        label: "dot-dot path segment",
        input: "https://example.com/trpc/../admin",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "single-dot path segment",
        input: "https://example.com/trpc/./v1",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "percent-encoded dot-dot segment",
        input: "https://example.com/trpc/%2e%2e/admin",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "double slash in path",
        input: "https://example.com/trpc//v1",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "multiple trailing slashes in path",
        input: "https://example.com:8443/api/v1///",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "raw backslash in path",
        input: String.raw`https://example.com/trpc\v1`,
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "backslash-slash separator canonicalizing to double slash",
        input: String.raw`https://example.com\/trpc`,
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "encoded forward slash %2f",
        input: "https://example.com/trpc/%2fadmin",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "encoded backslash %5c",
        input: "https://example.com/trpc/%5cadmin",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "encoded NUL byte %00",
        input: "https://example.com/trpc/%00admin",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "encoded CRLF %0d%0a",
        input: "https://example.com/trpc/%0d%0ax",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },
      {
        label: "malformed percent escape %zz",
        input: "https://example.com/trpc/%zz",
        expected: {
          ok: false,
          code: "url_path_traversal_forbidden",
          message: "URL path prefix must not contain dot segments or slashes abuse",
        },
      },

      // Malformed, control-character, and oversized URLs
      {
        label: "empty string",
        input: "",
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "unparseable non-URL text",
        input: "not-a-url",
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "URL containing space",
        input: "https://example.com/has space",
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "URL containing tab control character",
        input: "https://example.com/has\ttab",
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "URL containing LF control character",
        input: "https://example.com/has\nnewline",
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "raw URL 2049 bytes exceeds 2048-byte cap",
        input: `https://example.com/${"a".repeat(2029)}`,
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
      {
        label: "canonical percent-encoded URL exceeds 2048-byte cap",
        input: `https://example.com/${"é".repeat(339)}`,
        expected: {
          ok: false,
          code: "invalid_url",
          message: "URL must be a valid absolute URL without control characters",
        },
      },
    ];

    for (const { label, input, options, expected } of cases) {
      const actual = validateDestinationUrl(input, options);
      expect({ label, actual }).toEqual({ label, actual: expected });
      expect(JSON.stringify(actual)).not.toContain(runtimePass);
    }
  });
});

describe("resolveServiceRequestConfig characterization: combined failures and header order", () => {
  function makeEnvDrivenService(): ResolvedServiceConfig {
    const validated = validateConfig({
      mode: "bundled",
      services: [
        {
          uuid: makeUuidV4(),
          url: { ref: "SVC_URL" },
          auth: { ref: "SVC_AUTH" },
          operationAuth: {
            publicOp: null,
            specialOp: { ref: "OP_AUTH" },
          },
          headers: {
            "X-Literal": { value: "lit-1" },
            "X-Req-Env": { ref: "HDR_REQ" },
            "X-Opt-Env": { ref: "HDR_OPT", optional: true },
          },
        },
      ],
    });
    if (!validated.ok || validated.config.services[0] === undefined) {
      throw new Error("expected characterization fixture service to validate");
    }
    return validated.config.services[0];
  }

  test("returns exact ordered issues when TLS, URL, required header, and auth are all missing", () => {
    const service = makeEnvDrivenService();
    const result = resolveServiceRequestConfig(service, {
      env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    });

    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "tls_verification_disabled",
          field: "env.NODE_TLS_REJECT_UNAUTHORIZED",
          message: "Refusing request while NODE_TLS_REJECT_UNAUTHORIZED is 0",
        },
        {
          code: "missing_env_var",
          field: "url",
          message: "Referenced environment variable is not set",
        },
        {
          code: "missing_env_var",
          field: "headers.X-Req-Env",
          message: "Referenced environment variable is not set",
        },
        {
          code: "missing_env_var",
          field: "auth",
          message: "Referenced environment variable is not set",
        },
      ],
    });
  });

  test("returns exact ordered issues when TLS, URL, required and optional headers, and auth have invalid values", () => {
    const service = makeEnvDrivenService();
    const badToken = `${makeRuntimeToken("badauth")}\r\nX-Inject: 1`;
    const result = resolveServiceRequestConfig(service, {
      env: {
        NODE_TLS_REJECT_UNAUTHORIZED: "0",
        SVC_URL: "http://example.com/trpc",
        HDR_REQ: "bad\r\nval",
        HDR_OPT: "non-ascii-é",
        SVC_AUTH: badToken,
      },
    });

    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "tls_verification_disabled",
          field: "env.NODE_TLS_REJECT_UNAUTHORIZED",
          message: "Refusing request while NODE_TLS_REJECT_UNAUTHORIZED is 0",
        },
        {
          code: "https_required",
          field: "url",
          message: "URL must use HTTPS (or loopback HTTP with allowLoopbackHttp: true)",
        },
        {
          code: "header_crlf_forbidden",
          field: "headers.X-Req-Env",
          message: "Header value must not contain CR or LF characters",
        },
        {
          code: "invalid_header_value",
          field: "headers.X-Opt-Env",
          message: "Header value must be non-empty printable ASCII within byte limits",
        },
        {
          code: "auth_crlf_forbidden",
          field: "auth",
          message: "Bearer auth value must not contain CR or LF characters",
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(badToken);
  });

  test("returns exact ordered issues when TLS is disabled and URL, headers, and auth env entries are non-strings", () => {
    const service = makeEnvDrivenService();
    const nonStringEnv = {
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
      SVC_URL: 123,
      HDR_REQ: 456,
      HDR_OPT: 789,
      SVC_AUTH: 999,
    } as unknown as Readonly<Record<string, string | undefined>>;

    const result = resolveServiceRequestConfig(service, { env: nonStringEnv });

    expect(result).toEqual({
      ok: false,
      issues: [
        {
          code: "tls_verification_disabled",
          field: "env.NODE_TLS_REJECT_UNAUTHORIZED",
          message: "Refusing request while NODE_TLS_REJECT_UNAUTHORIZED is 0",
        },
        {
          code: "invalid_url",
          field: "url",
          message: "URL must be a valid absolute URL without control characters",
        },
        {
          code: "invalid_header_value",
          field: "headers.X-Req-Env",
          message: "Header value must be non-empty printable ASCII within byte limits",
        },
        {
          code: "invalid_header_value",
          field: "headers.X-Opt-Env",
          message: "Header value must be non-empty printable ASCII within byte limits",
        },
        {
          code: "invalid_auth_value",
          field: "auth",
          message: "Bearer auth value must be a non-empty token without whitespace or controls",
        },
      ],
    });
  });

  test("returns exact ok headers with Authorization last, and honors operationAuth overrides", () => {
    const service = makeEnvDrivenService();
    const serviceToken = makeRuntimeToken("svc");
    const opToken = makeRuntimeToken("op");

    const defaultRes = resolveServiceRequestConfig(service, {
      env: {
        SVC_URL: "https://api.example.com/trpc/",
        HDR_REQ: "req-val",
        SVC_AUTH: serviceToken,
      },
    });
    expect(defaultRes).toEqual({
      ok: true,
      url: "https://api.example.com/trpc",
      headers: {
        "X-Literal": "lit-1",
        "X-Req-Env": "req-val",
        Authorization: `Bearer ${serviceToken}`,
      },
    });
    if (defaultRes.ok) {
      expect(Object.keys(defaultRes.headers)).toEqual(["X-Literal", "X-Req-Env", "Authorization"]);
    }

    const withOptionalAndOpRes = resolveServiceRequestConfig(service, {
      operation: "specialOp",
      env: {
        SVC_URL: "https://api.example.com/trpc",
        HDR_REQ: "req-val",
        HDR_OPT: "opt-val",
        OP_AUTH: opToken,
      },
    });
    expect(withOptionalAndOpRes).toEqual({
      ok: true,
      url: "https://api.example.com/trpc",
      headers: {
        "X-Literal": "lit-1",
        "X-Req-Env": "req-val",
        "X-Opt-Env": "opt-val",
        Authorization: `Bearer ${opToken}`,
      },
    });
    if (withOptionalAndOpRes.ok) {
      expect(Object.keys(withOptionalAndOpRes.headers)).toEqual([
        "X-Literal",
        "X-Req-Env",
        "X-Opt-Env",
        "Authorization",
      ]);
    }

    const publicOpRes = resolveServiceRequestConfig(service, {
      operation: "publicOp",
      env: {
        SVC_URL: "https://api.example.com/trpc",
        HDR_REQ: "req-val",
      },
    });
    expect(publicOpRes).toEqual({
      ok: true,
      url: "https://api.example.com/trpc",
      headers: {
        "X-Literal": "lit-1",
        "X-Req-Env": "req-val",
      },
    });
    if (publicOpRes.ok) {
      expect(Object.keys(publicOpRes.headers)).toEqual(["X-Literal", "X-Req-Env"]);
    }
  });

  test("resolves literal url and literal auth with Authorization last, and treats empty env strings as missing", () => {
    const literalToken = makeRuntimeToken("lit");
    const validated = validateConfig(
      {
        mode: "bundled",
        services: [
          {
            uuid: makeUuidV4(),
            url: "https://literal.example.com/trpc/",
            auth: { value: literalToken },
            headers: {
              "X-First": { value: "one" },
              "X-Second": { value: "two" },
            },
          },
        ],
      },
      { target: "runtime" },
    );
    expect(validated.ok).toBe(true);
    if (!validated.ok || validated.config.services[0] === undefined) return;

    const litRes = resolveServiceRequestConfig(validated.config.services[0], { env: {} });
    expect(litRes).toEqual({
      ok: true,
      url: "https://literal.example.com/trpc",
      headers: {
        "X-First": "one",
        "X-Second": "two",
        Authorization: `Bearer ${literalToken}`,
      },
    });
    if (litRes.ok) {
      expect(Object.keys(litRes.headers)).toEqual(["X-First", "X-Second", "Authorization"]);
    }

    const envService = makeEnvDrivenService();
    const emptyEnvRes = resolveServiceRequestConfig(envService, {
      env: {
        SVC_URL: "",
        HDR_REQ: "",
        HDR_OPT: "",
        SVC_AUTH: "has whitespace",
      },
    });
    expect(emptyEnvRes).toEqual({
      ok: false,
      issues: [
        {
          code: "missing_env_var",
          field: "url",
          message: "Referenced environment variable is not set",
        },
        {
          code: "missing_env_var",
          field: "headers.X-Req-Env",
          message: "Referenced environment variable is not set",
        },
        {
          code: "invalid_auth_value",
          field: "auth",
          message: "Bearer auth value must be a non-empty token without whitespace or controls",
        },
      ],
    });
  });
});
