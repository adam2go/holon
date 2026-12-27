<h1 align="center">Holon</h1>

<p align="center"><b>A ledger for your coding agents. An office to watch them work in.</b></p>

<p align="center">
  What is done, what you decided, what is off limits: written once, read by every session.<br>
  Works with one agent. Add a second one and you explain nothing again.
</p>

<p align="center">
  <a href="https://github.com/adam2go/holon/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/adam2go/holon/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-1c7f86"></a>
  <img alt="Python 3.10+" src="https://img.shields.io/badge/python-3.10%2B-f6b92f">
</p>

<p align="center">English · <a href="README.zh-CN.md">中文</a></p>

![The office: every project is a room, every agent session a person in it](docs/images/desk.jpg)

You work with Claude Code, Codex or Antigravity, often several at once. Code travels through git and instructions through `AGENTS.md`, but the *situation* does not: how far a goal has come, what you settled yesterday, what nobody may touch without asking. So you carry it from session to session yourself.

Holon keeps it in `.holon/`, as plain Markdown in your project. Agents read it before they start and write back before they finish. Decisions count once **you** confirm them.

## Start

macOS or Linux:

```sh
curl -LsSf https://raw.githubusercontent.com/adam2go/holon/main/install.sh | sh
```

Then, in a project folder:

```sh
holon
```

That is all. The guide walks you through the rest and asks before each step:

1. **Finds your agents**: on the PATH, from npm or Homebrew, or bundled inside an editor extension.
2. **Installs the ones you want**, using each vendor's official installer, and starts their own sign-in.
3. **Sets up the project**: shows every file and command first, then starts the ledger and connects your agents.
4. **Opens the office** in your browser.

<details>
<summary>Other ways to install</summary>

With [uv](https://docs.astral.sh/uv/) already there:

```sh
uv tool install "holon-os @ https://github.com/adam2go/holon/archive/refs/heads/main.tar.gz"
```

Windows (experimental), in PowerShell:

```powershell
irm https://raw.githubusercontent.com/adam2go/holon/main/install.ps1 | iex
```

Or let your agent do it. Paste this into Claude Code, Codex or Antigravity:

> Install Holon in this project by following https://raw.githubusercontent.com/adam2go/holon/main/docs/install-for-agents.md

To update, run the same install command again. To take Holon out of a project, run `holon remove`; your ledger stays.

</details>

## What you get

### The ledger

```text
.holon/
  intent.md          what this project is for
  boundaries.md      what needs your word first
  rules.md           how to work here
  goals/G-001.md     where each goal stands, and the next step
  decisions/D-001.md what was chosen, why, and what was not
  briefs/B-001.md    questions waiting for you
  trace.jsonl        who did what, when
```

- **Agents note, you decide.** Progress is written freely. A decision, or a change to the rules, stays a proposal until you confirm it, in the office or with `holon confirm`. Agents have no tool for confirming.
- **Boundaries travel.** Say once that nothing gets published without asking. Every session reads it and has a proper way to stop and ask.
- **Nothing to migrate.** It is Markdown in your repository: diff it, review it, commit it, or keep it to yourself with `holon init --private`.
- **Only standards.** `AGENTS.md`, `CLAUDE.md`, Agent Skills and MCP. No account, no server, no API key.

### The office

![A project's room: people at their desks, the board, the rules, the door where questions wait](docs/images/room.jpg)

- **See all projects at once.** Every project is a room and every session a person in it, including the ones you started in a terminal or an editor. Helpers that an agent calls in show up too.
- **Talk to anyone.** Hand out work, watch the diff, approve or refuse, answer questions, all in one page.
- **One place for what waits on you**: approvals, questions, proposed decisions.
- **Hours left** for each agent, taken from what its own program reports.

The office runs on your computer, for you only. It drives the programs you are already signed in to and never handles passwords or keys. [What it reads and what it never does](docs/office.md).

## Questions

**Do I need VS Code?** No. Holon needs a terminal and a browser. If your agent lives inside VS Code, Cursor or Windsurf, Holon finds it there. There is an optional extension that shows the office inside the editor.

**I only use one agent.** Then connect that one. You still get progress and decisions that survive a new session, and boundaries that hold.

**What does it change in my project?** `.holon/`, one marked section in `AGENTS.md`, one line in `CLAUDE.md`, a skill file and the MCP connection. You see the list before anything is written, `holon remove` takes it out again. [The full list](docs/agents.md).

**How is this different from a memory tool?** Memory tools remember what agents said. Holon keeps apart what you decided and what an agent noted, and only the first is binding.

**Is it ready?** It is young: version 0.1. macOS is where it is used every day, and Linux is covered by the automated tests. Windows is experimental: much of it has not been tried there yet, and help is welcome.

## Commands

| | |
|---|---|
| `holon` | the guide on first use, the office after that |
| `holon setup [claude\|codex\|agy]` | install agents and sign in |
| `holon init` | start a ledger here and connect your agents (`--share` for teams, `--private` to stay out of git) |
| `holon connect` | connect another agent later |
| `holon status` · `pending` · `show D-001` | read the ledger |
| `holon confirm` · `reject` · `answer` | your decisions |
| `holon doctor` | check that everything works |
| `holon remove` | take it out of the project |

## Related projects

Good company, each with a different focus. [Spec Kit](https://github.com/github/spec-kit) and [OpenSpec](https://github.com/Fission-AI/OpenSpec) turn a spec into code. [Beads](https://github.com/gastownhall/beads) gives agents an issue tracker. [Pixel Agents](https://github.com/pixel-agents-hq/pixel-agents) shows your Claude Code sessions as pixel characters. Holon is about the state of the work and who has the last word, and it goes well next to any of them.

## More

[The ledger format](docs/ledger.md) · [What is written where](docs/agents.md) · [The office](docs/office.md) · [How the code is organised](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)

Claude, Codex and Antigravity belong to their owners. Holon is an independent project and is not affiliated with them.

[MIT](LICENSE)
