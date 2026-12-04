import { join } from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const fixture = join(import.meta.dirname, "fixtures", "lint");
let messages: Map<string, string[]>;

beforeAll(async () => {
  const eslint = new ESLint({
    cwd: fixture,
    overrideConfigFile: join(repo, "eslint.config.ts"),
    overrideConfig: [
      { ...tseslint.configs.disableTypeChecked, languageOptions: { parserOptions: { projectService: false } } },
      { settings: { "boundaries/root-path": fixture } },
    ],
    ignore: false,
  });
  const results = await eslint.lintFiles(["src/**/*.ts"]);
  messages = new Map(
    results.map((result) => [
      result.filePath.slice(fixture.length + 1),
      result.messages.map((message) => `${message.ruleId ?? "eslint"}: ${message.message}`),
    ]),
  );
}, 60_000);

const of = (file: string): string => (messages.get(file) ?? []).join("\n");

describe("eslint configuration", () => {
  it("forbids schema from importing internal code", () => {
    expect(of("src/schema.ts")).toMatch(/boundaries\/dependencies: .*"schema".*"core"/);
  });

  it("forbids core from importing ui", () => {
    expect(of("src/core/helper.ts")).toMatch(/boundaries\/dependencies: .*"core".*"ui"/);
  });

  it("forbids process libraries outside core/run.ts and core/git.ts", () => {
    expect(of("src/ui/view.ts")).toMatch(/no-restricted-imports: 'execa' import is restricted/);
  });

  it("forbids shell: true", () => {
    expect(of("src/ui/view.ts")).toMatch(/no-restricted-syntax: Commands run without a shell/);
  });

  it("forbids comments and ignores inline disabling", () => {
    expect(of("src/ui/view.ts")).toMatch(/local\/no-comments/);
    expect(of("src/ui/view.ts")).toMatch(/eslint-disable-next-line.* has no effect because you have 'noInlineConfig'/);
  });
});
