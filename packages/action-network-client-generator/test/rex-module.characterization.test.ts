import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import {
  type BuildRexModuleInput,
  buildRexModule,
  bundleRuntimeModule,
  findExtraManagedModuleFiles,
} from "../src/rex-module.ts";
import {
  makeRuntimeToken,
  makeTempDir,
  makeUuidV4,
  removeTempDirs,
  runCmd,
  writeManyOpsRouter,
} from "./e2e-helpers.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const CLI_PATH = path.resolve(PACKAGE_ROOT, "src", "cli.ts");
const TRPC_SERVER_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
const ZOD_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "zod");

const MAX_FILE_BYTES = 524_288;

afterEach(async () => {
  await removeTempDirs();
});

async function writeSingleOpRouter(
  dir: string,
  opName = "ping",
  description = "Ping operation",
): Promise<string> {
  const routerPath = path.join(dir, "router.ts");
  await Bun.write(
    routerPath,
    [
      `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
      `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
      "const t = initTRPC.create({ isDev: false });",
      "export const router = t.router({",
      `  ${opName}: t.procedure`,
      `    .meta({ title: "Op", description: ${JSON.stringify(description)}, keywords: "op" })`,
      "    .input(z.object({}))",
      "    .output(z.object({ ok: z.literal(true) }))",
      "    .query(() => ({ ok: true as const })),",
      "});",
      "",
    ].join("\n"),
  );
  return routerPath;
}

function makeSimpleSource(
  baseDir: string,
  serviceName = "svc",
): BuildRexModuleInput["sources"][number] {
  return {
    baseDir,
    config: {
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [
        {
          uuid: makeUuidV4(),
          name: serviceName,
          module: "./router.ts",
          exportName: "router",
        },
      ],
    },
  };
}

