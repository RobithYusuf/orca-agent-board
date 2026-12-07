# Agent Board

A kanban of every agent session in [Orca](https://www.onorca.dev): this Mac and every paired Orca server on one board, with a device label on each card.

![Agent Board as a wide dashboard: one column per status](assets/screenshots/wide-dark.png)

Orca's own agent list already merges the sessions of paired machines, but it does not say which machine a session runs on, and it is a list. Agent Board shows the same sessions as a board: four columns that follow each agent's real status, grouped by project if you like, with the device, the agent, the changed files and the RAM on every card.

- **Needs you**: the agent asks a question or waits for a permission. The card shows the question or the command.
- **Running**: the agent is working. The card shows what it is doing right now.
- **No update**: nothing heard for a while, or its machine is offline.
- **Done**: finished sessions, ten to a page.

## Screenshots

| Sidebar | |
| --- | --- |
| ![Kanban by status, a git diff under a card, and the agent tree](assets/screenshots/sidebar-dark.png) | ![Devices and RAM, Filter, Settings](assets/screenshots/controls-dark.png) |
| Kanban, git preview under a card, agent tree | Devices and RAM, Filter, Settings |

Light theme: [wide view](assets/screenshots/wide-light.png), [sidebar](assets/screenshots/sidebar-light.png), [controls](assets/screenshots/controls-light.png). The board follows Orca's theme. All screenshots use invented projects and sessions.

## Features

**Board**

- Columns by status, or grouped by project (View → Arrange). Count sessions or workspaces (View → Per workspace).
- A **tree** mode: coordinators with the workers they started, from Orca's parent pane and orchestration runs.
- **Wide view**: widen the sidebar and the columns sit side by side, or open the board as a tab from the tab bar's + menu (Agent Board (wide view)).
- Click a card to jump to that session in Orca. A session on a paired server opens in this Mac's window.
- A green outline marks the sessions on screen in Orca right now.
- Search across sessions, workspaces and devices. Filter by project, hide chosen projects, hide Orca Bots and chats.
- A desktop notification when an agent starts needing you (Settings, on by default).
- English and Indonesian (Settings → Language).

**Devices**

- Every paired Orca server appears by itself, each with a label and a color you can change. Offline ones are marked, and their last cards move to No update.
- RAM per device and per session. Two modes for the device figure:
  - **Pressure**: Orca's own figure. On a Mac this is memory pressure, what the system cannot hand back at once.
  - **In use**: memory used as Activity Monitor counts it (app + wired + compressed). Available for this Mac only; for a paired server the board says "not available" instead of guessing.
- Pin the Devices list so it stays open when you switch sidebar tabs.

**Git preview** (sessions on this Mac)

- A `±N` chip on a card opens the workspace's changes under it: staged, changed and untracked files, then the commits with their graph.
- Open a file to read its diff in the card, or as an Orca diff tab.
- `+` and `−` stage and unstage, like Source Control. They change the index only: no commit, no checkout, no file is touched.

**Sync to Orca's Workspace board** (off by default)

- When on: a workspace with an active agent moves to In progress, and to In review when all its agents are done. Done is never changed, and a status you set by hand stays until the agents' state changes again.
- **Tidy board…** shows which workspaces do not match their agents, applies only the ones you tick, and can be undone.

## Install

Needs the Orca desktop app, version 1.4.291 or newer.

```sh
orca plugin install RobithYusuf/orca-agent-board
```

Orca lists what the plugin will be granted and asks you to approve it. After that, pick Agent Board in the right sidebar. You can also install it from Orca's plugin directory: <https://www.onorca.dev/plugins/RobithYusuf/orca-agent-board>.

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
| On a click | Star on GitHub | `gh api --method PUT /user/starred/RobithYusuf/orca-agent-board` (see below) |
| Stores | Its settings and view preferences | The plugin's own storage in Orca |

It never sends text to an agent, never closes a session, never commits, pushes or changes a working file, and collects no usage data.

How the git access is kept narrow:

- `git` runs without a shell, only in the shapes listed above. Anything else is refused before it starts.
- A repository cannot make it run a program: external diff and textconv drivers, `core.fsmonitor` and signature checks are switched off, and inherited `GIT_*` variables that would point git elsewhere are removed.
- Paths are passed literally. An untracked file is read only when git lists it and it really sits inside the workspace; a link is shown as a link, never followed.
- Turning Git preview off in Settings stops every git read and write.

**Star on GitHub.** The link at the foot of the board stars this repository for you when the GitHub CLI (`gh`) is installed: one press, one request, only this repository, and its tooltip says so. Nothing is sent before you press it. Without `gh`, or if GitHub refuses, it opens the project page instead.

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

The worker lives in `src/` (`worker.ts` wires it up, `board.ts` holds the state, `git.ts` and `cli.ts` are the only places that start a program). The panel lives in `panel/`: `view.ts` renders the board as HTML from a snapshot, `app.ts` handles clicks. Both sides share `src/protocol.ts`.

## Credits

- Icons from [Lucide](https://lucide.dev) (ISC License).
- The In use memory figure follows Activity Monitor's definition, as [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) by mswdev does.
- Agent marks (Claude, Codex and others) belong to their owners and are shown only to tell agents apart.

## Ringkasan (Bahasa Indonesia)

Agent Board menampilkan semua sesi agent di Orca sebagai papan kanban: Mac ini dan setiap server Orca yang dipasangkan, dengan label perangkat di tiap kartu. Kolomnya mengikuti status agent (Perlu kamu, Sedang jalan, Tanpa update, Selesai). Ada mode pohon, tampilan lebar, RAM per perangkat, pratinjau git di bawah kartu, filter, notifikasi, dan sinkron ke Workspace board Orca (mati secara bawaan). Plugin tidak pernah mengirim pesan ke agent atau menutup sesi. Bahasa antarmuka bisa diganti ke Indonesia di Settings.

## License

[MIT](LICENSE)
