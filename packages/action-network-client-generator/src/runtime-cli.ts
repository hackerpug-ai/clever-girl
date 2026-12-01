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

/** Everything one call prints, and its exit code. */
type ProgramOutput = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

function failure(error: RuntimeFailureJson): ProgramOutput {
  return { exitCode: 1, stdout: "", stderr: `${JSON.stringify(error)}\n` };
}

function parseArguments(argv: readonly string[]): {
  readonly serviceUuid: string | undefined;
  readonly operationName: string | undefined;
} {
  const args = argv.slice(2);
  if (args[0] === "call") args.shift();
  return { serviceUuid: args[0], operationName: args[1] };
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

async function runCall(spec: RuntimeProgramSpec, argv: readonly string[]): Promise<ProgramOutput> {
  const { serviceUuid, operationName } = parseArguments(argv);
  if (serviceUuid === undefined || operationName === undefined) {
    return failure({ ok: false, error: "invalid_request", reason: "missing_arguments" });
  }

  const stdin = await readStdinText();
  if (!stdin.ok) {
    return failure({ ok: false, error: "invalid_request", reason: "request_too_large" });
  }
  const input = parseInput(stdin.text);
  if (!input.ok) {
    return failure({ ok: false, error: "invalid_request", reason: "invalid_json" });
  }

  const registry = createRuntimeRegistry(spec);
  let result: Awaited<ReturnType<typeof callServiceOperation>>;
  try {
    result = await callServiceOperation(registry, serviceUuid, operationName, input.value, {
      userAgent: spec.userAgent,
    });
  } catch {
    return failure({ ok: false, error: "runtime_failure", reason: "unexpected_error" });
  }

  if (result.ok) {
    return { exitCode: 0, stdout: `${JSON.stringify(result.data ?? null)}\n`, stderr: "" };
  }

  return failure({
    ok: false,
    error: result.error,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
    ...(result.status !== undefined ? { status: result.status } : {}),
    ...(result.issues !== undefined
      ? { issues: result.issues.map((issue) => ({ code: issue.code, field: issue.field })) }
      : {}),
    ...(result.validationIssues !== undefined ? { validationIssues: result.validationIssues } : {}),
  });
}

/**
 * Runs one call in this process. `argv` defaults to `Bun.argv`; the recognized shape is
 * `[runtime, "call", uuid, operation]` (the `call` word is optional).
 */
export async function runRuntimeProgram(
  spec: RuntimeProgramSpec,
  argv: readonly string[] = Bun.argv,
): Promise<number> {
  const { exitCode, stdout, stderr } = await runCall(spec, argv);
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  return exitCode;
}

/** Marks the helper. It counts only together with the private channel to the program. */
const HELPER_VARIABLE = "ACTION_NETWORK_CLIENT_HELPER";

/**
 * Runs one call in a helper, which is a copy of this program, for a compiled program.
 *
 * When a compressed reply is corrupt, Bun prints a line of its own to stderr, and no
 * setting turns that off. The helper's stderr is discarded. It writes a reply straight
 * to this program's stdout, and sends an error over a private channel instead.
 */
export async function runCompiledProgram(spec: RuntimeProgramSpec): Promise<number> {
  if (process.env[HELPER_VARIABLE] === "1" && process.send !== undefined) return runHelper(spec);

  // A program that was not compiled runs as `bun <script>`.
  const script = Bun.main.startsWith("/$bunfs/") ? [] : [Bun.main];
  let error: string | undefined;
  let helper: Bun.Subprocess;
  try {
    helper = Bun.spawn([process.execPath, ...script, ...Bun.argv.slice(2)], {
      env: { ...process.env, [HELPER_VARIABLE]: "1" },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "ignore",
      ipc(message, sender) {
        error = String(message);
        sender.send("received");
      },
    });
  } catch {
    // No second process can start, and nothing has been read or sent yet.
    return runRuntimeProgram(spec);
  }
  if ((await helper.exited) === 0) return 0;
  process.stderr.write(error ?? lostHelper(spec).stderr);
  return 1;
}

async function runHelper(spec: RuntimeProgramSpec): Promise<number> {
  // The channel closes when the program ends. Nothing may be sent or changed after that.
  const stop = () => process.exit(1);
  process.on("disconnect", stop);
  const { exitCode, stdout, stderr } = await runCall(spec, Bun.argv);
  if (stderr !== "") {
    // Exiting before the program has the error would lose it.
    const received = new Promise((resolve) => process.once("message", resolve));
    process.send?.(stderr);
    await received;
  }
  process.off("disconnect", stop);
  process.disconnect?.();
  process.stdout.write(stdout);
  return exitCode;
}

/** The helper died before it reported a result, so its request may have been sent. */
function lostHelper(spec: RuntimeProgramSpec): ProgramOutput {
  const { serviceUuid, operationName } = parseArguments(Bun.argv);
  const operation = spec.services
    .find((entry) => entry.service.uuid === serviceUuid)
    ?.operations.find((entry) => entry.name === operationName);
  if (operation === undefined) {
    return failure({ ok: false, error: "runtime_failure", reason: "unexpected_error" });
  }
  return failure(
    operation.mutating
      ? { ok: false, error: "unknown_outcome", reason: "connection_lost_after_send" }
      : { ok: false, error: "service_unavailable", reason: "network_error" },
  );
}
