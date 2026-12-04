# __NAME__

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
