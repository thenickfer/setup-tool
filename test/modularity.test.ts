import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./support.js";

const repo = join(import.meta.dirname, "..");
const fixtures = join(import.meta.dirname, "fixtures", "modules");

const cli = (args: string[]): string =>
  execFileSync(process.execPath, ["--import", "tsx", join(repo, "src", "cli.ts"), ...args], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });

describe("modularity", () => {
  it("lists and generates a module added through --modules with no source change", async () => {
    expect(cli(["list", "--modules", fixtures])).toContain("fixture-greeter");
    const dir = await tempDir();
    const config = join(dir, "tree.json");
    await writeFile(config, JSON.stringify({ module: "fixture-greeter", variables: { greeting: "hey" } }));
    const target = join(dir, "greeter");
    const output = cli([target, "--config", config, "--modules", fixtures]);
    expect(output).toContain("Repository created");
    expect(output).toContain("cat docs/greeting.txt");
    expect(await readFile(join(target, "docs", "greeting.txt"), "utf8")).toBe("hey from greeter\n");
    expect(await readFile(join(target, "post-create.txt"), "utf8")).toBe("hey greeter");
    expect(await readFile(join(target, ".gitignore"), "utf8")).toBe("out/\n");
  });

  it("prints a dry run and writes nothing", async () => {
    const dir = await tempDir();
    const config = join(dir, "tree.json");
    await writeFile(config, JSON.stringify({ module: "fixture-greeter" }));
    const output = cli([join(dir, "out"), "--config", config, "--modules", fixtures, "--dry-run"]);
    expect(output).toContain("docs/greeting.txt");
    expect(output).toContain("$ git init");
    expect(output).toContain("Nothing was written.");
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(dir)).toEqual(["tree.json"]);
  });

  it("refuses to start the wizard without a terminal", () => {
    const run = () =>
      execFileSync(process.execPath, ["--import", "tsx", join(repo, "src", "cli.ts"), "somewhere"], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, NO_COLOR: "1" },
      });
    expect(run).toThrow(/--config/);
  });

  it("requires a non-empty target folder when --config is passed", async () => {
    const dir = await tempDir();
    const config = join(dir, "tree.json");
    await writeFile(config, JSON.stringify({ module: "fixture-greeter" }));
    const run = () =>
      execFileSync(process.execPath, ["--import", "tsx", join(repo, "src", "cli.ts"), "", "--config", config], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, NO_COLOR: "1" },
      });
    expect(run).toThrow(/Target folder is required/);
  });
});
