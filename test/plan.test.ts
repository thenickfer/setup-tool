import { beforeAll, describe, expect, it } from "vitest";
import { collectRequires, flattenPlan, planTree, validateRelativePath } from "../src/core/plan.js";
import { loadRegistry, type Registry } from "../src/core/registry.js";
import type { TreeConfig } from "../src/schema.js";
import { tempDir, writeModule } from "./support.js";

let registry: Registry;

beforeAll(async () => {
  const dir = await tempDir();
  await writeModule(dir, { id: "ws", kind: "workspace" });
  await writeModule(dir, { id: "app", requires: ["tool"] });
  await writeModule(dir, { id: "abstract-base", abstract: true });
  await writeModule(dir, {
    id: "go-like",
    requires: ["go"],
    variables: [
      { name: "modulePath", message: "path", default: "example.com/__NAME__", pattern: "[a-z./-]+" },
      {
        name: "language",
        message: "lang",
        choices: [
          { value: "ts", label: "TS", vars: { ext: "tsx" } },
          { value: "js", label: "JS", vars: { ext: "jsx" } },
        ],
      },
    ],
  });
  registry = await loadRegistry([dir]);
});

const errorsOf = (config: TreeConfig, name = "root"): string[] => {
  try {
    planTree(config, registry, name);
    return [];
  } catch (error) {
    return [...((error as { details?: string[] }).details ?? [])];
  }
};

describe("validateRelativePath", () => {
  it.each([
    ["/abs", "must be relative"],
    ["C:/abs", "must be relative"],
    ["a/../b", "must not contain .."],
    ["..", "must not contain .."],
    ["a\\b", "use forward slashes"],
    ["a//b", "segments"],
    ["./a", "segments"],
    ["a/", "segments"],
  ])("rejects %s", (path, message) => {
    expect(validateRelativePath(path)).toContain(message);
  });

  it("accepts nested relative paths", () => {
    expect(validateRelativePath("services/api")).toBeUndefined();
  });
});

describe("planTree", () => {
  it("builds a nested tree with full paths and default names", () => {
    const root = planTree(
      {
        module: "ws",
        children: [
          { path: "services/api", module: "app" },
          { path: "tools", module: "ws", children: [{ path: "x", name: "custom", module: "app" }] },
        ],
      },
      registry,
      "acme",
    );
    expect(flattenPlan(root).map((node) => [node.path, node.name])).toEqual([
      [".", "acme"],
      ["services/api", "api"],
      ["tools", "tools"],
      ["tools/x", "custom"],
    ]);
    expect(collectRequires(root)).toEqual(["tool"]);
  });

  it("resolves defaults with placeholders and derived choice variables", () => {
    const root = planTree({ module: "go-like", variables: { language: "ts" } }, registry, "svc");
    expect(root.variables.get("modulePath")).toBe("example.com/svc");
    expect(root.placeholders.get("VAR_EXT")).toBe("tsx");
    expect(root.variables.has("ext")).toBe(false);
  });

  it("rejects duplicate and overlapping sibling paths", () => {
    const errors = errorsOf({
      module: "ws",
      children: [
        { path: "a", module: "app" },
        { path: "a", module: "app" },
        { path: "a/b", module: "app" },
      ],
    });
    expect(errors).toEqual(['a: path overlaps sibling "a"', 'a/b: path overlaps sibling "a"']);
  });

  it("rejects children under a project module", () => {
    expect(errorsOf({ module: "app", children: [{ path: "x", module: "app" }] })).toContain(
      '.: only workspace modules can have children ("app" is a project)',
    );
  });

  it("rejects abstract modules", () => {
    expect(errorsOf({ module: "ws", children: [{ path: "x", module: "abstract-base" }] })).toContain(
      'x: module "abstract-base" is abstract and only meant to be extended',
    );
  });

  it("lists descendant projects relative to each workspace", () => {
    const root = planTree(
      { module: "ws", children: [{ path: "apps/a", module: "app" }, { path: "tools", module: "ws", children: [{ path: "b", module: "app" }] }] },
      registry,
      "acme",
    );
    expect(root.placeholders.get("PROJECTS")).toBe("apps/a tools/b");
    expect(root.children[1]?.placeholders.get("PROJECTS")).toBe("b");
    expect(root.children[0]?.placeholders.get("PROJECTS")).toBe("");
  });

  it("reports unknown modules, bad names and variable problems together", () => {
    const errors = errorsOf({
      module: "ws",
      children: [
        { path: "Bad_Name", module: "app" },
        { path: "x", module: "nope" },
        { path: "g", module: "go-like", variables: { modulePath: "UPPER", language: "rust", extra: "1" } },
        { path: "h", module: "go-like" },
      ],
    });
    expect(errors).toEqual([
      'Bad_Name: name "Bad_Name" must match ^[a-z][a-z0-9-]*$ (set "name" explicitly)',
      'x: unknown module "nope"',
      'g: module "go-like" has no variable "extra"',
      "g: variable \"modulePath\" must match [a-z./-]+",
      'g: variable "language" must be one of: ts, js',
      'h: variable "language" is required (lang)',
    ]);
  });

  it("rejects absolute and parent paths", () => {
    const errors = errorsOf({ module: "ws", children: [{ path: "/etc", module: "app" }, { path: "../x", module: "app" }] });
    expect(errors).toContain("/etc: path must be relative");
    expect(errors).toContain("../x: path must not contain ..");
  });
});
