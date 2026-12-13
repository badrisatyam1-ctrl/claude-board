# Reddit launch plan — Claude Board

Main message: **Claude Board does not replace Claude. It makes Claude Code easier to use every day.
It is open source: anyone can use it, fork it, share it and improve it.**

Repo: https://github.com/bouchinaseifeddine/claude-board

## 1. Features (checked against the code, v1.1.2)

| Module | What it really does |
|---|---|
| main.mjs, renderer/ | Board with columns, projects, repos, priorities, branch/MR badges, list view. Each card is a real Claude Code chat: send messages, attach files, approve or deny tools, answer questions, approve plans |
| sync.mjs | Two-way live sync with Claude Code: follows the chat files in `~/.claude/projects`, so the CLI, the Claude app and the board all see the same chats |
| summary.mjs | Plain-language summary of Claude's last reply, on demand (one Claude call, counts toward your plan) |
| insight.mjs | Not AI: shows Claude's open question and the branch / MR status (via `git`, `gh`, `glab`) on each card |
| daily.mjs | Stand-up summary from chats, commits and MRs (one Claude call) |
| usage.mjs | 5-hour and weekly limits, asked from Claude Code without sending a message (free), plus tokens per chat and per day |
| main.mjs (accounts) | Several Claude accounts, one-click switch, "continue on another account" when one runs out |
| pick.mjs | Auto model: Sonnet/low effort for small asks, Opus/high for big tasks. Simple rules, no extra AI call |
| schedule.mjs | Repeating chats: hourly, daily, weekdays, weekly |
| changes.mjs | Diff of every file Claude edited in a chat. Keep = `git add`, Undo = restore; new files go to the Trash |
| browser.mjs, browser-mcp.cjs | A hidden browser per card that Claude can drive (MCP tools); you watch it live on the board or phone |
| remote.mjs, mobile/ | Phone web app, paired by QR code. Local Wi-Fi, or anywhere with Tailscale |
| devices.mjs | View and control iOS simulators (simctl + idb) and Android emulators (adb) |
| plane.mjs, trackers.mjs | Plane, Linear, Jira, GitHub Issues, GitLab Issues: ticket → card, post result back only when you press the button |
| tray/, updater.mjs | Menu-bar icon + notifications; one-click update from GitHub Releases (from v1.1) |
| voice (main.mjs, renderer) | Dictation with local whisper.cpp (no audio leaves the Mac, English + German), read-aloud with the Mac voice, hands-free talk mode |
| renderer | Themes, welcome screen and guided tour |

Answers to the open questions (from the code):
- **Top 3 for Reddit:** (1) all chats on one board, synced both ways with Claude Code, (2) review / undo what Claude changed, (3) phone access. Usage panel is a strong 4th.
- **Platform:** macOS on Apple Silicon only (uses the darwin-arm64 Claude Agent SDK, Mac-only build). No Intel, Windows or Linux yet.
- **Cost:** no API key, no account with us. It uses your existing Claude Code sign-in. Chats use your plan as usual; summaries, daily sync and read-aloud summaries are small extra Claude calls on your plan. The usage panel and auto model cost nothing.
- **What leaves the machine:** your chats go to Anthropic through Claude Code, same as always. Planning tools: only to the tool you connect. Updater: GitHub API. Phone access: a local server on port 7420 (token-protected). No analytics or telemetry in the code.
- **Reddit account:** still open (your call).

## 2. Still missing before we post (week 0)

**License (blocker)**
- [x] License: MIT. LICENSE file added, package.json and README updated (not committed yet).

**README**
- [ ] GIF at the top (none yet). 20–40 s: chat on a card → Claude edits files → review / undo → same chat on the phone.
- [ ] Screenshots: `website/img/` already has board, chat, dark and phone. Add them to the README.
- [ ] 3-step install for users (download → Open Anyway → sign in to Claude Code). Today "Run it" is the developer setup.
- [ ] Say clearly: **Apple Silicon Macs only** for now. Requires Claude Code installed and signed in.
- [ ] Explain the "not notarised" warning in one honest line (no paid Apple developer account yet; the code is open, build it yourself if you prefer).
- [ ] Voice setup steps: it needs `whisper-cli` (Homebrew `whisper-cpp`) and the `ggml-base.bin` model in the app data `whisper/` folder. The app only says "missing", it doesn't help you install it.
- [ ] Optional tools: `gh` / `glab` for PR/MR badges, `idb` / `adb` for devices, Tailscale for remote phone access.
- [ ] CONTRIBUTING.md (how to run, where things are, PR rules) and a short roadmap (Intel / Windows / Linux, notarisation, …).
- [ ] "good first issue" labels on GitHub (couldn't check: `gh` isn't installed here).

**Privacy section (replace the one paragraph)**
- [ ] No telemetry, no analytics, no account with us.
- [ ] Your chats go to Anthropic through Claude Code, exactly as before. Claude Board adds no server of its own.
- [ ] Summaries, daily sync and read-aloud summaries are extra Claude calls on your plan.
- [ ] Voice: audio stays on the Mac (whisper.cpp).
- [ ] Phone access: a small server on your Mac (port 7420, all interfaces), off until you turn it on, protected by a pairing token. On home Wi-Fi it is plain HTTP, so use it only on trusted networks; Tailscale traffic is encrypted.
- [ ] Planning-tool keys are encrypted with the macOS keychain and sent only to that tool.
- [ ] Claude's browser keeps its own logins, separate from your normal browser.

