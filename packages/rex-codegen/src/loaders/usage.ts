import { z } from "zod";
import { type InputConfig, resolveExecutable } from "../config.ts";
import type { ArgvFlagSpec, ArgvPositionalSpec, ArgvProtocol, CliAction } from "../model.ts";
import type { JsonSchema } from "../openrpc.ts";
import type { LoaderContext, SpecLoader } from "../registry.ts";
import { modelOptions } from "./openrpc.ts";

const string = z.string();
const strings = z.array(string);
const bool = z.boolean();
const int = z.number().int().nonnegative();
const effect = z.enum(["read", "write", "destructive"]);
const dash = z.enum(["Optional", "Required", "Automatic"]);
const help = {
  help: string.optional(),
  help_long: string.optional(),
  help_first_line: string.optional(),
};
const completion = z.strictObject({
  name: string,
  run: string.optional(),
  type_: string.optional(),
  descriptions: bool.optional(),
  shell: string.optional(),
});
const completions = z.record(string, completion);
const choice = z.strictObject({
  value: string,
  help: string.optional(),
  aliases: z.array(z.strictObject({ value: string, hide: bool.optional() })).optional(),
});
const argument = z.strictObject({
  ...help,
  name: string,
  usage: string.optional(),
  required: bool.optional(),
  required_unless: strings.optional(),
  conflicts: strings.optional(),
  double_dash: dash.optional(),
  hide: bool.optional(),
  var: bool.optional(),
  var_min: int.optional(),
  var_max: int.optional(),
  default: strings.optional(),
  delimiter: string.optional(),
  env: string.optional(),
  complete: completion.optional(),
  choices: z.strictObject({ choices: strings, details: z.array(choice).optional() }).optional(),
});
const flag = z.strictObject({
  ...help,
  name: string,
  usage: string.optional(),
  short: strings.optional(),
  long: strings.optional(),
  hide: bool.optional(),
  global: bool.optional(),
  hidden_aliases: strings.optional(),
  arg: argument.optional(),
  count: bool.optional(),
  var: bool.optional(),
  required: bool.optional(),
  default: strings.optional(),
  default_missing: string.optional(),
  negate: string.optional(),
  require_equals: bool.optional(),
  value_optional: bool.optional(),
  env: string.optional(),
  action: string.optional(),
  builtin: bool.optional(),
  conflicts: strings.optional(),
  overrides: strings.optional(),
  requires: strings.optional(),
  effect: effect.optional(),
  help_heading: string.optional(),
  hide_default_value: bool.optional(),
  hide_env: bool.optional(),
  required_if_eq: z.array(z.strictObject({ selector: string, value: string })).optional(),
});
const example = z.strictObject({
  code: string,
  header: string.nullish(),
  help: string.nullish(),
  lang: string.nullish(),
});
const commandFields = z.strictObject({
  ...help,
  full_cmd: z.array(string.regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/)),
  name: string.optional(),
  usage: string,
  args: z.array(argument),
  flags: z.array(flag),
  aliases: strings.optional(),
  hidden_aliases: strings.optional(),
  complete: completions.optional(),
  hide: bool.optional(),
  effect: effect.optional(),
  examples: z.array(example).optional(),
  headings: z.array(z.strictObject({ title: string, help: string })).optional(),
  mounts: z
    .array(z.strictObject({ run: string, synopsis: string.optional(), overrides_default: bool }))
    .optional(),
  unknown_flags: string.nullish(),
  args_override_self: bool.optional(),
  args_conflicts_with_subcommands: bool.optional(),
  disable_help_flag: bool.optional(),
  disable_version_flag: bool.optional(),
  subcommand_required: bool.optional(),
  after_help_long: string.optional(),
  restart_token: string.optional(),
  groups: z
    .array(
      z.strictObject({
        name: string,
        members: strings,
        required: bool.optional(),
        multiple: bool.optional(),
      }),
    )
    .optional(),
  clause: z
    .strictObject({
      name: string,
      separator: string.nullish(),
      usage: string,
      args: z.array(argument),
      flags: z.array(flag),
    })
    .optional(),
});
type UsageCommand = z.infer<typeof commandFields> & { subcommands: Record<string, UsageCommand> };
const command: z.ZodType<UsageCommand> = commandFields.extend({
  subcommands: z.record(
    string,
    z.lazy(() => command),
  ),
});
const configScalar = z.union([string, bool, z.number()]);
const baseType = z.union([
  z.enum(["bool", "string", "int", "uint", "float", "path", "url", "duration", "object"]),
  z.strictObject({ custom: string }),
]);
type ConfigType =
  | { kind: "base"; of: z.infer<typeof baseType> }
  | { kind: "list" | "set" | "option"; of: ConfigType }
  | { kind: "map"; of: [z.infer<typeof baseType>, ConfigType] }
  | { kind: "union"; of: ConfigType[] };
