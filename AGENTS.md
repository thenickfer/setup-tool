# Agent instructions

`setup-tool` is a CLI that creates new repositories, single projects or
monorepos, from modules in `modules/`. Read `README.md` for usage and the
module contract.

## Rules that are not negotiable

- Never write a comment to justify a non-ideal architecture decision. Fix the
  design. If you cannot, stop and ask the owner.
- Never weaken, disable or bypass a check (rule config, exclusions, limits,
  hooks, `--no-verify`) without the owner's explicit approval.
- Do not satisfy a rule artificially, for example by splitting a file into
  meaningless parts.
- Run `npm run check` before reporting any step as done.
- A new structural or code-organisation rule is added together with an
  automated check that fails, and a test with a violating fixture. Prose here
  is guidance, not enforcement.

## Design

- Adding a language or framework means adding one folder under `modules/`,
  with no change to `src/`. No source file may branch on a module id; the
  structure check rejects string literals equal to a module id. The module
  kinds `project` and `workspace` are contract vocabulary, not ids, even though
  a module is also called `workspace`.
- Layers: `src/cli.ts` wires `core`, `ui` and `schema` together. `core` and
  `ui` import only themselves and `schema`. `schema` imports nothing internal.
  `scripts/` may import `core` and `schema`.
- Processes run only from `src/core/run.ts` and `src/core/git.ts`, never with
  a shell.
- Monorepo roots are linked generically: a project module's `monorepo`
  section (often on an abstract base module) says how it joins the root
  (`monorepo-files/`, `__MEMBERS__`, root commands, `make` recipes collected
  into the root `Makefile` as `__MAKE_<TARGET>__`). `src/` never knows about
  npm, Go or uv.
- Builds happen in a staging folder next to the target and are moved in at the
  end, so a failure leaves the target unchanged. Build and `--dry-run` share
  the step list from `src/core/steps.ts`.

## Code style

- No comments in `src/` or `scripts/`, except a `/** JSDoc */` block directly
  before a function, method or function-valued `const` that explains its
  usage. A shebang is allowed.
- No `any`, non-null assertions, `@ts-` directives or inline lint disabling.
- File and folder names are kebab-case.
- There are no size or complexity limits; keep functions focused anyway.

## Where the checks live

| Rule | Enforced by |
|---|---|
| Layer imports | `eslint-plugin-boundaries` in `eslint.config.ts` |
| No cycles, orphans or imports across `core` and `ui` | `.dependency-cruiser.json` |
| Layout, kebab-case, module contract, no module ids in `src/` | `scripts/check-structure.ts` |
| Strict types | `typescript-eslint` strict type-checked, `tsc` strict |
| Processes only in `run.ts`/`git.ts`, no `shell` | ESLint `no-restricted-imports`, `no-restricted-syntax` |
| Comments | `scripts/no-comments-rule.ts` (local ESLint rule) |
| No inline lint disabling | `linterOptions.noInlineConfig` |
| Unused files, exports, dependencies | `knip` |

`npm test` runs the fast unit tests used by `npm run check`.
`npm run test:integration` builds the CLI, generates every module, runs each
project's tests and build, and checks the packed tarball; it needs network
access and the module tools (`uv`, `go`, `node`, `npm`, `git`).
