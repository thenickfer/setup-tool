import { describe, expect, it } from "vitest";
import {
  applyPlaceholders,
  buildPlaceholderValues,
  listVariablePlaceholders,
  variablePlaceholderKey,
} from "../src/core/placeholders.js";

const values = buildPlaceholderValues(
  { name: "my-app", path: "services/my-app" },
  new Map([["modulePath", "example.com/my-app"]]),
);

describe("placeholders", () => {
  it("replaces names, directory and variables", () => {
    const text = "__NAME__ __SNAKE_NAME__ __DIR__ __VAR_MODULE_PATH__";
    expect(applyPlaceholders(text, values, "t")).toBe("my-app my_app services/my-app example.com/my-app");
  });

  it("works next to underscores, as in file names", () => {
    expect(applyPlaceholders("test___SNAKE_NAME__.py", values, "t")).toBe("test_my_app.py");
  });

  it("leaves other double-underscore words alone", () => {
    expect(applyPlaceholders("__init__ __name__ {{ name }}", values, "t")).toBe("__init__ __name__ {{ name }}");
  });

  it("fails on an unresolved variable", () => {
    expect(() => applyPlaceholders("__VAR_MISSING__", values, "file.txt")).toThrow(
      "Unresolved placeholder __VAR_MISSING__ in file.txt",
    );
  });

  it("maps camelCase variable names to upper snake keys", () => {
    expect(variablePlaceholderKey("modulePath")).toBe("VAR_MODULE_PATH");
    expect(variablePlaceholderKey("ext")).toBe("VAR_EXT");
  });

  it("lists the variable placeholders used in a text", () => {
    expect(listVariablePlaceholders("__NAME__ __VAR_A__ __VAR_B_C__")).toEqual(["VAR_A", "VAR_B_C"]);
  });
});
