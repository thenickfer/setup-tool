import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../support.js";
import { repo, run } from "./support.js";

describe("packaging", () => {
  it("packs dist and every module template, dotfiles included, and the packed CLI works", async () => {
    const work = await tempDir("setup-tool-pack-");
    type Packed = { filename: string; files: { path: string }[] };
    const output = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], repo)) as
      | Packed[]
      | Record<string, Packed>;
    const info = Array.isArray(output) ? output[0] : Object.values(output)[0];
    if (info === undefined) throw new Error("npm pack returned nothing");
    const files = info.files.map((file) => file.path);
    expect(files).toContain("dist/cli.mjs");
    expect(files).toContain("modules/workspace/files/.editorconfig");
    expect(files).toContain("modules/python/files/_gitignore");
    expect(files).toContain("modules/go/files/Makefile");
    expect(files).toContain("modules/react-vite/files/src/App.test.__VAR_EXT__");
    expect(files.some((file) => file.startsWith("test/") || file.startsWith("src/"))).toBe(false);

    const project = join(work, "consumer");
    await writeTree(project);
    run("npm", ["install", "--no-audit", "--no-fund", join(work, info.filename)], project);
    const bin = join(project, "node_modules", ".bin", "setup-tool");
    expect(run(bin, ["list"], project)).toContain("react-vite");

    await writeFile(join(work, "tree.json"), JSON.stringify({ module: "workspace" }));
    run(bin, [join(work, "repo"), "--config", join(work, "tree.json")], project);
    expect(await readFile(join(work, "repo", ".gitignore"), "utf8")).toContain(".DS_Store");
    expect(existsSync(join(work, "repo", ".editorconfig"))).toBe(true);
    expect(existsSync(join(work, "repo", ".git"))).toBe(true);
  });
});

const writeTree = async (project: string): Promise<void> => {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(project, { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true }));
};
