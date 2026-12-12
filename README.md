<div align="center">

<img src="assets/agent-board.png" alt="Agent Board icon: a board-game piece" title="Agent Board" width="112" height="112">

<h1>Agent Board</h1>

<p>
<b>Every agent session in Orca on one board.</b><br>
This Mac and every paired Orca server in one sidebar kanban: columns that follow each agent's real status, a device label on every card, and the git changes of its workspace one click away.
</p>

<p>
<a href="https://github.com/RobithYusuf/orca-agent-board/tags"><img alt="Newest version tag" title="Newest version tag" src="https://img.shields.io/github/v/tag/RobithYusuf/orca-agent-board?style=flat-square&label=release&color=3b82f6"></a>
<img alt="Requires Orca 1.4.291 or later" title="Requires Orca 1.4.291 or later" src="https://img.shields.io/badge/Orca-1.4.291%2B-3b82f6?style=flat-square">
<img alt="Built and tested on macOS; Linux and Windows are untested" title="Built and tested on macOS; Linux and Windows are untested" src="https://img.shields.io/badge/macOS-tested-2ea043?style=flat-square">
<img alt="Sessions of every paired Orca server, each with its own device label" title="Sessions of every paired Orca server, each with its own device label" src="https://img.shields.io/badge/paired%20servers-supported-2ea043?style=flat-square">
<img alt="Never sends text to an agent and never closes a session" title="Never sends text to an agent and never closes a session" src="https://img.shields.io/badge/agents-read%20only-8b5cf6?style=flat-square">
<a href="LICENSE"><img alt="MIT licence" title="MIT licence" src="https://img.shields.io/badge/licence-MIT-6e7781?style=flat-square"></a>
</p>

<p>
<a href="#install">Install</a> ·
<a href="#usage">Usage</a> ·
<a href="#git-preview">Git preview</a> ·
<a href="#agent-tree">Agent tree</a> ·
<a href="#devices-cpu-ram-and-health">Devices</a> ·
<a href="#what-it-reads-and-what-it-changes">Privacy and access</a> ·
<a href="#limits">Limits</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/hero-light.webp">
  <img src="assets/readme/hero-dark.webp" width="830" alt="Two Agent Board panels: the kanban with Needs you and Running cards, and a card opened to its staged files, changed files and commits.">
</picture>

<p><sub>The board, and one card opened to its git changes and commits, drawn by the real panel. Every image on this page shows invented sample data.</sub></p>

</div>

