---
name: corral-board
description: Read and update Herdr Corral Board tasks (~/.config/herdr-app/corral/board.json) via the corral-board CLI. Use at session start, when picking up work, checking user-prepared todos, linking hc agents, moving task statuses, or verifying nothing on the board was forgotten.
---

# Corral Board (`corral-board`)

Herdr's Corral Board (`Ctrl+Shift+J` in Herdr Desktop) is the shared visual task board for humans and orchestrators (`~/.config/herdr-app/corral/board.json`).
Always use the `corral-board` CLI (never hand-edit `board.json`) — it handles compare-and-swap safety, backups, repo scoping, and `hc label <addr> corral.task=<id>` syncing.

## Mandatory checkpoints (orchestrators / coordinators)

1. **Start & handoff:** run `corral-board next` (plus `pr-gate list` in git repos) BEFORE starting new work. Check user-prepared cards in `To do` (including `[unscoped]` cards created manually in the UI) and any `STALE:no-live-agent` cards in `Doing`.
2. **State transitions:** update the board **at the moment** state changes — never batch updates for "later":
   - Start work / spawn worker → `corral-board move <id> doing` + `corral-board link <id> <hc-addr>`
   - Checklist step finished → `corral-board check <id> <index-or-text>`
   - PR open, waiting on CI or post-merge deploy workflow (watched in **PR Flow**) → `corral-board move <id> build`
   - Green CI, in code review → `corral-board move <id> review`
   - Blocked or needs user (`pr-gate approve`, decision, infra) → `corral-board move <id> others --note "Waiting: ..."`
   - Merged + deployed/verified + `hc` child closed + worktree and temporary files removed → `corral-board move <id> done --note "Merged PR #N"`
3. **Before picking next task or declaring done:** run `corral-board next` again so no user todo or open checklist item is left behind.

## Column mapping

| Column ID | UI Name | Meaning |
|---|---|---|
| `todo` | To do | Queued / user-prepared tasks ready to pick up |
| `doing` | Doing | Active implementation (should have a linked live `hc` agent) |
| `build` | Build | PR open with CI running, or merged PR waiting on Actions deploy (watch in PR Flow) |
| `review` | Review | Green CI, under reviewer / merge-queue check |
| `others` | Waiting | Blocked or waiting on human (`pr-gate approve`, product decision) |
| `parked` | Parked | Deferred / paused intentionally |
| `done` | Done | Fully finished (merged + verified + child terminals and worktree cleaned up) |

## Commands

```bash
corral-board next                                       # Actionable open cards for current repo (+ unscoped UI cards)
corral-board next --all                                 # Across all repositories
corral-board list [--col todo|doing|review|others|build|parked|done] [--all]
corral-board show <id>                                  # Full card + notes/checklist
corral-board add "<title>" --col todo --item "<step 1>" --item "<step 2>" [--branch <br>] [--agent <t>]
corral-board move <id> <col> [--note "<update>"]
corral-board check <id> <1-based-index | substring>     # Mark '- [ ]' item as '- [x]' (--uncheck to revert)
corral-board note <id> "<text>" [--replace]             # Append (or replace) card notes
corral-board link <id> <hc-addr> [--branch <br>]        # Link hc terminal & set corral.task=<id>
corral-board unlink <id> <hc-addr>                      # Unlink hc terminal
corral-board archive <id>                               # Move finished card to archive
```

## Notes

- **Worktrees:** Run `corral-board link <id> <hc-addr> --branch <branch>` from the task worktree to capture its absolute path. Record the Treehouse lease ID and owner in notes. `next` shows the current repo’s linked worktree count. `move <id> done`, `add --col done` and `archive` check for a remaining task branch checkout, recorded worktree or active card lease. Follow `parallel-pr` for cleanup. If blocked, use `others` with the path and reason. Never bypass the check via the UI.
- **Repo scoping:** `list` and `next` automatically scope to the current git repo (including worktrees) **plus** `[unscoped]` cards created manually in Corral UI, so user todos are never hidden. Use `--all` for cross-repo checks.
- **No bypass:** never use Corral's UI `Launch / New worktree` or PR Flow's merge button to bypass `parallel-pr` / `pr-gate merge`.
- **PR Flow pairing:** Corral tracks *intent, user todos, and checklists* (before/during/after PRs); **PR Flow** (right panel in Herdr) tracks live *PR CI, reviews, linked issues, and post-merge Actions*. Use `Refs #<issue>` (or `Closes #<issue>` only when merging completes the issue) in PR descriptions so PR Flow links issues automatically.
