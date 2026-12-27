# Security

Please report a vulnerability privately through [GitHub's security advisories](https://github.com/adam2go/holon/security/advisories/new), not in a public issue. Only the latest version gets fixes.

What to expect from Holon:

- **The office listens on 127.0.0.1 only.** Every request is checked for its host and origin, and the API needs a token that is created on your computer. Anyone who can read your files as your user can also use the office; it does not protect you from programs you already run.
- **Holon sends nothing to its authors.** There is no telemetry. The agents talk to their vendors as they always do.
- **Accounts stay with the vendors' programs.** Holon starts their sign-in and asks them whether you are signed in. It never reads or stores passwords, tokens or keys.
- **Installers run only when you choose them.** Holon runs the vendors' official install scripts, over HTTPS, and shows the command first.
- **Only a person confirms decisions.** Agents have no tool for it and are told not to use the command line or the office's API for it. This is a rule, not a sandbox: an agent that may run any command on your computer could break it. The trace in `.holon/trace.jsonl` and your git history show who confirmed what.