const configType: z.ZodType<ConfigType> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("base"), of: baseType }),
    z.strictObject({ kind: z.enum(["list", "set", "option"]), of: configType }),
    z.strictObject({ kind: z.literal("map"), of: z.tuple([baseType, configType]) }),
    z.strictObject({ kind: z.literal("union"), of: z.array(configType) }),
  ]),
);
const property = z.strictObject({
  optional: bool.optional(),
  aliases: strings.optional(),
  default: configScalar.nullable(),
  default_note: string.nullable(),
  data_type: z.enum(["null", "string", "integer", "float", "boolean"]),
  value_type: configType.nullable(),
  env: string.nullable(),
  envs: strings,
  deprecated_envs: strings.optional(),
  cli: strings,
  bindings: z.record(string, strings),
  help: string.nullable(),
  long_help: string.nullable(),
  help_heading: string.nullable(),
  choices: z.array(z.strictObject({ value: configScalar, help: string.nullable() })),
  merge: z.enum(["replace", "union", "deep"]),
  scope: z.enum(["any", "global", "env"]),
  deprecated: string.nullable(),
  deprecated_remove_at: string.nullable(),
  deprecated_warn_at: string.nullable(),
  renamed_to: string.nullable(),
  hide: bool,
  since: string.nullable(),
  parse: string.nullable(),
  writes_to: string.nullable(),
  examples: strings,
  default_list: z.array(configScalar),
  extensions: z.array(z.tuple([string, configScalar])),
});
const usageDocument = z.strictObject({
  name: string,
  bin: string,
  cmd: command,
  config: z.strictObject({
    files: z.array(
      z.strictObject({
        path: string,
        findup: bool,
        scope: z.enum(["project", "global", "system"]),
        format: string.nullable(),
      }),
    ),
    props: z.record(string, property),
    sources: z.record(
      string,
      z.strictObject({
        name: string.nullable(),
        doc_hint: string.nullable(),
        set_hint: string.nullable(),
      }),
    ),
  }),
  complete: completions,
  usage: string,
  source_code_link_template: string.nullish(),
  author: string.nullish(),
  about: string.nullish(),
  about_long: string.nullish(),
  logo: string.nullish(),
  logo_style: string.nullish(),
  min_usage_version: string.nullish(),
  examples: z.array(example),
  default_subcommand: string.nullish(),
  unknown_flags: string.nullish(),
});

function dumpIssues(issue: z.ZodError["issues"][number], parent: PropertyKey[] = []): string[] {
  const path = [...parent, ...issue.path];
  if (issue.code === "unrecognized_keys") {
    return issue.keys.map((key) => `${[...path, key].join(".")}: unknown field`);
  }
  if (issue.code === "invalid_union") {
    const named = issue.errors
      .flatMap((branch) =>
        branch.flatMap((child) =>
          child.code === "invalid_type" && child.path.length === 0 ? [] : dumpIssues(child, path),
        ),
      )
      .filter((message) => message.endsWith(": unknown field"));
    if (named.length) return [...new Set(named)];
  }
  if (
    issue.code === "invalid_type" &&
    issue.input &&
    typeof issue.input === "object" &&
    !Array.isArray(issue.input) &&
    Object.keys(issue.input).length
  ) {
    return Object.keys(issue.input).map((key) => `${[...path, key].join(".")}: unknown field`);
  }
  return [`${path.join(".")}: ${issue.message}`];
}

export function parseDump<T>(schema: z.ZodType<T>, stdout: string, label: string): T {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new Error(`${label}: invalid JSON specification`);
  }
  const result = schema.safeParse(data, { reportInput: true });
  if (result.success) return result.data;
  throw new Error(
    `${label}: ${result.error.issues.flatMap((issue) => dumpIssues(issue)).join("; ")}`,
  );
}

export function parseUsageDump(stdout: string) {
  return parseDump(usageDocument, stdout, "usage 7.5.0");
}

