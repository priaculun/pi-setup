---
name: parallel-pr
description: Parallel task workflow — one task per git worktree, branch and PR; risk-tiered review and merging through pr-gate. Use when splitting work across several agents, working as a worker on a task branch, reviewing a PR, or coordinating/merging PRs (in hc, or with subagents).
---

# Parallel PR workflow

Roles: **coordinator** (plans, spawns, merges), **worker** (one task), **reviewer** (judges one PR).
`pr-gate` is the only merge path; the `merge-guard` extension blocks the others.
GitHub Free + private repos = no branch protection, so these rules ARE the protection.

Everything below runs under `hc` (herdr-core). `hc --skill` is the manual; the short version:
`hc run --bg --name <n> <program|template> "<task>"`, then `hc wait`/`hc send`/`hc read`/`hc kill`+`hc rm`.
Never sleep or poll — `hc wait` is the only way to wait.

## Coordinator

Production always requires separate human approval for the exact release and target. Stop before merge if it could deploy to production without human approval. Only the captain can grant or revoke delegation after auditing the repo. Respect stricter global or project instructions. Never issue a grant or human approval for the captain.

For production, only the captain can run `deploy-gate approve` or `deploy-gate revoke` in a human terminal. Bind approval to owner/repo, target, release, full commit, SHA-256 artifact digest and migration plan digest (or `none`). The trusted deployment wrapper must derive these from the actual immutable inputs and require a successful `deploy-gate consume` immediately before acting. A `check` alone grants nothing. Stop if the wrapper is missing or the approval fails. Never retry production with a consumed approval.

When the installed gate supports `prepare`, run `deploy-gate prepare` with the six verified values on the wrapper host and account. Send the captain the returned `deploy-gate approve CODE` command with the target and release. Ask them to verify all six fields before typing `y` and Enter. A new request for the same repo and target replaces the previous request. Codes expire after one hour. Only the wrapper consumes the full plan. Keep the full command for older installations.

### Concurrent work and continuity

- **One active coordinator per repository** across all worktrees and sessions (extra discussion/planning
  tabs stay read-only). Hand off ownership explicitly when switching sessions.
- **Shared task record (Corral Board + PR Flow):** use **Corral Board** (`corral-board` CLI, `corral-board` skill) as the persistent task/todo record across sessions and **PR Flow** (Herdr right panel) for live PR CI/review/deploy visibility. Map delivery status directly to Corral columns:
  `todo` (Backlog/user todos) → `doing` (In Progress, linked to worker `hc` terminal) → `build` (PR CI running or post-merge Actions deploy) → `review` (Green CI, in review/merge queue) → `others` (Waiting on user `pr-gate approve`/blocker) → `done` (Merged + deployed/verified + `hc` closed + cleanup verified).
  Keep `- [ ]` / `- [x]` subtasks in card `notes` (`corral-board check`), update the card **at every real transition** (never just on creation), and record new ideas immediately as separate `todo` cards instead of expanding an active PR.
- **Reconcile on startup, handoff, and before finishing:** run `corral-board next` alongside `pr-gate list` and `gh pr list --state merged`. Always inspect `[unscoped]` user-created cards in `todo` and `STALE:no-live-agent` cards in `doing`, plus local/remote branches without PRs (match against PR history because squash merges fool `git branch --no-merged`), dirty worktrees, merged PRs still pending deployment in PR Flow, and stale child terminals (`hc ls --all`; close only finished/unused terminals you own or confirmed during handoff).
- **Pre-spawn check & WIP:** check active task scopes, shared contracts/migrations, and runtime resources
  before spawning. Keep WIP small — start with **2 active implementation workers** (add a 3rd only when
  CI and review keep up).
- **Freeze agreed scope:** once acceptance criteria are agreed, fix blockers needed to meet them in the
  active PR and queue unrelated additions as follow-up tasks.
