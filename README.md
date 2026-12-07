# setup-tool

Create new repositories locally, for single projects and monorepos, from
pluggable modules.

```sh
npx @thenickfer/setup-tool my-app                         # interactive wizard
npx @thenickfer/setup-tool my-app --config tree.json      # non-interactive
npx @thenickfer/setup-tool list                           # available modules
```

Requires Node.js 26 or later and `git`. Each module lists the other programs
it needs (`uv`, `go`, `npm`…); they are checked before anything is written.

## Options

| Option | Meaning |
|---|---|
| `--config <file>` | Project tree as JSON; skips the wizard |
| `--modules <path>` | Load extra module folders (repeatable). Duplicate ids are an error |
| `--dry-run` | Print the tree, files and commands; change nothing |

The target folder must be missing, empty, or contain only `.git`. An existing
`.git` is left untouched; otherwise `git init` runs at the root. Nothing is ever
committed or pushed.

The repository is built in a staging folder next to the target and moved in at
the end. If a command fails, the target is left unchanged and the failing
project and command are reported.

## Interactive wizard

- **Quick setup** picks one project module, asks only the questions that have
  no default, then shows a review.
- **Full setup** asks for the name and layout (single project or monorepo),
  lets you add projects and nested workspaces, lets you change the default
  options of the projects you tick, then shows a review. Each new project goes
  in one of the workspace's default folders (`apps/<name>` or `pkg/<name>`) or
  in a custom path.

The review shows the tree and every command, and can save the tree as a
`--config` file. Arrow keys move, Space toggles a checklist item, Enter
confirms, Ctrl+C cancels without writing anything. `NO_COLOR` is respected,
and the wizard falls back to ASCII when the terminal cannot show Unicode.
Without a terminal, use `--config`.

## Config file

A repository is a recursive node. A single repository is a root node with a
`project` module; a monorepo is a root node with a `workspace` module, whose
`children` may nest. Children are plain folders: no nested `.git`, no
submodules.

```json
{
  "name": "acme",
  "module": "workspace",
  "children": [
    { "path": "services/api", "module": "go",
      "variables": { "modulePath": "github.com/acme/acme/services/api" } },
    { "path": "web", "module": "react-vite", "variables": { "language": "ts" } },
    { "path": "tools", "module": "workspace", "children": [
      { "path": "scripts", "module": "python" }
    ] }
  ]
}
```

- `path` is relative to the parent. Absolute paths, `..`, duplicates and
  overlapping siblings are rejected.
- `name` defaults to the last path segment (the target folder's name for the
  root) and must match `^[a-z][a-z0-9-]*$`.
- `variables` answers module questions; unknown or invalid values are errors.

## Monorepos

A monorepo root gets:

- one language workspace per language present, pointing to its projects:
  `package.json` with npm `workspaces` for Node.js projects, `go.work` for Go
  modules, and `pyproject.toml` with a uv workspace for Python projects;
- their lockfiles and environments at the root. Each project is first created
  on its own, then its own lockfile and environment (`package-lock.json` and
  `node_modules`, `uv.lock` and `.venv`) are replaced by the root's;
- a `Makefile` that drives those workspaces, for example:

```make
install:
	uv sync --all-packages
	npm install
	go work sync

test:
	uv run --directory apps/api pytest
	npm test --workspaces --if-present
	go test ./apps/server/...
```

```sh
make install && make test && make build
```

The language workspaces and the `Makefile` always live at the repository root;
nested workspaces only group folders.

## Built-in modules

| id | Contents |
|---|---|
| `workspace` | README, `.editorconfig`, `.gitignore`, root `Makefile`; default folders `apps/` and `pkg/` |
| `python` | `uv init --lib`, src layout, pytest |
| `fastapi` | extends `python`; a `/health` endpoint and its test |
| `node` | abstract base of the Node.js modules: npm workspaces in a monorepo |
| `node-js` | bare JavaScript, `node:test` |
| `node-ts` | bare TypeScript, `node:test` on TypeScript sources |
| `react-vite` | `create-vite`, TypeScript or JavaScript, Vitest |
| `nestjs` | `@nestjs/cli new`, TypeScript or JavaScript, npm, no git |
| `go` | `go mod init`, a command, an internal package and a test |

## How to add a module

Add one folder under `modules/` (or in your own folder, loaded with
`--modules`). No change to `src/` is needed.

```
modules/
  my-module/
    module.json
    files/            # optional templates for the project
    monorepo-files/   # optional templates for the monorepo root (workspaces, or with "monorepo")
```

`module.json`:

```json
{
  "id": "my-module",
  "label": "My module",
  "description": "One short line shown next to the label",
  "kind": "project",
  "extends": "python",
  "requires": ["uv"],
  "variables": [
    { "name": "port", "message": "HTTP port", "default": "8000", "pattern": "[0-9]+" }
  ],
  "generate": [],
  "postCreate": [["uv", "add", "uvicorn"]],
  "afterMove": [],
  "nextSteps": ["uv run pytest"]
}
```

