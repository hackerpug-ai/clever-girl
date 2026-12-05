import { resolve } from "node:path";
import { z } from "zod";
import type { InputConfig } from "../config.ts";
import type { ArgvFlagSpec, ArgvPositionalSpec, CliAction } from "../model.ts";
import type { JsonSchema } from "../openrpc.ts";
import type { SpecLoader } from "../registry.ts";
import { modelOptions } from "./openrpc.ts";
import { directAction, parseDump, readTool, requireVersion } from "./usage.ts";

const string = z.string();
const strings = z.array(string);
const bool = z.boolean();
const integer = z.number().int().nonnegative();
const nullableString = string.nullable();
const token = string.regex(/^[\p{L}_][\p{L}\p{N}_-]*$/u);

// Just 1.59.0 serializes expressions as strings or tagged positional arrays.
type Expression = string | [string, ...(Expression | null)[]];
const expression: z.ZodType<Expression> = z.lazy(() => {
  const binary = z.enum(["and", "or", "==", "!=", "=~", "!~", "concatenate", "list-concatenate"]);
  return z.union([
    string,
    z.tuple([binary, expression, expression]),
    z.tuple([z.literal("assert"), expression, expression.nullable()]),
    z.tuple([z.enum(["evaluate", "variable"]), string]),
    z.tuple([z.literal("call"), string]).rest(expression),
    z.tuple([z.literal("if"), expression, expression, expression.nullable()]),
    z.tuple([z.literal("format"), string]).rest(expression),
    z.tuple([z.literal("join"), expression.nullable(), expression]),
    z.tuple([z.literal("list")]).rest(expression),
    z.tuple([z.literal("not"), expression]),
  ]);
});

const interpreter = z.strictObject({ command: string, arguments: strings });
const argumentAttribute = z.strictObject({
  help: nullableString,
  long: nullableString,
  max: integer.nullable(),
  min: integer.nullable(),
  name: string,
  pattern: strings.nullable(),
  short: nullableString,
  value: expression.nullable(),
});
const unitAttribute = z.enum([
  "android",
  "default",
  "dragonfly",
  "exit-message",
  "freebsd",
  "linux",
  "macos",
  "netbsd",
  "no-cd",
  "no-exit-message",
  "no-quiet",
  "openbsd",
  "parallel",
  "positional-arguments",
  "private",
  "shell",
  "unix",
  "windows",
]);
const valueAttribute = z
  .strictObject({
    arg: argumentAttribute.optional(),
    cache: z
      .strictObject({
        environment: expression.nullable(),
        extra: expression.nullable(),
        inputs: expression.nullable(),
        outputs: expression.nullable(),
      })
      .optional(),
    confirm: expression.nullable().optional(),
    continue: z.array(z.enum(["SIGHUP", "SIGINFO", "SIGINT", "SIGQUIT", "SIGTERM"])).optional(),
    doc: expression.nullable().optional(),
    env: z.tuple([expression, expression]).optional(),
    extension: string.optional(),
    group: string.optional(),
    metadata: strings.optional(),
    script: interpreter.nullable().optional(),
    timestamp: expression.nullable().optional(),
    "working-directory": expression.optional(),
  })
  .refine((item) => Object.keys(item).length === 1, "Expected exactly one attribute variant");
const attributes = z.array(z.union([unitAttribute, valueAttribute]));
const parameter = z.strictObject({
  default: expression.nullable(),
  export: bool,
  flag: bool,
  help: nullableString,
  kind: z.enum(["singular", "plus", "star"]),
  long: nullableString,
  max: integer.nullable(),
  min: integer.nullable(),
  multiple: bool,
  name: token,
  pattern: strings.nullable(),
  short: nullableString,
  value: expression.nullable(),
});
const recipe = z.strictObject({
  attributes,
  body: z.array(z.array(z.union([string, z.array(expression)]))),
  dependencies: z.array(
    z.strictObject({ recipe: string, arguments: z.array(expression), star: string.nullable() }),
  ),
  doc: nullableString,
  name: token,
  parameters: z.array(parameter),
  priors: integer,
  private: bool,
  quiet: bool,
  namepath: string,
  shebang: bool,
});
const settings = z.strictObject({
  allow_duplicate_recipes: bool,
  allow_duplicate_variables: bool,
  default_list: bool,
  default_script: bool,
  dotenv_command: strings,
  dotenv_filename: nullableString,
  dotenv_load: bool,
  dotenv_override: bool,
  dotenv_path: nullableString,
  dotenv_required: bool,
  export: bool,
  fallback: bool,
  guards: bool,
  ignore_comments: bool,
  indentation: nullableString,
  lazy: bool,
  lists: bool,
  no_cd: bool,
  no_exit_message: bool,
  positional_arguments: bool,
  quiet: bool,
  shell: interpreter.nullable(),
  tempdir: nullableString,
  unstable: bool,
  windows_powershell: bool,
  windows_shell: interpreter.nullable(),
  working_directory: nullableString,
});
const dump = z.strictObject({
  assignments: z.record(
    string,
    z.strictObject({ eager: bool, export: bool, name: string, private: bool, value: expression }),
  ),
  first: nullableString,
  doc: nullableString,
  groups: strings,
  module_path: string,
  get modules() {
    return z.record(token, dump);
  },
  aliases: z.record(string, z.strictObject({ attributes, name: token, target: string })),
  recipes: z.record(token, recipe),
  settings,
  source: string,
  unexports: strings,
  warnings: z.array(z.strictObject({ message: string })),
});