Agent Board is a plugin for [Orca](https://www.onorca.dev). Orca's own agent list already merges the sessions of paired machines, but it does not say which machine a session runs on, and it is a list. Agent Board shows the same sessions as a board, with the device, the agent, what it is doing, its changed files and its RAM on every card.

```sh
orca plugin install RobithYusuf/orca-agent-board
```

> [!NOTE]
> Agent Board is read-only towards agents: it never sends them text and never closes a session. Besides its own settings and log, the only things it changes are the git index when you press `+` or `−`, Orca's Workspace board if you turn the sync on, and a new agent tab when you press **Open a new agent here** on a session that has ended.

## What it shows

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/demo-light.webp">
  <img src="assets/readme/demo-dark.webp" align="right" width="300" alt="The panel in use: the board, a search, a card's changes and commits, a commit's files, a diff, the Devices list with CPU and RAM, one device's details, and the agent tree.">
</picture>

Four columns, one per agent status:

- **Needs you**: the agent asks a question or waits for a permission. The card shows the question or the command.
- **Running**: the agent is working. The card shows what it is doing right now.
- **No update**: nothing heard for a while, or its machine is offline.
- **Done**: finished sessions, a page at a time.

Every card has:

- where it lives (project › workspace) with the project's icon,
- the session's title and its last activity,
- the agent (Claude, Codex, OMP and others) and how many workers it started,
- `±N` changed files, the RAM of its terminal, and the device it runs on.

The session you are looking at in Orca has a green outline. A desktop notification tells you when an agent starts needing you.

Cards stay still under the pointer. While it moves over the board, their order holds; it catches up when the pointer leaves or rests for 3 seconds. Statuses still update, and a card whose status changes moves to its new column at once. A click opens only the card it was pressed on.

<br clear="right">

## Usage

1. **Open it.** Pick Agent Board in Orca's right sidebar. Widen the sidebar and Needs you, Running and No update sit side by side, with Done below them as one-line rows; for a full tab, choose **Agent Board (wide view)** from the tab bar's `+` menu.
2. **Jump to a session.** Click a card. For a session on a paired server, Orca picks the window: that server's own Orca window when one is open there, otherwise this one. A session whose terminal has closed offers **Open a new agent here**: a new agent of the same kind in the same workspace. It starts a fresh conversation; the old one does not continue.
3. **Pin a session.** Point at a card and press the pin beside its arrow. It stays at the top of its column, in the order you pinned, and shows even after you clear it from Orca's sidebar. Press the pin again to let go; a session that has closed lets go of its pin by itself.
4. **Hand a session to another agent.** Point at a card and press the copy icon under its arrow. Four lines go on the clipboard: the session, where it runs, its terminal and session id, and the `orca terminal read|send` command that reaches it. Paste them in an orchestrator's chat.
5. **See its changes.** Click the `±N` chip on a card: its staged and changed files and its commits open under the card. Click a commit for its files, a file for its diff.
6. **Find something.** Type in the search box (sessions, workspaces, devices), or open **Filter** (funnel icon) to show only some statuses (Needs you, Running, No update, Done), pick a project, hide projects or hide Orca Bots and chats.
7. **Check your machines.** The **Devices** icon (laptop) lists every device on one line: CPU, RAM and a health mark. Click one for its charts and details, untick it to hide its cards; the pin keeps the list open.
8. **Change the view.** The two icons in the middle switch between the **kanban** and the **agent tree**; in kanban, the grid icon beside them opens **View** (by status or by project, per session or per workspace).
9. **Settings** (gear): device names and colors, language (English or Indonesian), notifications, the git preview, and the optional sync.

The quiet **Star on GitHub** at the foot of the board stars this repository with your GitHub CLI (`gh`) when you have it, or opens this page.

## Claude setup

Hover a Claude card on this Mac and press the sliders icon: the board shows what Claude Code has set up for that workspace, in rows like Orca's own bot settings. Agent, model, effort and permission mode come first, with the defaults your settings files give. Below them, each list is one tap away:

- **Memory**: what Claude remembers for the project, the index (`MEMORY.md`) first and the rest by kind, each with its date. Tap a file to read it, edit it, or delete it (after a confirm; its line in `MEMORY.md` goes too). Every worktree of a repository shares its memory.
- **Instructions**: the `CLAUDE.md` files Claude reads there.
- **Connectors (MCP)**, **Skills**, **Plugins** and **Hooks**: what is on and where it is set.

Each list has a filter box, and each group closes from its heading. On Memory and CLAUDE.md the filter also looks inside the files: a file found by its text shows the line the words stand in.

Apart from saving or deleting a memory file you chose, it only reads. An MCP server's command, address and keys never reach the panel, nor any hook's command.

## Git preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/commit-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/commit-light.webp">
  <img src="assets/readme/commit-dark.webp" align="right" width="320" alt="A card's git preview: two staged files, four changed files folded, and the newest commit opened with its message and its four files.">
</picture>

For sessions on this Mac, the `±N` chip opens the workspace's git state under the card, laid out like Orca's Source Control:

- **Staged changes**, **Changes** and untracked files, each with lines added and removed. The list button on the first header shows them, and a commit's files, as a tree of folders instead.
- **Commits** of the branch with their graph, branch and tag labels, and age. More load as you scroll. A commit on no remote branch yet carries a small ↑: not pushed. A branch and its copy on the server sit side by side (`main`, `origin/main`).
- Click a commit for its author, date, the first line of its message and the files it changed. Point at the message to read all of it; **Show more** (only when it is cut) opens it below.
- The clock beside a file narrows **Commits** to the ones that changed it, through its renames (`git log --follow`); the × on the History bar brings all commits back.
- The branch icon lists local and remote branches and worktrees. Click one to read its commits; nothing is checked out, and the workspace stays on its branch.
- `+` and `−` stage and unstage a file or a whole section. They change the index only: no commit, no checkout, and no file is touched.

The chip refreshes by itself every 15 seconds for active cards and every minute for finished ones, only while the panel is open.

<br clear="right">

### Diffs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/diff-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/diff-light.webp">
  <img src="assets/readme/diff-dark.webp" align="right" width="320" alt="A diff inside a card: removed lines in red, added lines in green, with old and new line numbers.">
</picture>

Click a file to read its diff inside the card, with old and new line numbers. Long lines wrap to the card's width; the wrap button keeps them on one line instead. For an uncommitted file, the arrow button opens the same diff as an Orca tab.

<br clear="right">

## Agent tree

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/tree-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/tree-light.webp">
  <img src="assets/readme/tree-dark.webp" align="right" width="320" alt="The agent tree: a project with its sessions, one coordinator with two workers under it, each with a status badge.">
</picture>

The tree shows who started whom: each coordinator with the workers it launched, grouped by project. The links come from Orca's own parent pane and, for orchestration runs, from the run's coordinator. Each card keeps its status badge, so you can see at a glance which worker is still running and which is done. Workers hang under their coordinator, indented, however many there are. In a wide panel, **View** (the grid icon) can draw the tree as a **Chart** instead: the coordinator centred above its workers, side by side; too many scroll sideways.

A session that has answered but still runs something it started (a shell, a subagent) says **Background** on its card, with Claude's own words, such as "1 shell still running". Orca calls this state monitoring.

Groups with work going on are open; finished ones start folded.

<br clear="right">

## Devices: CPU, RAM and health

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/devices-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/devices-light.webp">
  <img src="assets/readme/devices-dark.webp" align="right" width="320" alt="The Devices list: three machines, one line each with CPU, RAM and a health mark. The first is opened to its CPU and RAM charts, what its RAM in use is made of, Orca's own use and the three busiest workspaces.">
</picture>

Every paired Orca server appears by itself, with a label and a color you can change in Settings. An offline one is marked, and its last cards move to No update.

Each device is one line: **CPU**, **RAM** and a **health mark**, four bars like a signal meter. Click the line for its details:

- CPU and RAM over the last 30 minutes, recorded while the panel is open,
- cores and load average, and what the RAM in use is made of,
- Orca's own CPU and RAM, and the three busiest workspaces.

Health is the worse of CPU and memory, with Fleet Monitor's default marks: busy from CPU 70% or memory 75%, strained from 85% or 88%, critical from 95%.

Every figure is measured. Where nothing measures one, the board shows `—` and says what would fill it, never a guess.

| Figure | This Mac | A paired server |
| --- | --- | --- |
| **CPU** | Measured by the plugin | Needs Agent Board on that server |
| **RAM, Pressure** (default) | Orca's own figure: on a Mac, what the system cannot hand back at once | The same |
| **RAM, In use** | As Activity Monitor counts it: app memory, wired and compressed | Needs Agent Board on that server |

[Install it on the server](#on-a-paired-server-optional) and its worker writes those figures to its plugin log every 5 seconds, as numbers only; the board on this Mac reads the newest line. A server that runs [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) instead is read the same way. Each card also shows the RAM of its own terminal.

<br clear="right">

## Filter, search and settings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/filter-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/filter-light.webp">
  <img src="assets/readme/filter-dark.webp" align="right" width="320" alt="The Filter: a project picker, one hidden project as a chip, and switches for Orca Bots and cleared sessions.">
</picture>

- **Search** matches titles, projects, workspaces, branches, agents, devices and what an agent is doing; every word must match.
- **Filter** shows only the statuses you pick (each with its count; in the tree, a worker keeps its coordinator above it), picks one project, hides projects you never want to see (the eye beside each), hides Orca Bots and chats, or shows sessions cleared from Orca's list.
- **Settings** holds device names and colors, the language, notifications, the green marker (every session on screen, or only one) and the git preview.

**Sync to Orca's Workspace board** (off by default): a workspace with an active agent moves to In progress, and to In review when all its agents are done. Done is never changed, and a status you set by hand stays until the agents change again. **Tidy board…** shows which workspaces do not match their agents, applies only the ones you tick, and can be undone.

<br clear="right">

## Install

Needs the Orca desktop app, version 1.4.291 or newer.

```sh
orca plugin install RobithYusuf/orca-agent-board
```

Or in Orca: **Settings → Plugins → Add plugin → From a Git URL…**, and paste `https://github.com/RobithYusuf/orca-agent-board`. Orca lists what the plugin will be granted and asks you to approve it. Then pick Agent Board in the right sidebar.

Listing status: <https://www.onorca.dev/plugins/RobithYusuf/orca-agent-board>

### On a paired server (optional)

Cards, status, RAM pressure and load average of a paired server need nothing installed there. For its measured CPU and its RAM in use, install Agent Board on it as well. Run this on this Mac:

```sh
orca plugin install RobithYusuf/orca-agent-board --environment "<server name>"
```

Orca asks before it installs anything that runs code: the first run stops with `approval_required`, lists what the plugin would be granted on that server, and prints the exact command to run again with `--approve <fingerprint>`. The Devices details show the command with the server's name filled in.

## What it reads and what it changes

Agent Board is a trusted-worker plugin: its worker is a Node process on your machine. It talks to Orca only through the `orca` command line and the plugin API. This is everything it does.

| | What | How |
| --- | --- | --- |
| Reads | Sessions, workspaces, terminals, runs, RAM, load and project icons, on this Mac and each paired server | Orca's own CLI: `worktree ps`, `terminal list`, `terminal show`, `orchestration run-list`, `orchestration worker-list`, `diagnostics memory`, `repo list`, `environment list` |
| Reads | Which workspace Orca's window shows, the moment it changes, so the green card follows | The plugin API's `workspace.changed` event (capability `workspace:read`) |
| Reads | CPU busy on the machine it runs on | Node's `os.cpus()` counters; no program is started |
| Reads | Memory in use on a Mac it runs on | `/usr/bin/vm_stat` |
| Writes | Its own reading: time, cores, CPU busy and memory counts, every 5 seconds. Numbers only: no names, paths or sessions | One line in its own plugin log, which Orca keeps short |
| Reads | The reading a paired server's own Agent Board or Fleet Monitor wrote | `orca plugin list`, `orca plugin logs`, each with `--environment` |
| Reads | Git state of workspaces on this Mac | `git status`, `diff`, `log`, `diff-tree`, `for-each-ref`, `worktree list`, and untracked files inside the workspace |
| On a click | Show a session, a bot's chat, open a diff tab | `orca terminal switch`, `orca bot chats open <chat> --bot <name> --focus`, `orca file diff` |
| On a click | A chat Orca cannot show by itself (a bot's worker, or a chat outside any bot) in a git workspace on this Mac: its workspace opens, the chat among its tabs | `orca worktree activate --worktree <its workspace>` |
| On a click | Save or delete a Claude memory file, from its page | Writes that one file, or deletes it and its pointer line in the project's `MEMORY.md`. Refused when the file changed since it was read, when it is a link, and for deleting `MEMORY.md` itself |
| On a click | Claude Code's setup for a workspace on this Mac: the defaults in its settings files, MCP servers (name, where set, on or off), skills, plugins, hooks (event and count), its CLAUDE.md files and the project's memory | Reads `~/.claude/settings.json`, `~/.claude.json`, `~/.claude/skills`, `~/.claude/plugins`, `~/.claude/projects/<project>/memory`, and `.claude/`, `.mcp.json` and `CLAUDE.md` in the workspace and its parent folders. An MCP server's command, address, arguments, headers and keys are never read into the panel, nor any hook's command |
| On a click | A new agent in the workspace of a session that has ended | `orca agent launch --agent <its kind> --worktree <its workspace> --focus`, never with a prompt |
| On a click | Stage or unstage | `git add -A -- <paths>`, `git restore --staged -- <paths>`, `git rm --cached -r -q -- <paths>` |
| Opt-in | Workspace board status | `orca worktree set --workspace-status` |
| On a click | Star on GitHub | `gh api --method PUT /user/starred/RobithYusuf/orca-agent-board` |
| Stores | Its settings and view preferences | The plugin's own storage in Orca |

It never sends text to an agent, never closes a session, never commits, pushes or changes a working file, and collects no usage data. The only files it writes are the Claude memory files you save or delete on their page.

<details>
<summary>How the git access is kept narrow</summary>

- `git` runs without a shell, only in the shapes listed above. Anything else is refused before it starts.
- A repository cannot make it run a program. External diff and textconv drivers, `core.fsmonitor` and signature checks are switched off. Filter drivers (clean, smudge, process) set in the repository's own config are switched off before every read and every stage; your own global filters keep working, and so does Git LFS, unless the repository's config steers it (an LFS extension, transfer agent, ssh, askpass or credential program), in which case LFS is switched off and the board does not stage there. Submodules are shown as commit ids only, so git never runs inside one with its own config.
- Git works only in the workspace's own folder: the folder holding `.git` is found before any config is read and set as the working tree, so a repository's `core.worktree` cannot point it elsewhere.
- `git` and `gh` run from their install folders (`/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`), never from an inherited PATH. Programs the board starts get none of the variables that load extra code or pick another program (`GIT_*`, `NODE_OPTIONS`, `DYLD_*`, `BASH_ENV`, the Xcode and Orca launcher variables).
- Every request from the panel is size-checked first: a request over 512 KB is refused, lists are capped at 1000 items, and strings are checked before use.
- Paths are passed literally. An untracked file is read only when git lists it and it really sits inside the workspace: it is opened without following links and checked to be the same file, so a file or folder swapped for a link is refused. A link is shown as a link.
- Turning Git preview off in Settings stops every git read and write, also before the settings have loaded.
- Staging runs one press at a time.

</details>

<details>
<summary>Star on GitHub</summary>

GitHub has no link that stars a repository, so when the GitHub CLI (`gh`) is installed the worker asks it to, with your own sign-in. It runs only when you press the link, sends one request for this repository only, and never lets `gh` ask a question. Nothing is sent before the press; whether `gh` exists is a file check. Without `gh`, or if GitHub refuses, the link opens this page instead.

</details>

## Limits

- **Paired servers**: cards, status, RAM pressure, load average and opening sessions work with nothing installed there. Measured CPU and RAM in use need Agent Board (or Fleet Monitor) on the server; RAM in use is read on a Mac only. The git preview needs the machine's own files, so it exists for this Mac only.
- **Opening a paired session**: Orca decides where it shows. While Orca's window is open on that server, the session shows there and not on this Mac.
- **Orca chats** that belong to no bot have no command that shows them. In a git workspace on this Mac, a click opens their workspace (`orca worktree activate`), where the chat is one of its tabs; in a folder workspace or on a paired server, the card says where to find it in Orca's sidebar. A bot's chat opens through `orca bot chats open`.
- **Claude setup** is read from this Mac's files, so it exists for Claude sessions on this Mac only. It shows the defaults in the settings files: a running session may have changed its model or permission mode since. Connectors from your claude.ai account are not listed.
- **The wide view tab** is a file tab, the only kind of centre tab a plugin can add. Orca creates an empty `untitled.agentboard` in the active workspace and shows that name and path on the tab; a plugin cannot change either. To keep the file out of `git status` everywhere, add `*.agentboard` to your global gitignore (`~/.config/git/ignore`).
- Built and tested on macOS. Other platforms are untested.

## Development

```sh
orca plugin types .         # write the typings tsconfig.json extends (.orca/, not in git)
orca plugin dev load .      # load this folder into your Orca
orca plugin dev watch .     # reload on every save
orca plugin test .          # run the tests
orca plugin validate .      # check the manifest
```

The worker lives in `src/` (`worker.ts` wires it up, `board.ts` holds the state, `git.ts`, `cli.ts`, `mac-memory.ts` and `star.ts` are the only places that start a program; `cpu.ts` measures the CPU and `beacon.ts` writes and reads the per-machine reading). The panel lives in `panel/`: `view.ts` renders the board as HTML from a snapshot, `app.ts` handles clicks. Both sides share `src/protocol.ts`.

## Credits

- Icons from [Lucide](https://lucide.dev) (ISC License).
- The In use memory figure follows Activity Monitor's definition, as [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) by mswdev does. The health marks and the log line that carries a server's figures follow it too, and so does this README's layout.
- Agent marks (Claude, Codex and others) belong to their owners and are shown only to tell agents apart.

## Ringkasan (Bahasa Indonesia)

Agent Board menampilkan semua sesi agent di Orca sebagai papan kanban: Mac ini dan setiap server Orca yang dipasangkan, dengan label perangkat di tiap kartu. Kolomnya mengikuti status agent (Perlu kamu, Sedang jalan, Tanpa update, Selesai). Ada pratinjau git di bawah kartu (perubahan, commit, diff, stage), mode pohon agent, tampilan lebar, CPU, RAM dan kesehatan tiap perangkat (angka terukur, bukan perkiraan), filter, notifikasi, dan sinkron ke Workspace board Orca (mati secara bawaan). Kartu sesi bisa disematkan (ikon pin di samping panah): tetap paling atas di kolomnya, juga setelah dibersihkan dari sidebar Orca. Selama kursor bergerak di atas papan urutan kartu ditahan, dan klik hanya membuka kartu tempat tombol mouse ditekan, supaya tidak salah klik. Ikon salin di kartu menyalin empat baris (sesi, tempatnya, terminal dan id sesi, serta perintah `orca terminal read|send`) untuk ditempel di chat orchestrator. Sesi yang terminalnya sudah tertutup menawarkan **Buka agent baru di sini**: agent baru dengan jenis yang sama di workspace yang sama, dengan percakapan baru. Daftar branch dan worktree di pratinjau git hanya untuk melihat commit, tanpa checkout. Commit yang belum di-push diberi tanda ↑, branch dan salinannya di server tampil bersebelahan (`main`, `origin/main`), file bisa ditampilkan sebagai pohon folder, ikon jam di baris file menampilkan riwayat commit file itu (termasuk setelah rename), dan pesan commit yang dibuka tampil satu baris (lengkapnya di tooltip atau lewat Selengkapnya). Plugin tidak pernah mengirim pesan ke agent atau menutup sesi. Bahasa antarmuka bisa diganti ke Indonesia di Settings.

Keamanan: repo yang dibuka tidak bisa membuat board menjalankan program. Filter git (clean, smudge, process) yang ditanam di config repo dimatikan sebelum setiap baca dan stage, sedangkan filter global milikmu dan Git LFS tetap jalan. Pengecualiannya: kalau config repo mengatur Git LFS (extension, transfer agent, program ssh, askpass, atau credential), LFS ikut dimatikan dan board tidak melakukan stage di repo itu. Submodule hanya ditampilkan sebagai id commit. Git selalu dikunci ke folder workspace itu sendiri (`core.worktree` diabaikan). `git` dan `gh` hanya dijalankan dari folder instalasinya, dan program yang dijalankan board tidak mewarisi variabel yang bisa menyisipkan kode (`NODE_OPTIONS`, `DYLD_*`, `BASH_ENV`, `GIT_*`, variabel Xcode dan launcher Orca). Setiap permintaan dari panel dibatasi ukurannya.

## Licence

[MIT](LICENSE)
