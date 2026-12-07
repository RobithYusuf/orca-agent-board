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
<a href="#devices-and-ram-usage">Devices and RAM</a> ·
<a href="#what-it-reads-and-what-it-changes">Privacy and access</a> ·
<a href="#limits">Limits</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/hero-light.png">
  <img src="assets/readme/hero-dark.png" width="830" alt="Two Agent Board panels: the kanban with Needs you and Running cards, and a card opened to its staged files, changed files and commits.">
</picture>

<p><sub>The board, and one card opened to its git changes and commits, drawn by the real panel. Every image on this page shows invented sample data.</sub></p>

</div>

Agent Board is a plugin for [Orca](https://www.onorca.dev). Orca's own agent list already merges the sessions of paired machines, but it does not say which machine a session runs on, and it is a list. Agent Board shows the same sessions as a board, with the device, the agent, what it is doing, its changed files and its RAM on every card.

```sh
orca plugin install RobithYusuf/orca-agent-board
```

> [!NOTE]
> Agent Board is read-only towards agents: it never sends them text and never closes a session. The only things it changes are the git index when you press `+` or `−`, and Orca's Workspace board if you turn the sync on.

## What it shows

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/demo-light.gif">
  <img src="assets/readme/demo-dark.gif" align="right" width="300" alt="The panel in use: the board, a search, a card's changes and commits, a commit's files, a diff, the Devices list with RAM, and the agent tree.">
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

<br clear="right">

## Usage

1. **Open it.** Pick Agent Board in Orca's right sidebar. Widen the sidebar and the columns sit side by side; for a full tab, choose **Agent Board (wide view)** from the tab bar's `+` menu.
2. **Jump to a session.** Click a card. A session on a paired server opens in this Mac's window.
3. **See its changes.** Click the `±N` chip on a card: its staged and changed files and its commits open under the card. Click a commit for its files, a file for its diff.
4. **Find something.** Type in the search box (sessions, workspaces, devices), or open **Filter** (funnel icon) to pick a project, hide projects or hide Orca Bots and chats.
5. **Check your machines.** The **Devices** icon (laptop) lists every device with its RAM and connection. Untick one to hide its cards; the pin keeps the list open.
6. **Change the view.** The two icons in the middle switch between the **kanban** and the **agent tree**; in kanban, the grid icon beside them opens **View** (by status or by project, per session or per workspace).
7. **Settings** (gear): device names and colors, language (English or Indonesian), notifications, the git preview, and the optional sync.

The quiet **Star on GitHub** at the foot of the board stars this repository with your GitHub CLI (`gh`) when you have it, or opens this page.

## Git preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/commit-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/commit-light.png">
  <img src="assets/readme/commit-dark.png" align="right" width="320" alt="A card's git preview: two staged files, four changed files folded, and the newest commit opened with its message and its four files.">
</picture>

For sessions on this Mac, the `±N` chip opens the workspace's git state under the card, laid out like Orca's Source Control:

- **Staged changes**, **Changes** and untracked files, each with lines added and removed.
- **Commits** of the branch with their graph, branch and tag labels, and age. More load as you scroll.
- Click a commit for its author, date, full message and the files it changed.
- `+` and `−` stage and unstage a file or a whole section. They change the index only: no commit, no checkout, and no file is touched.

The chip refreshes by itself every 15 seconds for active cards and every minute for finished ones, only while the panel is open.

<br clear="right">

### Diffs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/diff-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/diff-light.png">
  <img src="assets/readme/diff-dark.png" align="right" width="320" alt="A diff inside a card: removed lines in red, added lines in green, with old and new line numbers.">
</picture>

Click a file to read its diff inside the card, with old and new line numbers. Long lines wrap to the card's width; the wrap button keeps them on one line instead. For an uncommitted file, the arrow button opens the same diff as an Orca tab.

<br clear="right">

## Agent tree

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/tree-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/tree-light.png">
  <img src="assets/readme/tree-dark.png" align="right" width="320" alt="The agent tree: a project with its sessions, one coordinator with two workers under it, each with a status badge.">
</picture>

The tree shows who started whom: each coordinator with the workers it launched, grouped by project. The links come from Orca's own parent pane and, for orchestration runs, from the run's coordinator. Each card keeps its status badge, so you can see at a glance which worker is still running and which is done.

Groups with work going on are open; finished ones start folded.

<br clear="right">

## Devices and RAM usage

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/devices-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/devices-light.png">
  <img src="assets/readme/devices-dark.png" align="right" width="320" alt="The Devices list: three machines, two connected and one offline, with RAM in use for this Mac and Pressure or In use switches.">
</picture>

Every paired Orca server appears by itself, with a label and a color you can change in Settings. An offline one is marked, and its last cards move to No update.

The RAM figure has two modes:

| Mode | What it is | Where |
| --- | --- | --- |
| **Pressure** (default) | Orca's own figure. On a Mac, memory pressure: what the system cannot hand back at once. | Every device |
| **In use** | Memory used as Activity Monitor counts it: app memory, wired and compressed. | This Mac only |

A paired server shows "not available" in In use mode, with the reason, rather than a guessed number. Each card also shows the RAM of its own terminal.

<br clear="right">

## Filter, search and settings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/filter-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/filter-light.png">
  <img src="assets/readme/filter-dark.png" align="right" width="320" alt="The Filter: a project picker, one hidden project as a chip, and switches for Orca Bots and cleared sessions.">
</picture>

- **Search** matches titles, projects, workspaces, branches, agents, devices and what an agent is doing; every word must match.
- **Filter** picks one project, hides projects you never want to see (the eye beside each), hides Orca Bots and chats, or shows sessions cleared from Orca's list.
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

## What it reads and what it changes

Agent Board is a trusted-worker plugin: its worker is a Node process on your machine. This is everything it does.

| | What | How |
| --- | --- | --- |
| Reads | Sessions, workspaces, terminals, runs, RAM and project icons, on this Mac and each paired server | Orca's own CLI: `worktree ps`, `terminal list`, `terminal show`, `orchestration run-list`, `orchestration worker-list`, `diagnostics memory`, `repo list`, `environment list` |
| Reads | Memory in use on this Mac | `/usr/bin/vm_stat` |
| Reads | Git state of workspaces on this Mac | `git status`, `diff`, `log`, `diff-tree`, and untracked files inside the workspace |
| On a click | Show a session, open a diff tab | `orca terminal switch`, `orca file diff`; a paired server's session is shown in this Mac's window through Orca's own runtime client (`terminal.reveal`) |
| On a click | Stage or unstage | `git add -A -- <paths>`, `git restore --staged -- <paths>`, `git rm --cached -r -q -- <paths>` |
| Opt-in | Workspace board status | `orca worktree set --workspace-status` |
| On a click | Star on GitHub | `gh api --method PUT /user/starred/RobithYusuf/orca-agent-board` |
| Stores | Its settings and view preferences | The plugin's own storage in Orca |

It never sends text to an agent, never closes a session, never commits, pushes or changes a working file, and collects no usage data.

<details>
<summary>How the git access is kept narrow</summary>

- `git` runs without a shell, only in the shapes listed above. Anything else is refused before it starts.
- A repository cannot make it run a program: external diff and textconv drivers, `core.fsmonitor` and signature checks are switched off, and inherited `GIT_*` variables that would point git elsewhere are removed.
- Paths are passed literally. An untracked file is read only when git lists it and it really sits inside the workspace: it is opened without following links and checked to be the same file, so a file or folder swapped for a link is refused. A link is shown as a link.
- Turning Git preview off in Settings stops every git read and write, also before the settings have loaded.
- Staging runs one press at a time.

</details>

<details>
<summary>Star on GitHub</summary>

GitHub has no link that stars a repository, so when the GitHub CLI (`gh`) is installed the worker asks it to, with your own sign-in. It runs only when you press the link, sends one request for this repository only, and never lets `gh` ask a question. Nothing is sent before the press; whether `gh` exists is a file check. Without `gh`, or if GitHub refuses, the link opens this page instead.

</details>

## Limits

- **Paired servers**: cards, status, RAM pressure and opening sessions work. The git preview and the In use RAM figure need the machine's own files, so they exist for this Mac only.
- **Orca Bots and chats** have no terminal that Orca's CLI can show. Their cards say where to find them in Orca's sidebar.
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

The worker lives in `src/` (`worker.ts` wires it up, `board.ts` holds the state, `git.ts`, `cli.ts` and `star.ts` are the only places that start a program). The panel lives in `panel/`: `view.ts` renders the board as HTML from a snapshot, `app.ts` handles clicks. Both sides share `src/protocol.ts`.

## Credits

- Icons from [Lucide](https://lucide.dev) (ISC License).
- The In use memory figure follows Activity Monitor's definition, as [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) by mswdev does, and the README follows its layout.
- Agent marks (Claude, Codex and others) belong to their owners and are shown only to tell agents apart.

## Ringkasan (Bahasa Indonesia)

Agent Board menampilkan semua sesi agent di Orca sebagai papan kanban: Mac ini dan setiap server Orca yang dipasangkan, dengan label perangkat di tiap kartu. Kolomnya mengikuti status agent (Perlu kamu, Sedang jalan, Tanpa update, Selesai). Ada pratinjau git di bawah kartu (perubahan, commit, diff, stage), mode pohon agent, tampilan lebar, RAM per perangkat, filter, notifikasi, dan sinkron ke Workspace board Orca (mati secara bawaan). Plugin tidak pernah mengirim pesan ke agent atau menutup sesi. Bahasa antarmuka bisa diganti ke Indonesia di Settings.

## Licence

[MIT](LICENSE)
