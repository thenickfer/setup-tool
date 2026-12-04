interface Symbols {
  readonly header: string;
  readonly pointer: string;
  readonly radioOn: string;
  readonly radioOff: string;
  readonly checkOn: string;
  readonly checkOff: string;
  readonly success: string;
  readonly failure: string;
  readonly warning: string;
  readonly step: string;
  readonly arrows: string;
  readonly box: { readonly tl: string; readonly tr: string; readonly bl: string; readonly br: string; readonly h: string; readonly v: string };
  readonly tree: { readonly branch: string; readonly last: string; readonly pipe: string; readonly space: string };
}

type Paint = (text: string) => string;

export interface Theme {
  readonly symbols: Symbols;
  readonly cyan: Paint;
  readonly magenta: Paint;
  readonly green: Paint;
  readonly red: Paint;
  readonly yellow: Paint;
  readonly dim: Paint;
  readonly bold: Paint;
}

const UNICODE: Symbols = {
  header: "◆",
  pointer: "→",
  radioOn: "(●)",
  radioOff: "(○)",
  checkOn: "[✓]",
  checkOff: "[ ]",
  success: "✓",
  failure: "✗",
  warning: "⚠",
  step: "›",
  arrows: "↑↓",
  box: { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" },
  tree: { branch: "├─ ", last: "└─ ", pipe: "│  ", space: "   " },
};

const ASCII: Symbols = {
  header: "*",
  pointer: ">",
  radioOn: "(*)",
  radioOff: "( )",
  checkOn: "[x]",
  checkOff: "[ ]",
  success: "+",
  failure: "x",
  warning: "!",
  step: ">",
  arrows: "Up/Down",
  box: { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" },
  tree: { branch: "|- ", last: "`- ", pipe: "|  ", space: "   " },
};

const ansi = (enabled: boolean, open: number, close: number): Paint =>
  enabled ? (text) => `\u001B[${String(open)}m${text}\u001B[${String(close)}m` : (text) => text;

/** Builds a theme; colour and Unicode are decided by the caller. */
export const createTheme = (options: { color: boolean; unicode: boolean }): Theme => ({
  symbols: options.unicode ? UNICODE : ASCII,
  cyan: ansi(options.color, 36, 39),
  magenta: ansi(options.color, 35, 39),
  green: ansi(options.color, 32, 39),
  red: ansi(options.color, 31, 39),
  yellow: ansi(options.color, 33, 39),
  dim: ansi(options.color, 2, 22),
  bold: ansi(options.color, 1, 22),
});

type Env = Readonly<Record<string, string | undefined>>;

/** Decides colour support: NO_COLOR wins, then FORCE_COLOR, then whether stdout is a terminal. */
export const detectColor = (env: Env, isTTY: boolean): boolean => {
  if (env["NO_COLOR"] !== undefined && env["NO_COLOR"] !== "") return false;
  if (env["FORCE_COLOR"] !== undefined) return env["FORCE_COLOR"] !== "0";
  return isTTY && env["TERM"] !== "dumb";
};

/** Decides whether the terminal can show Unicode symbols, falling back to ASCII otherwise. */
export const detectUnicode = (env: Env, platform: string): boolean => {
  if (platform === "win32") {
    return Boolean(env["WT_SESSION"] ?? env["TERM_PROGRAM"] ?? env["ConEmuTask"]) || env["TERM"] === "xterm-256color";
  }
  if (env["TERM"] === "linux" || env["TERM"] === "dumb") return false;
  const locale = env["LC_ALL"] ?? env["LC_CTYPE"] ?? env["LANG"];
  return locale === undefined || locale === "" || /utf-?8/i.test(locale);
};

export const theme: Theme = createTheme({
  color: detectColor(process.env, process.stdout.isTTY),
  unicode: detectUnicode(process.env, process.platform),
});
