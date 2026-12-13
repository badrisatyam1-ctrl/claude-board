<p align="center"><img src="build/icon.png" width="120" alt=""></p>

# Claude Board

A sprint board for your Claude Code chats. A macOS desktop app (Electron) that puts every Claude Code chat on a card, so you can see what's waiting for you, what's running and what's done, and keep working with Claude from the board or from your phone.

It sits next to Claude Code rather than replacing it: chats are the same sessions you see in Claude Code, and changes sync both ways.

## Download

Get the latest Mac app (Apple Silicon) from [Releases](https://github.com/bouchinaseifeddine/claude-board/releases/latest), or visit the [website](https://claude-board.netlify.app). It isn't notarised by Apple yet: the first time, open it from *System Settings → Privacy & Security → Open Anyway*.

From version 1.1 on, Claude Board updates itself: when a new release is out you get an **Update** button, and one click downloads it from GitHub, swaps the app and restarts it. Your chats, cards and settings stay. (Version 1.0.0 doesn't have this yet, so download 1.1 once by hand.)

## Features

- **Welcome and guided tour.** On first start you pick the features you want; a short tour then shows each one on your real board. Change them any time in Settings → Features.
- **Board.** Drag cards between columns, with projects, repositories, priorities, branch and merge-request badges, and a list view.
- **Chat on the card.** Talk to Claude, attach files, approve or deny tool calls, answer Claude's questions and approve plans.
- **Several accounts.** Switch with one click. When one runs out of usage, a popup offers to continue on another.
- **Usage panel** for 5-hour and weekly limits.
- **Review changes.** See a diff of every file Claude edited in a chat. Keep (stage) or undo each one; new files go to the Trash.
- **Auto model.** Sonnet with low effort for quick questions, Opus with high effort for big tasks. Can be set per chat.
- **Repeating chats.** Run hourly, daily, on weekdays or weekly, either continuing the same chat or starting a new one each time.
- **Planning tools.** Connect Plane, Linear, Jira, GitHub Issues or GitLab Issues. Turn tickets into cards and post the result back as a comment (only when you press the button).
- **Menu bar icon and notifications** for chats that need you, are working or just finished.
- **Summaries.** Plain-language summary of Claude's last reply, on demand.
- **Voice.** Dictate messages, have replies read aloud, or use hands-free talk mode.
- **Daily sync.** A standup-style summary of what got done.
- **Phone access.** A web app on your phone (pair with a QR code), with the same board and chats. Works on your home Wi-Fi, and from anywhere with [Tailscale](https://tailscale.com) (free for personal use, nothing exposed to the internet). Optional switch to keep the Mac awake while phone access is on.
- **Devices.** View and control iOS simulators and Android emulators.
- **Claude's browser.** A browser Claude can drive, visible on the board and on the phone.
- **Themes** and a welcome tour.

## Run it

Requires macOS, Node.js 20+ and Claude Code installed and signed in.

```bash
npm install
npm start
```

## Build the app

```bash
npx electron-builder --mac dir
codesign --force --deep --sign - "dist/mac-arm64/Claude Board.app"
```

The app ends up in `dist/mac-arm64/`. Move it to `/Applications`.

## Where things are

| File | What it does |
| --- | --- |
| `main.mjs` | Electron main process: board storage, running chats via the Claude Agent SDK, menu bar, scheduler |
| `preload.cjs` | Bridge between the window and the main process |
| `renderer/` | The desktop UI |
| `mobile/` | The phone web app |
| `remote.mjs` | Local server for phone access (token-protected) |
| `sync.mjs`, `summary.mjs`, `daily.mjs`, `insight.mjs` | Chat sync, summaries, daily sync, card insights |
| `changes.mjs`, `pick.mjs`, `schedule.mjs` | Review changes, auto model, repeating chats |
| `trackers.mjs`, `plane.mjs` | Planning tools: Plane, Linear, Jira, GitHub Issues, GitLab Issues |
| `devices.mjs`, `browser.mjs`, `browser-mcp.cjs` | Simulators/emulators and Claude's browser |
| `usage.mjs` | Usage limits |

Your board, chats and keys stay on your Mac. The board lives in the app's data folder, and API keys (such as those for your planning tools) are encrypted with the macOS keychain.

## Support

Claude Board is free and open source. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/claudeboard) ☕, or star the repo.

## License

[MIT](LICENSE). You can use, copy, change, share and sell it, as long as you keep the copyright notice. It comes with no warranty.

## Website

The website lives in `website/` (plain HTML and CSS, no build step) and is deployed by Netlify from this repo (`netlify.toml`). Preview it with `python3 -m http.server --directory website`.

---

An independent open-source project, not affiliated with or endorsed by Anthropic.
