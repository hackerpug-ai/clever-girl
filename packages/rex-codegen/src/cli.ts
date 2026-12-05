import { parseArgs } from "node:util";
import { createGenerator, type GenerationSummary } from "./engine.ts";
import { watchGenerator } from "./watch.ts";

function printSummary(summary: GenerationSummary): void {
  console.log(JSON.stringify(summary));
}

function printError(error: unknown): void {
  console.error(error instanceof Error ? error.message : String(error));
}

export async function runGeneratorCli(
  args: readonly string[],
  onInput?: (input: GenerationSummary["inputs"][number]) => void,
): Promise<void> {
  const inputArgs = args[0] === "generate" ? args.slice(1) : args;
  const { values } = parseArgs({
    args: [...inputArgs],
    options: {
      config: { type: "string", short: "c", default: "rex-codegen.toml" },
      check: { type: "boolean" },
      watch: { type: "boolean" },
      release: { type: "boolean" },
    },
  });
  if (values.check && values.watch) throw new Error("Use either --check or --watch");
  if (values.release && values.watch)
    throw new Error("Use --release with generate or --check, not --watch");
  const generator = createGenerator();
  if (!values.watch) {
    printSummary(
      await generator.generate(values.config, {
        check: values.check === true,
        release: values.release === true,
        ...(onInput && { onInput }),
      }),
    );
    return;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await watchGenerator(generator, values.config, printSummary, printError, controller.signal);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (import.meta.main) {
  const start = performance.now();
  const inputs: GenerationSummary["inputs"] = [];
  try {
    await runGeneratorCli(Bun.argv.slice(2), (timing) => inputs.push(timing));
  } catch (error) {
    printError(error);
    console.log(
      JSON.stringify({
        ok: false,
        pid: process.pid,
        elapsed_ms: performance.now() - start,
        inputs,
      }),
    );
    process.exitCode = 1;
  }
}
