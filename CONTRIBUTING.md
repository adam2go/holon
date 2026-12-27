# Contributing

Issues and pull requests are welcome. For anything larger than a fix, open an issue first so we can agree on the direction.

## Set up

You need [uv](https://docs.astral.sh/uv/). Node 20 or later is only needed when you change the page.

```sh
git clone https://github.com/adam2go/holon && cd holon
uv sync
uv run holon --help
```

An office with made-up projects and fake agents, so nothing of yours is read or changed:

```sh
uv run python tests/demo.py            # add --lang zh for Chinese, --fresh for the welcome guide
```

## Check

```sh
uv run python -m unittest discover -s tests -t .
uv run ruff check .
```

The tests use fake agents. They do not call any vendor, need no account and use no quota.

When you change the page:

```sh
cd web && npm ci
npm run watch      # or: npm run build
npm run format
```

The built page in `src/holon/office/static/` is committed, because people install Holon without Node. Commit it together with the source.

## Good to know

- **Texts** are written in English in the code, inside `tr("…")`. Chinese lives in `src/holon/locales/zh.json` and `web/src/zh.json`, with the English text as the key. A test fails when one is missing or left over. To add a language, start from those two files and `i18n.py` / `i18n.js`.
- **Vendor details** stay in one place each: finding, installing and signing in in `agents/catalog.py`; protocols in `office/drivers.py`; session records in `office/sessions.py`.
- **The promise to users**: nothing is changed before they have seen it, their own text is never touched, and only a person confirms a decision. Please keep it.
- **Characters and pictures** must be original. No vendor logos or mascots.

[How the code is organised](docs/architecture.md)
