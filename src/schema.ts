import { z } from "zod";

export const MODULE_KINDS = ["project", "workspace"] as const;
export const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const VARIABLE_NAME_PATTERN = /^[a-z][a-zA-Z0-9]*$/;

const isValidRegex = (source: string): boolean => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
};

const idSchema = z.string().regex(NAME_PATTERN, "must match ^[a-z][a-z0-9-]*$");
const variableNameSchema = z
  .string()
  .regex(VARIABLE_NAME_PATTERN, "must be camelCase and match ^[a-z][a-zA-Z0-9]*$");
const commandSchema = z.array(z.string().min(1)).min(1, "a command needs at least one argument");
const commandListSchema = z.array(commandSchema).default([]);
const relativePathSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/, "must be a plain relative path")
  .refine((path) => path.split("/").every((segment) => segment !== "." && segment !== ".."), {
    error: "must not contain . or .. segments",
  });

const locationSchema = z.strictObject({
  path: relativePathSchema,
  description: z.string().min(1),
});

const makeTargetsSchema = z.record(idSchema, z.array(z.string().min(1))).default({});

const monorepoSchema = z.strictObject({
  member: z.string().min(1),
  separator: z.string().default("\n"),
  removeFromMembers: z.array(relativePathSchema).default([]),
  postCreate: commandListSchema,
  make: makeTargetsSchema,
  makeEachMember: makeTargetsSchema,
});

const choiceSchema = z.strictObject({
  value: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1).optional(),
  vars: z.record(variableNameSchema, z.string()).default({}),
});

const variableSchema = z
  .strictObject({
    name: variableNameSchema,
    message: z.string().min(1),
    default: z.string().optional(),
    pattern: z.string().refine(isValidRegex, "must be a valid regular expression").optional(),
    choices: z.array(choiceSchema).min(1).optional(),
  })
  .refine((variable) => !(variable.pattern !== undefined && variable.choices !== undefined), {
    error: "use either pattern or choices, not both",
  })
  .refine(
    (variable) =>
      variable.choices === undefined ||
      variable.default === undefined ||
      variable.choices.some((choice) => choice.value === variable.default),
    { error: "default must be the value of one of the choices" },
  );

const releaseSchema = z.strictObject({
  type: z.string().min(1),
  version: z.string().min(1).default("0.1.0"),
});

export const moduleManifestSchema = z.strictObject({
  id: idSchema,
  label: z.string().min(1),
  description: z.string().min(1),
  kind: z.enum(MODULE_KINDS),
  abstract: z.boolean().default(false),
  extends: idSchema.optional(),
  requires: z.array(z.string().min(1)).default([]),
  variables: z.array(variableSchema).default([]),
  generate: commandListSchema,
  postCreate: commandListSchema,
  afterMove: commandListSchema,
  nextSteps: z.array(z.string().min(1)).default([]),
  locations: z.array(locationSchema).default([]),
  monorepo: monorepoSchema.optional(),
  release: releaseSchema.optional(),
});

const nodeFields = {
  name: idSchema.optional(),
  module: idSchema,
  variables: z.record(z.string(), z.string()).optional(),
};

export interface ChildNodeConfig {
  path: string;
  name?: string | undefined;
  module: string;
  variables?: Record<string, string> | undefined;
  children?: ChildNodeConfig[] | undefined;
}

const childNodeSchema: z.ZodType<ChildNodeConfig> = z.lazy(() =>
  z.strictObject({
    path: z.string().min(1),
    ...nodeFields,
    children: z.array(childNodeSchema).optional(),
  }),
);

export const treeConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  ...nodeFields,
  children: z.array(childNodeSchema).optional(),
});

export type ModuleManifest = z.infer<typeof moduleManifestSchema>;
export type ModuleKind = ModuleManifest["kind"];
export type ModuleVariable = ModuleManifest["variables"][number];
export type Command = ModuleManifest["generate"][number];
export type ModuleLocation = ModuleManifest["locations"][number];
export type MonorepoIntegration = NonNullable<ModuleManifest["monorepo"]>;
export type TreeConfig = z.infer<typeof treeConfigSchema>;
export type ReleaseConfig = NonNullable<ModuleManifest["release"]>;