**Other**
- [ ] Before / after image: 5 terminal tabs vs one board.
- [ ] Post from a real account with comment history; read each subreddit's rules and flair.
- [x] "Not affiliated with Anthropic" is already in the README and on the website.
- [ ] `docs/` is not committed yet.

## 3. Where to post

- Tier 1 (Claude users): r/ClaudeCode, r/ClaudeAI (showcase flair, say you built it), r/Anthropic (carefully)
- Tier 2 (open source / tools): r/opensource, r/coolgithubprojects, r/SideProject, r/macapps, r/commandline
- Tier 3 (AI coding): r/ChatGPTCoding, r/vibecoding, r/AI_Agents
- Avoid launch posts in r/programming and r/technology.

## 4. Finding threads (ongoing)

Search r/ClaudeAI and r/ClaudeCode (New + Top this week) for: "too many Claude Code sessions",
"manage multiple chats", "usage limit", "Claude Code on phone", "what did Claude change",
"what's your setup", "tools you use with Claude Code". Set alerts (saved searches or F5Bot).

Reply rules: answer the question first; mention Claude Board only when it solves the problem,
one line plus the link plus "I built this". About 9 helpful comments for every 1 mention.

## 5. Six-week calendar

| Week | Post | Where |
|---|---|---|
| 1 | Launch: "I built an open-source sprint board for Claude Code chats — it sits on top of Claude, not instead of it" | r/ClaudeCode, r/ClaudeAI 2–3 days later |
| 2 | Story: "How I run 5+ Claude Code chats at once without losing track" | r/ClaudeAI |
| 3 | Contributors wanted: roadmap + good first issues | r/opensource, r/coolgithubprojects |
| 4 | One-feature deep dive (usage tracker or phone access) | r/ClaudeCode |
| 5 | "You asked, we built it": ship 1–2 requested features, credit the users | original threads + r/ClaudeAI |
| 6 | Results: stars, contributors, lessons | r/SideProject, r/opensource |

Post Tue–Thu, about 14:00–16:00 UTC. Stay online for 2 hours and answer every comment.

## 6. Post template

Title: I built an open-source board to manage my Claude Code chats (it works with Claude, not instead of it)

- The problem (1–2 personal lines)
- What it does (3 bullets + GIF)
- What it is NOT: not a Claude replacement, not a new model, no extra cost (confirm)
- Open source: link, license, "PRs welcome"
- One question: "What would make this useful in your daily Claude workflow?"

## 7. Rules

Always say you are the builder. No fake accounts, no upvote requests, no copy-paste to many subs in one day.
Never "better than Claude" — say "makes Claude easier to use". Be clear about privacy.
Don't use Anthropic's logo in a way that looks official.

## 8. Measure

GitHub stars, clones, issues, outside PRs, upvotes/comments per post, Reddit referral traffic
(GitHub Insights → Traffic). Review every 2 weeks and keep what works.

## 9. Week 1 draft — r/ClaudeCode (not posted)

Flair: Showcase (or whatever the sub uses for projects). Post Tue–Thu, 14:00–16:00 UTC.

**Title:** I built an open-source board for my Claude Code chats. It works with Claude Code, not instead of it

**Body:**

[GIF]

I use Claude Code all day. Most days I have 5 or more chats open in different projects, and I kept losing track: which one is waiting for me, which one is still working, what did it change?

So I built **Claude Board**, a free Mac app that puts every Claude Code chat on a card.

What it does:

- **One board for all your chats.** See what's waiting for you, what's running and what's done. It uses the same sessions as Claude Code and syncs both ways, so you can switch between the board and the terminal any time.
- **Review what Claude changed.** A diff of every file a chat edited. Keep it or undo it, file by file.
- **Your chats on your phone.** Pair with a QR code. Answer Claude's questions and approve tools from the couch (home Wi-Fi, or anywhere with Tailscale).

Also: 5-hour and weekly usage panel, several accounts, repeating chats, Plane / Linear / Jira / GitHub / GitLab tickets, a browser Claude can use, and local voice input.

What it is **not**:

- Not a replacement for Claude or Claude Code. You still need Claude Code installed and signed in.
- No API key, no extra subscription, no account with me. It uses your normal Claude Code plan.
- No telemetry. Your board stays on your Mac.

It's open source (MIT license). Use it, fork it, share it, send PRs. Issues and ideas are very welcome.

- GitHub: https://github.com/bouchinaseifeddine/claude-board
- Download: https://github.com/bouchinaseifeddine/claude-board/releases/latest

Honest limits: Apple Silicon Macs only for now, and the app isn't notarised yet (first time: System Settings → Privacy & Security → Open Anyway). You can also build it from source.

I built it, and I use it every day. Not affiliated with Anthropic.

**What would make this useful in your daily Claude Code workflow?**

---

First comment to keep ready (privacy, people will ask):
> Privacy details: chats go to Anthropic through Claude Code, same as always. Summaries and the daily sync are small extra Claude calls on your plan. Voice runs locally (whisper.cpp). Phone access is off by default; when on, it's a token-protected server on your Mac. Plain HTTP on home Wi-Fi, encrypted over Tailscale. Code is all in the repo if you want to check.
