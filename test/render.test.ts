import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPlaceholderValues } from "../src/core/placeholders.js";
import { collectFiles, mergeGitignore, writeFiles } from "../src/core/render.js";
import { tempDir, writeTree } from "./support.js";

const values = buildPlaceholderValues({ name: "my-app", path: "." }, new Map([["greeting", "hi"]]));

describe("collectFiles", () => {
  it("renames _gitignore and replaces placeholders in paths and contents", async () => {
    const dir = await tempDir();
    await writeTree(dir, {
      _gitignore: "dist/\n",
      "src/__SNAKE_NAME__/main.txt": "__VAR_GREETING__ from __NAME__",
    });
    const entries = await collectFiles(dir, values);
    expect(entries.map((entry) => entry.target).sort()).toEqual([".gitignore", "src/my_app/main.txt"]);
    const main = entries.find((entry) => entry.target === "src/my_app/main.txt");
    expect(main?.content.toString()).toBe("hi from my-app");
  });

  it("copies binary files unchanged", async () => {
    const dir = await tempDir();
    const binary = Buffer.from([0x89, 0x50, 0x00, 0x5f, 0x5f, 0x4e, 0x41, 0x4d, 0x45, 0x5f, 0x5f]);
    await writeTree(dir, { "logo.png": binary });
    const [entry] = await collectFiles(dir, values);
    expect(entry?.content.equals(binary)).toBe(true);
  });

  it("fails on an unresolved variable", async () => {
    const dir = await tempDir();
    await writeTree(dir, { "a.txt": "__VAR_UNKNOWN__" });
    await expect(collectFiles(dir, values)).rejects.toThrow(/Unresolved placeholder __VAR_UNKNOWN__/);
  });

  it("keeps the executable bit", async () => {
    const dir = await tempDir();
    await writeTree(dir, { "run.sh": "#!/bin/sh\n" });
    const { chmod } = await import("node:fs/promises");
    await chmod(join(dir, "run.sh"), 0o755);
    const [entry] = await collectFiles(dir, values);
    expect(entry?.mode).toBe(0o755);
  });

  it.each([
    ["../x", /must not contain \.\./],
    ["../../.gitignore", /must not contain \.\./],
    ["./x", /must not contain \./],
    ["", /must not contain empty segments|must be relative/],
    ["/outside", /must be relative/],
    ["..\\x", /use forward slashes/],
  ])("rejects a rendered file path escaping or malformed via variable %j", async (unsafeValue, pattern) => {
    const dir = await tempDir();
    await writeTree(dir, { "sub/__VAR_TARGET__": "payload" });
    const badValues = buildPlaceholderValues({ name: "my-app", path: "." }, new Map([["target", unsafeValue]]));
    await expect(collectFiles(dir, badValues)).rejects.toThrow(pattern);
  });
});

describe("mergeGitignore", () => {
  it("appends new lines without duplicates", () => {
    expect(mergeGitignore("node_modules/\ndist/\n", "dist/\n.env\n\nnode_modules/\n.env\n")).toBe(
      "node_modules/\ndist/\n.env\n",
    );
  });

  it("treats lines that differ only in surrounding spaces as duplicates", () => {
    expect(mergeGitignore("dist/", "  dist/  \n")).toBe("dist/\n");
  });
});

describe("writeFiles", () => {
  it("never overwrites generator output but merges .gitignore", async () => {
    const dir = await tempDir();
    await writeTree(dir, { "README.md": "generated", ".gitignore": "node_modules/\n" });
    const owned = new Set<string>();
    const results = await writeFiles(
      [
        { target: "README.md", content: Buffer.from("template"), mode: 0o644 },
        { target: ".gitignore", content: Buffer.from("node_modules/\n.env\n"), mode: 0o644 },
        { target: "src/new.txt", content: Buffer.from("new"), mode: 0o644 },
      ],
      dir,
      owned,
    );
    expect(results.map((result) => result.outcome)).toEqual(["skipped", "merged", "written"]);
    expect(await readFile(join(dir, "README.md"), "utf8")).toBe("generated");
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("node_modules/\n.env\n");
  });

  it("lets a later module replace a file written by an earlier one", async () => {
    const dir = await tempDir();
    const owned = new Set<string>();
    await writeFiles([{ target: "README.md", content: Buffer.from("parent"), mode: 0o644 }], dir, owned);
    const [result] = await writeFiles([{ target: "README.md", content: Buffer.from("child"), mode: 0o600 }], dir, owned);
    expect(result?.outcome).toBe("replaced");
    expect(await readFile(join(dir, "README.md"), "utf8")).toBe("child");
    expect((await stat(join(dir, "README.md"))).mode & 0o777).toBe(0o600);
  });

  it("skips a file that a generator created after the parent's files", async () => {
    const dir = await tempDir();
    const owned = new Set<string>();
    await writeFile(join(dir, "main.py"), "generated");
    const [result] = await writeFiles([{ target: "main.py", content: Buffer.from("t"), mode: 0o644 }], dir, owned);
    expect(result?.outcome).toBe("skipped");
  });

  it("refuses to write or merge a path outside the target directory", async () => {
    const parent = await tempDir();
    const dir = join(parent, "target");
    await writeTree(parent, { ".gitignore": "keep\n" });
    await expect(
      writeFiles([{ target: "../x", content: Buffer.from("bad"), mode: 0o644 }], dir, new Set()),
    ).rejects.toThrow(/must not contain \.\./);
    await expect(
      writeFiles([{ target: "../.gitignore", content: Buffer.from("injected\n"), mode: 0o644 }], dir, new Set()),
    ).rejects.toThrow(/must not contain \.\./);
    expect(await readFile(join(parent, ".gitignore"), "utf8")).toBe("keep\n");
  });
});
