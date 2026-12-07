import { describe, expect, it } from "vitest";
import { moduleManifestSchema, treeConfigSchema } from "../src/schema.js";

const valid = { id: "demo", label: "Demo", description: "A demo", kind: "project" };

describe("module manifest schema", () => {
  it("accepts a minimal manifest and fills defaults", () => {
    const parsed = moduleManifestSchema.parse(valid);
    expect(parsed.requires).toEqual([]);
    expect(parsed.generate).toEqual([]);
    expect(parsed.afterMove).toEqual([]);
    expect(parsed.release).toBeUndefined();
  });

  it("fills the default release version when omitted", () => {
    const parsed = moduleManifestSchema.parse({ ...valid, release: { type: "go" } });
    expect(parsed.release).toEqual({ type: "go", version: "0.1.0" });
  });

  it.each([
    ["a missing description", { ...valid, description: undefined }],
    ["an unknown field", { ...valid, extra: true }],
    ["an invalid id", { ...valid, id: "Demo" }],
    ["an unknown kind", { ...valid, kind: "library" }],
    ["an empty command", { ...valid, postCreate: [[]] }],
    ["a string command", { ...valid, postCreate: ["npm install"] }],
    ["a parent path to remove from members", { ...valid, monorepo: { member: "x", removeFromMembers: ["../x"] } }],
    ["an absolute location", { ...valid, locations: [{ path: "/apps", description: "d" }] }],
    ["a monorepo section without member", { ...valid, monorepo: { postCreate: [] } }],
    ["a release section without type", { ...valid, release: { version: "0.1.0" } }],
    ["a release section with unknown fields", { ...valid, release: { type: "go", extra: true } }],
    ["a bad variable name", { ...valid, variables: [{ name: "Module-path", message: "m" }] }],
    ["an invalid pattern", { ...valid, variables: [{ name: "x", message: "m", pattern: "(" }] }],
    [
      "both pattern and choices",
      { ...valid, variables: [{ name: "x", message: "m", pattern: "a", choices: [{ value: "a", label: "A" }] }] },
    ],
    [
      "a default outside the choices",
      { ...valid, variables: [{ name: "x", message: "m", default: "b", choices: [{ value: "a", label: "A" }] }] },
    ],
  ])("rejects %s", (_, manifest) => {
    expect(moduleManifestSchema.safeParse(manifest).success).toBe(false);
  });
});

describe("tree config schema", () => {
  it("accepts nested children", () => {
    const tree = { module: "ws", children: [{ path: "a", module: "ws", children: [{ path: "b", module: "p" }] }] };
    expect(treeConfigSchema.safeParse(tree).success).toBe(true);
  });

  it("requires a path on children", () => {
    expect(treeConfigSchema.safeParse({ module: "ws", children: [{ module: "p" }] }).success).toBe(false);
  });

  it("rejects unknown fields", () => {
    expect(treeConfigSchema.safeParse({ module: "p", colour: "red" }).success).toBe(false);
  });
});
