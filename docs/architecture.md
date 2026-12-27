# How the code is organised

```text
src/holon/
  cli.py            the command line
  wizard.py         the guide: agents, sign-in, project, one question at a time
  i18n.py           texts: English in the code, other languages in locales/
  ledger/           the data. Knows nothing about vendors or the office
    store.py          files, records, who may change what
    brief.py          the one page that agents read first
    tools.py          the MCP server
    idle.py           the MCP server where there is no ledger: no tools
  agents/           the vendors' programs. Knows nothing about the office
    catalog.py        finding, installing, signing in, updating: one table
    setup.py          runs an installer or a sign-in and reports what it prints
    connect.py        what is written into a project, and taking it out again
    skill/            the instructions agents load when they need them
  office/           the office
    server.py         HTTP, access checks, the live connection to the page
    world.py          everything below, combined into one picture for the page
    sessions.py       reads the vendors' session records
    jobs.py           conversations held in the office
    drivers.py        starts the vendors' programs and speaks their protocols
    quota.py          hours left
    upkeep.py         versions, checks, installing and updating from the page
    editors.py        opening files, the editor extension
    config.py, paths.py, autostart.py
    static/           the built page (from web/)
    vscode/           the optional extension
web/src/
  app.js            starts the page and connects the parts
  state.js, net.js  what the page knows, and how it learns it
  scene/            the 3D rooms and the people (three.js)
  ui/               everything flat: bar, conversations, sheets, settings, welcome
tests/              tests, fake agents, and demo.py
```

## Ideas that hold it together

**Files first.** `.holon/` is the state. Commands, MCP tools and the office are three doors to the same functions in `store.py`, so nothing can be done through one door that another one forbids.

**Who may do what is decided by the door.** The MCP server has no function for confirming, rejecting or answering.

**Plan, show, do.** Everything that changes a project is a list of steps in `connect.py`. The terminal and the page show the same list and run it only after a yes.

**Vendor formats are not public promises.** Session records and protocols change without notice. Each lives in one file, unknown messages are skipped and listed on the diagnostics page, and abilities are taken from what a program reports, never from its version number.

**One picture.** `world.py` builds one description of all projects and people. The page draws it and keeps no truth of its own.

**Quiet when nobody looks.** Nothing is scanned or asked while no page is open.

## Dependencies

Python: `mcp`, `starlette`, `uvicorn`. The page: `three`, bundled. Users need neither Node nor an editor.
