import { type FSWatcher, watch } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { inputWatchPaths, readGeneratorConfig } from "./config.ts";
import type { GenerationSummary, Generator } from "./engine.ts";

export async function watchGenerator(
  generator: Generator,
  configPath: string,
  report: (summary: GenerationSummary) => void,
  reportError: (error: unknown) => void,
  signal: AbortSignal,
): Promise<void> {
  configPath = resolve(configPath);
  const dir = dirname(configPath);
  let config = await readGeneratorConfig(configPath);
  let current: Awaited<ReturnType<Generator["run"]>> | undefined;
  const watchers = new Map<string, FSWatcher>();
  const pending = new Set<string>();
  let dependencies = new Map<string, Set<string> | null>();
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  function track(fullPaths: readonly string[], id: string | null, next: typeof dependencies) {
    for (const path of fullPaths) {
      if (id === null) next.set(path, null);
      else if (next.get(path) !== null) {
        const inputs = next.get(path) ?? new Set<string>();
        inputs.add(id);
        next.set(path, inputs);
      }
    }
  }
  function syncWatchers() {
    const next = new Map<string, Set<string> | null>([[configPath, null]]);
    track(
      config.watch.paths.map((path) => resolve(dir, path)),
      null,
      next,
    );
    track(current?.basePaths ?? [], null, next);
    for (const [id, input] of Object.entries(config.inputs)) {
      track(inputWatchPaths(configPath, input), id, next);
      track(current?.loaded.get(id)?.watchPaths ?? [], id, next);
    }
    const dirs = new Set([...next.keys()].map(dirname));
    for (const parent of dirs) {
      if (watchers.has(parent)) continue;
      const watcher = watch(parent, (_event, name) => {
        for (const path of dependencies.keys()) {
          if (dirname(path) === parent && (name === null || basename(path) === name)) {
            pending.add(path);
          }
        }
        schedule();
      });
      watcher.on("error", reportError);
      watchers.set(parent, watcher);
    }
    dependencies = next;
    for (const [parent, watcher] of watchers) {
      if (dirs.has(parent)) continue;
      watcher.close();
      watchers.delete(parent);
    }
  }
  function schedule() {
    if (!ready || running || !pending.size || signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = processChanges()
        .catch(reportError)
        .finally(() => {
          running = undefined;
          schedule();
        });
    }, config.watch.debounce_ms);
  }
  async function processChanges() {
    const paths = [...pending];
    pending.clear();
    const reload = paths.includes(configPath);
    const all = paths.some((path) => dependencies.get(path) === null);
    if (reload) {
      config = await readGeneratorConfig(configPath);
      current = undefined;
      syncWatchers();
    }
    const affected = new Set(paths.flatMap((path) => [...(dependencies.get(path) ?? [])]));
    current = await generator.run(
      configPath,
      config,
      all || !current ? {} : { affected, cache: current.loaded },
    );
    syncWatchers();
    report(current.summary);
  }

  try {
    syncWatchers();
    current = await generator.run(configPath, config);
    syncWatchers();
    report(current.summary);
    ready = true;
    schedule();
    if (!signal.aborted) {
      await new Promise<void>((done) =>
        signal.addEventListener("abort", () => done(), { once: true }),
      );
    }
  } finally {
    clearTimeout(timer);
    await running;
    for (const watcher of watchers.values()) watcher.close();
  }
}
