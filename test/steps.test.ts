import { beforeAll, describe, expect, it } from "vitest";
import { planTree } from "../src/core/plan.js";
import { loadRegistry, type Registry } from "../src/core/registry.js";
import { planBuildSteps, type BuildStep } from "../src/core/steps.js";
import type { TreeConfig } from "../src/schema.js";
import { tempDir, writeModule, writeTree } from "./support.js";

let registry: Registry;

beforeAll(async () => {
  const dir = await tempDir();
  await writeModule(dir, { id: "ws", kind: "workspace" }, { "README.md": "__PROJECTS__\n" });
  await writeTree(dir, { "ws/monorepo-files/Makefile": "test:\n__MAKE_TEST__\nlint:\n__MAKE_LINT__\n" });
  await writeModule(dir, {
    id: "base",
    abstract: true,
    monorepo: {
      member: '"__DIR__"',
      separator: ", ",
      removeFromMembers: ["lock.txt"],
      postCreate: [["tool", "init", "__MEMBERS__"], ["tool", "sync", "--root=__NAME__"]],
      make: { test: ["tool test __MEMBERS__"] },
    },
  });
  await writeTree(dir, { "base/monorepo-files/root.json": "{ \"members\": [__MEMBERS__], \"name\": \"__NAME__\" }\n" });
  await writeModule(dir, { id: "app", extends: "base", postCreate: [["app", "install"]] });
  await writeModule(dir, { id: "lib", extends: "base" });
  await writeModule(dir, {
    id: "other",
    monorepo: { member: "__DIR__", postCreate: [["other", "use", "__MEMBERS__"]], makeEachMember: { test: ["other test __DIR__"] } },
  });
  await writeModule(dir, { id: "plain" });
  registry = await loadRegistry([dir]);
});

const describeStep = (step: BuildStep): string => {
  if (step.kind === "files") {
    const content = step.entries
      .map((entry) => `${entry.target}=${entry.content.toString().trim().replaceAll("\n", "|")}`)
      .join(" ");
    return `${step.node.path} files ${step.moduleId} ${content}`;
  }
  if (step.kind === "remove") return `${step.node.path} remove ${step.paths.join(",")}`;
  return `${step.node.path} $ ${step.command.join(" ")}`;
};

const steps = async (config: TreeConfig): Promise<string[]> =>
  (await planBuildSteps(planTree(config, registry, "acme"))).map(describeStep);

describe("monorepo integration steps", () => {
  it("unifies members of each integration at the root, after the children and before root postCreate", async () => {
    expect(
      await steps({
        module: "ws",
        children: [
          { path: "apps/a", module: "app" },
          { path: "apps/o", module: "other" },
          { path: "tools", module: "ws", children: [{ path: "b", module: "lib" }, { path: "p", module: "plain" }] },
        ],
      }),
    ).toEqual([
      ". files ws README.md=apps/a apps/o tools/b tools/p",
      "apps/a $ app install",
      "tools files ws README.md=b p",
      'apps/a remove lock.txt',
      'tools/b remove lock.txt',
      '. files base root.json={ "members": ["apps/a", "tools/b"], "name": "acme" }',
      ". $ tool init \"apps/a\" \"tools/b\"",
      ". $ tool sync --root=acme",
      ". $ other use apps/o",
      '. files ws Makefile=test:|\ttool test "apps/a", "tools/b"|\tother test apps/o|lint:',
    ]);
  });

  it("adds nothing when the root is a single project", async () => {
    expect(await steps({ module: "app" })).toEqual([". $ app install"]);
  });
});

describe("release files steps", () => {
  let releaseRegistry: Registry;

  beforeAll(async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "ws", kind: "workspace" });
    await writeModule(dir, { id: "go-svc", release: { type: "go", version: "0.3.0" } });
    await writeModule(dir, { id: "node-base", abstract: true, release: { type: "node" } });
    await writeModule(dir, { id: "node-app", extends: "node-base" });
    await writeModule(dir, { id: "plain" });
    releaseRegistry = await loadRegistry([dir]);
  });

  const releaseEntries = async (config: TreeConfig): Promise<Map<string, string>> => {
    const built = await planBuildSteps(planTree(config, releaseRegistry, "acme"));
    const entries = built.flatMap((step) => (step.kind === "files" ? step.entries : []));
    return new Map(entries.map((entry) => [entry.target, entry.content.toString("utf8")]));
  };

  it("writes root release config, manifest and workflows for a single project", async () => {
    const files = await releaseEntries({ module: "go-svc" });
    expect(JSON.parse(files.get("release-please-config.json") ?? "")).toEqual({
      $schema: "https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json",
      packages: {
        ".": {
          "release-type": "go",
          "changelog-path": "CHANGELOG.md",
          "include-component-in-tag": false,
        },
      },
    });
    expect(JSON.parse(files.get(".release-please-manifest.json") ?? "")).toEqual({ ".": "0.3.0" });
    expect(files.get("CONTRIBUTING.md")).toContain("Conventional Commits");
    expect(files.get("CONTRIBUTING.md")).not.toContain("## Monorepo packages");
    expect(files.get(".github/workflows/create-dev-pr.yml")).toContain("uses: thenickfer/release-action/open-pr@v1.2.0");
    expect(files.get(".github/workflows/release.yml")).toContain("uses: thenickfer/release-action/create-release@v1.2.0");
    expect(files.get(".github/workflows/release.yml")).toContain('TAG="${TAGS%%,*}"');
    expect(files.get(".github/workflows/release.yml")).toContain(`split("\\n")`);
  });

  it("aggregates releasable projects across nested workspaces in a monorepo", async () => {
    const files = await releaseEntries({
      module: "ws",
      children: [
        { path: "apps/api", module: "go-svc" },
        { path: "tools", module: "ws", children: [{ path: "web", module: "node-app" }, { path: "raw", module: "plain" }] },
      ],
    });
    expect(JSON.parse(files.get("release-please-config.json") ?? "")).toEqual({
      $schema: "https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json",
      packages: {
        "apps/api": {
          "release-type": "go",
          "changelog-path": "CHANGELOG.md",
          "include-component-in-tag": true,
        },
        "tools/web": {
          "release-type": "node",
          "changelog-path": "CHANGELOG.md",
          "include-component-in-tag": true,
        },
      },
    });
    expect(JSON.parse(files.get(".release-please-manifest.json") ?? "")).toEqual({
      "apps/api": "0.3.0",
      "tools/web": "0.1.0",
    });
    expect(files.get("CONTRIBUTING.md")).toContain("Releasable packages: `apps/api`, `tools/web`.");
    expect(files.has(".github/workflows/create-dev-pr.yml")).toBe(true);
    expect(files.has(".github/workflows/release.yml")).toBe(true);
  });

  it("emits no release files when no project declares release", async () => {
    const files = await releaseEntries({ module: "ws", children: [{ path: "apps/p", module: "plain" }] });
    expect([...files.keys()]).toEqual([]);
  });
});
