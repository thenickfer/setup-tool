import { describe, expect, it } from "vitest";
import { createTheme, detectColor, detectUnicode } from "../src/ui/theme.js";

describe("detectColor", () => {
  it("respects NO_COLOR even on a terminal", () => {
    expect(detectColor({ NO_COLOR: "1" }, true)).toBe(false);
  });

  it("ignores an empty NO_COLOR", () => {
    expect(detectColor({ NO_COLOR: "" }, true)).toBe(true);
  });

  it("uses FORCE_COLOR when there is no terminal", () => {
    expect(detectColor({ FORCE_COLOR: "1" }, false)).toBe(true);
    expect(detectColor({ FORCE_COLOR: "0" }, true)).toBe(false);
  });

  it("disables colour without a terminal or on a dumb one", () => {
    expect(detectColor({}, false)).toBe(false);
    expect(detectColor({ TERM: "dumb" }, true)).toBe(false);
  });
});

describe("detectUnicode", () => {
  it("falls back to ASCII on the Linux console and non-UTF-8 locales", () => {
    expect(detectUnicode({ TERM: "linux" }, "linux")).toBe(false);
    expect(detectUnicode({ LANG: "C" }, "linux")).toBe(false);
    expect(detectUnicode({ LC_ALL: "POSIX", LANG: "en_US.UTF-8" }, "linux")).toBe(false);
  });

  it("uses Unicode with a UTF-8 locale", () => {
    expect(detectUnicode({ LANG: "en_US.UTF-8", TERM: "xterm-256color" }, "linux")).toBe(true);
    expect(detectUnicode({ LC_CTYPE: "pt_BR.utf8" }, "darwin")).toBe(true);
  });

  it("uses Unicode in Windows Terminal only", () => {
    expect(detectUnicode({ WT_SESSION: "x" }, "win32")).toBe(true);
    expect(detectUnicode({}, "win32")).toBe(false);
  });
});

describe("createTheme", () => {
  it("uses plain ASCII symbols and no escape codes when asked", () => {
    const theme = createTheme({ color: false, unicode: false });
    expect(theme.green("ok")).toBe("ok");
    expect(theme.symbols.radioOn).toBe("(*)");
    expect(theme.symbols.success).toBe("+");
  });

  it("wraps text in ANSI codes and uses Unicode symbols", () => {
    const theme = createTheme({ color: true, unicode: true });
    expect(theme.green("ok")).toBe("\u001B[32mok\u001B[39m");
    expect(theme.symbols.pointer).toBe("→");
  });
});
