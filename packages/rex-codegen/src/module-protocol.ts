import { z } from "zod";
import { pathToJsonPointer } from "./openrpc.ts";

export const MODULE_PROTOCOL_VERSION = "clever-girl-module/v1" as const;

export const ENV_VAR_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

const CONTROL_OR_NUL_PATTERN = /[\0\r\n]/;

function hasPathTraversalSegment(value: string): boolean {
  return value.split(/[/\\]/).includes("..");
}

export const EnvVarNameSchema = z
  .string()
  .regex(ENV_VAR_NAME_PATTERN, "Environment variable name must match ^[A-Z_][A-Z0-9_]*$");

export const EnvRefGroupSchema = z.array(EnvVarNameSchema).min(1);

const SafeTokenSchema = z
  .string()
  .min(1)
  .refine((value) => !CONTROL_OR_NUL_PATTERN.test(value), "Token must not contain NUL or CR/LF")
  .refine((value) => !value.startsWith("-"), 'Token must not start with "-"')
  .refine((value) => !hasPathTraversalSegment(value), 'Token must not contain ".." path traversal');

const SafePathSchema = z
  .string()
  .min(1)
  .refine((value) => !CONTROL_OR_NUL_PATTERN.test(value), "Path must not contain NUL or CR/LF");

// Validate entries before rebuilding the record so Zod cannot discard an own "__proto__" key.
const MethodEnvRefGroupsSchema = z
  .custom<Record<string, unknown>>(
    (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    "Expected object record",
  )
  .transform((value) => Object.entries(value))
  .pipe(z.array(z.tuple([z.string().min(1), z.array(EnvRefGroupSchema)])))
  .transform((entries) => Object.fromEntries(entries));

export const ModuleRequestSchema = z.strictObject({
  protocol: z.literal(MODULE_PROTOCOL_VERSION),
  mode: z.enum(["generate", "check"]),
  input_id: z.string().min(1),
  config_dir: SafePathSchema,
  release: z.boolean().default(false),
  module_config: z.record(z.string(), z.unknown()),
});

export type ModuleRequest = z.infer<typeof ModuleRequestSchema>;
export type ModuleRequestInput = z.input<typeof ModuleRequestSchema>;

export const ModuleServiceEntrySchema = z.strictObject({
  service_id: SafeTokenSchema,
  openrpc_path: SafePathSchema,
  command: SafeTokenSchema,
  argv_prefix: z
    .array(
      SafeTokenSchema.refine(
        (value) => !/[/\\]/.test(value),
        "Token must be a selector without path separators",
      ),
    )
    .max(1),
  env_ref_groups: z.array(EnvRefGroupSchema),
  method_env_ref_groups: MethodEnvRefGroupsSchema.optional(),
  watch_paths: z.array(SafePathSchema),
});

export type ModuleServiceEntry = z.infer<typeof ModuleServiceEntrySchema>;

export const ModuleResponseSchema = z
  .strictObject({
    protocol: z.literal(MODULE_PROTOCOL_VERSION),
    services: z.array(ModuleServiceEntrySchema).min(1),
    drifted_files: z.array(SafePathSchema).default([]),
  })
  .superRefine((response, ctx) => {
    const seenServiceIds = new Set<string>();
    const seenInvocations = new Set<string>();
    const commandCounts = new Map<string, number>();

    for (const entry of response.services) {
      const cmdKey = entry.command.toLowerCase();
      commandCounts.set(cmdKey, (commandCounts.get(cmdKey) ?? 0) + 1);
    }

    for (let i = 0; i < response.services.length; i += 1) {
      const entry = response.services[i];
      if (entry === undefined) continue;

      if (seenServiceIds.has(entry.service_id)) {
        ctx.addIssue({
          code: "custom",
          path: ["services", i, "service_id"],
          message: `Duplicate service_id "${entry.service_id}"`,
        });
      } else {
        seenServiceIds.add(entry.service_id);
      }

      const cmdKey = entry.command.toLowerCase();
      const invocationKey = JSON.stringify([cmdKey, ...entry.argv_prefix]);
      if (seenInvocations.has(invocationKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["services", i, "argv_prefix"],
          message: `Duplicate CLI invocation selector for command "${entry.command}"`,
        });
      } else {
        seenInvocations.add(invocationKey);
      }

      if ((commandCounts.get(cmdKey) ?? 0) > 1 && entry.argv_prefix.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["services", i, "argv_prefix"],
          message:
            "Bundled multi-service responses sharing a command must provide a non-empty argv_prefix selector",
        });
      }
    }
  });

export type ModuleResponse = z.infer<typeof ModuleResponseSchema>;
export type ModuleResponseInput = z.input<typeof ModuleResponseSchema>;

export interface ModuleProtocolIssue {
  readonly pointer: string;
  readonly code: string;
  readonly message: string;
}

export class ModuleProtocolError extends Error {
  readonly issues: readonly ModuleProtocolIssue[];

  constructor(kind: "request" | "response", issues: readonly ModuleProtocolIssue[]) {
    const formatted = issues.map((issue) => `${issue.pointer}: ${issue.message}`).join("\n");
    super(`Invalid clever-girl-module/v1 ${kind}:\n${formatted}`);
    this.name = "ModuleProtocolError";
    this.issues = issues;
  }
}

function mapZodIssues(error: z.ZodError): ModuleProtocolIssue[] {
  const issues: ModuleProtocolIssue[] = [];
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        issues.push({
          pointer: pathToJsonPointer([...issue.path, key]),
          code: "unknown_key",
          message: `Unknown property "${key}" is not allowed`,
        });
      }
      continue;
    }
    issues.push({
      pointer: pathToJsonPointer(issue.path),
      code: issue.code,
      message: issue.message,
    });
  }
  return issues;
}

export function parseModuleRequest(input: unknown): ModuleRequest {
  const parsed = ModuleRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new ModuleProtocolError("request", mapZodIssues(parsed.error));
  }
  return parsed.data;
}

export function parseModuleResponse(input: unknown): ModuleResponse {
  const parsed = ModuleResponseSchema.safeParse(input);
  if (!parsed.success) {
    throw new ModuleProtocolError("response", mapZodIssues(parsed.error));
  }
  return parsed.data;
}
