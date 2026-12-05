import { dirname, isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { EnvRefGroupSchema, EnvVarNameSchema } from "./module-protocol.ts";
import { pathToJsonPointer } from "./openrpc.ts";

const pathValue = z
  .string()
  .min(1)
  .regex(/^[^\0\r\n]+$/);
const token = pathValue.refine((value) => !value.startsWith("-"), "Expected a non-option token");
const argv = z.tuple([token]).rest(pathValue);
const id = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/);
const timeout = z.number().int().positive().max(2_147_483_647);
const url = z.string().refine((value) => {
  try {
    const parsed = new URL(value);
    return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}, "Expected an HTTP(S) URL without credentials");
const envRefFields = { env: EnvVarNameSchema.optional(), file_env: EnvVarNameSchema.optional() };
const hasRef = (ref: { env?: string | undefined; file_env?: string | undefined }) =>
  ref.env !== undefined || ref.file_env !== undefined;
const envRef = z.strictObject(envRefFields).refine(hasRef, "Expected env or file_env");
const headerRef = z
  .strictObject({ ...envRefFields, optional: z.boolean().optional() })
  .refine(hasRef, "Expected env or file_env");
const headers = z.record(z.string(), headerRef).superRefine((values, ctx) => {
  const names = new Set(["authorization"]);
  for (const name of Object.keys(values)) {
    const lower = name.toLowerCase();
    if (names.has(lower) || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      ctx.addIssue({
        code: "custom",
        path: [name],
        message: "Invalid, reserved or duplicate header name",
      });
    }
    names.add(lower);
  }
});
const commandStrategy = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("explicit"), command: token }),
  z.strictObject({ kind: z.literal("path-lookup") }),
  z.strictObject({ kind: z.literal("relative-to-lua"), relative_path: pathValue }),
  z.strictObject({ kind: z.literal("install-prefix"), prefix: pathValue }),
]);

const selection = z.strictObject({
  include: z.array(pathValue).optional(),
  exclude: z.array(pathValue).optional(),
});
const credentials = {
  auth: envRef.optional(),
  operation_auth: z.record(z.string(), envRef).optional(),
  headers: headers.optional(),
  url: z.union([url, z.strictObject({ env: EnvVarNameSchema })]).optional(),
};
const settings = z.record(z.string(), z.unknown());
const credentialField = Object.keys(credentials);
const contractSource = z.strictObject({
  kind: z.enum(["openapi", "trpc"]),
  path: pathValue,
  export: id.optional(),
  export_name: id.optional(),
  trpc_openapi: z.boolean().optional(),
});
const afterSuccess = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("write_file_from_field"),
    operation: id,
    from_field: z
      .string()
      .refine((field) =>
        field
          .split(".")
          .every(
            (segment) =>
              /^[A-Za-z0-9_]+$/.test(segment) &&
              !["__proto__", "prototype", "constructor"].includes(segment),
          ),
      ),
    to_file_env: EnvVarNameSchema,
    mode: z.literal("0600").optional(),
    optional_env: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal("remove_file"),
    operation: id,
    file_env: EnvVarNameSchema,
    ignore_missing: z.boolean().optional(),
  }),
]);
const serviceConfig = {
  ...credentials,
  auth: envRef.nullable().optional(),
  operation_auth: z.record(z.string(), envRef.nullable()).optional(),
  source: contractSource.optional(),
  allow_loopback_http: z.boolean().optional(),
  after_success: z.array(afterSuccess).optional(),
  binary_name: token.optional(),
  openrpc_file: token.optional(),
  info: z
    .strictObject({
      title: pathValue.optional(),
      description: pathValue.optional(),
      version: pathValue.optional(),
    })
    .optional(),
  timeout_ms: timeout.optional(),
  max_response_bytes: timeout.optional(),
  category: pathValue.optional(),
};
const moduleConfig = z.strictObject({
  ...serviceConfig,
  services: z.record(id, z.strictObject(serviceConfig)).optional(),
  service_id: id.optional(),
  target: pathValue.optional(),
  dist_dir: pathValue.optional(),
  runtime_import: z.enum(["inline", "package"]).optional(),
  packaging: z.enum(["unbundled", "bundled"]).optional(),
  compile: z.boolean().optional(),
  compile_target: pathValue.optional(),
  command_strategy: z
    .enum(["explicit", "path-lookup", "relative-to-lua", "install-prefix"])
    .optional(),
  user_agent: pathValue.optional(),
  options: settings.optional(),
});
const input = z
  .strictObject({
    ...credentials,
    source: contractSource.optional(),
    loader: id,
    path: pathValue.optional(),
    command: z.union([token, argv]).optional(),
    argv_prefix: z.array(token).max(1).default([]),
    client_dir: pathValue.optional(),
    watch_paths: z.array(pathValue).default([]),
    timeout_ms: timeout.default(10000),
    command_strategy: commandStrategy.optional(),
    env_ref_groups: z.array(EnvRefGroupSchema).default([]),
    selection: selection.optional(),
    options: settings.optional(),
    module_config: moduleConfig.optional(),
  })
  .superRefine((value, ctx) => {
    const builtin = ["openrpc", "openrpc-discover", "module"].includes(value.loader);
    if (builtin && !value.command) {
      ctx.addIssue({ code: "custom", path: ["command"], message: "Required for this loader" });
    }
    if (value.loader === "openrpc" && !value.path) {
      ctx.addIssue({ code: "custom", path: ["path"], message: "Required for openrpc" });
    }
    if (
      (value.loader === "openrpc" || value.loader === "openrpc-discover") &&
      Array.isArray(value.command)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["command"],
        message: "Expected a single CLI executable",
      });
    }
    // Plugin-owned option values have their own schema. Credential fields belong to this schema.
    for (const [key, options] of [
      ["options", value.options],
      ["module_config/options", value.module_config?.options],
    ] as const) {
      for (const field of credentialField) {
        if (options && Object.hasOwn(options, field)) {
          ctx.addIssue({
            code: "custom",
            path: [...key.split("/"), field],
            message: "Use the validated credential field",
          });
        }
      }
    }
  });

