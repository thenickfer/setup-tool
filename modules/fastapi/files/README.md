# __NAME__

> This is an auto-generated README created by [`@thenickfer/setup-tool`](https://github.com/thenickfer/setup-tool) for LiS.

A [FastAPI](https://fastapi.tiangolo.com/) service managed by
[uv](https://docs.astral.sh/uv/).

## Development

```sh
uv sync                                          # install dependencies
uv run fastapi dev src/__SNAKE_NAME__/main.py    # start the dev server
uv run pytest                                    # run the tests
uv build                                         # build the package
```

`GET /health` returns `{"status": "ok"}`.
