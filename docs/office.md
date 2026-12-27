# The office

Run `holon`, or `holon office`. It starts a small web server on your computer and opens the page in your browser. `holon office stop` closes it.

## What you see

- **The desk**: every project is a room. Projects appear by themselves once an agent has worked in them, or add a folder in the settings.
- **A room**: every session is a person. What they do follows from what the session does: reading, typing, running tests, searching the web, waiting for you. Helpers that an agent called in sit next to it. The board shows the goals, the frame on the wall the boundaries and rules, and things that wait for you are at the door.
- **A conversation**: click a person. Send work, add a word while they are busy, look at the changes, approve or refuse.
- **Hours left**: the cups in the corner. The percentages come from the vendors' own programs, without sending a message. The hours are an estimate from your recent use.

Sessions you started in a terminal or an editor are visible too. While one is busy there you can read along; when it is idle you can carry on with it here.

## How far an agent may go

Set per agent in the settings, and per conversation:

| | |
|---|---|
| Look only | reads and makes a plan, changes nothing |
| Ask every time | asks before changing files or running commands |
| Edit freely | changes files, asks before running commands |
| Hands off | interrupts you as little as possible |

Each vendor enforces these with its own permission system.

## What it reads, and what it never does

It reads, on your computer:

- the session records of the vendors in `~/.claude`, `~/.codex` and `~/.gemini`, to show who is doing what;
- `.holon/` and the git changes of your projects.

It writes its settings, its log and the record of conversations held in the office to its own folder: `~/Library/Application Support/Holon` on macOS, `~/.config/holon` on Linux, `%APPDATA%\Holon` on Windows. Set `HOLON_OFFICE_HOME` to use another one.

It never sends anything to the authors of Holon, never reads your passwords or keys, and never changes the vendors' session records. It is reachable only from your computer, and only with a token kept in that folder.

## In the editor

The office runs in any browser, so this is optional. The settings have a button that adds an extension to VS Code, Cursor or Windsurf. It opens the office in a panel, shows in the status bar who is waiting for you, and hands selected code to someone in the office.
