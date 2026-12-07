import { createHash } from "node:crypto";
import { type BigIntStats, type FSWatcher, watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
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
  const POLL_INTERVAL_MS = 500;
  type Identity = { stamp: string; hash: string };
  function stampOf(info: BigIntStats | null): string {
    return info ? `${info.isFile() ? "f" : "o"}:${info.size}:${info.mtimeNs}` : "missing";
  }
  function hashBytes(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
  }
  async function fileIdentity(path: string, hashContent = true): Promise<Identity> {
    try {
      const info = await stat(path, { bigint: true });
      const stamp = stampOf(info);
      if (!hashContent || !info.isFile()) return { stamp, hash: "" };
      return {
        stamp,
        hash: hashBytes(await readFile(path)),
      };
    } catch {
      return { stamp: "missing", hash: "" };
    }
  }
  function sameIdentity(a: Identity | undefined, b: Identity): boolean {
    return a !== undefined && a.stamp === b.stamp && a.hash === b.hash;
  }

  configPath = resolve(configPath);
  const dir = dirname(configPath);
  const identities = new Map<string, Identity>();
  identities.set(configPath, await fileIdentity(configPath));
  let config = await readGeneratorConfig(configPath);
  let current: Awaited<ReturnType<Generator["run"]>> | undefined;
  const watchers = new Map<string, FSWatcher>();
  const pending = new Set<string>();
  let dependencies = new Map<string, Set<string> | null>();
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let polling: Promise<void> | undefined;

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
  function configBasePaths(): string[] {
    const paths: string[] = [];
    for (const spec of Object.values(config.generates)) {
      if (
        spec.preset !== "near-source" &&
        spec.preset !== "per-input" &&
        spec.preset !== "per-group" &&
        spec.preset_config?.base_lua
      ) {
        paths.push(resolve(dir, spec.preset_config.base_lua));
      }
    }
    return paths;
  }
  async function capturePreRunIdentities(): Promise<Map<string, Identity>> {
    const snapshot = new Map<string, Identity>();
    for (const input of Object.values(config.inputs)) {
      const sources = [
        input.source?.path,
        input.module_config?.source?.path,
        ...Object.values(input.module_config?.services ?? {}).map(
          (service) => service.source?.path,
        ),
      ];
      for (const source of sources) {
        if (!source) continue;
        const full = resolve(dir, source);
        if (!identities.has(full) && !snapshot.has(full)) {
          snapshot.set(full, await fileIdentity(full));
        }
      }
    }
    return snapshot;
  }
  async function syncWatchers(
    preRun?: ReadonlyMap<string, Identity>,
    consumed?: ReadonlyMap<string, Identity>,
  ) {
    const next = new Map<string, Set<string> | null>([[configPath, null]]);
    track(
      config.watch.paths.map((path) => resolve(dir, path)),
      null,
      next,
    );
    track(configBasePaths(), null, next);
    track(current?.basePaths ?? [], null, next);
    for (const [id, input] of Object.entries(config.inputs)) {
      track(inputWatchPaths(configPath, input), id, next);
      if (input.loader === "just" && !input.path) track([resolve(dir, "justfile")], id, next);
      track(current?.loaded.get(id)?.watchPaths ?? [], id, next);
    }
    for (const path of identities.keys()) {
      if (!next.has(path)) identities.delete(path);
    }
    for (const path of next.keys()) {
      if (!identities.has(path)) {
        const prior = consumed?.get(path) ?? preRun?.get(path);
        identities.set(path, prior ?? (await fileIdentity(path)));
        if (prior) pending.add(path);
      }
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
  // ponytail: ceiling is one stat per watched path every 500 ms; a change that
  // keeps size and mtime after startup is seen only through an event or the startup check.
  function schedulePoll() {
    if (signal.aborted) return;
    pollTimer = setTimeout(() => {
      polling = pollStamps()
        .catch(reportError)
        .finally(() => {
          polling = undefined;
          schedulePoll();
        });
    }, POLL_INTERVAL_MS);
  }
  async function pollStamps() {
    if (!ready || running || signal.aborted) return;
    let queued = false;
    for (const path of [...dependencies.keys()]) {
      if (running || signal.aborted) return;
      if (pending.has(path)) continue;
      const { stamp } = await fileIdentity(path, false);
      const stored = identities.get(path);
      if (stored && stamp !== stored.stamp) {
        pending.add(path);
        queued = true;
      }
    }
    if (queued) schedule();
  }
  async function consumingRun(options: Parameters<Generator["run"]>[2] = {}) {
    const preRun = await capturePreRunIdentities();
    const consumed = new Map<string, Identity>();
    const result = await generator.run(configPath, config, {
      ...options,
      onRead(path, info, bytes) {
        if (!consumed.has(path)) {
          consumed.set(path, { stamp: stampOf(info), hash: hashBytes(bytes) });
        }
      },
    });
    current = result;
    await syncWatchers(preRun, consumed);
    for (const [path, identity] of consumed) {
      if (dependencies.has(path)) identities.set(path, identity);
    }
    return result;
  }
  async function processChanges() {
    const paths = [...pending];
    pending.clear();
    const changed: string[] = [];
    for (const path of paths) {
      if (!dependencies.has(path)) continue;
      const identity = await fileIdentity(path);
      if (sameIdentity(identities.get(path), identity)) continue;
      identities.set(path, identity);
      changed.push(path);
    }
    if (!changed.length) return;
    const reload = changed.includes(configPath);
    const all = changed.some((path) => dependencies.get(path) === null);
    if (reload) {
      identities.set(configPath, await fileIdentity(configPath));
      config = await readGeneratorConfig(configPath);
      current = undefined;
      await syncWatchers();
    }
    const affected = new Set(changed.flatMap((path) => [...(dependencies.get(path) ?? [])]));
    try {
      report(
        (await consumingRun(all || !current ? {} : { affected, cache: current.loaded })).summary,
      );
    } catch (error) {
      // Drop the cached models so subsequent runs cannot rewrite outputs from stale state.
      current = undefined;
      throw error;
    }
  }

  try {
    await syncWatchers();
    report((await consumingRun()).summary);
    ready = true;
    for (const path of dependencies.keys()) pending.add(path);
    schedule();
    schedulePoll();
    if (!signal.aborted) {
      await new Promise<void>((done) =>
        signal.addEventListener("abort", () => done(), { once: true }),
      );
    }
  } finally {
    clearTimeout(timer);
    clearTimeout(pollTimer);
    await running;
    await polling;
    for (const watcher of watchers.values()) watcher.close();
  }
}