- **Verify merged dependencies:** before dispatching work that depends on predecessor code, verify the
  predecessor PR is `MERGED` on `origin/<base>` (a Corral `review` or `build` column does not mean merged).
- **Single dispatcher & no gate bypass:** coordinator owns worktree allocation and cleanup, `hc` dispatch, and `pr-gate merge`. Link every spawned worker card with `corral-board link <id> <t>` (sets `corral.task=<id>` so it shows live inside Corral); do not use Corral's UI worktree/launch actions or PR Flow's merge button to bypass `pr-gate`. Link GitHub issues in PR bodies with `Refs #<n>` (or `Closes #<n>` only when merge completes the issue) so PR Flow surfaces them automatically.
- **Close unused `hc` agents:** keep an `hc` child on standby **only** while another round is expected
  (e.g. a worker with an open PR awaiting review/rebase, or a reviewer awaiting an imminent fix round).
  Close one-shot `planner` and finished `reviewer` terminals as soon as their output/verdict is recorded,
  and close workers immediately after their PR is `MERGED`, closed/abandoned, or superseded
  (`hc kill <t>; hc rm <t>`). Only ever kill/rm terminals you started (or explicitly confirmed unused).
- **Track through release:** distinguish worker done (PR ready), integration done (merged), and release
  done (deployed & verified, when in scope and authorized by project release rules).

1. **Plan for no overlap.** Break the request into tasks. For each, list the files/modules
   it will likely touch (`cbm_search_graph`, `cbm_trace_path`). Tasks sharing files run
   **sequentially**, not in parallel.
   The `planner` template does this step read-only when the shape is unclear:
   `hc run --bg --name plan --cwd <repo> planner "<goal>"`
