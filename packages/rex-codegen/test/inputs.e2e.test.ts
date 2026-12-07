import { afterEach, expect, test } from "bun:test";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { readGeneratorConfig } from "../src/config.ts";
import { parseJustDump } from "../src/loaders/just.ts";
import { readOpenRpcFile } from "../src/loaders/openrpc.ts";
import { parseUsageDump, readTool, usageLoader } from "../src/loaders/usage.ts";
import {
  cleanupTempDir,
  luaToolSkip,
  makeShortTempDir,
  PACKAGE_ROOT,
  parseLuaActionError,
  REPO_ROOT,
  REX_BIN,
  requireRexBin,
  requireToolVersion,
  runCmd,
  runRexConfigCheck,
  startIsolatedRex,
  unwrapRexStringStdout,
} from "./helpers.ts";

const dirs: string[] = [];
const cli = join(PACKAGE_ROOT, "src/cli.ts");
const moduleScript = join(REPO_ROOT, "examples/python-module/module.py");
const outputTable = '\n[generates."actions.lua"]\npreset = "bundle"\n';
const json = JSON.stringify;
const mise = Bun.which("mise");
const just = Bun.which("just");

afterEach(async () => {
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
});

async function project(inputs: string) {
  const dir = await makeShortTempDir("cg-t4-");
  dirs.push(dir);
  const config = join(dir, "rex-codegen.toml");
  await Bun.write(config, inputs + outputTable);
  return {
    dir,
    config,
    lua: join(dir, "actions.lua"),
    generate: (args: string[] = [], env?: Record<string, string | undefined>) =>
      runCmd([process.execPath, cli, "--config", config, ...args], { env }),
  };
}

async function isolated(
  p: Awaited<ReturnType<typeof project>>,
  env?: Record<string, string | undefined>,
) {
  const checked = await runRexConfigCheck(p.lua, p.dir);
  expect(checked.exitCode, checked.stderr).toBe(0);
  expect(checked.parsed.diagnostics).toEqual([]);
  const rex = await startIsolatedRex({ configPath: p.lua, tempDir: p.dir, env });
  console.log(`Rex isolated HOME=${rex.homeDir} socket=${rex.socketPath}, config diagnostics=0`);
  return rex;
}

test.skipIf(luaToolSkip(REX_BIN) || luaToolSkip(mise))(
  "AC-1 generates selected mise actions and runs one through Rex",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    await requireToolVersion(mise ?? "mise", ["--version"], "2026.11.10");
    const usagePath = await runCmd([mise ?? "mise", "where", "usage@7.5.0"]);
    const usage = Bun.which("usage") ?? join(usagePath.stdout.trim(), "usage");
    await requireToolVersion(usage, ["--version"], "usage 7.5.0");
    const p = await project(`[inputs.mise]
loader = "usage"
command = ${json(mise)}
selection.include = ["version", "ls"]
options.usage_command = ${json(usage)}
`);
    const generated = await p.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);
    const miseConfig = (await readGeneratorConfig(p.config)).inputs.mise;
    if (!miseConfig || !mise) throw new Error("Expected a real mise input");
    const context = { configDir: p.dir, cwd: p.dir, inputId: "mise" };
    const loaded = await usageLoader.load(miseConfig, context);
    if (!("actions" in loaded)) throw new Error("Expected one mise model");
    const action = (name: string) => loaded.actions.find((item) => item.name === name);
    expect(["version", "install", "implode"].map((name) => action(name)?.mutating)).toEqual([
      false,
      true,
      true,
    ]);
    expect(action("install")?.protocol).toMatchObject({
      doubleDash: false,
      flags: expect.arrayContaining([expect.objectContaining({ name: "verbose", style: "count" })]),
    });
    expect(action("ls")?.protocol).toMatchObject({
      flags: expect.arrayContaining([
        expect.objectContaining({
          name: "truncate",
          style: "negatable-bool",
          negate: "--no-truncate",
          defaultValue: true,
        }),
        expect.objectContaining({
          name: "backend",
          style: "separate",
          repeatable: true,
          schema: { type: "array", items: { type: "string" } },
        }),
      ]),
    });
    expect(action("generate.git-pre-commit")?.protocol).toMatchObject({ doubleDash: true });
    const dump = parseUsageDump(
      await readTool([usage, "generate", "json", "-f", "-"], p.dir, 10_000, [mise, "usage"]),
    );
    expect(() => parseUsageDump(json({ ...dump, cmd: { ...dump.cmd, unexpected: true } }))).toThrow(
      "cmd.unexpected: unknown field",
    );
    const rex = await isolated(p);
    try {
      const version = await rex.doAction("mise_version");
      expect(version.exitCode, version.stderr).toBe(0);
      expect(unwrapRexStringStdout(version.stdout)).toStartWith("2026.11.10");
      const listing = await rex.doAction("mise_ls", { truncate: false });
      expect(listing.exitCode, listing.stderr).toBe(0);
      const invalid = await rex.doAction("mise_version", { json: "true" });
      expect(parseLuaActionError(invalid.stderr).error).toBe("invalid_args");
      console.log(
        `rex do mise_version -> ${unwrapRexStringStdout(version.stdout).trim()}; bad flag value -> ${invalid.stderr.trim()}`,
      );
    } finally {
      await rex.stop();
    }
  },
  30000,
);

