# Secrets

This public repo contains **no secrets**. Templates (`*.tmpl`) hold `${NAME}` placeholders
that `setup.mjs render` fills from a local `secrets.env`:

| OS | Default location |
|---|---|
| macOS / Linux | `~/.config/pi-setup/secrets.env` (mode 600) |
| Windows | `%USERPROFILE%\.config\pi-setup\secrets.env` |

Override with `PI_SETUP_SECRETS=/path/to/secrets.env`. Values from the process environment
are used when a name is missing in the file. Format: `NAME=value`, one per line, `#` comments.

## Getting them on a new machine

**A. Private GitHub repo (default).** The owner keeps `secrets.env` in the private repo
`priaculun/pi-setup-secrets` (override: `PI_SETUP_SECRETS_REPO=owner/repo`).

```sh
gh auth login                              # account with access to the private repo
node scripts/setup.mjs secrets pull        # writes secrets.env (600)
node scripts/setup.mjs secrets check       # lists names, never values
```

`apply` runs `secrets pull` automatically when no `secrets.env` exists and `gh` is logged in.

**B. Manual.** Copy `secrets.env.example` to the location above and fill each value from its
source (table below), or copy the file from another machine over a secure channel
(`scp`, password manager attachment). Never paste it into chat, issues, or an agent prompt.

## Variables

| Name | Used in | Where to get it |
|---|---|---|
| `PI_KEY_ONTOKEN` | models.json → provider `ontoken` | ontoken.id dashboard → API keys |
| `PI_KEY_MAGPIE`, `PI_HOST_MAGPIE` | default Pi model and hc worker | private router credentials and host |
| `PI_KEY_ALFAROUTER`, `PI_HOST_ALFAROUTER` | alfarouter | private router credentials and host |
| `PI_KEY_A6API`, `PI_KEY_BACK_LIM`, `PI_KEY_CFROUTER`, `PI_KEY_GATEAI`, `PI_KEY_GRIDHUB_UJI`, `PI_KEY_OCTALABS`, `PI_KEY_QOD` | remaining model providers | respective providers (QOD also needs its local service) |
| `MCP_ONTOKEN_MEDIA_TOKEN` | mcp.json → `ontoken-media` | ontoken.id dashboard (MCP token, not the API key) |
| `MCP_HOST_HINDSIGHT_OMP` | mcp.json → `hindsight-omp` URL | Tailscale IP of the Hindsight server |
| `MCP_HINDSIGHT_OMP_TOKEN` | mcp.json → `hindsight-omp` | Hindsight server config (`hs-local-…` token) |
| `REMOTE_PI_RELAY_HOST` | `~/.pi/remote/config.json` | Tailscale IP of the remote-pi relay |
| `TYPESAFE_API_KEY` | `~/.pi/agent/secrets/typesafe_api_key` (ontoken-auto) and initial `~/.pi/agent/typesafe_api_key` (Advisor Flow) | typesafe / JEV account |

Keep private hosts out of the public repo. Existing installations need all variables from
`secrets.env.example` before rendering the expanded provider list. A missing model variable stops the render before it writes the profile. Check local changes before pulling a replacement `secrets.env`.

For a separate Advisor key, `capture` reads `~/.pi/agent/typesafe_api_key` first, then the legacy inline value. It stores a distinct key in `ADVISOR_TYPESAFE_API_KEY` in the local secrets file. On a new machine, this optional key takes precedence over `TYPESAFE_API_KEY` for Advisor initialization. The installer preserves existing Advisor credentials. Rotate them through `/advisor-settings`.
A custom Jev endpoint, if configured, is captured as `ADVISOR_JEV_URL`.

## Maintaining

| Change | Do |
|---|---|
| New provider / MCP server added live | `node scripts/setup.mjs capture` → new names appear in secrets.env and as `${…}` in templates; then `secrets push`; add a row above + to `secrets.env.example` |
| Key rotated | edit `secrets.env` (or the live file + `capture`), `render`, `secrets push` |
| Leak suspected | rotate at the provider first, then update `secrets.env` + `secrets push` |

`secrets push` refuses to upload unless the target repo is private.
`scan` (also run by `capture` and CI) fails on literal keys, bearer tokens, Tailscale IPs,
absolute home paths, and on any value present in your local `secrets.env`.
