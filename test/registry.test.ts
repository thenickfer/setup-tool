import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRegistry } from "../src/core/registry.js";
import { tempDir, writeModule } from "./support.js";

describe("registry", () => {
  it("resolves extends chains parent first and combines requires and variables", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "base", requires: ["a"], variables: [{ name: "x", message: "x", default: "1" }] });
    await writeModule(dir, { id: "mid", extends: "base", requires: ["b", "a"] });
    await writeModule(dir, {
      id: "leaf",
      extends: "mid",
      variables: [{ name: "x", message: "override", default: "2" }, { name: "y", message: "y" }],
    });
    const leaf = (await loadRegistry([dir])).get("leaf");
    expect(leaf?.chain.map((module) => module.manifest.id)).toEqual(["base", "mid", "leaf"]);
    expect(leaf?.requires).toEqual(["a", "b"]);
    expect(leaf?.variables.map((variable) => [variable.name, variable.message])).toEqual([
      ["x", "override"],
      ["y", "y"],
    ]);
  });

  it("rejects extends cycles", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", extends: "b" });
    await writeModule(dir, { id: "b", extends: "a" });
    await expect(loadRegistry([dir])).rejects.toThrow(/cycle/);
  });

  it("takes the nearest monorepo integration, release and locations, but not abstract", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "base", abstract: true, monorepo: { member: "__DIR__" }, release: { type: "node" } });
    await writeModule(dir, { id: "mid", extends: "base" });
    await writeModule(dir, {
      id: "own",
      extends: "base",
      monorepo: { member: "./__DIR__" },
      release: { type: "node", version: "0.0.1" },
    });
    await writeModule(dir, { id: "ws", kind: "workspace", locations: [{ path: "apps", description: "apps" }] });
    await writeModule(dir, { id: "ws2", kind: "workspace", extends: "ws" });
    const registry = await loadRegistry([dir]);
    expect(registry.get("base")?.abstract).toBe(true);
    expect(registry.get("mid")?.abstract).toBe(false);
    expect(registry.get("mid")?.monorepo?.owner).toBe("base");
    expect(registry.get("mid")?.release).toEqual({ type: "node", version: "0.1.0" });
    expect(registry.get("own")?.monorepo).toMatchObject({ owner: "own", member: "./__DIR__", separator: "\n" });
    expect(registry.get("own")?.release).toEqual({ type: "node", version: "0.0.1" });
    expect(registry.get("ws2")?.release).toBeUndefined();
    expect(registry.get("ws2")?.locations.map((location) => location.path)).toEqual(["apps"]);
  });

  it("rejects a module that extends itself", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", extends: "a" });
    await expect(loadRegistry([dir])).rejects.toThrow(/cycle/);
  });

  it("rejects an unknown parent", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", extends: "missing" });
    await expect(loadRegistry([dir])).rejects.toThrow(/unknown module "missing"/);
  });

  it("rejects a kind that differs from the parent", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", kind: "workspace" });
    await writeModule(dir, { id: "b", extends: "a" });
    await expect(loadRegistry([dir])).rejects.toThrow(/extends "a", a workspace/);
  });

  it("rejects an id that differs from the folder name", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a" });
    await writeModule(dir, { id: "b" });
    const { rename } = await import("node:fs/promises");
    await rename(join(dir, "b"), join(dir, "c"));
    await expect(loadRegistry([dir])).rejects.toThrow(/must equal its folder name/);
  });

  it("rejects duplicate ids across folders", async () => {
    const first = await tempDir();
    const second = await tempDir();
    await writeModule(first, { id: "a" });
    await writeModule(second, { id: "a" });
    await expect(loadRegistry([first, second])).rejects.toThrow(/Duplicate module id "a"/);
  });

  it("reports an invalid manifest with its file", async () => {
    const dir = await tempDir();
    await writeModule(dir, { id: "a", description: "" });
    await expect(loadRegistry([dir])).rejects.toThrow(/Invalid module manifest .*module\.json/);
  });

  it("loads the built-in modules", async () => {
    const registry = await loadRegistry([join(import.meta.dirname, "..", "modules")]);
    expect(registry.size).toBeGreaterThanOrEqual(8);
  });
});
