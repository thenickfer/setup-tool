import { describe, expect, it } from "vitest";
import { findMissingExecutables, formatCommand, isOnPath, renderCommand } from "../src/core/run.js";
import { buildPlaceholderValues } from "../src/core/placeholders.js";

describe("formatCommand", () => {
  it("quotes only arguments with special characters", () => {
    expect(formatCommand(["uv", "add", "fastapi[standard]", "scripts.test=vitest run", "it's"])).toBe(
      "uv add 'fastapi[standard]' 'scripts.test=vitest run' 'it'\\''s'",
    );
  });
});

describe("renderCommand", () => {
  it("replaces placeholders per argument without splitting", () => {
    const values = buildPlaceholderValues({ name: "a b", path: "." }, new Map());
    expect(renderCommand(["echo", "__NAME__"], values, "t")).toEqual(["echo", "a b"]);
  });
});

describe("executables on PATH", () => {
  it("finds node and reports missing programs", async () => {
    expect(await isOnPath("node")).toBe(true);
    expect(await findMissingExecutables(["node", "definitely-not-a-real-program-42"])).toEqual([
      "definitely-not-a-real-program-42",
    ]);
  });
});