test.skipIf(luaToolSkip(REX_BIN) || luaToolSkip(mise))(
  "AC-1 F-TASK-04-1 explicitly selected mixed-position command reports the separator limitation",
  async () => {
    const usagePath = await runCmd([mise ?? "mise", "where", "usage@7.5.0"]);
    const usage = Bun.which("usage") ?? join(usagePath.stdout.trim(), "usage");
    const p = await project(`[inputs.mise]
loader = "usage"
command = ${json(mise)}
selection.include = ["exec"]
options.usage_command = ${json(usage)}
`);
    const native = await runCmd(
      [mise ?? "mise", "exec", "usage@7.5.0", "--", "/usr/bin/printf", "%s\n", "--literal"],
      { cwd: p.dir },
    );
    expect(native.exitCode, native.stderr).toBe(0);
    expect(native.stdout).toBe("--literal\n");
    console.log("Native mise exec accepted usage@7.5.0 before -- and passed --literal to printf");
    const result = await p.generate();
    expect(result.stderr).toContain("exec requires positional arguments on both sides of --");
    expect(result.exitCode).toBe(1);
    expect(await Bun.file(p.lua).exists()).toBe(false);
    console.log(result.stderr.trim());
  },
);

test.skipIf(luaToolSkip(REX_BIN) || luaToolSkip(mise))(
  "AC-1 refuses selected mixed-position commands in generate and check mode",
  async () => {
    const input = `[inputs.mise]
loader = "usage"
command = ${json(mise)}
`;
    const mixed = ["exec", "bootstrap.repos.exec", "tasks.add", "tasks.set"];
    for (const name of [...mixed, undefined]) {
      const p = await project(input + (name ? `selection.include = ${json([name])}\n` : ""));
      for (const args of [[], ["--check"]]) {
        const result = await p.generate(args);
        expect(result.exitCode, result.stderr).toBe(1);
        const diagnostics = (name ? [name] : mixed).map(
          (action) => `input mise: ${action} requires positional arguments on both sides of --`,
        );
        expect(diagnostics).toContain(result.stderr.trim());
        expect(await Bun.file(p.lua).exists()).toBe(false);
        console.log(`mise ${args[0] ?? "generate"} -> ${result.stderr.trim()}`);
      }
    }

    const excluded = await project(`${input}selection.exclude = ${json(mixed)}\n`);
    const generated = await excluded.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);
    expect(generated.stderr).not.toContain("requires positional arguments on both sides of --");
    const lua = await Bun.file(excluded.lua).text();
    for (const name of mixed) expect(lua).not.toContain(`"mise_${name.replaceAll(".", "_")}"`);

    const config = (await readGeneratorConfig(excluded.config)).inputs.mise;
    if (!config) throw new Error("Expected a real mise input");
    const loaded = await usageLoader.load(config, {
      configDir: excluded.dir,
      cwd: excluded.dir,
      inputId: "mise",
    });
    if (!("actions" in loaded)) throw new Error("Expected one mise model");
    const actions = new Map(loaded.actions.map((action) => [action.name, action.protocol]));
    for (const name of mixed) expect(actions.has(name)).toBe(false);
    for (const name of ["oci.run", "dotfiles.capture", "generate.git-pre-commit"]) {
      expect(actions.get(name)).toMatchObject({ doubleDash: true });
    }
    for (const name of ["ssh", "watch", "install"]) {
      expect(actions.get(name)).toMatchObject({ doubleDash: false });
    }
    console.log(`mise generate wrote ${excluded.lua} after excluding ${mixed.join(", ")}`);
  },
  30000,
);

