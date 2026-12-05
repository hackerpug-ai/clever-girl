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
import { makeShortTempDir, REPO_ROOT, runCmd } from "./helpers.ts";

const guidePath = "docs/building-modules.md";
const examplePath = "examples/python-module/module.py";
const read = (path: string) => Bun.file(join(REPO_ROOT, path)).text();

test("AC-1 quotes the module boundary and embeds the real Python source", async () => {
  const [guide, source] = await Promise.all([read(guidePath), read(examplePath)]);
  expect(guide).toContain(
    "A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. Adding one never requires changing the generator.",
  );
  expect(guide.match(/^\x60{3}python\n([\s\S]*?)^\x60{3}$/m)?.[1]).toBe(source);
  console.log(`Compared ${guidePath} to ${examplePath} (${Buffer.byteLength(source)} bytes)`);
});

test("AC-2 runs every shell block against the Python example", async () => {
  const guide = await read(guidePath);
  const walkthrough = guide.split("## Minimal module walkthrough\n")[1]?.split("\n## ")[0] ?? "";
  const steps = [
    ...walkthrough.matchAll(
      /^\x60{3}sh\n([\s\S]*?)^\x60{3}\n\n\x60{3}text exit=(\d+)\n([\s\S]*?)^\x60{3}$/gm,
    ),
  ];
  expect(steps).toHaveLength(walkthrough.match(/^\x60{3}sh$/gm)?.length ?? 0);
  expect(steps).toHaveLength(13);

  const temporary = await realpath(await makeShortTempDir("cg-docs-"));
  try {
    for (const [, script, exit, expected] of steps) {
      const result = await runCmd(["bash", "-euo", "pipefail", "-c", script ?? ""], {
        cwd: temporary,
        env: { PATH: process.env.PATH, CLEVER_GIRL_ROOT: REPO_ROOT, LC_ALL: "C" },
        timeoutMs: 5_000,
      });
      const subject = script?.trim() ?? "";
      expect(result.exitCode, `${subject}\n${result.stderr}`).toBe(Number(exit));
      expect(result.stderr, subject).toBe("");
      const stdout = result.stdout.replaceAll(temporary, "<WORK>");
      expect(stdout, subject).toBe(expected ?? "");
      console.log(`$ ${subject}\n${stdout}exit ${result.exitCode}`);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 30_000);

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

test("AC-4 publishes the guides, package entry points, and root commands", async () => {
  const [architecture, contributing, agents, readme, packageReadme] = await Promise.all([
    read("docs/how-it-works.md"),
    read("CONTRIBUTING.md"),
    read("AGENTS.md"),
    read("README.md"),
    read("packages/rex-codegen/README.md"),
  ]);
  for (const heading of [
    "Two call styles",
    "Configuration and run modes",
    "Packaging and presets",
    "Runtime safety",
    "Worked examples",
  ]) {
    expect(architecture).toContain(`## ${heading}\n`);
  }
  for (const doc of [contributing, agents]) {
    for (const command of [
      "bun install --frozen-lockfile",
      "bun run typecheck",
      "bun run lint",
      "bun run test",
      "bash scripts/check-workflows.sh",
      "REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test",
    ]) {
      expect(doc).toContain(command);
    }
  }
  expect(readme).toContain("(packages/rex-codegen)");
  expect(readme).toContain("(packages/action-network-client-generator)");
  expect(packageReadme).toContain("../../docs/how-it-works.md");
  expect(packageReadme).toContain("../../docs/building-modules.md");
  console.log("Read both guides and checked package links and repository gate commands");
});
