import { expect, test } from "bun:test";
import { realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_ACTION_TIMEOUT_MS,
  openRpcToCliModel,
  PINNED_ERROR_CODE_TABLE,
} from "../src/model.ts";
import {
  ALLOWED_DRAFT07_SCHEMA_KEYWORDS,
  parseOpenRpcDocument,
  parseOpenRpcJson,
} from "../src/openrpc.ts";
import { generateRexLua } from "../src/plugins/rex-lua/index.ts";
import {
  cleanupTempDir,
  FIXTURE_CLI_PATH,
  luaToolSkip,
  makeShortTempDir,
  parseLuaActionError,
  REPO_ROOT,
  REX_BIN,
  startIsolatedRex,
} from "./helpers.ts";

const guidePath = "docs/building-modules.md";
const examplePath = "examples/python-module/module.py";
const WALKTHROUGH_COMMANDS = [
  'cp "$CLEVER_GIRL_ROOT/examples/python-module/module.py" module.py\nln -s "$CLEVER_GIRL_ROOT/packages" packages\n',
  'printf \'{"protocol":"clever-girl-module/v1","mode":"generate","input_id":"counter","config_dir":"%s","module_config":{"auth":{"env":"COUNTER_FILE"}}}\\n\' "$PWD" | python3 module.py\n',
  'printf \'{"protocol":"clever-girl-module/v1","mode":"check","input_id":"counter","config_dir":"%s","module_config":{"auth":{"env":"COUNTER_FILE"}}}\\n\' "$PWD" | python3 module.py\n',
  'cat > rex-codegen.toml <<\'TOML\'\n[inputs.counter]\nloader = "module"\ncommand = ["python3", "./module.py"]\nmodule_config.auth.env = "COUNTER_FILE"\n\n[generates."actions.lua"]\npreset = "bundle"\nTOML\nbun packages/rex-codegen/src/cli.ts generate >/dev/null\nls -1 "$PWD/actions.lua" "$PWD/counter.openrpc.json" "$PWD/counter_cli.py"\n',
  "printf '%s\\n' '-- local change' >> actions.lua\nbun packages/rex-codegen/src/cli.ts --check 2>&1 >/dev/null\n",
  'printf \'{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\\n\' | python3 counter_cli.py\n',
  'printf \'{"jsonrpc":"2.0","id":2,"method":"counter_add","params":{"by":3}}\\n\' | COUNTER_FILE="$PWD/count" python3 counter_cli.py\ncat count\n',
  'printf \'{"jsonrpc":"2.0","method":"counter_add","params":{"by":3}}\\n\' | COUNTER_FILE="$PWD/count" python3 counter_cli.py\n',
  "printf '[]\\n' | COUNTER_FILE=\"$PWD/count\" python3 counter_cli.py\n",
  'printf \'%s\\n\' \'{"jsonrpc":"2.0","id":3,"method":"counter_add","params":{"by":3}}\' \'{"jsonrpc":"2.0","id":4,"method":"counter_add","params":{"by":3}}\' | COUNTER_FILE="$PWD/count" python3 counter_cli.py\n',
  'printf \'{"jsonrpc":"2.0","id":5,"method":"counter_add","params":{"by":0}}\\n\' | COUNTER_FILE="$PWD/count" python3 counter_cli.py\n',
  'printf \'{"jsonrpc":"2.0","id":6,"method":"counter_add","params":{"by":3}}\\n\' | env -u COUNTER_FILE python3 counter_cli.py\ncat count\n',
  "bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py\n",
];
const read = (path: string) => Bun.file(join(REPO_ROOT, path)).text();
// Latin-1 maps each byte to a single code unit, including UTF-8 BOM bytes.
const byteString = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("latin1");
const readBytes = async (path: string) =>
  byteString(await Bun.file(join(REPO_ROOT, path)).arrayBuffer());

test("AC-1 quotes the module boundary and embeds the real Python source", async () => {
  const [guide, source] = await Promise.all([readBytes(guidePath), readBytes(examplePath)]);
  expect(guide).toContain(
    "A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. Adding one never requires changing the generator.",
  );
  expect(
    guide.match(/^\x60{3}python\n([\s\S]*?)^\x60{3}$/m)?.[1],
    "embedded Python fence bytes",
  ).toBe(source);
  console.log(`Compared ${guidePath} to ${examplePath} (${source.length} bytes)`);
});

