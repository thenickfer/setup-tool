import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildRepository, checkTarget, validateTarget, type BuildReporter } from "../src/core/build.js";
import { planTree } from "../src/core/plan.js";
import { loadRegistry, type Registry } from "../src/core/registry.js";
import type { TreeConfig } from "../src/schema.js";
import { tempDir, writeModule, writeTree } from "./support.js";

const silent: BuildReporter = { step: () => undefined, success: () => undefined, failure: () => undefined, warning: () => undefined };
let registry: Registry;

beforeAll(async () => {
  const dir = await tempDir();
  await writeModule(dir, { id: "ws", kind: "workspace" }, { "README.md": "# __NAME__\n", _gitignore: "*.log\n" });
  await writeModule(
    dir,
    { id: "base", postCreate: [["node", "-e", "require('node:fs').appendFileSync('order.txt', 'base-post ')"]] },
    { "README.md": "base\n", "base.txt": "base" },
  );
  await writeModule(
    dir,
    {
      id: "child",
      extends: "base",
      generate: [["node", "-e", "require('node:fs').writeFileSync('generated.txt', 'gen')"]],
      postCreate: [["node", "-e", "require('node:fs').appendFileSync('order.txt', 'child-post')"]],
    },
    { "README.md": "child __DIR__\n", "generated.txt": "template" },
  );
  await writeModule(dir, {
    id: "member",
    postCreate: [["node", "-e", "require('node:fs').writeFileSync('member.lock', 'x')"]],
    monorepo: {
      member: "__DIR__",
      removeFromMembers: ["member.lock"],
      postCreate: [["node", "-e", "require('node:fs').writeFileSync('root.lock', process.argv.slice(1).join(' '))", "__MEMBERS__"]],
    },
  });
  await writeTree(dir, { "member/monorepo-files/members.txt": "__MEMBERS__\n" });
  await writeModule(dir, { id: "broken", postCreate: [["node", "-e", "process.exit(3)"]] }, { "a.txt": "a" });
  registry = await loadRegistry([dir]);
});

const build = async (config: TreeConfig, target: string): Promise<void> =>
  buildRepository(planTree(config, registry, "demo"), target, silent);

describe("buildRepository", () => {
  it("builds a nested tree in order and initialises git", async () => {
    const target = join(await tempDir(), "demo");
    await build({ module: "ws", children: [{ path: "apps/one", module: "child" }] }, target);
    const app = join(target, "apps", "one");
    expect(await readFile(join(app, "README.md"), "utf8")).toBe("child apps/one\n");
    expect(await readFile(join(app, "generated.txt"), "utf8")).toBe("gen");
    expect(await readFile(join(app, "order.txt"), "utf8")).toBe("base-post child-post");
    expect(await readFile(join(target, ".gitignore"), "utf8")).toBe("*.log\n");
    expect(existsSync(join(target, ".git"))).toBe(true);
    expect(existsSync(join(app, ".git"))).toBe(false);
    expect((await readdir(join(target, ".."))).filter((name) => name.startsWith(".setup-tool-staging"))).toEqual([]);
  });

  it("unifies monorepo members at the root and removes what the root replaces", async () => {
    const target = join(await tempDir(), "demo");
    await build({ module: "ws", children: [{ path: "apps/a", module: "member" }, { path: "pkg/b", module: "member" }] }, target);
    expect(await readFile(join(target, "members.txt"), "utf8")).toBe("apps/a\npkg/b\n");
    expect(await readFile(join(target, "root.lock"), "utf8")).toBe("apps/a pkg/b");
    expect(existsSync(join(target, "apps", "a", "member.lock"))).toBe(false);
  });

  it("leaves an existing .git untouched", async () => {
    const target = await tempDir();
    await mkdir(join(target, ".git"));
    await writeFile(join(target, ".git", "HEAD"), "marker");
    await build({ module: "base" }, target);
    expect(await readdir(join(target, ".git"))).toEqual(["HEAD"]);
    expect(await readFile(join(target, ".git", "HEAD"), "utf8")).toBe("marker");
    expect(existsSync(join(target, "base.txt"))).toBe(true);
  });

  it("leaves the target unchanged when a command fails and names the node and command", async () => {
    const parent = await tempDir();
    const target = join(parent, "demo");
    const config: TreeConfig = { module: "ws", children: [{ path: "bad", module: "broken" }] };
    await expect(build(config, target)).rejects.toThrow("Command failed in bad: node -e 'process.exit(3)'");
    expect(await readdir(parent)).toEqual([]);
  });

  it("does not touch an existing .git target when a command fails", async () => {
    const target = await tempDir();
    await mkdir(join(target, ".git"));
    await expect(build({ module: "broken" }, target)).rejects.toThrow(/Command failed/);
    expect(await readdir(target)).toEqual([".git"]);
  });

  it("removes target parents it created when the build fails", async () => {
    const parent = await tempDir();
    await expect(build({ module: "broken" }, join(parent, "a", "b", "demo"))).rejects.toThrow(/Command failed/);
    expect(await readdir(parent)).toEqual([]);
  });
});

describe("checkTarget", () => {
  it("accepts a missing, empty or .git-only folder", async () => {
    const dir = await tempDir();
    await expect(checkTarget(join(dir, "missing"))).resolves.toBeUndefined();
    await expect(checkTarget(dir)).resolves.toBeUndefined();
    await mkdir(join(dir, ".git"));
    await expect(checkTarget(dir)).resolves.toBeUndefined();
  });

  it("refuses a non-empty folder", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "file.txt"), "x");
    await expect(checkTarget(dir)).rejects.toThrow(/is not empty/);
    expect(validateTarget(dir)).toMatch(/is not empty.*Found: file\.txt/);
  });

  it("refuses a path that exists as a file", async () => {
    const dir = await tempDir();
    const file = join(dir, "plain.txt");
    await writeFile(file, "x");
    await expect(checkTarget(file)).rejects.toThrow(/is not a folder/);
    expect(validateTarget(file)).toMatch(/is not a folder/);
  });
});

describe("cancellation", () => {
  it("stops a running command and leaves the target unchanged", async () => {
    const parent = await tempDir();
    const dir = await tempDir();
    await writeModule(dir, { id: "slow", postCreate: [["node", "-e", "setTimeout(() => {}, 60000)"]] }, { "a.txt": "a" });
    const slow = await loadRegistry([dir]);
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 300);
    const build = buildRepository(planTree({ module: "slow" }, slow, "demo"), join(parent, "demo"), silent, controller.signal);
    await expect(build).rejects.toThrow("Cancelled");
    expect(await readdir(parent)).toEqual([]);
  });
});
