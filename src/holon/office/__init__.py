"""The office: one desk per person, one room per project, and the agents inside.

paths      where data lives and how it is written safely
config     settings: projects, agents, editors, experience
sessions   reads the session records each vendor keeps on this computer (read-only)
drivers    starts each agent and talks to it: Claude Code, Codex, and anything that speaks ACP
upkeep     versions, installs, sign-ins, updates and checks of the vendors' programs
jobs       work handed out from the office: say, queue, stop, approve, answer
quota      hours left
world      combines all of the above into the one "world" the page draws
editors    finds editors, jumps to them, installs the VS Code extension
autostart  opens the office at login (only written when the user turns it on)
server     the local web server
"""
