import { z } from "zod";
import type { JsonSchemaLike } from "./from-lua.ts";

/**
 * Compiled program Zod <-> JSON Schema round trip.
 *
 * At build time `toProgramJsonSchema` turns a Zod schema into deterministic JSON Schema
 * (without `$schema` metadata, with sorted keys) for both the embedded program spec and
 * Rex Lua action arguments. At program startup `fromProgramJsonSchema` turns an embedded
 * schema back into a Zod validator, falling back to `z.unknown()` when conversion fails.
 */

function stripJsonSchemaMeta(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stripJsonSchemaMeta(item));
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (key === "$schema") continue;
    const entry = record[key];
    if (entry !== undefined && entry !== null) out[key] = stripJsonSchemaMeta(entry);
  }
  return out;
}

/** Converts a Zod schema into deterministic JSON Schema for program embedding or Lua args. */
export function toProgramJsonSchema(
  schema: z.ZodType,
  io: "input" | "output" = "input",
): Record<string, unknown> {
  const raw: unknown = z.toJSONSchema(schema, { io });
  const stripped = stripJsonSchemaMeta(raw);
  if (typeof stripped !== "object" || stripped === null || Array.isArray(stripped)) {
    return { type: "object", properties: {} };
  }
  return stripped as Record<string, unknown>;
}

/** Reconstructs a Zod validator from an embedded program JSON Schema, falling back to `z.unknown()`. */
export function fromProgramJsonSchema(schema: JsonSchemaLike | undefined): z.ZodType {
  if (schema === undefined) return z.unknown();
  try {
    return z.fromJSONSchema(schema as never);
  } catch {
    return z.unknown();
  }
}
