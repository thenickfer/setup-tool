# __NAME__

> This is an auto-generated README created by [`@thenickfer/setup-tool`](https://github.com/thenickfer/setup-tool) for LiS.

A monorepo. Each project lives in its own folder and has its own README.

Projects: `__PROJECTS__`

## Development

```sh
make install   # install every project's dependencies
make test      # run every project's tests
make build     # build every project
```

Projects of the same language are linked by a workspace at the root (npm
`package.json`, `go.work`, uv `pyproject.toml`), with one lockfile per
language. The root `Makefile` drives those workspaces.
