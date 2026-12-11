# __NAME__

> This is an auto-generated README created by [`@thenickfer/setup-tool`](https://github.com/thenickfer/setup-tool) for LiS.

A Go module, `__VAR_MODULE_PATH__`.

## Development

```sh
go test ./...            # run the tests
go build ./...           # build everything
go run ./cmd/__NAME__    # run the command
```

- `cmd/__NAME__/` holds the executable.
- `internal/` holds packages private to this module.

## Build targets

The scaffold defaults to build OS `__VAR_BUILD_OS__` and architecture
`__VAR_BUILD_ARCH__`. The value `host` uses the host OS or architecture
reported by Go. Run `make build` with GNU Make to compile the executable
into `bin/`, with the target OS and architecture in the filename.

Override either target without regenerating the project:

```sh
make build GOOS=linux GOARCH=arm64
```

This also works from the workspace root to override the Go projects' targets.
For a project that uses cgo, pass `CGO_ENABLED=1` and set `CC` to an installed
compiler for the target (for example, `CC='zig cc -target aarch64-linux-gnu'`).
Without an override, Go uses its usual cgo defaults.
