# Installing Holon, for agents

You are a coding agent, and the person asked you to set up Holon in their project. Follow these steps, and tell them what you are about to do before each one.

1. **Install the command**, unless `holon --version` already works.

   ```sh
   curl -LsSf https://raw.githubusercontent.com/adam2go/holon/main/install.sh | sh
   ```

   It installs into the person's home folder. If `holon` is not found afterwards, use `~/.local/bin/holon`.

2. **Show the plan.** In the project folder, run this. It lists every file and command and changes nothing:

   ```sh
   holon init < /dev/null
   ```

3. **Ask** whether to go ahead. The person may want only some agents (`--agents claude`), a connection for the whole team (`--share`), or no trace in git (`--private`). Then:

   ```sh
   holon init -y
   ```

4. **Fill in the beginning.** New MCP tools usually appear only in a new session, so ask the person to start one in this folder. There, call `holon_brief`, read the project, and propose its intent, boundaries and rules with `holon_propose_charter`.

5. **Leave the decision to the person.** They confirm proposals in the office (`holon`) or with `holon confirm`. Never confirm for them.

Do not install or sign in to other agents yourself. If the person wants that, tell them to run `holon setup`, which guides them through it.