export async function readTool(
  argv: string[],
  cwd: string,
  timeout: number,
  upstream?: string[],
): Promise<string> {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
  const options = {
    cwd,
    // The tool runs with no inheritable environment (no credentials); PATH alone is
    // passed so the documented bare `command = "just"` still resolves.
    env: { PATH: process.env.PATH ?? "" },
    stdout: "pipe" as const,
    stderr: "ignore" as const,
    signal,
    timeout,
    killSignal: "SIGKILL" as const,
  };
  const source = upstream && Bun.spawn(upstream, { ...options, stdin: "ignore" });
  try {
    const child = Bun.spawn(argv, { ...options, stdin: source ? source.stdout : "ignore" });
    const reader = child.stdout.getReader();
    const cancelRead = () => void reader.cancel().catch(() => undefined);
    signal.addEventListener("abort", cancelRead, { once: true });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let output = "";
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 16 * 1024 * 1024) throw new Error("specification exceeds 16 MiB");
        output += decoder.decode(value, { stream: true });
      }
      output += decoder.decode();
      signal.throwIfAborted();
      const [status, sourceStatus] = await Promise.all([child.exited, source?.exited]);
      if (status !== 0 || (sourceStatus !== undefined && sourceStatus !== 0)) {
        throw new Error(
          `${argv[0]}: could not read specification (exit ${status}, producer ${sourceStatus ?? "none"})`,
        );
      }
      return output;
    } catch (error) {
      controller.abort();
      await Promise.all([child.exited, source?.exited]);
      throw error;
    } finally {
      signal.removeEventListener("abort", cancelRead);
      reader.releaseLock();
    }
  } finally {
    if (source && source.exitCode === null) {
      controller.abort();
      await source.exited;
    }
  }
}

export async function requireVersion(
  argv: string[],
  expected: string,
  context: LoaderContext,
  timeout: number,
) {
  const actual = (await readTool([...argv, "--version"], context.cwd, timeout)).trim();
  if (actual !== expected) throw new Error(`Expected ${expected}; received ${actual}`);
}

function valueSchema(
  arg: z.infer<typeof argument>,
  repeated: boolean,
  defaults = arg.default,
): JsonSchema {
  const choices = arg.choices
    ? [
        ...new Set([
          ...arg.choices.choices,
          ...(arg.choices.details ?? []).flatMap((choice) =>
            (choice.aliases ?? []).map(({ value }) => value),
          ),
        ]),
      ]
    : [];
  const scalar: JsonSchema = { type: "string", ...(choices.length > 0 && { enum: choices }) };
  if (!repeated) return { ...scalar, ...(defaults?.[0] !== undefined && { default: defaults[0] }) };
  return {
    type: "array",
    items: scalar,
    ...(arg.var_min !== undefined && { minItems: arg.var_min }),
    ...(arg.var_max !== undefined && { maxItems: arg.var_max }),
    ...(defaults && { default: defaults }),
  };
}

function flagSpec(f: z.infer<typeof flag>): ArgvFlagSpec | undefined {
  if (f.builtin || f.hide || (!f.long?.[0] && !f.short?.[0])) return undefined;
  const repeatable = Boolean(f.var || f.arg?.var);
  const defaults = f.default ?? f.arg?.default;
  const style = f.count
    ? "count"
    : f.arg
      ? f.require_equals || f.value_optional
        ? "equals"
        : "separate"
      : f.negate
        ? "negatable-bool"
        : "bool-only";
  const schema = f.count
    ? {
        type: "integer" as const,
        minimum: 0,
        maximum: 1000,
        ...(defaults?.[0] && { default: Number(defaults[0]) }),
      }
    : f.arg
      ? valueSchema(f.arg, repeatable, defaults)
      : { type: "boolean" as const, ...(defaults?.[0] && { default: defaults[0] === "true" }) };
  return {
    name: f.name,
    ...(f.help && { description: f.help }),
    ...(f.long?.[0] && { long: `--${f.long[0]}` }),
    ...(f.short?.[0] && { short: `-${f.short[0]}` }),
    ...(f.negate && { negate: f.negate }),
    style,
    repeatable,
    required: Boolean(f.required && !defaults && !f.env),
    ...(typeof schema === "object" &&
      schema.default !== undefined && { defaultValue: schema.default }),
    schema,
  };
}

