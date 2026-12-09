#!/usr/bin/env bash
set -euo pipefail

operation="${1:?operation required}"
file="${2:?state filename required}"
case "$file" in
  aemet-observations.json|pudumaps-observations.json|forecast-benchmark-pending.json|ruc-forecast-archive.json) ;;
  *) echo "Unsupported state file: $file" >&2; exit 1 ;;
esac
branch="sampler-state"
mkdir -p .benchmark

fetch_state() {
  local result
  if git ls-remote --exit-code --heads origin "refs/heads/$branch" >/dev/null; then
    git fetch --no-tags origin "refs/heads/$branch" || {
      echo "Cannot fetch durable sampler state branch" >&2
      exit 1
    }
    return 0
  else
    result=$?
    if [ "$result" -eq 2 ]; then return 1; fi
    echo "Cannot inspect durable sampler state branch (exit $result)" >&2
    exit "$result"
  fi
}

if [ "$operation" = "restore" ]; then
  if fetch_state && git cat-file -e "FETCH_HEAD:state/$file" 2>/dev/null; then
    git show "FETCH_HEAD:state/$file" > ".benchmark/$file"
    echo "[State] Restored $file from $branch"
    exit 0
  fi
  case "$file" in
    aemet-observations.json) workflow=aemet-observation-sampler.yml; artifact=aemet-observation-history ;;
    pudumaps-observations.json) workflow=pudumaps-observation-sampler.yml; artifact=pudumaps-observation-history ;;
    forecast-benchmark-pending.json) workflow=forecast-benchmark.yml; artifact=forecast-benchmark-pending ;;
    ruc-forecast-archive.json) workflow=ruc-forecast-sampler.yml; artifact=ruc-forecast-history ;;
  esac
  run_id="$(gh run list --workflow "$workflow" --status success --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  if [ -n "$run_id" ]; then
    gh run download "$run_id" --name "$artifact" --dir .benchmark
    test -s ".benchmark/$file"
    echo "[State] Migrated $file from run $run_id"
  else
    echo "[State] No previous $file"
  fi
elif [ "$operation" = "publish" ]; then
  test -s ".benchmark/$file"
  if fetch_state; then
    base="$(git rev-parse FETCH_HEAD)"
  else
    tree="$(git mktree </dev/null)"
    base="$(GIT_AUTHOR_NAME='github-actions[bot]' GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com' \
      GIT_COMMITTER_NAME='github-actions[bot]' GIT_COMMITTER_EMAIL='41898282+github-actions[bot]@users.noreply.github.com' \
      GIT_AUTHOR_DATE='2000-01-01T00:00:00Z' GIT_COMMITTER_DATE='2000-01-01T00:00:00Z' \
      git commit-tree "$tree" -m 'Initialize sampler state')"
  fi
  worktree="$(mktemp -d "${RUNNER_TEMP:-/tmp}/sampler-state.XXXXXXXX")"
  cleanup() {
    git worktree remove --force "$worktree" || echo "::warning::Could not remove temporary state worktree" >&2
  }
  git worktree add --detach "$worktree" "$base"
  trap cleanup EXIT
  mkdir -p "$worktree/state"
  cp ".benchmark/$file" "$worktree/state/$file"
  git -C "$worktree" config user.name "github-actions[bot]"
  git -C "$worktree" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  git -C "$worktree" add "state/$file"
  if git -C "$worktree" diff --cached --quiet; then exit 0; fi
  git -C "$worktree" commit -m "Update $file"
  for attempt in 1 2 3; do
    if fetch_state; then git -C "$worktree" rebase "$(git rev-parse FETCH_HEAD)"; fi
    if git -C "$worktree" push origin "HEAD:refs/heads/$branch"; then exit 0; fi
    echo "[State] Push failed; retry $attempt" >&2
    sleep 2
  done
  echo "Could not publish durable state for $file" >&2
  exit 1
else
  echo "Unknown state operation: $operation" >&2
  exit 1
fi