test("AC-2 runs every shell block against the Python example", async () => {
  const guide = await readBytes(guidePath);
  const walkthrough = guide.split("## Minimal module walkthrough\n")[1]?.split("\n## ")[0] ?? "";
  const steps = [
    ...walkthrough.matchAll(
      /^\x60{3}sh\n([\s\S]*?)^\x60{3}\n\n\x60{3}text exit=(\d+)\n([\s\S]*?)^\x60{3}$/gm,
    ),
  ];
  expect(steps).toHaveLength(walkthrough.match(/^\x60{3}sh$/gm)?.length ?? 0);
  expect(steps).toHaveLength(13);
  expect(steps.at(-1)?.[1], "documented conformance command").toBe(
    "bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py\n",
  );
  expect(
    steps.map(([, script]) => script),
    "pinned walkthrough invocations",
  ).toEqual(WALKTHROUGH_COMMANDS);

  const temporary = await realpath(await makeShortTempDir("cg-docs-"));
  const temporaryBytes = Buffer.from(temporary).toString("latin1");
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  try {
    for (const [, scriptBytes, exit, expected] of steps) {
      const script = utf8.decode(Buffer.from(scriptBytes ?? "", "latin1"));
      await using child = Bun.spawn(["bash", "-euo", "pipefail", "-c", script], {
        cwd: temporary,
        env: { PATH: process.env.PATH, CLEVER_GIRL_ROOT: REPO_ROOT, LC_ALL: "C" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        signal: new AbortController().signal,
        timeout: 15_000,
        killSignal: "SIGKILL",
      });
      const [exitCode, output, errors] = await Promise.all([
        child.exited,
        new Response(child.stdout).arrayBuffer(),
        new Response(child.stderr).arrayBuffer(),
      ]);
      const subject = script.trim();
      const stderr = byteString(errors);
      expect(exitCode, `${subject}\n${stderr}`).toBe(Number(exit));
      expect(stderr, subject).toBe("");
      const stdout = byteString(output).replaceAll(temporaryBytes, "<WORK>");
      expect(stdout, subject).toBe(expected ?? "");
      console.log(
        `$ ${subject}\n${Buffer.from(stdout, "latin1").toString("utf8")}exit ${exitCode}`,
      );
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 210_000);

function markdownTable(document: string, columns: string): string[][] {
  const lines = document.split("\n");
  const start = lines.indexOf(columns);
  expect(start, columns).toBeGreaterThanOrEqual(0);
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(
      line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim().replaceAll("\\|", "|").replaceAll("\x60", "")),
    );
  }
  return rows;
}

function section(document: string, heading: string): string {
  const start = document.indexOf(`${heading}\n`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  return (
    document
      .slice(start + heading.length + 1)
      .split(/\n#{1,3} /)[0]
      ?.trim() ?? ""
  );
}

test("AC-3 keeps both published contract tables aligned with the reader and runner", async () => {
  const [guide, agents, counter, network, runtime, lintRules] = await Promise.all([
    read(guidePath),
    read("AGENTS.md"),
    read("examples/python-module/counter.openrpc.json"),
    read("packages/action-network-client-generator/src/openrpc-emitter.ts"),
    read("packages/action-network-client-generator/src/jsonrpc-cli.ts"),
    read("openrpc/rules.yml"),
  ]);
  expect(section(guide, "### Framing rules")).toBe(section(agents, "### Framing rules"));
  const extensions = [
    ["x-rex-mutating", "method", "boolean", "Required", "Rex generator"],
    ["x-rex-keywords", "method", "string[]", "Words from method name", "Rex generator"],
    [
      "x-rex-category",
      "document or method",
      "non-empty string",
      "Document category, then input ID",
      "Rex generator",
    ],
    [
      "x-rex-timeout-ms",
      "document or method",
      "positive integer",
      `Document timeout, then configured default or ${DEFAULT_ACTION_TIMEOUT_MS} ms`,
      "Rex generator",
    ],
    ["x-rex-auth", "method", "string[]", "Omitted", "OpenRPC reader"],
    [
      "x-http",
      "method",
      "{method, path, protocol: rest|trpc}",
      "Required for network runtime",
      "Network module",
    ],
    ["x-http-in", "parameter", "path|query|header|body", "Omitted", "Network module"],
  ];
  for (const doc of [guide, agents]) {
    expect(markdownTable(doc, "| field | where | type | default | read by |")).toEqual(extensions);
    expect(markdownTable(doc, "| code | name | when | executed | Lua error |")).toEqual(
      PINNED_ERROR_CODE_TABLE.map(({ code, name, when, executed, luaError, retryable }) => [
        String(code),
        name,
        when,
        executed,
        luaError +
          (retryable === undefined ? "" : ` (retryable=${retryable})`) +
          (code === "400-599" ? " (rpc_code, status)" : ""),
      ]),
    );
    const keywords = section(doc, "### Schema keywords").match(
      /^Accepted keywords are ([^\n]+(?:\n(?!\n)[^\n]+)*)\.$/m,
    )?.[1];
    expect(keywords?.match(/\x60[^\x60]+\x60/g)?.map((word) => word.slice(1, -1))).toEqual([
      ...ALLOWED_DRAFT07_SCHEMA_KEYWORDS,
    ]);
  }
  const contract = parseOpenRpcJson(counter);
  const options = { inputId: "counter", command: "counter_cli.py" };
  expect(openRpcToCliModel(contract, options).actions[0]).toMatchObject({
    mutating: false,
    keywords: ["counter", "get"],
    category: "counter",
    timeoutMs: DEFAULT_ACTION_TIMEOUT_MS,
  });
  const [get, add] = contract.methods;
  const document = {
    ...contract,
    "x-rex-category": "Counters",
    "x-rex-timeout-ms": 10_000,
    methods: [
      get,
      {
        ...add,
        "x-rex-keywords": ["increment"],
        "x-rex-category": "Writes",
        "x-rex-timeout-ms": 5_000,
        "x-rex-auth": ["counterAuth"],
      },
    ],
  };
  const parsed = parseOpenRpcDocument(document);
  expect(parsed.methods[1]?.["x-rex-auth"]).toEqual(["counterAuth"]);
  expect(openRpcToCliModel(parsed, options).actions).toMatchObject([
    { category: "Counters", timeoutMs: 10_000 },
    { mutating: true, keywords: ["increment"], category: "Writes", timeoutMs: 5_000 },
  ]);
  for (const [field, value] of [
    ["x-rex-mutating", undefined],
    ["x-rex-keywords", ["increment", 1]],
    ["x-rex-category", ""],
    ["x-rex-timeout-ms", 0],
    ["x-rex-auth", "counterAuth"],
  ]) {
    const method = { ...document.methods[1], [String(field)]: value };
    expect(() => parseOpenRpcDocument({ ...document, methods: [method] })).toThrow(String(field));
  }
  expect(network).toContain('readonly "x-http": OpenRpcHttpBinding');
  expect(network).toContain('readonly "x-http-in"?: OpenRpcParamLocation');
  expect(runtime).toContain('methodDef["x-http"]');
  expect(runtime).toContain('param["x-http-in"]');
  expect(Bun.YAML.parse(lintRules)).toMatchObject({
    rules: { "param-count-limit": { severity: "ignore" } },
  });
  console.log(
    "Compared both Markdown tables with rex-codegen model and OpenRPC reader, network emitter and runtime, and OpenRPC lint rules",
  );
});

function buildErrorDriverDoc(): Record<string, unknown> {
  const method = (name: string, mutating: boolean) => ({
    name,
    summary: `Drive ${mutating ? "mutating" : "readonly"} error replies`,
    description: `Returns pinned JSON-RPC error replies (${mutating ? "mutating" : "readonly"}).`,
    paramStructure: "by-name" as const,
    "x-rex-mutating": mutating,
    "x-rex-timeout-ms": 10_000,
    params: [
      {
        name: "mode",
        description: "Fixture error mode.",
        required: true,
        schema: { type: "string", minLength: 1 },
      },
    ],
    result: {
      name: "result",
      description: "Driven reply.",
      schema: { type: "object" },
    },
  });
  return {
    openrpc: "1.4.1",
    info: {
      title: "Error Table Driver",
      description: "Drives every documented pinned error row through Rex.",
      version: "1.0.0",
    },
    methods: [method("drive.readonly", false), method("drive.mutating", true)],
  };
}

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-3 binds every documented error row to the Lua error a generated action returns through Rex",
  async () => {
    const [guide, agents] = await Promise.all([read(guidePath), read("AGENTS.md")]);
    const header = "| code | name | when | executed | Lua error |";
    const rows = markdownTable(guide, header);
    expect(rows).toEqual(markdownTable(agents, header));
    expect(rows).toHaveLength(11);

    const tmp = await makeShortTempDir("cg-docs-err-");
    const docPath = join(tmp, "driver.openrpc.json");
    const luaPath = join(tmp, "driver.lua");
    const countFile = join(tmp, "count.txt");
    const observations: string[] = [];
    let rex: Awaited<ReturnType<typeof startIsolatedRex>> | undefined;
    try {
      const doc = buildErrorDriverDoc();
      await Bun.write(docPath, `${JSON.stringify(doc, null, 2)}\n`);
      const model = openRpcToCliModel(parseOpenRpcDocument(doc), {
        inputId: "fx",
        command: FIXTURE_CLI_PATH,
      });
      await Bun.write(luaPath, generateRexLua([model]));
      rex = await startIsolatedRex({
        configPath: luaPath,
        tempDir: tmp,
        env: { FIXTURE_DOC: docPath, FIXTURE_CALL_COUNT_FILE: countFile },
      });

      for (const row of rows) {
        const codeCell = row[0] ?? "";
        const luaErrorCell = row[4] ?? "";
        const parsedCell = luaErrorCell.match(
          /^(\w+)( \(retryable=(true|false)\))?( \(rpc_code, status\))?$/,
        );
        if (!parsedCell?.[1]) {
          throw new Error(`Unexpected Lua error cell for ${codeCell}: ${luaErrorCell}`);
        }
        const expectedError = parsedCell[1];
        const expectedRetryable =
          parsedCell[3] === undefined ? undefined : parsedCell[3] === "true";
        const statusSuffix = parsedCell[4];
        const expectedRpcCode = codeCell === "400-599" ? 404 : Number(codeCell);
        expect(Number.isSafeInteger(expectedRpcCode), codeCell).toBe(true);
        const mode =
          codeCell === "400-599"
            ? "http-404"
            : codeCell === "-32700" || codeCell === "-32600"
              ? `err-${codeCell}-id-1`
              : `err-${codeCell}`;

        for (const [variant, action] of [
          ["readonly", "fx_drive_readonly"],
          ["mutating", "fx_drive_mutating"],
        ] as const) {
          const label = `${codeCell}:${variant}`;
          const res = await rex.doAction(action, { mode });
          expect(res.exitCode, label).not.toBe(0);
          const err = parseLuaActionError(res.stderr);
          expect(err.ok, label).toBe(false);
          expect(err.error, label).toBe(expectedError);
          expect(err.rpc_code, label).toBe(expectedRpcCode);
          if (expectedRetryable === undefined) {
            expect(err.retryable, label).toBeUndefined();
            expect(Object.hasOwn(err, "retryable"), label).toBe(false);
          } else {
            expect(err.retryable, label).toBe(expectedRetryable);
          }
          if (statusSuffix !== undefined || codeCell === "400-599") {
            expect(statusSuffix, label).toBe(" (rpc_code, status)");
            expect(err.status, label).toBe(expectedRpcCode);
          }
          observations.push(`${label}=${err.error}/${err.retryable}`);
        }
      }
    } finally {
      await rex?.stop();
      await cleanupTempDir(tmp);
    }

    console.log(
      `RECEIPT docs error rows bound to Rex rows=${rows.length} calls=${observations.length} ${observations.join(" ")}`,
    );
  },
  120_000,
);

test("AC-4 publishes the guides, package entry points, and root commands", async () => {
  const [architecture, contributing, agents, readme, packageReadme, packageJson] =
    await Promise.all([
      read("docs/how-it-works.md"),
      read("CONTRIBUTING.md"),
      read("AGENTS.md"),
      read("README.md"),
      read("packages/rex-codegen/README.md"),
      read("package.json"),
    ]);
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  const section = (doc: string, heading: string) =>
    doc
      .split(/^## /m)
      .find((part) => part.startsWith(`${heading}\n`))
      ?.slice(heading.length) ?? "";
  const commands = [
    "bun install --frozen-lockfile",
    "bun run typecheck",
    "bun run lint",
    "bun run test",
    "bash scripts/check-workflows.sh",
    "REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test",
  ];
  for (const heading of [
    "Two call styles",
    "Configuration and run modes",
    "Packaging and presets",
    "Runtime safety",
    "Worked examples",
  ]) {
    expect(architecture).toContain(`## ${heading}\n`);
  }
  const overview = architecture.match(/^# [^\n]+\n([\s\S]*?)(?=^## )/m)?.[1] ?? "";
  expect(normalize(overview)).toContain("Rex runs Lua actions");
  expect(normalize(overview)).toContain("rex.exec(argv, opts)");
  const packaging = normalize(section(architecture, "Packaging and presets"));
  for (const term of ["Bundled", "Unbundled", "`near-source`", "`bundle`"]) {
    expect(packaging).toContain(term);
  }
  const runtimeSafety = normalize(section(architecture, "Runtime safety"));
  expect(runtimeSafety).toMatch(/\]\(building-modules\.md#pinned-error-code-table\)/);
  expect(runtimeSafety).toContain("structured, allowlisted error data");
  expect(runtimeSafety).toContain("`unknown_outcome` and is unsafe to retry automatically");

  expect(contributing).not.toMatch(/cargo/i);
  const manifest = JSON.parse(packageJson) as {
    workspaces: string[];
    devDependencies: Record<string, string>;
  };
  expect(manifest.workspaces).toHaveLength(2);
  for (const workspace of manifest.workspaces) {
    expect(normalize(contributing)).toContain(`\`${workspace}\``);
  }
  for (const heading of [
    "Repository layout",
    "Toolchain and prerequisites",
    "Verification gates",
    "Extend the generator",
    "Security and repository invariants",
  ]) {
    expect(contributing).toContain(`## ${heading}\n`);
  }
  const toolchain = normalize(section(contributing, "Toolchain and prerequisites"));
  for (const tool of [
    "Bun 1.4.2",
    `Biome ${manifest.devDependencies["@biomejs/biome"]}`,
    `OpenRPC Linter ${manifest.devDependencies["@open-rpc/openrpc-linter"]}`,
    "TypeScript 7.0.2",
  ]) {
    expect(toolchain).toContain(tool);
  }
  expect(normalize(contributing)).toContain(
    "`bun run test` runs each package's suite, including OpenRPC validation and linting, the emitted-CLI conformance checks",
  );

  const security = normalize(section(agents, "Security scope"));
  for (const claim of [
    "Treat source contract metadata and generated contracts as public.",
    "Prohibit credentials in titles, summaries, descriptions, defaults, examples, extensions, and URLs.",
    "Keep resolved runtime config out of published documents",
    "The closed, zero-literal configuration guarantee applies to the OpenRPC generator (`rex-codegen`) and the network `module-run` path.",
    "Legacy `buildClient` and `validateConfig` retain their compatibility settings, including `allowInlineAuthValues` and literal custom headers.",
  ]) {
    expect(security).toContain(claim);
  }
  for (const recipes of [
    section(contributing, "Extend the generator"),
    section(agents, "Extension recipes"),
  ]) {
    expect(normalize(recipes)).toContain("`SpecLoader`");
    expect(normalize(recipes)).toContain("`OutputPlugin`");
    expect(normalize(recipes)).toMatch(/\bmodule\b/i);
  }

  for (const doc of [contributing, agents]) {
    for (const command of commands) {
      expect(doc).toContain(command);
    }
    const gateSection = section(doc, "Verification gates");
    const listedCommands = Array.from(
      gateSection.matchAll(/^\x60{3}sh\n[\s\S]*?^\x60{3}$/gm),
      ([block]) => block.split("\n").slice(1, -1),
    ).flat();
    expect(listedCommands.sort()).toEqual(commands.toSorted());
  }
  expect(readme).toContain("(packages/rex-codegen)");
  expect(readme).toContain("(packages/action-network-client-generator)");
  expect(packageReadme).toContain("../../docs/how-it-works.md");
  expect(packageReadme).toContain("../../docs/building-modules.md");
  const packageRows = section(readme, "Packages")
    .split("\n")
    .filter((line) => line.startsWith("|"));
  for (const workspace of manifest.workspaces) {
    expect(packageRows.some((row) => row.includes(`](${workspace})`))).toBe(true);
  }
  expect(packageReadme).toContain("](../../docs/how-it-works.md)");
  expect(packageReadme).toContain("](../../docs/building-modules.md)");
  console.log(
    "Read docs/how-it-works.md, CONTRIBUTING.md, AGENTS.md, both READMEs, and package.json to check documentation, package links, and all six gate commands",
  );
});
