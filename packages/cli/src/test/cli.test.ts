import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONFIG_FILENAME,
  CORE_CAPABILITIES,
  NucleusConfigError,
  createBuildPlan,
  createDevPlan,
  loadConfig,
  normalizeAppName,
  parseArgv,
  runCli,
  runInit,
  validateConfig
} from "../index.js";

test("parseArgv parses command, positionals, and flags", () => {
  const parsed = parseArgv([
    "init",
    "my-app",
    "--target",
    "mobile",
    "--framework",
    "solid",
    "--name=CustomApp",
    "--force"
  ]);
  assert.equal(parsed.command, "init");
  assert.deepEqual(parsed.positionals, ["my-app"]);
  assert.equal(parsed.flags.get("target"), "mobile");
  assert.equal(parsed.flags.get("framework"), "solid");
  assert.equal(parsed.flags.get("name"), "CustomApp");
  assert.equal(parsed.flags.get("force"), true);
});

test("normalizeAppName sanitizes invalid characters", () => {
  assert.equal(normalizeAppName("My Awesome App!"), "my-awesome-app");
  assert.equal(normalizeAppName("___"), "___");
  assert.equal(normalizeAppName("   "), "nucleus-app");
});

test("validateConfig rejects invalid config and validates permissions", () => {
  assert.throws(() => validateConfig(null), NucleusConfigError);
  assert.throws(() => validateConfig({}), NucleusConfigError);
  assert.throws(
    () => validateConfig({ name: "app", target: "web" }),
    NucleusConfigError
  );
  assert.throws(
    () => validateConfig({ name: "app", protocol: "http" }),
    NucleusConfigError
  );
  assert.throws(
    () => validateConfig({ name: "app", window: { width: -10 } }),
    NucleusConfigError
  );
  assert.throws(
    () => validateConfig({ name: "app", permissions: "fs:read" }),
    NucleusConfigError
  );
  assert.throws(
    () => validateConfig({ name: "app", permissions: [""] }),
    NucleusConfigError
  );
  const withPerms = validateConfig({
    name: "app",
    permissions: ["camera", "notifications", "alerts", "camera"]
  });
  assert.deepEqual(CORE_CAPABILITIES, ["camera", "notifications", "alerts"]);
  assert.deepEqual(withPerms.permissions, ["camera", "notifications", "alerts"]);
  assert.throws(
    () => validateConfig({ name: "app", permissions: ["bad permission!"] }),
    NucleusConfigError
  );
});

test("runInit scaffolds all framework templates (vanilla, solid, react, vue, quasar)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nucleus-init-all-"));
  const cases = [
    { framework: "vanilla" as const, expectedDep: "vite", isDev: true, outDir: "dist", checkFile: "src/main.js" },
    { framework: "solid" as const, expectedDep: "solid-js", isDev: false, outDir: "dist", checkFile: "src/App.jsx" },
    { framework: "react" as const, expectedDep: "react", isDev: false, outDir: "dist", checkFile: "src/App.jsx" },
    { framework: "vue" as const, expectedDep: "vue", isDev: false, outDir: "dist", checkFile: "src/App.vue" },
    { framework: "quasar" as const, expectedDep: "quasar", isDev: false, outDir: "dist/spa", checkFile: "src/App.vue" }
  ];

  try {
    for (const c of cases) {
      const target = join(dir, `app-${c.framework}`);
      const res = await runInit({
        targetDir: target,
        name: `App ${c.framework}`,
        target: "desktop",
        framework: c.framework
      });
      assert.equal(res.framework, c.framework);
      const loaded = await loadConfig(target);
      assert.equal(loaded.config.framework, c.framework);
      assert.equal(loaded.config.outDir, c.outDir);
      assert.deepEqual(loaded.config.permissions, ["nucleus:ping", "nucleus:version"]);

      const pkg = JSON.parse(await readFile(join(target, "package.json"), "utf8")) as {
        name: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const depMap = c.isDev ? pkg.devDependencies : pkg.dependencies;
      assert.ok(depMap?.[c.expectedDep], `Expected ${c.expectedDep} for ${c.framework}`);
      assert.ok((await stat(join(target, c.checkFile))).isFile());

      await assert.rejects(
        () => runInit({ targetDir: target, framework: c.framework }),
        /ERR_INIT_TARGET_EXISTS|already contains/
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("createBuildPlan and runCli support android/ios targets and dry-run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nucleus-plan-"));
  const out: string[] = [];
  const err: string[] = [];
  const streams = {
    stdout: (m: string) => out.push(m),
    stderr: (m: string) => err.push(m)
  };

  try {
    assert.equal(await runCli(["--help"], streams), 0);
    assert.match(out.join("\n"), /--framework vanilla\|solid\|react\|vue\|quasar/);
    assert.match(out.join("\n"), /--target desktop\|android\|ios/);

    assert.equal(await runCli(["bogus"], streams), 1);
    assert.match(err.join("\n"), /ERR_UNKNOWN_COMMAND/);

    const mobileDir = join(dir, "mobile-fixture");
    await runInit({
      targetDir: mobileDir,
      name: "sample-mobile",
      target: "mobile",
      framework: "solid"
    });

    const androidPlan = await createBuildPlan({ cwd: mobileDir, target: "android", dryRun: true });
    assert.equal(androidPlan.target, "android");
    assert.match(androidPlan.mobileAssetPath ?? "", /android[\\/]app[\\/]src[\\/]main[\\/]assets[\\/]sample-mobile\.nuc$/);

    const iosPlan = await createBuildPlan({ cwd: mobileDir, target: "ios", dryRun: true });
    assert.equal(iosPlan.target, "ios");
    assert.match(iosPlan.mobileAssetPath ?? "", /ios[\\/]NucleusMobile[\\/]sample-mobile\.nuc$/);

    assert.equal(await runCli(["build", "--cwd", mobileDir, "--target", "android", "--dry-run"], streams), 0);
    assert.match(out.join("\n"), /Build plan \(android\)/);

    const desktopDir = join(dir, "desktop-fixture");
    await runInit({
      targetDir: desktopDir,
      name: "sample-desktop",
      target: "desktop",
      framework: "vanilla"
    });
    const plan = await createDevPlan({ cwd: desktopDir, port: 9123, dryRun: true });
    assert.equal(plan.url, "http://127.0.0.1:9123/");
    assert.ok((await stat(join(desktopDir, CONFIG_FILENAME))).isFile());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