| Field | Meaning |
|---|---|
| `id` | Unique; equal to the folder name |
| `label`, `description` | Shown in prompts and in `list` |
| `kind` | `project` or `workspace` (only workspaces have children) |
| `abstract` | `true` for a base that is only meant to be extended; hidden from the wizard and `list` |
| `extends` | Optional parent of the same kind, applied first. Cycles are rejected |
| `requires` | Programs that must be on `PATH` |
| `variables` | Questions: `name` (camelCase), `message`, optional `default`, and either `pattern` (must match the whole value) or `choices` |
| `generate` | Official generator commands, run before files are copied |
| `postCreate` | Commands run after files are copied, for example to install dependencies and create lockfiles |
| `afterMove` | Commands run in the final folder after the move, for example to repair environments with absolute paths. A failure here is a warning |
| `nextSteps` | Lines shown in the final summary |
| `locations` | Workspaces only: default folders offered for new projects, each `{ "path", "description" }` |
| `monorepo` | Projects only: how the project joins a monorepo root (see below) |
| `release` | Projects only: `{ "type", "version" }` added to the root `release-please-config.json`, `.release-please-manifest.json`, `CONTRIBUTING.md` and release workflows |

Commands are argument arrays, run without a shell in the project folder. With
`extends`, the order is: parent `generate`, parent files, child `generate`,
child files, parent `postCreate`, child `postCreate`. `requires` and
`variables` are combined; a child variable with the same name replaces the
parent's.

A choice can set extra values for other placeholders, which is how
`react-vite` picks both the template and the file extension from one answer:

```json
{ "value": "ts", "label": "TypeScript", "vars": { "template": "react-ts", "ext": "tsx" } }
```

### Joining a monorepo

When the root is a workspace, every project whose module (or a module it
extends) has a `monorepo` section is linked at the root. Projects are grouped
by the module that declares the section, so all Node.js modules share one npm
workspace through the abstract `node` module. After all projects are built,
for each group:

1. the paths in `removeFromMembers` are deleted from each member;
2. the templates in `monorepo-files/` are copied to the root;
3. the `postCreate` commands of the section run at the root.

```json
"monorepo": {
  "member": "\"__DIR__\"",
  "separator": ",\n    ",
  "removeFromMembers": ["node_modules", "package-lock.json"],
  "postCreate": [["npm", "install"]],
  "make": { "install": ["npm install"], "test": ["npm test --workspaces --if-present"] },
  "makeEachMember": {}
}
```

`member` is rendered once per member. In `monorepo-files/` and the section's
commands, `__MEMBERS__` is the list of rendered members joined with
`separator` (a newline by default); a command argument that is exactly
`__MEMBERS__` becomes one argument per member, as in
`["go", "work", "init", "__MEMBERS__"]`. The root's own placeholders apply too.

`make` and `makeEachMember` add recipe lines to the root `Makefile`, by target
name. `make` lines are added once (they may use `__MEMBERS__`);
`makeEachMember` lines are repeated for each member with the member's
placeholders, as in `"test": ["go test ./__DIR__/..."]`. A workspace module's
`monorepo-files/` are written only when it is the repository root, after every
integration; in them, `__MAKE_<TARGET>__` holds the collected recipe lines of
that target (`__MAKE_TEST__`), or nothing if no project contributes one.

### Templates

- Placeholders work in file contents, file paths and command arguments:
  `__NAME__` (kebab-case), `__SNAKE_NAME__`, `__DIR__` (path from the
  repository root, `.` for the root), `__PROJECTS__` (space-separated paths
  of the projects inside a workspace, relative to it) and `__VAR_<NAME>__` for
  variables, where
  `modulePath` becomes `__VAR_MODULE_PATH__`. An unresolved `__VAR_*__` is an
  error. Variable defaults and messages may use the first three.
- Name the ignore file `_gitignore`; it becomes `.gitignore` (npm drops
  `.gitignore` from packages).
- Template files never overwrite generator output. `.gitignore` is the
  exception: it is merged line by line without duplicates. A child module's
  file replaces the same file from its parent.
- Binary files are copied unchanged.
- Do not store lockfiles; produce them in `postCreate`.

`npm run check` validates every module folder against this contract, including
that each `__VAR_*__` placeholder has a matching variable.

## Development

```sh
npm install
npm run check              # types, lint, dependency rules, structure, knip, unit tests
npm run test:integration   # generates every module and runs its tests (needs network)
npm run build              # bundles src/ into dist/
```

`npm run check` also runs on `git push` through lefthook, and staged files are
linted on commit. See `AGENTS.md` for the code rules and how they are enforced.

The `knip` script sets `NAPI_RS_FORCE_WASI=true` so its parser runs as
WebAssembly; the native build needs AVX2, which some CPUs lack.

## Publishing

Releases are automated through Release Please and GitHub Actions (see `CONTRIBUTING.md`):

1. Push or squash-merge Conventional Commits into `dev`; `.github/workflows/create-dev-pr.yml` opens or updates the release PR targeting `main`.
2. Merge the release PR into `main`; `.github/workflows/release.yml` tags the release, syncs `main` back into `dev`, runs `npm run check` and `npm run test:integration` in an isolated read-only `verify` job, and then builds and publishes with `npm publish --access public --ignore-scripts --provenance` via npm Trusted Publishing (OIDC).

`prepublishOnly` runs `npm run check` and `npm run test:integration`, which
builds `dist/` first. The package contains only `dist/` and `modules/`, and it
is public, so keep secrets and internal details out of modules.

## License

MIT
