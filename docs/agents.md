# Agents, and what is written where

`holon init` and `holon connect` show this list for your project before they do anything. Text of your own is never changed: Holon owns only the part between `<!-- holon:begin -->` and `<!-- holon:end -->`.

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Standing instructions | `CLAUDE.md`: one line, `@AGENTS.md` | `AGENTS.md` | `AGENTS.md` |
| How to use the ledger | `.claude/skills/holon/SKILL.md` | `.agents/skills/holon/SKILL.md` | `.agents/skills/holon/SKILL.md` |
| MCP connection | `claude mcp add --scope local`: your private settings, this project only | `codex mcp add`: your Codex settings, all projects | `.agents/plugins/holon/`, listed in `.git/info/exclude` |

Codex keeps one list of MCP servers for all projects. In a folder without a ledger, Holon offers no tools there.

Options:

- `--agents claude,codex` connects only these.
- `--share` also writes `.mcp.json`, so teammates who have Holon are connected after cloning.
- `--private` writes nothing into tracked files.

`holon remove` takes all of this out again and leaves `.holon/` alone. The Codex entry stays, because other projects may use it; `codex mcp remove holon` removes it.

## Finding, installing and signing in

`holon setup` looks for each agent on the PATH, in the usual folders of npm, Homebrew and others, and inside the extensions of VS Code, Cursor, Windsurf and VSCodium. To use a particular program, set `HOLON_CLAUDE_BIN`, `HOLON_CODEX_BIN` or `HOLON_ANTIGRAVITY_BIN`, or enter its location in the office's settings.

When you choose to install one, Holon runs the vendor's own installer:

| | Command | Instructions |
|---|---|---|
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | [code.claude.com](https://code.claude.com/docs/en/setup) |
| Codex | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | [developers.openai.com](https://developers.openai.com/codex/cli) |
| Antigravity | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | [antigravity.google](https://antigravity.google/docs/cli) |

These install into your home folder and may add it to the PATH in your shell profile. Signing in is done by the vendor's program in your browser. Holon only asks it afterwards whether you are signed in.

## Other agents

Anything that reads `AGENTS.md` and speaks MCP can use the ledger. Start the server with `holon mcp` in the project folder, or set `HOLON_DIR` to it. The office can also talk to agents that support the [Agent Client Protocol](https://agentclientprotocol.com); add them in the settings under Agents.
