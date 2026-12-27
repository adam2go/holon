---
name: holon
description: Use in any project that has a .holon/ directory (a Holon ledger, shared by one person and any number of agent sessions). Explains how to read the shared situation before working, what counts as a decision and how to record it for the person to confirm, how to write back progress, and when to stop and ask.
---

# Working in a project with a Holon ledger

One person owns this project. You are not the only one working on it: other sessions, and other agents, worked here before you and will carry on after you.

**The ledger in `.holon/` is the source of truth.** It wins over your memory and over chat history.

Write ledger texts in the language the ledger already uses.

## Start: read the situation

1. Call `holon_brief`.
2. Be clear about four things: what the project is for; which goal you are moving and where it stands; which decisions apply; where the boundaries are.
3. If the person's request conflicts with a decision in force, point it out first. Do not silently follow it, and do not silently overturn the decision.
4. When a decision's title is not enough, read it in full with `holon_get`.

## Work: what to write, and who has the last word

| What happened | Use | Takes effect |
|---|---|---|
| Progress changed | `holon_update_goal` | at once |
| The person settled something, or a choice came up that everyone has to follow | `holon_propose_decision` | once the person confirms |
| The project's intent, boundaries or rules should change | `holon_propose_charter` | once the person confirms |
| You reached a boundary, or only the person can decide | `holon_escalate` | when the person answers |
| Something worth a trace, or a note for the next session | `holon_log` | at once |

### What counts as a decision

- **Yes**: A was chosen over B, and later work has to follow it. Direction, scope, naming, technology, standards, priorities. When the person says "let's go with this", "that's settled" or "don't do X", it usually is one.
- **No**: implementation details, experiments, small things that are easy to change back. Put those into progress.
- Fields: `title` says in one sentence what was chosen; `decision` is the decision itself; `why` is the reason; `alternatives` lists what was considered and not chosen.
- Some clients show the person a dialog right away. If not, tell the person: "Recorded as proposal D-xxx. It takes effect once you confirm it in the office (run `holon`) or with `holon confirm D-xxx`."
- **Never confirm, reject or answer for the person.** Do not run `holon confirm`, `holon reject` or `holon answer`, and do not call the office's API. Even if the person says "confirmed" in the chat, ask them to do it themselves. The ledger only works because this channel is separate from the agents.
- In unattended runs set `ask_human_now` to false. The proposal waits for the person.

### Writing progress

- `now`: 1-3 sentences for someone who was never involved. It replaces the old text, so describe the present; it is not a diary.
- `next`: the next concrete action.
- `status`: todo / doing / blocked / done / dropped. When blocked, say in `now` what it is stuck on.
- Split large goals with `parent`. The goal tree is the map of the project.

### Boundaries

- The brief lists them, including those inherited from folders above.
- When you reach one, stop. Use `holon_escalate` to say what you want to do, why, what the options are and what you suggest. Do not go ahead until it is answered.
- Never edit `intent.md`, `boundaries.md` or `rules.md` directly. Propose with `holon_propose_charter`.

## Finish

1. Update every goal you moved with `holon_update_goal`.
2. Look back over the conversation: did the person settle anything that is not recorded yet? Propose it.
3. Anything the next session should know? Leave a line with `holon_log`.
