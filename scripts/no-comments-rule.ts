import type { Rule, SourceCode } from "eslint";

type Comment = ReturnType<SourceCode["getAllComments"]>[number];

interface Nodeish {
  readonly type: string;
  readonly [key: string]: unknown;
}

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "TSDeclareFunction",
]);

const asNode = (value: unknown): Nodeish | undefined =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
    ? (value as Nodeish)
    : undefined;

const isFunctionLike = (value: unknown): boolean => {
  const node = asNode(value);
  if (node === undefined) return false;
  if (FUNCTION_TYPES.has(node.type)) return true;
  if (node.type === "VariableDeclaration" && Array.isArray(node["declarations"])) {
    const declarations: unknown[] = node["declarations"];
    return declarations.length === 1 && isFunctionLike(asNode(declarations[0])?.["init"]);
  }
  if (node.type === "MethodDefinition" || node.type === "Property") return isFunctionLike(node["value"]);
  if (node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") {
    return isFunctionLike(node["declaration"]);
  }
  return false;
};

const startOf = (value: unknown): number | undefined => {
  const range = asNode(value)?.["range"];
  return Array.isArray(range) && typeof range[0] === "number" ? range[0] : undefined;
};

const nodesStartingAt = (sourceCode: SourceCode, start: number): unknown[] => {
  const nodes: unknown[] = [];
  let node: unknown = sourceCode.getNodeByRangeIndex(start);
  while (node !== null && startOf(node) === start) {
    nodes.push(node);
    node = asNode(node)?.["parent"] ?? null;
  }
  return nodes;
};

const documentsFunction = (sourceCode: SourceCode, comment: Comment): boolean => {
  if (comment.type !== "Block" || !comment.value.startsWith("*")) return false;
  const next = sourceCode.getTokenAfter(comment, { includeComments: true });
  const start = startOf(next);
  if (next === null || next.type === "Block" || next.type === "Line" || start === undefined) return false;
  return nodesStartingAt(sourceCode, start).some(isFunctionLike);
};

export const noCommentsRule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow comments except a JSDoc block directly before a function" },
    messages: {
      comment: "Comments are not allowed, except a /** JSDoc */ block directly before a function or method.",
    },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        for (const comment of sourceCode.getAllComments()) {
          const shebang = (comment.type as string) === "Shebang";
          if (comment.loc && !shebang && !documentsFunction(sourceCode, comment)) {
            context.report({ loc: comment.loc, messageId: "comment" });
          }
        }
      },
    };
  },
};
