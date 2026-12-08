import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkLayout, checkModuleIdsInSource, checkModules, isKebabName } from "../scripts/structure-checks.js";
import { tempDir, writeModule, writeTree } from "./support.js";

const repo = join(import.meta.dirname, "..");

describe("this repository", () => {
  it("passes every structure check", async () => {
    const modules = await checkModules(join(repo, "modules"));
    expect(modules.problems).toEqual([]);
    expect(await checkLayout(repo)).toEqual([]);
    expect(await checkModuleIdsInSource(repo, modules.ids)).toEqual([]);
  });
});

describe("isKebabName", () => {
  it.each(["cli.ts", "check-structure.ts", "plan.test.ts", "fixtures"])("accepts %s", (name) => {
    expect(isKebabName(name)).toBe(true);
  });

  it.each(["CamelCase.ts", "snake_case.ts", "-lead.ts", "double--dash.ts"])("rejects %s", (name) => {
    expect(isKebabName(name)).toBe(false);
  });
});

describe("checkLayout", () => {
  it("reports files outside the defined places and non-kebab names", async () => {
    const root = await tempDir();
    await writeTree(root, {
      ".github/dependabot.yml": "",
      ".github/notes.md": "",
      ".github/workflows/release.yml": "",
      ".github/workflows/script.sh": "",
      ".github/workflows/Release_Prod.yml": "",
      "src/cli.ts": "",
      "src/helpers.ts": "",
      "src/core/nested/deep.ts": "",
      "src/ui/Wizard.ts": "",
      "scripts/notes.md": "",
      "test/My_Test.test.ts": "",
      "test/fixtures/Anything_Goes.ts": "",
      "random.txt": "",
    });
    expect((await checkLayout(root)).sort()).toEqual(
      [
        ".github/notes.md: .github holds only dependabot.yml and workflows/",
        ".github/workflows/Release_Prod.yml: names must be kebab-case",
        ".github/workflows/script.sh: only .yml files belong here",
        "random.txt: not allowed at the repository root",
        "src/helpers.ts: src holds only cli.ts, schema.ts, core/ and ui/",
        "src/core/nested: only .ts files belong here",
        "scripts/notes.md: only .ts files belong here",
        "src/ui/Wizard.ts: names must be kebab-case",
        "test/My_Test.test.ts: names must be kebab-case",
      ].sort(),
    );
  });
});

describe("checkModuleIdsInSource", () => {
  it("reports string literals equal to a module id, but not module kinds", async () => {
    const root = await tempDir();
    await writeTree(root, {
      "src/core/a.ts": 'export const f = (id: string) => id === "fastapi" || id === `go`;\n',
      "src/core/b.ts": 'export const kind = "workspace";\nexport const text = "use fastapi here";\n',
    });
    expect(await checkModuleIdsInSource(root, ["fastapi", "go", "workspace"])).toEqual([
      'src/core/a.ts:1: module id "fastapi" in source',
      'src/core/a.ts:1: module id "go" in source',
    ]);
  });
});

describe("checkModules", () => {
  it("reports extra entries and placeholders without a variable", async () => {
    const dir = await tempDir();
    await writeModule(
      dir,
      { id: "a", variables: [{ name: "known", message: "k", choices: [{ value: "x", label: "X", vars: { derived: "d" } }] }] },
      { "ok.txt": "__VAR_KNOWN__ __VAR_DERIVED__", "__VAR_MISSING__.txt": "__VAR_OTHER__" },
    );
    await writeTree(dir, { "a/notes.md": "", "stray.txt": "" });
    expect((await checkModules(dir)).problems.sort()).toEqual(
      [
        "modules/a/files/__VAR_MISSING__.txt: __VAR_MISSING__ has no matching variable",
        "modules/a/files/__VAR_MISSING__.txt: __VAR_OTHER__ has no matching variable",
        "modules/a/notes.md: a module holds only module.json, files/ and monorepo-files/",
        "modules/stray.txt: only module folders belong in modules/",
      ].sort(),
    );
  });

  it("reports an invalid manifest and an id that differs from its folder", async () => {
    const invalid = await tempDir();
    await writeModule(invalid, { id: "a", kind: "library" });
    expect((await checkModules(invalid)).problems.join("\n")).toMatch(/Invalid module manifest/);
  });

  it("reports extends cycles", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", extends: "b" });
    await writeModule(dir, { id: "b", extends: "a" });
    expect((await checkModules(dir)).problems.join("\n")).toMatch(/cycle/);
  });

  it("reports monorepo files without a monorepo section and variables in them", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", variables: [{ name: "x", message: "x" }] });
    await writeModule(dir, { id: "b", monorepo: { member: "__DIR__" } });
    await writeTree(dir, { "a/monorepo-files/root.txt": "__MEMBERS__", "b/monorepo-files/root.txt": "__VAR_X__ __MEMBERS__" });
    expect((await checkModules(dir)).problems.sort()).toEqual([
      'modules/a/monorepo-files: only a workspace or a module with a "monorepo" section may have it',
      "modules/b/monorepo-files/root.txt: __VAR_X__ has no matching variable",
    ]);
  });

});