test.skipIf(luaToolSkip(mise))(
  "AC-1 F-TASK-04-2 identifies unknown fields inside Usage config metadata",
  async () => {
    const usagePath = await runCmd([mise ?? "mise", "where", "usage@7.5.0"]);
    const usage = Bun.which("usage") ?? join(usagePath.stdout.trim(), "usage");
    const dump = parseUsageDump(
      await readTool([usage, "generate", "json", "-f", "-"], REPO_ROOT, 10_000, [
        mise ?? "mise",
        "usage",
      ]),
    );
    const props = dump.config.props;
    expect(props.offline).toBeDefined();
    const invalid = {
      ...dump,
      config: {
        ...dump.config,
        props: {
          ...props,
          offline: { ...props.offline, cli: ["--check", { review_unknown_field: true }] },
        },
      },
    };
    expect(() => parseUsageDump(json(invalid))).toThrow(
      "config.props.offline.cli.1.review_unknown_field",
    );
    console.log("Usage 7.5.0 dump rejected config.props.offline.cli.1.review_unknown_field");
  },
);

test.skipIf(luaToolSkip(REX_BIN) || luaToolSkip(just))(
  "AC-2 preserves just exit status and timeout and refuses option-like positionals",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    await requireToolVersion(just ?? "just", ["--version"], "just 1.59.0");
    const p = await project(`[inputs.just]
loader = "just"
command = ${json(just)}
path = "justfile"
timeout_ms = 500
`);
    await Bun.write(
      join(p.dir, "justfile"),
      Bun.file(join(PACKAGE_ROOT, "test/fixtures/justfile")),
    );
    const generated = await p.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);
    const dump = await runCmd([
      just ?? "just",
      "--justfile",
      join(p.dir, "justfile"),
      "--dump",
      "--dump-format",
      "json",
    ]);
    expect(dump.exitCode, dump.stderr).toBe(0);
    const parsed = parseJustDump(dump.stdout);
    expect(() =>
      parseJustDump(json({ ...parsed, settings: { ...parsed.settings, unexpected: true } })),
    ).toThrow("settings.unexpected: unknown field");
    const show = parsed.recipes.show;
    if (!show) throw new Error("Expected the real Just show recipe");
    expect(show.attributes).toContainEqual({ group: "proof" });
    expect(show.attributes).toContainEqual(
      expect.objectContaining({ arg: expect.objectContaining({ pattern: [".+"] }) }),
    );
    const attributePath = `recipes.show.attributes.${show.attributes.length}.review_unknown_attribute`;
    const invalid = {
      ...parsed,
      recipes: {
        ...parsed.recipes,
        show: {
          ...show,
          attributes: [...show.attributes, { review_unknown_attribute: true }],
        },
      },
    };
    expect(() => parseJustDump(json(invalid))).toThrow(attributePath);
    console.log(
      `Just 1.59.0 dump loaded real group and arg attributes and rejected ${attributePath}`,
    );
    const rex = await isolated(p);
    try {
      const failed = parseLuaActionError((await rex.doAction("just_fail")).stderr);
      expect(failed).toMatchObject({ error: "exit_failed", exit_code: 3 });
      const slow = parseLuaActionError((await rex.doAction("just_slow")).stderr);
      expect(slow).toMatchObject({ error: "unknown_outcome", retryable: false });
      expect(await Bun.file(join(p.dir, "started")).exists()).toBe(true);
      const rejected = parseLuaActionError(
        (await rex.doAction("just_show", { message: "--version" })).stderr,
      );
      expect(rejected).toMatchObject({
        error: "invalid_args",
        issues: [{ field: "message", code: "dash_value" }],
      });
      const shown = await rex.doAction("just_show", { message: "literal value" });
      expect(shown.exitCode, shown.stderr).toBe(0);
      expect(unwrapRexStringStdout(shown.stdout)).toBe("literal value\n");
      console.log(
        `just recipes through Rex: fail=${json(failed)} slow=${json(slow)} show=${shown.stdout.trim()} refused=${json(rejected)}`,
      );
    } finally {
      await rex.stop();
    }
  },
  30000,
);

