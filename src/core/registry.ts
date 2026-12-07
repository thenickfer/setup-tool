import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  moduleManifestSchema,
  type Command,
  type ModuleKind,
  type ModuleLocation,
  type ModuleManifest,
  type ModuleVariable,
  type MonorepoIntegration,
  type ReleaseConfig
} from "../schema.js";
import { SetupError } from "./errors.js";

interface LoadedModule {
  readonly manifest: ModuleManifest;
  readonly dir: string;
  readonly filesDir: string | undefined;
  readonly monorepoFilesDir: string | undefined;
}

export interface ResolvedMonorepo extends MonorepoIntegration {
  readonly owner: string;
  readonly filesDir: string | undefined;
}

export interface ResolvedModule {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly kind: ModuleKind;
  readonly abstract: boolean;
  readonly chain: readonly LoadedModule[];
  readonly requires: readonly string[];
  readonly variables: readonly ModuleVariable[];
  readonly afterMove: readonly Command[];
  readonly nextSteps: readonly string[];
  readonly locations: readonly ModuleLocation[];
  readonly monorepo: ResolvedMonorepo | undefined;
  readonly release: ReleaseConfig | undefined;
}

export type Registry = ReadonlyMap<string, ResolvedModule>;

const readManifest = async (dir: string): Promise<ModuleManifest> => {
  const file = join(dir, "module.json");
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new SetupError(`Cannot read ${file}`, [String(error)]);
  }
  const parsed = moduleManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SetupError(`Invalid module manifest ${file}`, [z.prettifyError(parsed.error)]);
  }
  return parsed.data;
};

const loadModule = async (dir: string, folderName: string): Promise<LoadedModule> => {
  const manifest = await readManifest(dir);
  if (manifest.id !== folderName) {
    throw new SetupError(`Module id "${manifest.id}" must equal its folder name "${folderName}"`, [dir]);
  }
  const optionalDir = (name: string): string | undefined => (existsSync(join(dir, name)) ? join(dir, name) : undefined);
  return { manifest, dir, filesDir: optionalDir("files"), monorepoFilesDir: optionalDir("monorepo-files") };
};

const loadFolder = async (root: string): Promise<LoadedModule[]> => {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    throw new SetupError(`Cannot read modules folder ${root}`, [String(error)]);
  }
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  return Promise.all(folders.map((name) => loadModule(join(root, name), name)));
};

const buildChain = (id: string, modules: ReadonlyMap<string, LoadedModule>): LoadedModule[] => {
  const chain: LoadedModule[] = [];
  const seen: string[] = [];
  let current: string | undefined = id;
  while (current !== undefined) {
    if (seen.includes(current)) {
      throw new SetupError(`Module "${id}" has an extends cycle: ${[...seen, current].join(" -> ")}`);
    }
    seen.push(current);
    const loaded = modules.get(current);
    if (loaded === undefined) {
      throw new SetupError(`Module "${seen.at(-2) ?? id}" extends unknown module "${current}"`);
    }
    chain.unshift(loaded);
    current = loaded.manifest.extends;
  }
  return chain;
};

const mergeVariables = (chain: readonly LoadedModule[]): ModuleVariable[] => {
  const byName = new Map<string, ModuleVariable>();
  for (const loaded of chain) {
    for (const variable of loaded.manifest.variables) byName.set(variable.name, variable);
  }
  return [...byName.values()];
};

const nearest = <T>(chain: readonly LoadedModule[], pick: (loaded: LoadedModule) => T | undefined): T | undefined =>
  chain.map(pick).findLast((value) => value !== undefined);

const resolveMonorepo = (chain: readonly LoadedModule[]): ResolvedMonorepo | undefined =>
  nearest(chain, (loaded) => {
    const { monorepo } = loaded.manifest;
    return monorepo === undefined ? undefined : { ...monorepo, owner: loaded.manifest.id, filesDir: loaded.monorepoFilesDir };
  });

const resolveModule = (id: string, modules: ReadonlyMap<string, LoadedModule>): ResolvedModule => {
  const chain = buildChain(id, modules);
  const self = chain.at(-1);
  if (self === undefined) throw new SetupError(`Unknown module "${id}"`);
  const { manifest } = self;
  const mismatched = chain.find((loaded) => loaded.manifest.kind !== manifest.kind);
  if (mismatched !== undefined) {
    throw new SetupError(
      `Module "${id}" is a ${manifest.kind} but extends "${mismatched.manifest.id}", a ${mismatched.manifest.kind}`,
    );
  }
  return {
    id,
    label: manifest.label,
    description: manifest.description,
    kind: manifest.kind,
    abstract: manifest.abstract,
    chain,
    requires: [...new Set(chain.flatMap((loaded) => loaded.manifest.requires))],
    variables: mergeVariables(chain),
    afterMove: chain.flatMap((loaded) => loaded.manifest.afterMove),
    nextSteps: chain.flatMap((loaded) => loaded.manifest.nextSteps),
    locations: nearest(chain, (loaded) => (loaded.manifest.locations.length > 0 ? loaded.manifest.locations : undefined)) ?? [],
    monorepo: resolveMonorepo(chain),
    release: nearest(chain, (loaded) => loaded.manifest.release),
  };
};

export const loadRegistry = async (folders: readonly string[]): Promise<Registry> => {
  const modules = new Map<string, LoadedModule>();
  for (const folder of folders) {
    for (const loaded of await loadFolder(folder)) {
      const existing = modules.get(loaded.manifest.id);
      if (existing !== undefined) {
        throw new SetupError(`Duplicate module id "${loaded.manifest.id}"`, [existing.dir, loaded.dir]);
      }
      modules.set(loaded.manifest.id, loaded);
    }
  }
  const registry = new Map<string, ResolvedModule>();
  for (const id of [...modules.keys()].sort()) registry.set(id, resolveModule(id, modules));
  return registry;
};