export function directAction(
  config: InputConfig,
  name: string,
  description: string,
  protocol: ArgvProtocol,
  mutating: boolean,
): CliAction {
  return {
    id: name,
    name,
    summary: description.split("\n")[0] || name,
    description,
    keywords: [],
    mutating,
    timeoutMs: config.timeout_ms,
    envRefGroups: config.env_ref_groups,
    params: [...protocol.flags, ...protocol.positionals].map(
      ({ name, description, required, schema }) => ({
        name,
        ...(description && { description }),
        required,
        schema,
      }),
    ),
    resultSchema: { type: "string" },
    declaredErrorCodes: [],
    protocol,
  };
}

function usageActions(
  spec: z.infer<typeof command>,
  config: InputConfig,
  base: Pick<ArgvProtocol, "command" | "commandStrategy"> & { prefix: readonly string[] },
  inherited = new Map<string, z.infer<typeof flag>>(),
): CliAction[] {
  if (spec.hide) return [];
  const flags = new Map(inherited);
  for (const f of spec.flags) flags.set(f.name, f);
  const globals = new Map([...flags].filter(([, f]) => f.global));
  const children = Object.values(spec.subcommands).flatMap((child) =>
    usageActions(child, config, base, globals),
  );
  if (!spec.full_cmd.length || spec.subcommand_required) return children;
  const name = spec.full_cmd.join(".");
  const args = spec.args.filter((arg) => !arg.hide);
  const requiresSeparator = args.some((arg) => arg.double_dash === "Required");
  // The Rex argv protocol supports a separator before the entire positional
  // section. A command with parameters on both sides needs a different model.
  if (requiresSeparator && args.some((arg) => arg.double_dash !== "Required")) {
    const included =
      config.selection?.include?.some((pattern) => new Bun.Glob(pattern).match(name)) ?? true;
    const excluded = config.selection?.exclude?.some((pattern) =>
      new Bun.Glob(pattern).match(name),
    );
    if (included && !excluded)
      throw new Error(`${name} requires positional arguments on both sides of --`);
    return children;
  }
  const positionals: ArgvPositionalSpec[] = args.map((a) => ({
    name: a.name,
    ...(a.help && { description: a.help }),
    required: Boolean(a.required && !a.default && !a.env && !a.required_unless?.length),
    variadic: Boolean(a.var),
    ...(a.default && { defaultValue: a.var ? a.default : a.default[0] }),
    schema: valueSchema(a, Boolean(a.var)),
  }));
  return [
    directAction(
      config,
      name,
      spec.help_long ?? spec.help ?? name,
      {
        command: base.command,
        ...(base.commandStrategy && { commandStrategy: base.commandStrategy }),
        kind: "argv",
        subcommandPath: [...base.prefix, ...spec.full_cmd],
        flags: [...flags.values()].flatMap((f) => flagSpec(f) ?? []),
        positionals,
        doubleDash: requiresSeparator,
        stdinMode: "none",
        stdoutIsJson: false,
      },
      spec.effect !== "read" ||
        [...flags.values()].some((f) => !f.hide && f.effect !== undefined && f.effect !== "read"),
    ),
    ...children,
  ];
}

const optionsSchema = z.strictObject({ usage_command: string.min(1).optional() });

export const usageLoader: SpecLoader<InputConfig> = {
  kind: "usage",
  async load(config, context) {
    const {
      command: executable,
      commandStrategy,
      argvPrefix,
    } = modelOptions({ ...config, command: config.command ?? "mise" }, context);
    const { usage_command: explicitUsage } = optionsSchema.parse(config.options ?? {});
    let usage = explicitUsage
      ? resolveExecutable(context.configDir, explicitUsage)
      : Bun.which("usage");
    if (!usage) {
      const dir = (
        await readTool([executable, "where", "usage@7.5.0"], context.cwd, config.timeout_ms)
      ).trim();
      usage = resolveExecutable(dir, "./usage");
    }
    await requireVersion([usage], "usage 7.5.0", context, config.timeout_ms);
    const prefix = argvPrefix ?? [];
    const stdout = await readTool(
      [usage, "generate", "json", "-f", "-"],
      context.cwd,
      config.timeout_ms,
      [executable, ...prefix, "usage"],
    );
    const doc = parseUsageDump(stdout);
    const actions = usageActions(doc.cmd, config, {
      command: executable,
      prefix,
      ...(commandStrategy && { commandStrategy }),
    });
    return {
      sourceKind: "usage",
      inputId: context.inputId,
      title: doc.name,
      version: "7.5.0",
      componentsSchemas: {},
      actions,
    };
  },
};
