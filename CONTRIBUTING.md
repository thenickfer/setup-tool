# Contributing & Committing

This repository uses [Conventional Commits](https://www.conventionalcommits.org/) to automate versioning, `CHANGELOG.md`, GitHub Releases, and npm publishing via Release Please.

## Commit message format

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

- Keep `<description>` imperative, lowercase, and without a trailing period (for example `feat: add rust module`).
- Add `!` before `:` or a `BREAKING CHANGE: <details>` footer to mark a breaking change.

## Commit types and version bumps

| Type | Purpose | Release bump |
|---|---|---|
| `feat` | New feature or module | Minor |
| `fix` | Bug fix | Patch |
| `perf` | Performance improvement | Patch |
| `<type>!` / `BREAKING CHANGE` | Incompatible CLI or module contract change | Major |
| `docs` | Documentation only | None |
| `refactor` | Code change that neither fixes a bug nor adds a feature | None |
| `test` | Adding or updating tests | None |
| `build`, `ci`, `chore`, `style` | Tooling, workflows, maintenance, formatting | None |

## Examples

```text
feat: add release-please generation for projects and monorepos
fix(ui): preserve cursor position when toggling checklist options
feat(schema)!: require explicit version in release block

BREAKING CHANGE: module manifests with a release section must now specify version explicitly.
```

## Release flow (`dev` -> `main`)

1. Run `npm run check` locally before pushing (also enforced by `lefthook` on `git push`).
2. Merge feature branches into `dev` using Conventional Commits (or squash-merge PRs with a Conventional Commit title).
3. Pushing to `dev` triggers `.github/workflows/create-dev-pr.yml`, which opens or updates the release PR into `main`.
4. Merging into `main` triggers `.github/workflows/release.yml`, which creates the GitHub Release and tags (including the floating major tag), syncs `main` back into `dev`, runs `npm run check && npm run test:integration` in an isolated read-only `verify` job, and then publishes `@thenickfer/setup-tool` to npm with `--ignore-scripts --provenance`.
