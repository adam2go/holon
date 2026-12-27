# Working on Holon

A Python package (`src/holon`) with a prebuilt web page (`web/` builds into `src/holon/office/static/`). Read `docs/architecture.md` first.

- Test: `uv run python -m unittest discover -s tests -t .` and `uv run ruff check .`
- Page: `cd web && npm run build`, then commit the result too. Check it in a browser with `uv run python tests/demo.py`.
- Every text goes through `tr("…")` in English and needs a Chinese version in the matching `zh.json`.
- Tests and demos never use real agents, real accounts or the user's own data. Set `HOLON_OFFICE_HOME` to a temporary folder when you start an office.
- Nothing changes in a user's project or settings before the user has seen it. Agents never confirm decisions.
- The dependencies are `mcp`, `starlette` and `uvicorn`. Ask before adding one.