function inlineModule(id: string, script: string, tail: string[] = [], options = "") {
  return `[inputs.${id}]
loader = "module"
command = ${json(["sh", "-c", script, "module", ...tail])}
${options}
`;
}

test("AC-3 runs a closed module exchange and rejects duplicate command paths across inputs", async () => {
  const response = {
    protocol: "clever-girl-module/v1",
    services: [
      {
        service_id: "one",
        openrpc_path: "doc.json",
        command: "./demo",
        argv_prefix: [],
        env_ref_groups: [],
        watch_paths: [],
      },
    ],
  };
  const script = 'OUT="$1"; env > "$OUT"; cat > "$2"; printf "%s\\n" "$3"';
  const input = (id: string, reply: unknown, opts?: string) =>
    inlineModule(id, script, ["observed.env", "observed.request", json(reply)], opts);
  const p = await project(input("one", response));
  await Bun.write(
    join(p.dir, "doc.json"),
    json({
      openrpc: "1.4.1",
      info: { title: "Test CLI", version: "1.0.0" },
      methods: [
        {
          name: "read",
          summary: "Read",
          description: "Read a value",
          params: [],
          paramStructure: "by-name",
          result: { name: "value", description: "Value", schema: { type: "string" } },
          "x-rex-mutating": false,
        },
      ],
    }),
  );
  const env = { ...process.env, MODULE_PARENT_CANARY: "not-in-child" };
  expect(await p.generate([], env)).toMatchObject({ exitCode: 0, stderr: "" });
  const observed = await Bun.file(join(p.dir, "observed.env")).text();
  expect(observed).not.toContain("MODULE_PARENT_CANARY");
  expect(await Bun.file(join(p.dir, "observed.request")).text()).toBe(
    `${json({
      protocol: response.protocol,
      mode: "generate",
      input_id: "one",
      config_dir: p.dir,
      release: false,
      module_config: {},
    })}\n`,
  );
  console.log(
    `sh wrote child environment at ${p.dir}/observed.env and received one request; parent canary absent`,
  );
  const alternate = { ...response.services[0], service_id: "two", command: "DEMO" };
  await Bun.write(
    p.config,
    input("one", response) + input("two", { ...response, services: [alternate] }) + outputTable,
  );
  expect(await p.generate()).toMatchObject({
    exitCode: 1,
    stderr: expect.stringMatching(/duplicate.*command/i),
  });
  for (const [reply, pattern] of [
    [{ ...response, extra: true }, /\/extra/],
    [{ ...response, protocol: "wrong" }, /\/protocol/],
    ...["-bad", "../escape"].flatMap((token) =>
      (["command", "argv_prefix"] as const).map(
        (key) =>
          [
            {
              ...response,
              services: [
                { ...response.services[0], [key]: key === "argv_prefix" ? [token] : token },
              ],
            },
            /Token must not/,
          ] as const,
      ),
    ),
    [
      { ...response, services: [{ ...response.services[0], env_ref_groups: [["UNDECLARED"]] }] },
      /undeclared environment ref/,
    ],
  ] as const) {
    await Bun.write(p.config, input("one", reply) + outputTable);
    expect(await p.generate()).toMatchObject({
      exitCode: 1,
      stderr: expect.stringMatching(pattern),
    });
  }
  for (const [argv, timeout, pattern] of [
    [["sh", "-c", 'printf "%s\\n%s\\n" "$1" "$1"', "module", json(response)], 1000, /exactly one/],
    [["python3", "-c", "print('x' * (17 * 1024 * 1024))"], 3000, /bounded/],
    [["python3", "-c", "import time; time.sleep(5)"], 150, /timed out/],
  ] as const) {
    await Bun.write(
      p.config,
      `[inputs.one]\nloader = "module"\ncommand = ${json(argv)}\ntimeout_ms = ${timeout}\n` +
        outputTable,
    );
    expect(await p.generate()).toMatchObject({
      exitCode: 1,
      stderr: expect.stringMatching(pattern),
    });
    console.log(`${argv[0]} child refused: ${pattern.source}`);
  }
}, 30000);