2. **IDs.** Task `T12` → branch `t12-<slug>` → hc terminal `t12` → PR title `T12: …`.
3. **Allocate before dispatch.** From the primary checkout, reconcile `git worktree list --porcelain`, `hc ls --all`, Corral and `treehouse --root "$HOME" status --json` on startup, handoff and completion. Match by repo, full card ID, branch, path and lease ID. Report unmatched entries with `du -sh -- "$wt"`. Leave existing tasks where they are. Never adopt or sweep unknown worktrees.

   Use [Treehouse](https://github.com/kunchenguid/treehouse) leases (tested with v2.3.0) and jq. Check user hooks, repo config and file seeding first. Use a clean Git slot with no inherited data. Stop on any error or mismatch. Set `card` to the full repo-scoped Corral ID and `branch` to the new task branch. Example for main:
   ```bash
   set -eu
   git fetch origin
   git merge --ff-only origin/main
   base=$(git rev-parse origin/main)
   test "$(git rev-parse HEAD)" = "$base"
   slot=$(treehouse --root "$HOME" get --lease --lease-holder "$card" --no-fetch --json)
   wt=$(jq -er .path <<<"$slot")
   lease=$(jq -er .lease_id <<<"$slot")
   corral-board note "$card" "path=$wt lease=$lease owner=$HC_TERMINAL_ID branch=$branch base=$base"
   git -C "$wt" switch --no-track -c "$branch" "$base"
   hc run --bg --name t12 --cwd "$wt" worker "<goal, scope, tests>. Report with hc send $HC_TERMINAL_ID"
   ```
   Check the actual address, parent, template, `cwd`, status and `first_message.sent` via `hc get "$addr" --json` immediately after each worker or reviewer launch. If blocked or undelivered, inspect `hc read --lines 0 "$addr"` before waiting. For Pi's `Trust project folder?` on the verified lease, follow [hc-cli's session-only trust and task recovery steps](../hc-cli/SKILL.md#pi-folder-trust-in-a-treehouse-worktree) in that terminal. Never switch directories to clear the prompt. Run `(cd "$wt" && corral-board link "$card" "$addr" --branch "$branch")` and check `corral-board show "$card"`. Record the PR and full head SHA when ready. Use the same allocation for solo implementation. No automatic subagent worktrees or alternative checkout paths.

   Only on hosts without compatible Treehouse or jq, record why and use `wt="$HOME/.local/share/pi-worktrees/$card"` with `git worktree add --no-track -b "$branch" "$wt" "$base"` and the same tracking. Never retry a failed allocation in a second location. On setup failure reclaim only a verified unused, clean slot at its original commit with the matching lease. Preserve uncertain state in `others`.
4. **Monitor** with `hc ls` / `hc get t12`. Never poll in a loop: use `hc wait --children any`
   (start reviewing as soon as one worker finishes) or `hc wait --children all`. Run **one `hc wait`
   per tool call** (never in a shell loop — `<hc from="t12 worker">…</hc>` arrives only after your
   tool call ends). Ask the user before answering any approval dialog outside the narrow Pi startup rule in step 3.
5. **Review** each PR whose CI is green (see Reviewer): move the card (`corral-board move <card-id> review`)
   and use the `reviewer` template with a different model from the worker. Pause worker edits. Verify the full PR head, clean index and unchanged tracked files in the task worktree. Inspect untracked and ignored files for anything that could affect review. Expected Pi task records and logs alone do not block review. Launch the reviewer there with `hc run --bg --name review12 --cwd "$wt" reviewer "Review PR #12 read-only. Report with hc send $HC_TERMINAL_ID"` (substitute the actual PR number), then repeat the startup checks in step 3.
   - Keep the worker on standby only until its PR is merged (or closed/superseded). On `changes`, forward
     findings via `hc send t12 "..."`, wait for fix + green CI, then re-review. After **3 review-fix rounds**,
     stop and escalate to the user.
   - Close one-shot `planner` and finished `reviewer` terminals (`hc kill <t>; hc rm <t>`) once their
     output or final `pr-gate review` verdict is recorded, unless an immediate fix/rebase re-review round is pending.
   - For a **pure-rebase re-review** (no new feature changes), give the reviewer `OLD_BASE..OLD_HEAD`
     and `NEW_BASE..NEW_HEAD` so it can verify with `git range-diff` + test results instead of re-reading
     from scratch (fall back to full review if conflicts were resolved, patches changed, or old commits are unavailable).
6. **Merge** in FIFO queue order (respecting dependencies; urgent fixes may jump ahead while still
   passing every `pr-gate` check — account for any approved `high`-risk PR that would need re-rebase
   and re-approval), one at a time:
   ```bash
   pr-gate list          # overview: risk, CI, behind, review
   pr-gate merge <pr>    # refuses unless every check passes
   ```
   - **Head-of-line rebase:** after a merge, tell **only the next PR in queue** (not every open PR) to
     `git fetch && git rebase origin/<base> && git push --force-with-lease`, wait for CI, and re-review
     (review is bound to the head SHA). This avoids $O(N^2)$ rebases and self-hosted runner CI stampedes.
   - In delegated mode, start the `reviewer` template as a direct child of the authorized hc root. Use the same machine and GitHub account. After review, choose the next dependency-ready PR with `pr-gate next N --sha <full-head-sha>` for every tier. A new selection clears its prior decision. Re-select after a new review or base change.
   - **low / medium** require green CI and independent review. For **high** in delegated mode, the authorized coordinator records `pr-gate orchestrate N --sha <full-head-sha> --reason "why this is ready now"` before merge. A reviewer or worker may never do this.
   - For an explicitly listed pilot change, verify the full diff and isolation independently. Use `orchestrate` only if `pr-gate check N` reports a passing pilot review, the current queue and base match, and no stricter policy applies. Explain the evidence in `--reason`. Grants made with `--also` still have separate lists, queues and revocation per repo.
   - For high risk without delegation, control or deployment changes outside that exception, incomplete file lists or stricter user rules, wait for the captain at the front of the queue. Move the card to `others` and request `pr-gate approve N` in a human terminal. If a stricter policy conflicts with delegation, stop and escalate.
   - After merge, fetch and fast-forward clean local main, verify equality with `origin/main`, and track any release awaiting human approval separately.
7. **Clean up before closing the card.** Work from the primary checkout. Stop only task-owned processes, close the children you started (`hc kill <addr>`, `hc rm <addr>`) and unlink them from the card. For closed, abandoned or superseded tasks, record the exact SHA and keep the local branch. In place of merge verification, require explicit task cancellation, a matching remote branch tip verified with `git ls-remote` and no pending handoff. Otherwise preserve the checkout. All file, process and ownership checks still apply. If any check fails, keep the worktree, move the card to `others` with path, size and reason and resolve before closing.
   - Verify `gh pr view <pr> --json state,headRefName,headRefOid,baseRefName,mergeCommit` in the correct repo. Require MERGED into the expected base, the exact recorded branch and head SHA at the linked path and the merge commit reachable from the freshly fetched base. Check for locks, active sessions, processes, nested repos and ongoing Git operations.
   - Inspect `git -C "$wt" status --porcelain --untracked-files=all --ignored=matching` and the contents of ignored directories. Require clean tracked files and no untracked work. Only known disposable outputs of this task may remain. Preserve unknown files, credentials, databases and user data. Remove only confirmed disposable copies and task-owned temporary resources outside the checkout.
   - For Treehouse, verify `treehouse --root "$HOME" status --json` shows the exact path, card holder, original lease ID and no processes. Preview `treehouse --root "$HOME" destroy "$wt" --include-leased`. If only the landing check fails after the checks above (squash, non-default base or verified cancellation), keep the original branch intact. Verify the remote default branch separately, then run `git -C "$wt" switch --detach --no-overwrite-ignore origin/HEAD` after confirming `origin/HEAD` points to that fetched default tip. Recheck files and preview again. Require exactly one eligible target. Recheck lease identity immediately before repeating the exact destroy command with `--yes`. Serialize cleanup with allocation. Never use bulk cleanup, force, `--include-unlanded` or `--include-in-use`. A plain `return` can stop processes and retain caches.
   - For native Git worktrees use `git worktree remove "$wt"` after the same checks. Confirm the path, Git registration and lease are gone. For merged PRs only, verify the local branch still points at the merged PR head before deleting with `git branch -d -- "$branch"` (only for a verified squash, use `-D` if needed). Confirm removal.
   - Record cleanup evidence on the card. Keep `build` while post-merge verification runs. Move to `done` only after cleanup and release checks in scope, then recheck `corral-board next` and `pr-gate list`.

## Worker

- Work only inside your worktree, on your branch. Never touch the main checkout or another worktree.
- Track temporary files, services, databases and build outputs. Clean up your own scratch resources and report any leftovers to the coordinator. Never release or remove the worktree yourself.
- Setup: copy untracked env files from the main checkout if needed (`.env*`), install deps,
  use a unique dev-server port (e.g. 3000 + task number) and isolated local DB/schema if running migrations.
- Small focused commits. Run tests/lint/typecheck locally **before** pushing (avoid noisy WIP pushes
  that overload self-hosted CI runners).
- Open the PR when ready (or as draft only if explicitly needed): `git push -u origin HEAD` then
  `gh pr create --base <base> --fill --title "T12: …"`.
- **Ready for review / queue = all of:** PR open & not draft, no merge conflicts, CI green
  (≥1 `SUCCESS`, none failed/pending/unknown), and a summary sent to the coordinator (`pr-gate check <pr>`
  has `state`, `conflicts`, and `ci` green; `review`, `human` for high-risk, or `uptodate` if `<base>`
  moved mid-CI may still fail — the coordinator handles rebasing when it is your turn to merge).
  Your task text carries the coordinator's address; if it does not, use your parent:
  `hc send "$(hc get "$HC_TERMINAL_ID" --json | jq -r .parent)" "<summary>"` —
  never `hc send $HC_TERMINAL_ID`, that is your own terminal.
- After reporting ready, **do not auto-rebase** whenever `<base>` moves — wait for the coordinator to tell
  you it is your turn in the merge queue.
- **CI diagnosis:**
  - `none` or `no-pass` (all `SKIPPED`/`NEUTRAL`): check merge conflicts (GitHub skips triggering CI on
    conflicted PRs), workflow triggers/path filters, or missing CI registration.
  - `pending` / queued too long or infra errors (runner offline, OOM, network flake): do **not** burn the
    3-attempt code-fix budget with speculative pushes — stop and report the infra blocker with logs.
  - Code failure (`failed`): fix locally, re-test, and push. After **3 failed code-fix attempts**, stop and
    report the failure + logs.
- Conflicts / coordinator rebase request → `git fetch && git rebase origin/<base>`, resolve, re-test,
  `git push --force-with-lease`.
- Never merge, push to `<base>`, use plain `--force`, edit gate labels, review your own PR, select the next PR, delegate, revoke or approve integration.

## Reviewer

1. Read and note the **literal** 40-char head SHA **before** reading the diff:
   `gh pr view <pr> --json headRefOid -q .headRefOid`
   Then read the acceptance criteria, diff, and computed risk: `gh pr view <pr>`, `gh pr diff <pr>`, `pr-gate risk <pr>`.
2. Hunt for correctness/security bugs, missing tests, scope creep, and overlap with other
   open PRs (`gh pr list`, compare touched files).
   - For a **pure-rebase re-review**, if given `OLD_BASE..OLD_HEAD` and `NEW_BASE..NEW_HEAD` and commits are
     reachable, run `git range-diff OLD_BASE..OLD_HEAD NEW_BASE..NEW_HEAD`, check interactions with the new
     base commits, and verify test results. If conflicts were resolved, patches changed, or old commits are
     missing, do a full review.
3. Record the verdict pinned to the **literal** SHA you read (do not rely on a shell variable persisting
   across tool calls; use `--body-file <file>` for long findings; if `--sha` fails because head moved,
   re-read the delta and record again):
   ```bash
   pr-gate review <pr> approve --sha <head-sha> --body "<summary>"             # optionally --risk medium|high
   pr-gate review <pr> changes --sha <head-sha> --body "<findings: file:line, problem, fix>"
   ```
   For a listed candidate (`pr-gate risk N`), capture the full base and head SHAs before review. Only a direct independent reviewer may append `--integration-only <full-base-sha>` to an approving review. Check the whole diff, automation, required CI tests, permissions, runners, triggers, secrets and callers. Document evidence that production is isolated. Never attest changes to policy, approval controls, trusted deployment wrappers or their dependencies, production access, activation, rollback or migration execution. If unsure, omit the flag and explain. Stop any automatic deployment. A changed base or head requires fresh review.

   Raise risk (`--risk medium|high`) when the change is riskier than its paths suggest
   (e.g. behaviour change in a hot path, data loss potential). You can raise, never lower.

## Risk tiers (computed by pr-gate)

| Tier | Rule | Merged by |
|---|---|---|
| low | docs/tests only, or ≤100 changed lines with no sensitive/dependency paths | coordinator |
| medium | dependency files, or 101–400 lines | coordinator (user notified) |
| high | sensitive paths (auth, session, payment, billing, crypto, migrations, SQL, CI workflows, Docker, infra, `.env`), >400 lines, or raised by reviewer | delegated coordinator or captain as required above, then `pr-gate merge` |

CI is enforced independently across all tiers: `pr-gate` requires at least one `SUCCESS` check with no
failed or pending checks (`none` and all-`SKIPPED`/`NEUTRAL` block merge).

Repos can add sensitive paths in `.github/risk-paths` (base branch), one per line:
`high <ERE>` or `medium <ERE>`. First use in a repo: `pr-gate init` (creates labels).
