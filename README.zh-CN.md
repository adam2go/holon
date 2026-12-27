<h1 align="center">Holon</h1>

<p align="center"><b>给编程 Agent 一本共用的账，和一间看得见它们干活的办公室。</b></p>

<p align="center">
  做到哪了、你定过什么、什么不许碰：写一次，每个会话都读得到。<br>
  一个 Agent 就能用；再加一个，不用重新交代。
</p>

<p align="center"><a href="README.md">English</a> · 中文</p>

![办公室：每个项目是一间屋子，每个会话是屋里的一个人](docs/images/desk.zh.jpg)

你在用 Claude Code、Codex 或 Antigravity，常常几个一起用。代码有 git 带着走，指令有 `AGENTS.md`，但**局面**没有：这个目标做到哪了，昨天定了什么，哪些事不问不能做。于是你自己在会话之间来回搬。

Holon 把局面放在项目的 `.holon/` 里，就是普通的 Markdown。Agent 开工前读，收工前写回。决策要**你**确认才生效。

## 开始

macOS 或 Linux：

```sh
curl -LsSf https://raw.githubusercontent.com/adam2go/holon/main/install.sh | sh
```

然后在项目文件夹里运行：

```sh
holon
```

就这些。剩下的由向导带着走，每一步都先问你：

1. **找到你的 Agent**：不管是装在系统里、用 npm 或 Homebrew 装的，还是编辑器插件自带的。
2. **装上你想要的**：用各家的官方安装脚本，再打开它们自己的登录。
3. **给项目建账**：先列出要改的每个文件和要运行的命令，你同意后才动手，并接上你的 Agent。
4. **打开办公室**：在浏览器里。

<details>
<summary>其他安装方式</summary>

已经有 [uv](https://docs.astral.sh/uv/)：

```sh
uv tool install "holon-os @ https://github.com/adam2go/holon/archive/refs/heads/main.tar.gz"
```

Windows（实验性），在 PowerShell 里：

```powershell
irm https://raw.githubusercontent.com/adam2go/holon/main/install.ps1 | iex
```

也可以让 Agent 来装，把这句话发给它：

> 按 https://raw.githubusercontent.com/adam2go/holon/main/docs/install-for-agents.md 的说明，在这个项目里装上 Holon

更新：把安装命令再运行一次。从项目里拿掉：`holon remove`，账会留着。

</details>

## 有什么

### 一本账

```text
.holon/
  intent.md          这个项目要做成什么
  boundaries.md      哪些事要先问你
  rules.md           在这里怎么干活
  goals/G-001.md     每个目标做到哪了，下一步是什么
  decisions/D-001.md 选了什么，为什么，没选什么
  briefs/B-001.md    等你回答的问题
  trace.jsonl        谁在什么时候做了什么
```

- **Agent 记，你来定。** 进度随便写；决策和规矩的改动只是提议，要你在办公室里或用 `holon confirm` 确认才算数。Agent 没有用来确认的工具。
- **边界跟着走。** 说一次"对外发布要先问我"，每个会话都读得到，也有正规的办法停下来问你。
- **不用迁移。** 就是仓库里的 Markdown：能比对、能审、能提交；想只留给自己，用 `holon init --private`。
- **只用业界标准。** `AGENTS.md`、`CLAUDE.md`、Agent Skills、MCP。不用注册，没有服务器，不要密钥。

### 一间办公室

![一个项目的屋子：工位上的人、白板、规矩、门口等你的事](docs/images/room.zh.jpg)

- **所有项目一眼看全。** 一个项目一间屋子，一个会话一个人，在终端或编辑器里开的也算。Agent 叫来的帮手也看得见。
- **跟谁都能说话。** 派活、看改动、同意或拒绝、回答问题，都在一个页面里。
- **等你的事放在一处**：要批准的、要回答的、提议的决策。
- **剩余工时**：每家还能干多久，数字来自它们自己的程序。

办公室只在你的电脑上运行，只给你用。它用的是你已经登录的程序，不碰密码和密钥。[它读什么、不做什么](docs/office.md)（英文）。

## 常见问题

**必须有 VS Code 吗？** 不用。有终端和浏览器就行。如果你的 Agent 装在 VS Code、Cursor 或 Windsurf 里，Holon 会在那里找到它。另有一个可选的插件，能在编辑器里打开办公室。

**我只用一个 Agent。** 那就只接这一个。换新会话时进度和决策都还在，边界也管用。

**会改我项目里的什么？** `.holon/`、`AGENTS.md` 里带标记的一段、`CLAUDE.md` 里的一行、一个 skill 文件，还有 MCP 连接。动手前先给你看清单，`holon remove` 能全部拿掉。[完整清单](docs/agents.md)（英文）。

**和记忆类工具有什么不同？** 记忆工具记的是 Agent 说过什么。Holon 把"你定的"和"Agent 记的"分开，只有前者算数。

**能放心用了吗？** 还很新，0.1 版。macOS 上每天在用，Linux 有自动测试。Windows 是实验性的：还有不少地方没人试过，欢迎帮忙。

## 命令

| | |
|---|---|
| `holon` | 第一次是向导，之后打开办公室 |
| `holon setup [claude\|codex\|agy]` | 安装 Agent 并登录 |
| `holon init` | 在这里建账并接上 Agent（团队用 `--share`，不进 git 用 `--private`） |
| `holon connect` | 以后再接一个 Agent |
| `holon status` · `pending` · `show D-001` | 看账 |
| `holon confirm` · `reject` · `answer` | 你来定 |
| `holon doctor` | 检查各处是否正常 |
| `holon remove` | 从项目里拿掉 |

界面语言跟着系统走，也可以在办公室的设置里换，或者设 `HOLON_LANG=zh`。

## 更多

[账本格式](docs/ledger.md) · [写在哪里](docs/agents.md) · [办公室](docs/office.md) · [代码结构](docs/architecture.md) · [参与开发](CONTRIBUTING.md) · [安全](SECURITY.md)（以上为英文）

Claude、Codex、Antigravity 归各自的公司所有。Holon 是独立项目，和它们没有隶属关系。

[MIT](LICENSE)