function counterInput() {
  return `[inputs.example]
loader = "module"
command = ${json(["python3", moduleScript])}
module_config.target = "."
module_config.auth.env = "COUNTER_FILE"
`;
}

test("AC-5 reports timings for Python module generate and check", async () => {
  const p = await project(counterInput());
  for (const args of [[], ["--check"]]) {
    const result = await p.generate(args);
    expect(result.exitCode, result.stderr).toBe(0);
    const summary = JSON.parse(result.stdout);
    expect(summary.elapsed_ms).toBeGreaterThan(0);
    console.log(`TIMING ${args[0] ?? "generate"} ${summary.elapsed_ms} ms`);
  }
}, 30000);

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-5 exercises the configured Python module through an isolated Rex server",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const p = await project(counterInput());
    const generated = await p.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);
    const counterPath = join(p.dir, "count");
    const rex = await isolated(p, { COUNTER_FILE: counterPath });
    try {
      for (const count of [2, 4]) {
        const add = await rex.doAction("example_counter_add", { by: 2 });
        expect(add.exitCode, add.stderr).toBe(0);
        expect(JSON.parse(unwrapRexStringStdout(add.stdout))).toBe(count);
      }
      const result = await rex.doAction("example_counter_get");
      expect(result.exitCode, result.stderr).toBe(0);
      expect(JSON.parse(unwrapRexStringStdout(result.stdout))).toBe(4);
      for (const by of [0, 1.5]) {
        expect(
          parseLuaActionError((await rex.doAction("example_counter_add", { by })).stderr).error,
        ).toBe("invalid_args");
      }
      expect((await Bun.file(counterPath).text()).trim()).toBe("4");
      console.log(
        `rex do example_counter_get -> ${result.stdout.trim()}; ${counterPath} -> 4 after invalid calls`,
      );
    } finally {
      await rex.stop();
    }
    const missing = await isolated(p, { COUNTER_FILE: undefined });
    try {
      const refused = parseLuaActionError(
        (await missing.doAction("example_counter_add", { by: 2 })).stderr,
      );
      expect(refused).toEqual({ ok: false, error: "config_refused", reason: "missing_env_ref" });
      expect((await Bun.file(counterPath).text()).trim()).toBe("4");
      console.log(
        `rex do example_counter_add, COUNTER_FILE unset -> ${json(refused)}; count remains 4`,
      );
    } finally {
      await missing.stop();
    }
  },
  30000,
);

test("AC-6 wires the example through config without linking concrete modules", async () => {
  const p = await project(counterInput());
  const generated = await p.generate();
  expect(generated.exitCode, generated.stderr).toBe(0);
  const grep = await runCmd([
    "grep",
    "-riEn",
    "action-network-client-generator|python|counter",
    join(PACKAGE_ROOT, "src"),
    join(PACKAGE_ROOT, "package.json"),
  ]);
  expect(grep).toEqual({ exitCode: 1, stdout: "", stderr: "" });
  console.log(
    `grep over ${PACKAGE_ROOT}/src and package.json returned no matches; config produced ${p.lua}`,
  );
}, 30000);