describe("rex-module characterization", () => {
  test("findExtraManagedModuleFiles lists nested, case-insensitive, and symlinked managed files sorted by UTF-16 code unit and ignores README.md", async () => {
    const dir = await makeTempDir("cg-rex-char-extras-");
    await mkdir(path.join(dir, "sub"), { recursive: true });
    await Bun.write(path.join(dir, "manifest.json"), "{}\n");
    await Bun.write(path.join(dir, "z.mjs"), "export {};\n");
    await Bun.write(path.join(dir, "B.JS"), "// upper\n");
    await Bun.write(path.join(dir, "a.lua"), "-- lua\n");
    await Bun.write(path.join(dir, "README.md"), "# docs\n");
    await Bun.write(path.join(dir, "sub", "manifest.json"), "{}\n");
    await symlink("a.lua", path.join(dir, "link.js"));

    const extras = await findExtraManagedModuleFiles(dir, new Set(["manifest.json"]));
    expect(extras).toEqual(["B.JS", "a.lua", "link.js", "sub/manifest.json", "z.mjs"]);
  });

  test("findExtraManagedModuleFiles returns empty list for missing dir and throws for file or symlink-to-directory", async () => {
    const tmp = await makeTempDir("cg-rex-char-stat-");
    const missingDir = path.join(tmp, "does-not-exist");
    expect(await findExtraManagedModuleFiles(missingDir, new Set(["manifest.json"]))).toEqual([]);

    const regularFile = path.join(tmp, "not-a-dir");
    await Bun.write(regularFile, "plain file\n");
    await expect(
      findExtraManagedModuleFiles(regularFile, new Set(["manifest.json"])),
    ).rejects.toThrow(`Module output path ${regularFile} exists and is not a directory`);

    const realDir = path.join(tmp, "real-dir");
    await mkdir(realDir, { recursive: true });
    const symlinkDir = path.join(tmp, "sym-dir");
    await symlink(realDir, symlinkDir);
    await expect(
      findExtraManagedModuleFiles(symlinkDir, new Set(["manifest.json"])),
    ).rejects.toThrow(`Module output path ${symlinkDir} exists and is not a directory`);
  });

  test("buildRexModule into a symlink-to-directory outDir returns generation_failed and writes nothing", async () => {
    const tmp = await makeTempDir("cg-rex-char-symout-");
    const srcDir = path.join(tmp, "src");
    const realOut = path.join(tmp, "real-out");
    const symOut = path.join(tmp, "sym-out");
    await mkdir(srcDir, { recursive: true });
    await mkdir(realOut, { recursive: true });
    await writeSingleOpRouter(srcDir);
    await symlink(realOut, symOut);

    const res = await buildRexModule({
      name: "sym-mod",
      sources: [makeSimpleSource(srcDir)],
      outDir: symOut,
    });
    expect(res).toEqual({
      ok: false,
      error: "generation_failed",
      message: `Module output path ${symOut} exists and is not a directory`,
    });
    expect(await readdir(realOut)).toEqual([]);
  });

  test("module name accepts 32 characters and refuses 33 characters with invalid_module_name", async () => {
    const tmp = await makeTempDir("cg-rex-char-name-");
    await writeSingleOpRouter(tmp);
    const source = makeSimpleSource(tmp);

    const name32 = "a".repeat(32);
    const ok32 = await buildRexModule({
      name: name32,
      sources: [source],
      outDir: path.join(tmp, "out-32"),
      write: false,
    });
    expect(ok32.ok).toBe(true);
    if (ok32.ok) {
      expect(ok32.actions).toEqual(["svc_ping"]);
      expect(ok32.files.map((f) => path.basename(f.path))).toEqual([
        "manifest.json",
        `${name32}.lua`,
        `${name32}.js`,
      ]);
    }

    const name33 = "a".repeat(33);
    const bad33 = await buildRexModule({
      name: name33,
      sources: [source],
      outDir: path.join(tmp, "out-33"),
      write: false,
    });
    expect(bad33).toEqual({
      ok: false,
      error: "invalid_module_name",
      message: `Module name ${JSON.stringify(name33)} must match ^[a-z0-9_][a-z0-9_-]{0,31}$`,
    });
  });

  test("action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap", async () => {
    const tmp = await makeTempDir("cg-rex-char-count-");
    const dir128 = path.join(tmp, "r128");
    const dir129 = path.join(tmp, "r129");
    await mkdir(dir128, { recursive: true });
    await mkdir(dir129, { recursive: true });
    await writeManyOpsRouter(dir128, 128);
    await writeManyOpsRouter(dir129, 129);

    const ok128 = await buildRexModule({
      name: "cap-128",
      sources: [makeSimpleSource(dir128, "many")],
      outDir: path.join(tmp, "out-128"),
      write: false,
    });
    expect(ok128.ok).toBe(true);
    if (ok128.ok) {
      expect(ok128.actions).toHaveLength(128);
    }

    const bad129 = await buildRexModule({
      name: "cap-129",
      sources: [makeSimpleSource(dir129, "many")],
      outDir: path.join(tmp, "out-129"),
      write: false,
    });
    expect(bad129).toEqual({
      ok: false,
      error: "too_many_actions",
      message: "Module defines 129 actions, over the 128-action limit",
    });

    const ok129Excluded = await buildRexModule({
      name: "cap-129-excl",
      sources: [makeSimpleSource(dir129, "many")],
      outDir: path.join(tmp, "out-129-excl"),
      exclude: ["many_op_129"],
      write: false,
    });
    expect(ok129Excluded.ok).toBe(true);
    if (ok129Excluded.ok) {
      expect(ok129Excluded.actions).toHaveLength(128);
      expect(ok129Excluded.actions).not.toContain("many_op_129");
    }

    // Combination: unknown --exclude with 129 actions stops at unknown_excluded_action before count cap.
    const bad129UnknownExcl = await buildRexModule({
      name: "cap-129-unk",
      sources: [makeSimpleSource(dir129, "many")],
      outDir: path.join(tmp, "out-129-unk"),
      exclude: ["many_ghost"],
      write: false,
    });
    expect(bad129UnknownExcl).toEqual({
      ok: false,
      error: "unknown_excluded_action",
      message: "Excluded action many_ghost is not generated by any configured service",
    });
  });

  test("action name length allows 64 characters and refuses 65 characters with invalid_action_name", async () => {
    const tmp = await makeTempDir("cg-rex-char-actlen-");
    const dir64 = path.join(tmp, "a64");
    const dir65 = path.join(tmp, "a65");
    await mkdir(dir64, { recursive: true });
    await mkdir(dir65, { recursive: true });

    const prefix40 = "a".repeat(40);
    const op23 = "b".repeat(23);
    const op24 = "b".repeat(24);
    await writeSingleOpRouter(dir64, op23);
    await writeSingleOpRouter(dir65, op24);

    const ok64 = await buildRexModule({
      name: "len-64",
      sources: [makeSimpleSource(dir64, prefix40)],
      outDir: path.join(tmp, "out-64"),
      write: false,
    });
    expect(ok64.ok).toBe(true);
    if (ok64.ok) {
      expect(ok64.actions).toEqual([`${prefix40}_${op23}`]);
    }

    const action65 = `${prefix40}_${op24}`;
    const bad65 = await buildRexModule({
      name: "len-65",
      sources: [makeSimpleSource(dir65, prefix40)],
      outDir: path.join(tmp, "out-65"),
      write: false,
    });
    expect(bad65).toEqual({
      ok: false,
      error: "invalid_action_name",
      message: `Action name ${action65} is invalid or longer than 64 characters (65)`,
    });
  });

  test("empty sources, blank outDir (API and CLI), control-char bunPath, and missing contract module refuse with exact codes and write nothing", async () => {
    const tmp = await makeTempDir("cg-rex-char-inputs-");

    // empty_sources
    const emptyOut = path.join(tmp, "empty-out");
    const emptyRes = await buildRexModule({
      name: "valid-mod",
      sources: [],
      outDir: emptyOut,
    });
    expect(emptyRes).toEqual({
      ok: false,
      error: "empty_sources",
      message: "At least one --config source is required",
    });
    expect(existsSync(emptyOut)).toBe(false);

    // invalid_out_dir via API ("")
    const srcDir = path.join(tmp, "src");
    await mkdir(srcDir, { recursive: true });
    await writeSingleOpRouter(srcDir);
    const validSource = makeSimpleSource(srcDir);

    const blankApiOut = await buildRexModule({
      name: "valid-mod",
      sources: [validSource],
      outDir: "",
    });
    expect(blankApiOut).toEqual({
      ok: false,
      error: "invalid_out_dir",
      message: "--out-dir must be a non-empty directory path",
    });

    // invalid_out_dir via CLI ("   ") in a fresh cwd left empty
    const cfgPath = path.join(srcDir, "config.ts");
    await Bun.write(cfgPath, `export default ${JSON.stringify(validSource.config)};\n`);
    const freshCwd = await makeTempDir("cg-rex-char-cwd-");
    const blankCliRes = await runCmd(
      ["bun", CLI_PATH, "module", "--name", "valid-mod", "--config", cfgPath, "--out-dir", "   "],
      { cwd: freshCwd },
    );
    expect({ exitCode: blankCliRes.exitCode, stdout: blankCliRes.stdout }).toEqual({
      exitCode: 1,
      stdout: "",
    });
    expect(JSON.parse(blankCliRes.stderr.trim())).toEqual({
      ok: false,
      error: "invalid_out_dir",
      message: "--out-dir must be a non-empty directory path",
    });
    expect(await readdir(freshCwd)).toEqual([]);

    // invalid_bun_path for ASCII control characters (and checked before empty_sources)
    for (const badBun of ["/usr/bin/bun\n", "/a\x1fb", "/a\x7fb"]) {
      const res = await buildRexModule({
        name: "valid-mod",
        sources: [],
        outDir: path.join(tmp, "bun-out"),
        bunPath: badBun,
      });
      expect(res).toEqual({
        ok: false,
        error: "invalid_bun_path",
        message: `--bun path must be an absolute path: ${JSON.stringify(badBun)}`,
      });
    }

    // Space (0x20) and non-ASCII (\u00e9) pass bunPath validation and stop at empty_sources
    for (const okBun of ["/a b", "/é"]) {
      const res = await buildRexModule({
        name: "valid-mod",
        sources: [],
        outDir: path.join(tmp, "bun-ok-out"),
        bunPath: okBun,
      });
      expect(res).toEqual({
        ok: false,
        error: "empty_sources",
        message: "At least one --config source is required",
      });
    }

    // contract_read_failed for a missing module
    const missingModDir = path.join(tmp, "missing-mod");
    await mkdir(missingModDir, { recursive: true });
    const missingOut = path.join(tmp, "missing-out");
    const missingRes = await buildRexModule({
      name: "valid-mod",
      sources: [
        {
          baseDir: missingModDir,
          config: {
            mode: "bundled",
            url: "https://example.com/trpc",
            services: [
              {
                uuid: makeUuidV4(),
                name: "ghost",
                module: "./missing.ts",
                exportName: "router",
              },
            ],
          },
        },
      ],
      outDir: missingOut,
    });
    expect(missingRes).toEqual({
      ok: false,
      error: "contract_read_failed",
      message: `Cannot find module '${path.join(missingModDir, "missing.ts")}' imported from ${path.resolve(PACKAGE_ROOT, "src", "builder.ts")}`,
    });
    expect(existsSync(missingOut)).toBe(false);
  });

  test("CLI module build cleans up its cg-rex-module-* temp directory under TMPDIR", async () => {
    const tmp = await makeTempDir("cg-rex-char-tmpdir-");
    const srcDir = path.join(tmp, "src");
    const outDir = path.join(tmp, "out");
    const isolatedTmp = await makeTempDir("cg-rex-char-isolated-tmp-");
    await mkdir(srcDir, { recursive: true });
    await writeSingleOpRouter(srcDir);
    const source = makeSimpleSource(srcDir);
    const cfgPath = path.join(srcDir, "config.ts");
    await Bun.write(cfgPath, `export default ${JSON.stringify(source.config)};\n`);

    const cliRes = await runCmd(
      ["bun", CLI_PATH, "module", "--name", "tmp-clean", "--config", cfgPath, "--out-dir", outDir],
      {
        env: {
          ...(process.env as Record<string, string>),
          TMPDIR: isolatedTmp,
        },
      },
    );
    expect({ exitCode: cliRes.exitCode, stderr: cliRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    const leftover = (await readdir(isolatedTmp)).filter((name) =>
      name.startsWith("cg-rex-module-"),
    );
    expect(leftover).toEqual([]);
  });

  test("per-file size cap allows exactly 524,288 bytes and refuses 524,289 bytes with file_too_large", async () => {
    const tmp = await makeTempDir("cg-rex-char-filesize-");
    const buildWithDescriptionLength = async (dirName: string, descriptionLength: number) => {
      const dir = path.join(tmp, dirName);
      await mkdir(dir, { recursive: true });
      await writeSingleOpRouter(dir, "ping", "x".repeat(descriptionLength));
      return buildRexModule({
        name: "cap-file",
        sources: [makeSimpleSource(dir, "cap")],
        outDir: path.join(tmp, `out-${dirName}`),
        write: false,
      });
    };

    const res1000 = await buildWithDescriptionLength("d1000", 1_000);
    const res2000 = await buildWithDescriptionLength("d2000", 2_000);
    expect(res1000.ok).toBe(true);
    expect(res2000.ok).toBe(true);
    if (!res1000.ok || !res2000.ok) return;

    const lua1000 = res1000.files.find((f) => f.path.endsWith("cap-file.lua"));
    const lua2000 = res2000.files.find((f) => f.path.endsWith("cap-file.lua"));
    expect(lua1000).toBeDefined();
    expect(lua2000).toBeDefined();
    if (lua1000 === undefined || lua2000 === undefined) return;

    const slopeDelta = lua2000.bytes.byteLength - lua1000.bytes.byteLength;
    expect(slopeDelta).toBe(1_000);

    const overhead = lua1000.bytes.byteLength - 1_000;
    const exactDescLen = MAX_FILE_BYTES - overhead;

    const atCap = await buildWithDescriptionLength("at-cap", exactDescLen);
    expect(atCap.ok).toBe(true);
    if (atCap.ok) {
      const luaAtCap = atCap.files.find((f) => f.path.endsWith("cap-file.lua"));
      expect(luaAtCap?.bytes.byteLength).toBe(MAX_FILE_BYTES);
    }

    const overCap = await buildWithDescriptionLength("over-cap", exactDescLen + 1);
    expect(overCap).toEqual({
      ok: false,
      error: "file_too_large",
      message: `Generated file cap-file.lua is ${MAX_FILE_BYTES + 1} bytes, over the ${MAX_FILE_BYTES}-byte per-file limit`,
    });
  });

  test("invalid_config at source[1] returns exact error, message, and issues for literal auth (API and CLI), opt-in multi-issue inline auth, and schema-invalid config", async () => {
    const tmp = await makeTempDir("cg-rex-char-cfg-");
    const dir0 = path.join(tmp, "src0");
    const dir1 = path.join(tmp, "src1");
    await mkdir(dir0, { recursive: true });
    await mkdir(dir1, { recursive: true });
    await writeSingleOpRouter(dir0);
    await writeSingleOpRouter(dir1);

    const source0 = makeSimpleSource(dir0, "alpha");
    const secret = makeRuntimeToken("char-inline");
    const inlineNoOptInConfig: BuildRexModuleInput["sources"][number]["config"] = {
      mode: "bundled",
      url: "https://example.com/trpc",
      services: [
        {
          uuid: makeUuidV4(),
          name: "beta",
          auth: { value: secret },
          module: "./router.ts",
          exportName: "router",
        },
      ],
    };

    const apiNoOptIn = await buildRexModule({
      name: "cfg-refuse",
      sources: [source0, { config: inlineNoOptInConfig, baseDir: dir1 }],
      outDir: path.join(tmp, "out-no-optin"),
    });
    const expectedNoOptIn = {
      ok: false as const,
      error: "invalid_config",
      message: "Configuration at source[1] was refused: inline_auth_forbidden at services[0].auth",
      issues: [
        {
          code: "inline_auth_forbidden" as const,
          field: "services[0].auth",
          message:
            "Literal { value } auth is forbidden for builds unless allowInlineAuthValues is true",
        },
      ],
    };
    expect(apiNoOptIn).toEqual(expectedNoOptIn);
    expect(JSON.stringify(apiNoOptIn)).not.toContain(secret);

    const cfg0Path = path.join(dir0, "config.ts");
    const cfg1Path = path.join(dir1, "config-inline.ts");
    await Bun.write(cfg0Path, `export default ${JSON.stringify(source0.config)};\n`);
    await Bun.write(cfg1Path, `export default ${JSON.stringify(inlineNoOptInConfig)};\n`);

    const cliOut = path.join(tmp, "out-cli-no-optin");
    const cliNoOptIn = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "cfg-refuse",
      "--config",
      cfg0Path,
      "--config",
      cfg1Path,
      "--out-dir",
      cliOut,
    ]);
    expect({ exitCode: cliNoOptIn.exitCode, stdout: cliNoOptIn.stdout }).toEqual({
      exitCode: 1,
      stdout: "",
    });
    expect(cliNoOptIn.stderr).not.toContain(secret);
    expect(JSON.parse(cliNoOptIn.stderr.trim())).toEqual(expectedNoOptIn);
    expect(existsSync(cliOut)).toBe(false);

    // Opt-in true at source[1] with two inline auth values (exercises strict re-check and '; ' joining)
    const secretA = makeRuntimeToken("char-optin-a");
    const secretB = makeRuntimeToken("char-optin-b");
    const apiOptInMulti = await buildRexModule({
      name: "cfg-refuse-optin",
      sources: [
        source0,
        {
          baseDir: dir1,
          config: {
            mode: "bundled",
            url: "https://example.com/trpc",
            allowInlineAuthValues: true,
            services: [
              {
                uuid: makeUuidV4(),
                name: "beta",
                auth: { value: secretA },
                operationAuth: { ping: { value: secretB } },
                module: "./router.ts",
                exportName: "router",
              },
            ],
          },
        },
      ],
      outDir: path.join(tmp, "out-optin-multi"),
    });
    expect(apiOptInMulti).toEqual({
      ok: false,
      error: "invalid_config",
      message:
        "Configuration at source[1] was refused: inline_auth_forbidden at services[0].auth; inline_auth_forbidden at services[0].operationAuth.ping",
      issues: [
        {
          code: "inline_auth_forbidden",
          field: "services[0].auth",
          message:
            "Literal { value } auth is forbidden for builds unless allowInlineAuthValues is true",
        },
        {
          code: "inline_auth_forbidden",
          field: "services[0].operationAuth.ping",
          message:
            "Literal { value } auth is forbidden for builds unless allowInlineAuthValues is true",
        },
      ],
    });
    expect(JSON.stringify(apiOptInMulti)).not.toContain(secretA);
    expect(JSON.stringify(apiOptInMulti)).not.toContain(secretB);

    // Schema-invalid config at source[1]
    const apiSchemaInvalid = await buildRexModule({
      name: "cfg-refuse-schema",
      sources: [
        source0,
        {
          baseDir: dir1,
          config: {
            mode: "bundled",
            url: "https://example.com/trpc",
            services: [],
          },
        },
      ],
      outDir: path.join(tmp, "out-schema"),
    });
    expect(apiSchemaInvalid).toEqual({
      ok: false,
      error: "invalid_config",
      message: "Configuration at source[1] was refused: empty_services at services",
      issues: [
        {
          code: "empty_services",
          field: "services",
          message: "Configuration must declare at least one service",
        },
      ],
    });
  });

  test("bundleRuntimeModule rejects with AggregateError (not bundle_failed) when runtime module has a syntax error", async () => {
    // Defect: docs/configuration.md:318 documents bundle_failed when Bun.build fails; today
    // Bun.build throws AggregateError so bundleRuntimeModule rejects instead of returning.
    const tmp = await makeTempDir("cg-rex-char-bundle-syntax-");
    const badRuntimePath = path.join(tmp, "bad-runtime.ts");
    await Bun.write(badRuntimePath, "export async function runRuntimeProgram( { broken\n");

    let caught: unknown;
    try {
      await bundleRuntimeModule({ userAgent: "x", services: [] }, "m", badRuntimePath);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).message).toBe("Bundle failed");
  });

  test("bundleRuntimeModule returns bundle_failed when runtime module imports bare builtin fs", async () => {
    // Defect: docs/configuration.md:281,318 refuse external package imports only; today a bare
    // builtin import like "fs" is refused because only node: and bun: prefixes are allowed.
    const tmp = await makeTempDir("cg-rex-char-bundle-fs-");
    const fsRuntimePath = path.join(tmp, "fs-runtime.ts");
    await Bun.write(
      fsRuntimePath,
      [
        'import fs from "fs";',
        "export async function runRuntimeProgram(): Promise<number> {",
        '  return typeof fs.existsSync === "function" ? 0 : 1;',
        "}",
        "",
      ].join("\n"),
    );

    const res = await bundleRuntimeModule({ userAgent: "x", services: [] }, "m", fsRuntimePath);
    expect(res).toEqual({
      ok: false,
      error: "bundle_failed",
      message: "Module bundle retained external package import(s): fs",
    });
  });

  test("forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing", async () => {
    const tmp = await makeTempDir("cg-rex-char-forward-");
    const srcDir = path.join(tmp, "src");
    await mkdir(srcDir, { recursive: true });
    await writeSingleOpRouter(srcDir);
    const source = makeSimpleSource(srcDir);
    const cases: ReadonlyArray<readonly [readonly string[], string]> = [
      [
        ["PATH"],
        "--forward-env[1] is reserved: it changes how Bun, Node, the loader, TLS or proxying behave",
      ],
      [["lower"], "--forward-env[1] must match ^[A-Z][A-Z0-9_]*$"],
      [["SVC_TOKEN", "SVC_TOKEN"], "--forward-env[2] repeats --forward-env[1]"],
      [
        ["NOT_REFERENCED"],
        "--forward-env[1] is not read by any generated action's url, headers or auth",
      ],
    ];
    for (const [forwardEnv, message] of cases) {
      const outDir = path.join(tmp, `api-${forwardEnv.join("-")}`);
      const res = await buildRexModule({
        name: "fx",
        sources: [source],
        outDir,
        forwardEnv,
        write: true,
      });
      expect(res).toEqual({ ok: false, error: "invalid_forward_env", message });
      expect(existsSync(outDir)).toBe(false);
    }

    const cliDir = path.join(tmp, "cli");
    await mkdir(cliDir, { recursive: true });
    await writeSingleOpRouter(cliDir);
    const configPath = path.join(cliDir, "config.ts");
    await Bun.write(
      configPath,
      `export default ${JSON.stringify(
        {
          mode: "bundled",
          url: "https://example.com/trpc",
          services: [
            { uuid: makeUuidV4(), name: "svc", module: "./router.ts", exportName: "router" },
          ],
        },
        null,
        2,
      )};\n`,
    );
    const cliOut = path.join(tmp, "cli-out");
    const cli = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fx",
      "--config",
      configPath,
      "--out-dir",
      cliOut,
      "--forward-env",
      "bad-name",
    ]);
    expect(cli.exitCode).toBe(1);
    expect(cli.stdout).toBe("");
    expect(JSON.parse(cli.stderr)).toEqual({
      ok: false,
      error: "invalid_forward_env",
      message: "--forward-env[1] must match ^[A-Z][A-Z0-9_]*$",
    });
    expect(cli.stderr).not.toContain("bad-name");
    expect(existsSync(cliOut)).toBe(false);
  });

  test("forwardEnv does not count a ref that only an excluded operation reads", async () => {
    const tmp = await makeTempDir("cg-rex-char-excluded-ref-");
    const srcDir = path.join(tmp, "src");
    await mkdir(srcDir, { recursive: true });
    await writeManyOpsRouter(srcDir, 2);
    // op_1 is the only operation that reads SVC_TOKEN (through its operationAuth override).
    const source: BuildRexModuleInput["sources"][number] = {
      baseDir: srcDir,
      config: {
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          {
            uuid: makeUuidV4(),
            name: "svc",
            module: "./router.ts",
            exportName: "router",
            operationAuth: { op_1: { ref: "SVC_TOKEN" } },
          },
        ],
      },
    };

    const excluded = await buildRexModule({
      name: "fx",
      sources: [source],
      outDir: path.join(tmp, "excluded"),
      exclude: ["svc_op_1"],
      forwardEnv: ["SVC_TOKEN"],
      write: false,
    });
    expect(excluded).toEqual({
      ok: false,
      error: "invalid_forward_env",
      message: "--forward-env[1] is not read by any generated action's url, headers or auth",
    });

    // Control: with op_1 kept, the same forwarded name is read and the build succeeds.
    const kept = await buildRexModule({
      name: "fx",
      sources: [source],
      outDir: path.join(tmp, "kept"),
      forwardEnv: ["SVC_TOKEN"],
      write: false,
    });
    expect(kept.ok).toBe(true);
  });
});
