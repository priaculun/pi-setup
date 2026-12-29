#!/usr/bin/env bash
set -euo pipefail
board=$(cd "$(dirname "$0")/.." && pwd)/bin/corral-board
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch" HERDR_APP_HOME="$scratch/board" GIT_CONFIG_NOSYSTEM=1
cd "$scratch"
git init -q -b main upstream
git -C upstream -c user.name=test -c user.email=test@example.org commit -qm initial --allow-empty
git clone -q upstream repo
cd repo

blocked() {
  if result=$("$board" "$@" 2>&1); then
    echo "Unexpectedly closed $1" >&2
    exit 1
  fi
  [[ $result == *'Cleanup pending'* ]]
}

card=$("$board" add test --branch task)
wt="$scratch/task with spaces"
git worktree add -q --no-track -b task "$wt" origin/main
blocked move "$card" done
blocked archive "$card"
blocked add bypass --col done --branch task
other=$("$board" add unrelated)
"$board" move "$other" done
linked=$(cd "$wt" && "$board" add linked)
git -C "$wt" switch -q --detach
blocked move "$linked" done
"$board" next | grep 'Linked worktrees: 1'
git worktree remove "$wt"
"$board" move "$linked" done
"$board" move "$card" done

if command -v treehouse >/dev/null; then
  # Allocation can precede the first link from the worker checkout.
  card=$(cd "$scratch" && "$board" add lease --repo "$scratch/repo")
  wt=$(treehouse --root "$HOME" get --no-fetch --lease --lease-holder "$card")
  [[ $wt == "$HOME"/.treehouse/* ]]
  blocked move "$card" done
  blocked archive "$card"
  slot_card=$(cd "$wt" && "$board" add reused --branch old)
  treehouse --root "$HOME" destroy "$wt" --include-leased --yes
  [[ ! -e $wt ]]
  "$board" move "$card" done
  next=$(treehouse --root "$HOME" get --no-fetch --lease --lease-holder another-task)
  [[ $next == "$wt" ]]
  "$board" move "$slot_card" done
  git -C "$next" switch -qc topic
  git -C "$next" -c user.name=test -c user.email=test@example.org commit -qm change --allow-empty
  git -C ../upstream fetch -q ../repo topic:integration
  git fetch -q origin
  git -C "$next" merge-base --is-ancestor HEAD origin/integration
  git -C "$next" switch -q --detach --no-overwrite-ignore origin/HEAD
  treehouse --root "$HOME" destroy "$next" --include-leased --yes
  git show-ref --verify --quiet refs/heads/topic
else
  echo 'Treehouse unavailable, skipping lease tests'
fi