const plugin = z.union([
  id,
  z
    .record(id, settings)
    .refine((entries) => Object.keys(entries).length === 1, "Expected one plugin"),
]);
const output = z.strictObject({
  inputs: z.array(id).min(1).optional(),
  plugins: z.array(plugin).min(1).default(["rex-lua"]),
  preset: z.enum(["near-source", "bundle", "per-input", "per-group"]).optional(),
  preset_config: z
    .strictObject({
      folder: pathValue.optional(),
      extension: pathValue.regex(/^[.][A-Za-z0-9_.-]+$/).optional(),
      target: pathValue.optional(),
      base_lua: pathValue.optional(),
      groups: z.record(id, z.array(id).min(1)).optional(),
    })
    .optional(),
  selection: selection.optional(),
});
const schema = z
  .strictObject({
    inputs: z.record(id, input),
    generates: z.record(pathValue, output),
    hooks: z
      .strictObject({
        before_all_write: argv.optional(),
        after_one_file_write: argv.optional(),
        after_all_write: argv.optional(),
      })
      .default({}),
    watch: z
      .strictObject({
        paths: z.array(pathValue).default([]),
        debounce_ms: timeout.default(75),
      })
      .default({ paths: [], debounce_ms: 75 }),
  })
  .superRefine((value, ctx) => {
    for (const field of ["inputs", "generates"] as const) {
      if (Object.keys(value[field]).length === 0) {
        ctx.addIssue({ code: "custom", path: [field], message: "Expected at least one entry" });
      }
    }
  });

export type InputConfig = z.infer<typeof input>;
export type OutputConfig = z.infer<typeof output>;
export type ActionSelection = z.infer<typeof selection>;
export type GeneratorConfig = z.infer<typeof schema>;

export function resolveExecutable(configDir: string, executable: string): string {
  return isAbsolute(executable) || executable.includes("/")
    ? resolve(configDir, executable)
    : executable;
}

export async function readGeneratorConfig(configPath: string): Promise<GeneratorConfig> {
  const file = resolve(configPath);
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(await Bun.file(file).text());
  } catch {
    throw new Error(`${file}: could not read TOML`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys"
        ? issue.keys.map((key) => `${pathToJsonPointer([...issue.path, key])}: unknown key`)
        : [`${pathToJsonPointer(issue.path)}: ${issue.code}`],
    );
    throw new Error(`${file}: ${issues.join("; ")}`);
  }
  return result.data;
}

export function inputWatchPaths(configPath: string, inputConfig: InputConfig): string[] {
  const paths = [...inputConfig.watch_paths];
  if (inputConfig.path) paths.push(inputConfig.path);
  return paths.map((path) => resolve(dirname(configPath), path));
}
