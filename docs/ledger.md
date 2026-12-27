# The ledger

A Holon is a folder with a `.holon/` directory in it. The files are the only source of truth: there is no database, and you can edit everything by hand.

| File | What it holds | Who may write |
|---|---|---|
| `intent.md` | what the project is for, when it is done, why it matters | you; agents propose |
| `boundaries.md` | what an agent must ask about first, one per line | you; agents propose |
| `rules.md` | how to work here, one per line | you; agents propose |
| `goals/G-001.md` | a goal, where it stands, the next step | agents and you |
| `decisions/D-001.md` | what was chosen, why, what was not | agents propose, you confirm |
| `briefs/B-001.md` | a question waiting for you, and your answer | agents ask, you answer |
| `trace.jsonl` | one line per action | appended by Holon |

After you edit `intent.md`, `boundaries.md` or `rules.md` by hand, run `holon sync`. It copies them into `AGENTS.md`, so agents without MCP see them too.

## A record

Front matter for the facts, headings for the words:

```markdown
---
id: D-004
title: One coupon per order
status: confirmed
goal: G-002
proposed_by: claude-code
proposed_at: "2026-12-20T10:12:00+01:00"
decided_by: human
decided_at: "2026-12-20T10:15:00+01:00"
---

## Decision
An order can use one coupon.

## Why
The simplest rule. Ship it and see how people use it.

## Options considered
Stacking coupons, with a limit per order.
```

- **Goals** are `todo`, `doing`, `blocked`, `done` or `dropped`. `parent` makes a tree.
- **Decisions** are `proposed`, `confirmed`, `rejected` or `superseded`. A confirmed decision is never edited; a new one replaces it through `supersedes`.
- **Questions** are `open` or `answered`.

The headings and Holon's own sentences follow the language of the ledger (`lang` in `intent.md`).

## The tools agents get

| Tool | What it does |
|---|---|
| `holon_brief` | the whole situation on one page; agents call it first |
| `holon_get` | one record in full |
| `holon_update_goal` | create a goal or write progress; takes effect at once |
| `holon_propose_decision` | propose a decision; waits for you |
| `holon_propose_charter` | propose new intent, boundaries or rules; waits for you |
| `holon_escalate` | stop and ask you |
| `holon_log` | leave a trace or a note for the next session |

There is no tool for confirming, rejecting or answering. That happens in the office, with `holon confirm`, `reject` and `answer`, or in a dialog of the agent's own client if it supports one.

## Ledgers inside ledgers

A folder inside a Holon can be a Holon as well. It inherits the boundaries and rules of the folders above it.

## In git

Commit it like code. `trace.jsonl` is merged line by line, so branches do not conflict over it. To keep the ledger out of the repository, start it with `holon init --private`: nothing is written into tracked files, and the rest is listed in `.git/info/exclude`.