test("AC-4 checks committed Python module outputs without writing them", async () => {
  const configDir = join(REPO_ROOT, "examples/python-module");
  const snapshot = async (name: string) => {
    const path = join(configDir, name);
    const stat = await lstat(path, { bigint: true });
    return {
      bytes: await Bun.file(path).bytes(),
      mode: stat.mode & 0o777n,
      mtime: stat.mtimeNs,
    };
  };
  const outputs = ["counter.openrpc.json", "counter_cli.py"];
  const before = await Promise.all(outputs.map(snapshot));
  expect(before.map(({ mode }) => mode)).toEqual([0o644n, 0o755n]);
  const checked = await runCmd(["python3", moduleScript], {
    stdinText: `${json({
      protocol: "clever-girl-module/v1",
      mode: "check",
      input_id: "counter",
      config_dir: configDir,
      module_config: {},
    })}\n`,
  });
  expect(checked.exitCode, checked.stderr).toBe(0);
  expect(JSON.parse(checked.stdout).drifted_files).toEqual([]);
  expect(await Promise.all(outputs.map(snapshot))).toEqual(before);
  console.log("Python module check reported drifted_files: [] with bytes, modes and mtimes intact");
});

test("AC-4 checks generated Python CLI conformance, drift, and persistent state", async () => {
  const dir = await makeShortTempDir("cg-counter-");
  dirs.push(dir);
  const document = join(dir, "counter.openrpc.json");
  const bin = join(dir, "counter_cli.py");
  const counter = join(dir, "state");
  const generate = (mode: string) =>
    runCmd(["python3", moduleScript], {
      stdinText: `${json({
        protocol: "clever-girl-module/v1",
        mode,
        input_id: "example",
        config_dir: dir,
        release: false,
        module_config: { auth: { env: "COUNTER_FILE" } },
      })}\n`,
    });
  const firstCheck = await generate("check");
  expect(firstCheck.exitCode, firstCheck.stderr).toBe(0);
  expect(JSON.parse(firstCheck.stdout).drifted_files).toEqual([document, bin]);
  for (const path of [document, bin]) expect(await Bun.file(path).exists()).toBe(false);
  const generated = await generate("generate");
  expect(generated.exitCode, generated.stderr).toBe(0);
  const doc = await readOpenRpcFile(document);
  expect(doc.openrpc).toBe("1.4.1");
  expect(doc.servers).toBeUndefined();
  expect(doc.methods.map((m) => [m.name, m["x-rex-mutating"]])).toEqual([
    ["counter_get", false],
    ["counter_add", true],
  ]);
  for (const method of doc.methods) {
    expect(method.errors?.map(({ code }) => code)).toEqual([-32092]);
  }
  console.log("Generated Python methods each advertise -32092 as their application error");
  expect(doc.methods[1]?.params[0]?.schema).toEqual({ type: "integer", minimum: 1, maximum: 1000 });
  expect((await lstat(bin)).mode & 0o777).toBe(0o755);
  const clean = await generate("check");
  expect(clean.exitCode, clean.stderr).toBe(0);
  expect(JSON.parse(clean.stdout).drifted_files).toEqual([]);
  const tool = join(REPO_ROOT, "node_modules/.bin/openrpc-linter");
  for (const args of [
    ["validate", document],
    ["lint", document, "-r", "openrpc/rules.yml", "--format", "json"],
  ]) {
    const result = await runCmd([tool, ...args]);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    if (args[0] === "lint") expect(JSON.parse(result.stdout) ?? []).toEqual([]);
    console.log(
      `openrpc-linter 0.0.30 ${args[0]} ${document}: ${result.stdout.trim() || "0 diagnostics"}`,
    );
  }

  const conformance = await runCmd([
    process.execPath,
    join(PACKAGE_ROOT, "src/conformance.ts"),
    "--document",
    document,
    "--",
    "python3",
    bin,
  ]);
  expect(conformance.exitCode, conformance.stdout + conformance.stderr).toBe(0);
  console.log(conformance.stdout.trim());

  await Bun.write(counter, "7\n");
  const call = (
    stdinText: string,
    vars: Record<string, string | undefined> = { COUNTER_FILE: counter },
  ) => runCmd(["python3", bin], { stdinText, env: { PATH: process.env.PATH, ...vars } });
  const add = (id: number | null | undefined, params: unknown) =>
    `${json({ jsonrpc: "2.0", id, method: "counter_add", params })}\n`;
  const valid = add(1, { by: 2 });
  const oversized = "9".repeat(5000);
  expect(await call(add(undefined, { by: 2 }))).toEqual({ exitCode: 2, stdout: "", stderr: "" });
  for (const [request, code, issues] of [
    [valid + valid, -32600, undefined],
    [add(null, { by: 2 }), -32600, undefined],
    [add(1, { by: 0 }), -32602, [{ field: "by", code: "range_or_type" }]],
    [
      valid.replace('"by":2', `"by":${oversized}`),
      -32602,
      [{ field: "by", code: "range_or_type" }],
    ],
    [
      valid.replace('"by":2', `"by":-${oversized}`),
      -32602,
      [{ field: "by", code: "range_or_type" }],
    ],
    [valid.replace('"id":1', `"id":${oversized}`), -32600, undefined],
    [add(1, [2]), -32602, [{ field: "by", code: "by_name_required" }]],
  ] as const) {
    const reply = await call(request);
    expect(reply).toMatchObject({ exitCode: 0, stderr: "" });
    expect(reply.stdout).toMatch(/^[^\n]+\n$/);
    const body = JSON.parse(reply.stdout);
    expect(body).toMatchObject({ jsonrpc: "2.0", id: code === -32600 ? null : 1, error: { code } });
    if (issues) expect(body.error.data).toEqual({ issues });
    expect(await Bun.file(counter).text()).toBe("7\n");
    console.log(`python3 ${bin} refusal -> ${reply.stdout.trim()}`);
  }
  const discovered = await call(json({ jsonrpc: "2.0", id: "doc", method: "rpc.discover" }), {});
  expect(discovered.exitCode, discovered.stderr).toBe(0);
  expect(JSON.parse(discovered.stdout)).toEqual({
    jsonrpc: "2.0",
    id: "doc",
    result: await Bun.file(document).json(),
  });
  const unset = await call(valid, {});
  expect(unset.exitCode, unset.stderr).toBe(0);
  expect(JSON.parse(unset.stdout)).toMatchObject({ error: { code: -32092 } });
  expect(await Bun.file(counter).text()).toBe("7\n");
  expect(await Bun.file(`${counter}.lock`).exists()).toBe(false);
  console.log(
    `python3 ${bin}: notification exited 2, unset discovery matches its document, unset add returned -32092, and ${counter} remains 7`,
  );

  await Bun.write(document, "drift");
  await chmod(bin, 0o644);
  const before = (await lstat(document)).mtimeMs;
  const drift = await generate("check");
  expect(drift.exitCode, drift.stderr).toBe(0);
  expect(JSON.parse(drift.stdout).drifted_files).toEqual([document, bin]);
  expect((await lstat(document)).mtimeMs).toBe(before);
  expect(await Bun.file(document).text()).toBe("drift");
  expect((await lstat(bin)).mode & 0o777).toBe(0o644);
  console.log("Python module check reported both content and mode drift and left both intact");
}, 30000);

test("readTool resolves a bare command name on PATH while the tool runs with no environment", async () => {
  const dir = await makeShortTempDir("cg-bare-");
  dirs.push(dir);
  const bin = join(dir, "bin");
  await mkdir(bin);
  const tool = join(bin, "cg-bare-tool");
  await Bun.write(tool, "#!/bin/sh\nprintf '%s' \"$1\"\n");
  await chmod(tool, 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved ?? ""}`;
  try {
    expect(await readTool(["cg-bare-tool", "hello"], dir, 10_000)).toBe("hello");
  } finally {
    process.env.PATH = saved;
  }
});