export function parseJustDump(stdout: string) {
  return parseDump(dump, stdout, "just 1.59.0");
}

function parameterSchema(p: z.infer<typeof parameter>, multiple: boolean): JsonSchema {
  const scalar: JsonSchema = {
    type: "string",
    ...(p.pattern?.length && {
      anyOf: p.pattern.map((pattern) => ({ type: "string", pattern: `^(?:${pattern})$` })),
    }),
  };
  if (!multiple) return { ...scalar, ...(typeof p.default === "string" && { default: p.default }) };
  const minimum = p.min ?? (p.kind === "plus" ? 1 : 0);
  return {
    type: "array",
    items: scalar,
    minItems: minimum,
    ...(p.max !== null && { maxItems: p.max }),
  };
}

function recipeArgs(parameters: z.infer<typeof parameter>[]) {
  const flags: ArgvFlagSpec[] = [];
  const positionals: ArgvPositionalSpec[] = [];
  for (const p of parameters) {
    const named = p.long !== null || p.short !== null;
    const multiple = p.kind !== "singular" || p.multiple;
    const required = p.default === null && !p.flag && p.kind !== "star" && p.min !== 0;
    const common = {
      name: p.name,
      ...(p.help && { description: p.help }),
      required,
      ...(p.default !== null && { defaultValue: p.default }),
    };
    if (named) {
      flags.push({
        ...common,
        ...(p.long && { long: `--${p.long}` }),
        ...(p.short && { short: `-${p.short}` }),
        style: p.flag ? "bool-only" : "separate",
        repeatable: multiple,
        schema: p.flag ? { type: "boolean" } : parameterSchema(p, multiple),
      });
    } else {
      positionals.push({ ...common, variadic: multiple, schema: parameterSchema(p, multiple) });
    }
  }
  return { flags, positionals };
}

export const justLoader: SpecLoader<InputConfig> = {
  kind: "just",
  async load(config, context) {
    const { command, commandStrategy, argvPrefix } = modelOptions(
      { ...config, command: config.command ?? "just" },
      context,
    );
    const path = resolve(context.configDir, config.path ?? "justfile");
    const argv = [command, ...(argvPrefix ?? [])];
    await requireVersion(argv, "just 1.59.0", context, config.timeout_ms);
    const stdout = await readTool(
      [...argv, "--justfile", path, "--dump", "--dump-format", "json"],
      context.cwd,
      config.timeout_ms,
    );
    const doc = parseJustDump(stdout);
    function actions(spec: z.infer<typeof dump>, modules: string[]): CliAction[] {
      const recipes = Object.values(spec.recipes)
        .filter((r) => !r.private)
        .map((r) => {
          const recipePath = [...modules, r.name];
          const name = recipePath.join(".");
          return directAction(
            config,
            name,
            r.doc ?? name,
            {
              kind: "argv",
              command,
              ...(commandStrategy && { commandStrategy }),
              subcommandPath: [...(argvPrefix ?? []), "--justfile", path, recipePath.join("::")],
              ...recipeArgs(r.parameters),
              doubleDash: false,
              stdinMode: "none",
              stdoutIsJson: false,
            },
            true,
          );
        });
      return recipes.concat(
        Object.entries(spec.modules).flatMap(([name, child]) => actions(child, [...modules, name])),
      );
    }
    return {
      sourceKind: "just",
      inputId: context.inputId,
      title: "just",
      version: "1.59.0",
      actions: actions(doc, []),
      componentsSchemas: {},
    };
  },
};
