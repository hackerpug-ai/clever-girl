import { z } from "zod";
import { type ClientRegistry, callServiceOperation, createClientRegistry } from "./client.ts";
import type { ResolvedServiceConfig } from "./config.ts";
import type {
  NormalizedOperation,
  NormalizedOperationTransport,
  NormalizedServiceContract,
} from "./contract.ts";
import type { JsonSchemaLike } from "./from-lua.ts";

/**
 * Runtime entry for a compiled client program.
 *
 * The program is started with the service's uuid and the operation's name, reads
 * the arguments as JSON on stdin, picks the service by uuid, repairs Lua's empty
 * tables, validates input and output with Zod, and prints the service's reply as
 * JSON on stdout. Failures print one JSON error on stderr and exit non-zero.
 */

export type RuntimeOperationSpec = {
  readonly name: string;
  readonly actionName: string;
  readonly mutating: boolean;
  readonly transport: NormalizedOperationTransport;
  readonly inputJsonSchema: JsonSchemaLike;
  readonly outputJsonSchema?: JsonSchemaLike;
};

export type RuntimeServiceSpec = {
  readonly service: ResolvedServiceConfig;
  readonly operations: readonly RuntimeOperationSpec[];
};

export type RuntimeProgramSpec = {
  readonly userAgent: string;
  readonly services: readonly RuntimeServiceSpec[];
};

export type RuntimeFailureJson = {
  readonly ok: false;
  readonly error: string;
  readonly reason?: string;
  readonly status?: number;
  readonly issues?: readonly { readonly code: string; readonly field: string }[];
  readonly validationIssues?: readonly { readonly path: string; readonly message: string }[];
};

const MAX_STDIN_BYTES = 16 * 1024 * 1024;

function toZodSchema(schema: JsonSchemaLike | undefined): z.ZodType {
  if (schema === undefined) return z.unknown();
  try {
    return z.fromJSONSchema(schema as never);
  } catch {
    return z.unknown();
  }
}

function toOperation(spec: RuntimeOperationSpec): NormalizedOperation {
  const outputSchema =
    spec.outputJsonSchema === undefined ? undefined : toZodSchema(spec.outputJsonSchema);
  return {
    name: spec.name,
    actionName: spec.actionName,
    title: spec.name,
    description: spec.name,
    keywords: spec.name,
    mutating: spec.mutating,
    transport: spec.transport,
    inputSchema: toZodSchema(spec.inputJsonSchema),
    ...(outputSchema !== undefined ? { outputSchema } : {}),
  };
}

function toContract(spec: RuntimeServiceSpec): NormalizedServiceContract {
  return {
    interface: spec.service.interface,
    operations: spec.operations.map(toOperation),
  };
}

export function createRuntimeRegistry(spec: RuntimeProgramSpec): ClientRegistry {
  return createClientRegistry({
    services: spec.services.map((serviceSpec) => ({
      config: serviceSpec.service,
      contract: toContract(serviceSpec),
    })),
  });
}

function writeError(error: RuntimeFailureJson): void {
  process.stderr.write(`${JSON.stringify(error)}\n`);
}

async function readStdinText(): Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    total += chunk.length;
    if (total > MAX_STDIN_BYTES) return { ok: false };
    chunks.push(chunk);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

function parseInput(
  text: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false };
  }
}

/**
 * Runs one call. `argv` defaults to `Bun.argv`; the recognized shape is
 * `[runtime, "call", uuid, operation]` (the `call` word is optional).
 */
export async function runRuntimeProgram(
  spec: RuntimeProgramSpec,
  argv: readonly string[] = Bun.argv,
): Promise<number> {
  const args = argv.slice(2);
  if (args[0] === "call") args.shift();
  const serviceUuid = args[0];
  const operationName = args[1];
  if (serviceUuid === undefined || operationName === undefined) {
    writeError({ ok: false, error: "invalid_request", reason: "missing_arguments" });
    return 1;
  }

  const stdin = await readStdinText();
  if (!stdin.ok) {
    writeError({ ok: false, error: "invalid_request", reason: "request_too_large" });
    return 1;
  }
  const input = parseInput(stdin.text);
  if (!input.ok) {
    writeError({ ok: false, error: "invalid_request", reason: "invalid_json" });
    return 1;
  }

  const registry = createRuntimeRegistry(spec);
  let result: Awaited<ReturnType<typeof callServiceOperation>>;
  try {
    result = await callServiceOperation(registry, serviceUuid, operationName, input.value, {
      userAgent: spec.userAgent,
    });
  } catch {
    writeError({ ok: false, error: "runtime_failure", reason: "unexpected_error" });
    return 1;
  }

  if (result.ok) {
    process.stdout.write(`${JSON.stringify(result.data ?? null)}\n`);
    return 0;
  }

  writeError({
    ok: false,
    error: result.error,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
    ...(result.status !== undefined ? { status: result.status } : {}),
    ...(result.issues !== undefined
      ? { issues: result.issues.map((issue) => ({ code: issue.code, field: issue.field })) }
      : {}),
    ...(result.validationIssues !== undefined ? { validationIssues: result.validationIssues } : {}),
  });
  return 1;
}
