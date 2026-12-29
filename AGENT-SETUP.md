# AGENT-SETUP — instructions for a coding agent on a new machine

You are setting up the user's Pi coding-agent environment from this repo.
Follow the steps in order. Do not improvise around failures; report them.

## Rules

- **Never print, log, echo or commit secret values.** Only print variable *names*.
  `secrets.env` lives outside the repo (`node scripts/setup.mjs secrets path`).
- Never commit `secrets.env`, `*.bak-*`, or anything under `~/.pi/agent/{sessions,git,npm/node_modules}`.
- Do not edit files under `~/.pi/agent` by hand to "make it work" — fix the repo and re-run `apply`.
- Ask the user before: `reset`, `apply --force`, `capture --prune`, `secrets push`, installing extra system packages.
- `capture` defaults to providers already in the template. `PI_CAPTURE_PROVIDERS` replaces that list.
  Check for missing providers before publishing from a different machine.
- `models.json` is merged by provider name on render, so local-only providers survive `apply`.
  Do not hand-edit the template to add one — widen `PI_CAPTURE_PROVIDERS` instead.
- Files written by other tools are **not** managed here (do not copy them in):
  `skills/tsk-cli` (the `tsk` CLI, no longer installed), `~/.pi/remote/skills/agent-network` (remote-pi).

## 1. Detect the platform

| Platform | Entry point |
|---|---|
| macOS | `./bootstrap.sh` (needs Homebrew) |
| Ubuntu / Debian | `./bootstrap.sh` (uses sudo apt) |
| Omarchy / Arch | `./bootstrap.sh` (uses sudo pacman) |
| Windows 11 | `powershell -ExecutionPolicy Bypass -File .\bootstrap.ps1` (uses winget) |

First run the read-only check: `./bootstrap.sh --check` / `bootstrap.ps1 -Check`.
`sudo`, `gh auth login`, and Windows UAC prompts need the human — ask them to run those steps if you cannot.

## 2. Secrets

`apply` pulls them automatically when `gh` is logged in with access to the private repo
`priaculun/pi-setup-secrets`. Otherwise follow `SECRETS.md`. Verify with:

```sh
node scripts/setup.mjs secrets check     # names only, never values
```

Missing model credentials or local model drift stop the render before it changes the default model. Other templates with missing secrets are skipped. Check `doctor` for errors.

## 2b. Replace an existing Pi setup (only if the user asked for a clean install)

If this machine already has Pi config the user wants replaced, run `reset` **before** apply.
Nothing is deleted: old config moves to `~/.pi-backup-<timestamp>/`.

```sh
node scripts/setup.mjs reset --dry-run    # show what would move; changes nothing
node scripts/setup.mjs reset              # refuses while any pi process is running
```

| reset does | Details |
|---|---|
| Moves to backup | everything in `~/.pi/agent` (settings, models, mcp, extensions, skills, sessions, auth, caches) + hc `config.toml` |
| Keeps | Pi install (`~/.pi/agent/{bin,install,win-git-bash}` of the official installer), `~/.pi/remote` (phone pairing), `secrets.env` |
| Removes | `~/.config/pi-setup/state.json` (so render treats the machine as new) |

- If it reports running pi processes: ask the user to close them. Use `--yes` only if the user confirms
  (e.g. you yourself are running inside Pi — then tell the user to restart Pi after apply).
- After apply, OAuth logins (`/login`) must be redone; sessions can be copied back from
  `<backup>/agent/sessions` if the user wants them.

## 3. Apply

```sh
./bootstrap.sh          # or: node scripts/setup.mjs apply
```

`apply` links `pi` into `~/.local/bin` for hc, renders the profile, installs missing shared skills and restores direct npm versions and Git commits from `packages.lock.json`. It then checks hc, configures codebase-memory and runs `doctor`.

Check `/advisor-settings` on the destination before working with private projects. The source
profile enables automatic reviews, full Git context, tracked and untracked files, and outcome logging.
The default model and hc worker require connectivity to the private Magpie router.

## 4. Verify

```sh
node scripts/setup.mjs doctor           # must end with "0 error(s)"
pi list                                 # 17 packages
hc templates                            # worker, reviewer, planner
hc server status                        # core running; `hc ls` lists terminals
pi -p --no-session "say ok"             # model + key work
```

Expected warnings that are fine: tool version newer than `packages.lock.json` (info),
`gh auth` when the user chose not to log in.

## 5. Optional, ask first

| Item | Command | When |
|---|---|---|
| remote-pi background service | `remote-pi install` | user wants phone/remote access (needs Tailscale relay) |
| Zed ACP bridge | `npm i -g pi-acp` | user uses Zed |
| Tailscale | https://tailscale.com/download | required for `PI_HOST_*`, `MCP_HOST_*`, `REMOTE_PI_RELAY_HOST` (100.x hosts) |
| pr-gate per repo | `pr-gate init` inside each repo | before parallel agent work |
| Delegated integration | Captain grants a specific hc root access only after checking for automatic deployments. For the integration pilot, the captain can add exact audited files with `--allow-path` and start another repository with `--also owner/repo`. Each grant resets that repository's queue and reviews. Follow the `parallel-pr` isolation checks. Session grants stay local. | optional, manual approval by default |
| Production | Follow the [deployment approval procedure](https://github.com/priaculun/pr-gate#production-approval). Use `deploy-gate prepare` with the six verified inputs on the deployment host. The captain checks the displayed plan and confirms the short command in a terminal on that same account. The trusted wrapper must consume each exact plan once. Approval files stay on the deployment host. Check executable hash pins before updating. | Linux and macOS only, stop if unavailable |

## 6. Report

Tell the user: platform, what was installed, `doctor` summary, and any skipped step with the reason.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `drift <file>` | file changed locally after the last apply | `capture` to keep it, or ask → `apply --force` (makes `.bak-*`) |
| `skip models.json: missing …` | secrets not present | `SECRETS.md` |
| package `not installed` | install failed / offline | `pi update --extensions`, read the npm error |
| `pr-gate` not found (Windows) | `~/.local/bin` not on PATH or no Git Bash | re-open terminal; `winget install Git.Git` |
| hindsight / alfarouter / remote relay timeout | 100.x hosts are Tailscale | join the tailnet |
