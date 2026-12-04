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
