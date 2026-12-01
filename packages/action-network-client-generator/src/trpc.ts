import { z } from "zod";
import type {
  NormalizedOperation,
  NormalizedServiceContract,
  TrpcProcedureKind,
} from "./contract.ts";

/**
 * tRPC v11 router reader (the default interface).
 *
 * A router's procedures are read from `router._def.procedures`; each procedure's
 * `_def.type`, `_def.inputs`, `_def.output` and `_def.meta` carry everything the
 * generator needs. Subscriptions are not generated in v0.1.0.
 */

type TrpcProcedureDefLike = {
  readonly type?: unknown;
  readonly inputs?: unknown;
  readonly output?: unknown;
  readonly meta?: unknown;
};

type TrpcProcedureLike = {
  readonly _def?: TrpcProcedureDefLike;
};

export type TrpcRouterLike = {
  readonly _def?: {
    readonly procedures?: Readonly<Record<string, unknown>>;
  };
};

export type InspectTrpcRouterOptions = {
  /** Prefix for generated Rex action names, e.g. `identity` -> `identity_health`. */
  readonly actionPrefix?: string;
};

const ACTION_SEGMENT_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const MAX_ACTION_SEGMENT_LENGTH = 64;

function isZodType(value: unknown): value is z.ZodType {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { safeParse?: unknown; _zod?: unknown };
  return typeof candidate.safeParse === "function" && typeof candidate._zod === "object";
}

function isProcedure(value: unknown): value is TrpcProcedureLike {
  if (typeof value !== "object" && typeof value !== "function") return false;
  return value !== null && "_def" in value;
}

function readMetaString(meta: unknown, key: string): string | undefined {
  if (typeof meta !== "object" || meta === null) return undefined;
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function humanizeProcedureName(name: string): string {
  const words = name
    .replace(/[._-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return name;
  return words
    .map((word, index) =>
      index === 0
        ? `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`
        : word.toLowerCase(),
    )
    .join(" ");
}

/** Deterministic Rex action name segment: lowercase letters, digits and single `_`. */
export function actionNameSegment(name: string): string {
  const slug = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_ACTION_SEGMENT_LENGTH)
    .replace(/_+$/g, "");
  return slug.length > 0 ? slug : "operation";
}

function combineInputSchema(inputs: readonly unknown[]): z.ZodType {
  const schemas = inputs.filter(isZodType);
  if (schemas.length === 0) return z.unknown();
  let combined = schemas[0] as z.ZodType;
  for (const schema of schemas.slice(1)) {
    combined = z.intersection(combined, schema);
  }
  return combined;
}

function describeProcedure(
  procedureName: string,
  procedure: TrpcProcedureLike,
  actionPrefix: string | undefined,
): NormalizedOperation | null {
  const def = procedure._def;
  if (def === undefined) {
    throw new Error(`tRPC procedure ${procedureName} has no _def`);
  }
  const rawType = def.type;
  if (rawType === "subscription") return null;
  if (rawType !== "query" && rawType !== "mutation") {
    throw new Error(`tRPC procedure ${procedureName} has unsupported type ${String(rawType)}`);
  }
  const procedureType: TrpcProcedureKind = rawType;

  const meta = def.meta;
  const title = readMetaString(meta, "title") ?? humanizeProcedureName(procedureName);
  const description = readMetaString(meta, "description") ?? title;
  const keywords = readMetaString(meta, "keywords") ?? procedureName;
  const metaActionName = readMetaString(meta, "actionName");
  const segment = metaActionName !== undefined ? actionNameSegment(metaActionName) : undefined;
  const baseName = segment ?? actionNameSegment(procedureName);
  const actionName =
    actionPrefix !== undefined && actionPrefix.length > 0
      ? `${actionPrefix}_${baseName}`
      : baseName;
  if (!ACTION_SEGMENT_PATTERN.test(actionName)) {
    throw new Error(`Invalid Rex action name generated for tRPC procedure ${procedureName}`);
  }

  const inputSchema = combineInputSchema(Array.isArray(def.inputs) ? def.inputs : []);
  const outputSchema = isZodType(def.output) ? def.output : undefined;

  return {
    name: procedureName,
    actionName,
    title,
    description,
    keywords,
    mutating: procedureType === "mutation",
    transport: { interface: "trpc", procedure: procedureName, procedureType },
    inputSchema,
    ...(outputSchema !== undefined ? { outputSchema } : {}),
  };
}

/**
 * Reads a tRPC v11 router into the normalized contract the generator and client use.
 * Procedures are returned in the router's own declaration order; subscriptions are skipped.
 */
export function inspectTrpcRouter(
  router: TrpcRouterLike,
  options: InspectTrpcRouterOptions = {},
): NormalizedServiceContract {
  const procedures = router?._def?.procedures;
  if (typeof procedures !== "object" || procedures === null) {
    throw new Error("Expected a tRPC v11 router with _def.procedures");
  }
  const actionPrefix = options.actionPrefix;
  const operations: NormalizedOperation[] = [];
  for (const procedureName of Object.keys(procedures)) {
    const procedure = procedures[procedureName];
    if (!isProcedure(procedure)) {
      throw new Error(`tRPC procedure ${procedureName} is not a procedure object`);
    }
    const described = describeProcedure(procedureName, procedure, actionPrefix);
    if (described !== null) operations.push(described);
  }
  if (operations.length === 0) {
    throw new Error("tRPC router declares no query or mutation procedures");
  }
  return { interface: "trpc", operations };
}
