#!/usr/bin/env bash
# Check GitHub's real results for one release, and print what each check read.
#
#   scripts/check-release.sh tests < job-log
#   scripts/check-release.sh job <owner/repo> <job-id> <step name>...
#   scripts/check-release.sh ci <owner/repo> <branch> <commit>
#   scripts/check-release.sh release <owner/repo> <tag> <commit>
#   scripts/check-release.sh workflows
#
# One line per check: "ok <check>: <what it read>" or "FAIL <check>: <what it
# read>". Every check that has its data still runs after a failure, and a check
# without data prints FAIL. Exits 0 only when no line is FAIL. Nothing here
# changes anything on GitHub.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FIND_RELEASE="${SCRIPT_DIR}/find-release.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

FAILED=0
API_ERROR=""
ASSET_URL=""
# Page size for the annotation listing. GitHub caps a page at 100 and the check
# must read every page; an operator can lower it where a proxy caps the response.
ANNOTATIONS_PER_PAGE="${CHECK_RELEASE_ANNOTATIONS_PER_PAGE:-100}"

ok() { printf 'ok %s: %s\n' "$1" "$2"; }
bad() { printf 'FAIL %s: %s\n' "$1" "$2"; FAILED=1; }
oneline() { tr '\n\r\t' '   ' | sed -e 's/  */ /g' -e 's/^ //' -e 's/ $//'; }

usage() {
  echo "usage: $(basename "$0") tests|job|ci|release|workflows ..." >&2
  exit 2
}

# gh api calls keep their own output in files, so a failed request can never be
# mistaken for an empty result and the original error stays readable.
api_get() {
  local err
  err="$(mktemp)"
  if gh api "$@" >"$TMP/api.out" 2>"$err"; then
    API_ERROR=""
    rm -f "$err"
    return 0
  fi
  API_ERROR="$(oneline <"$err")"
  rm -f "$err"
  [ -n "$API_ERROR" ] || API_ERROR="gh api exited non-zero with no error text"
  return 1
}

api_get_pages() {
  local err
  err="$(mktemp)"
  if gh api --paginate --slurp "$@" >"$TMP/api.out" 2>"$err"; then
    API_ERROR=""
    rm -f "$err"
    return 0
  fi
  API_ERROR="$(oneline <"$err")"
  rm -f "$err"
  [ -n "$API_ERROR" ] || API_ERROR="gh api exited non-zero with no error text"
  return 1
}

api_log() {
  local err
  err="$(mktemp)"
  if gh api "$1" >"$TMP/log" 2>"$err"; then
    API_ERROR=""
    rm -f "$err"
    return 0
  fi
  API_ERROR="$(oneline <"$err")"
  rm -f "$err"
  [ -n "$API_ERROR" ] || API_ERROR="gh api exited non-zero with no error text"
  return 1
}

# Remove the UTF-8 byte order mark, GitHub's per-line timestamp and trailing
# spaces so the Bun summary lines can be read on any runner.
normalize_log() {
  sed -e 's/^[^0-9]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[^ ]* //' \
      -e 's/[[:space:]]*$//' "$1" >"$2"
}

# Mode 1: the Bun summary in a job log.
check_tests_log() {
  local log="$1"
  local norm="$TMP/tests.norm"
  local summaries summary passes fails errors
  if [ ! -s "$log" ]; then
    bad tests "the log is empty"
    return
  fi
  normalize_log "$log" "$norm"
  summaries="$(grep -cE '^Ran [0-9]+ tests? across [0-9]+ files?' "$norm" || true)"
  summary="$(grep -E '^Ran [0-9]+ tests? across [0-9]+ files?' "$norm" | head -1)"
  passes="$(awk '/^ *[0-9]+ pass$/{s+=$1} END{print s+0}' "$norm")"
  fails="$(awk '/^ *[0-9]+ fail$/{s+=$1} END{print s+0}' "$norm")"
  errors="$(awk '/^ *[0-9]+ errors?$/{s+=$1} END{print s+0}' "$norm")"
  if [ "$summaries" != "1" ]; then
    bad tests "${summaries} Bun summaries in the log; want exactly one"
    return
  fi
  # Bun prints errors or a positive error count when a test file cannot load, with
  # or without a fail line, so this check stands on the count itself.
  if [ "$errors" -ne 0 ]; then
    bad tests "${errors} error count in ${summary}"
    return
  fi
  if [ "$passes" -lt 1 ]; then
    bad tests "no passing test (${passes} pass, ${fails} fail, ${summary})"
    return
  fi
  if [ "$fails" -ne 0 ]; then
    bad tests "${passes} pass, ${fails} fail in ${summary}"
    return
  fi
  ok tests "${passes} pass, ${fails} fail in ${summary}"
}

# Mode 2: one job's conclusion, named steps, annotations and log.
check_job() {
  local repo="$1"
  local job_id="$2"
  shift 2
  local -a wanted=("$@")
  local job_json conclusion name step matches conclusions detail all_ok ann offenders

  if ! api_get "repos/${repo}/actions/jobs/${job_id}"; then
    bad job "request failed: ${API_ERROR}"
    bad steps "job not read"
    bad exit-codes "job not read"
    bad tests "job not read"
    return
  fi
  job_json="$(cat "$TMP/api.out")"
  conclusion="$(jq -r '.conclusion // "null"' <<<"$job_json")"
  name="$(jq -r '.name // ""' <<<"$job_json")"
  if [ "$conclusion" = "success" ]; then
    ok job "job '${name}' concluded success"
  else
    bad job "job '${name}' concluded ${conclusion}"
  fi

  detail=""
  all_ok=1
  for step in ${wanted[@]+"${wanted[@]}"}; do
    matches="$(jq --arg s "$step" '[.steps[] | select(.name == $s)] | length' <<<"$job_json")"
    conclusions="$(jq -r --arg s "$step" '[.steps[] | select(.name == $s) | .conclusion] | join(",")' <<<"$job_json")"
    if [ "$matches" = "1" ] && [ "$conclusions" = "success" ]; then
      detail="${detail}${step}=success; "
    else
      all_ok=0
      detail="${detail}${step}: ${matches} match(es), conclusion '${conclusions}'; "
    fi
  done
  if [ "$all_ok" = "1" ]; then
    ok steps "${detail%; }"
  else
    bad steps "${detail%; }"
  fi

  if api_get_pages "repos/${repo}/check-runs/${job_id}/annotations?per_page=${ANNOTATIONS_PER_PAGE}"; then
    ann="$(jq '[.[][]]' "$TMP/api.out")"
    offenders="$(jq -r '[.[] | (.message // "") | capture("Process completed with exit code (?<code>[0-9]+)\\.") | .code | select(. != "0")] | join(",")' <<<"$ann")"
    if [ -z "$offenders" ]; then
      ok exit-codes "no annotation reports a non-zero exit code ($(jq 'length' <<<"$ann") annotations read on every page)"
    else
      bad exit-codes "annotation(s) report exit code ${offenders}"
    fi
  else
    bad exit-codes "annotations request failed: ${API_ERROR}"
  fi

  if api_log "repos/${repo}/actions/jobs/${job_id}/logs"; then
    check_tests_log "$TMP/log"
  else
    bad tests "log download failed: ${API_ERROR}"
  fi
}

# The four FAIL lines a check prints when it has no job to read.
no_job_checks() {
  bad job "$1"
  bad steps "$1"
  bad exit-codes "$1"
  bad tests "$1"
}

# Mode 3: the ci workflow's run for a branch and commit, then its checks job.
check_ci() {
  local repo="$1"
  local branch="$2"
  local commit="$3"
  local matches count run_id attempt status conclusion jobs job_id

  if ! api_get_pages "repos/${repo}/actions/workflows/ci.yml/runs?per_page=100"; then
    bad run "request failed: ${API_ERROR}"
    no_job_checks "the run could not be read: ${API_ERROR}"
    return
  fi
  matches="$(jq -c --arg b "$branch" --arg c "$commit" \
    '[.[].workflow_runs[] | select(.event == "push" and .head_branch == $b and .head_sha == $c)]' "$TMP/api.out")"
  count="$(jq 'length' <<<"$matches")"
  if [ "$count" != "1" ]; then
    bad run "${count} push runs of ci.yml on '${branch}' at ${commit}; want exactly one"
    no_job_checks "there is no unique push run to read"
    return
  fi

  run_id="$(jq -r '.[0].id' <<<"$matches")"
  attempt="$(jq -r '.[0].run_attempt' <<<"$matches")"
  status="$(jq -r '.[0].status' <<<"$matches")"
  conclusion="$(jq -r '.[0].conclusion // "null"' <<<"$matches")"
  if [ "$status" = "completed" ] && [ "$conclusion" = "success" ]; then
    ok run "run ${run_id} attempt ${attempt} is completed with success on '${branch}' at ${commit}"
  else
    bad run "run ${run_id} attempt ${attempt} is ${status} with conclusion ${conclusion}"
  fi

  if ! api_get "repos/${repo}/actions/runs/${run_id}/attempts/${attempt}/jobs"; then
    no_job_checks "jobs request failed: ${API_ERROR}"
    return
  fi
  jobs="$(cat "$TMP/api.out")"
  job_id="$(jq -r '.jobs[] | select(.name == "install, lint, type check, test") | .id' <<<"$jobs" | head -1)"
  if [ -z "$job_id" ]; then
    no_job_checks "run ${run_id} attempt ${attempt} has no job 'install, lint, type check, test'"
    return
  fi
  check_job "$repo" "$job_id" \
    "Install the locked dependencies" "Lint" "Type check" "Test"
}

# The workflow assertion: every named step in both workflows runs its real command,
# so a step replaced by echo fails the lint gate the AC-18 check runs.
check_workflows() {
  local root out status
  root="$(cd "$SCRIPT_DIR/.." && pwd)"
  out="$(REPO_ROOT="$root" bun -e '
const fs = require("node:fs");
const path = require("node:path");
const read = (file) =>
  Bun.YAML.parse(fs.readFileSync(path.join(process.env.REPO_ROOT, ".github", "workflows", file), "utf8"));
const required = [
  ["Install the locked dependencies", "bun install --frozen-lockfile"],
  ["Lint", "bun run lint"],
  ["Type check", "bun run typecheck"],
  ["Test", "bun test"],
];
let ci;
let release;
try {
  ci = read("ci.yml");
  release = read("release.yml");
} catch (error) {
  console.error("could not read the workflows: " + error.message);
  process.exit(1);
}
const problems = [];
const steps = ci?.jobs?.checks?.steps ?? [];
for (const [name, command] of required) {
  const found = steps.filter((step) => step?.name === name);
  if (found.length !== 1) {
    problems.push("ci.yml has " + found.length + " step(s) named " + JSON.stringify(name));
    continue;
  }
  const run = typeof found[0].run === "string" ? found[0].run.trim() : "";
  if (run !== command) {
    problems.push(
      "ci.yml step " + JSON.stringify(name) + " runs " + JSON.stringify(run) + ", not " + JSON.stringify(command),
    );
  }
}
const uses = release?.jobs?.checks?.uses;
if (uses !== "./.github/workflows/ci.yml") {
  problems.push(
    "release.yml checks job uses " + JSON.stringify(uses ?? null) + ", not " + JSON.stringify("./.github/workflows/ci.yml"),
  );
}
if (problems.length > 0) {
  console.error(problems.join("; "));
  process.exit(1);
}
console.log(
  "ci.yml runs bun install --frozen-lockfile, bun run lint, bun run typecheck and bun test in its four named steps, and release.yml runs them through its checks job",
);
' 2>&1)"
  status=$?
  if [ "$status" -ne 0 ]; then
    bad workflows "$(oneline <<<"$out")"
    return
  fi
  ok workflows "$out"
}

# Mode 4: the tag, the release run, its two jobs, the asset list and an install.
check_release() {
  local repo="$1"
  local tag="$2"
  local commit="$3"
  local ref type sha release_job_json release_job_conclusion npm_conclusion bad_steps ann offenders release_job_id annotations_ok annotations_error

  if api_get "repos/${repo}/git/ref/tags/${tag}"; then
    ref="$(cat "$TMP/api.out")"
    type="$(jq -r '.object.type // ""' <<<"$ref")"
    sha="$(jq -r '.object.sha // ""' <<<"$ref")"
    if [ "$type" = "tag" ]; then
      if api_get "repos/${repo}/git/tags/${sha}"; then
        sha="$(jq -r '.object.sha // ""' <"$TMP/api.out")"
      else
        bad commit "annotated tag ${tag} could not be resolved: ${API_ERROR}"
        sha=""
      fi
    fi
    if [ -z "$sha" ]; then
      :
    elif [ "$sha" = "$commit" ]; then
      ok commit "tag ${tag} points to ${sha}"
    else
      bad commit "tag ${tag} points to ${sha}, not ${commit}"
    fi
  else
    bad commit "request failed: ${API_ERROR}"
  fi

  local matches count run_id attempt status conclusion jobs checks_job_id
  if ! api_get_pages "repos/${repo}/actions/workflows/release.yml/runs?per_page=100"; then
    bad run "request failed: ${API_ERROR}"
    no_job_checks "the run could not be read: ${API_ERROR}"
    bad release-job "the run could not be read: ${API_ERROR}"
    bad npm "the run could not be read: ${API_ERROR}"
  else
    matches="$(jq -c --arg t "$tag" --arg c "$commit" \
      '[.[].workflow_runs[] | select(.event == "push" and .head_branch == $t and .head_sha == $c)]' "$TMP/api.out")"
    count="$(jq 'length' <<<"$matches")"
    if [ "$count" != "1" ]; then
      bad run "${count} push runs of release.yml for '${tag}' at ${commit}; want exactly one"
      no_job_checks "there is no unique push run to read"
      bad release-job "there is no unique push run to read"
      bad npm "there is no unique push run to read"
    else
      run_id="$(jq -r '.[0].id' <<<"$matches")"
      attempt="$(jq -r '.[0].run_attempt' <<<"$matches")"
      status="$(jq -r '.[0].status' <<<"$matches")"
      conclusion="$(jq -r '.[0].conclusion // "null"' <<<"$matches")"
      if [ "$status" = "completed" ] && [ "$conclusion" = "success" ]; then
        ok run "run ${run_id} attempt ${attempt} is completed with success for '${tag}' at ${commit}"
      else
        bad run "run ${run_id} attempt ${attempt} is ${status} with conclusion ${conclusion}"
      fi

      if ! api_get "repos/${repo}/actions/runs/${run_id}/attempts/${attempt}/jobs"; then
        no_job_checks "jobs request failed: ${API_ERROR}"
        bad release-job "jobs request failed: ${API_ERROR}"
        bad npm "jobs request failed: ${API_ERROR}"
      else
        jobs="$(cat "$TMP/api.out")"
        checks_job_id="$(jq -r '.jobs[] | select(.name == "same checks as ci / install, lint, type check, test") | .id' <<<"$jobs" | head -1)"
        if [ -z "$checks_job_id" ]; then
          no_job_checks "run ${run_id} attempt ${attempt} has no job 'same checks as ci / install, lint, type check, test'"
        else
          check_job "$repo" "$checks_job_id" \
            "Install the locked dependencies" "Lint" "Type check" "Test"
        fi

        release_job_json="$(jq -c '.jobs[] | select(.name == "GitHub Release")' <<<"$jobs" | head -1)"
        if [ -z "$release_job_json" ]; then
          bad release-job "run ${run_id} attempt ${attempt} has no job 'GitHub Release'"
          bad npm "run ${run_id} attempt ${attempt} has no job 'GitHub Release'"
        else
          release_job_conclusion="$(jq -r '.conclusion // "null"' <<<"$release_job_json")"
          bad_steps="$(jq -r '[.steps[] | select(.name != "Publish to npm (only when the repository holds an npm token)") | select(.conclusion != "success") | "\(.name)=\(.conclusion)"] | join(", ")' <<<"$release_job_json")"
          release_job_id="$(jq -r '.id' <<<"$release_job_json")"
          annotations_ok=1
          offenders=""
          if api_get_pages "repos/${repo}/check-runs/${release_job_id}/annotations?per_page=${ANNOTATIONS_PER_PAGE}"; then
            ann="$(jq '[.[][]]' "$TMP/api.out")"
            offenders="$(jq -r '[.[] | (.message // "") | capture("Process completed with exit code (?<code>[0-9]+)\\.") | .code | select(. != "0")] | join(",")' <<<"$ann")"
          else
            annotations_ok=0
            annotations_error="${API_ERROR}"
          fi
          if [ "$annotations_ok" != "1" ]; then
            bad release-job "annotations request failed: ${annotations_error}"
          elif [ "$release_job_conclusion" != "success" ]; then
            bad release-job "job 'GitHub Release' concluded ${release_job_conclusion}"
          elif [ -n "$bad_steps" ]; then
            bad release-job "steps that did not conclude success: ${bad_steps}"
          elif [ -n "$offenders" ]; then
            bad release-job "annotation(s) report exit code ${offenders}"
          else
            ok release-job "job 'GitHub Release' and $(jq '[.steps[] | select(.name != "Publish to npm (only when the repository holds an npm token)")] | length' <<<"$release_job_json") other steps concluded success"
          fi
          npm_conclusion="$(jq -r '[.steps[] | select(.name == "Publish to npm (only when the repository holds an npm token)") | .conclusion] | join(",")' <<<"$release_job_json")"
          if [ "$npm_conclusion" = "skipped" ]; then
            ok npm "the npm step concluded skipped"
          else
            bad npm "the npm step concluded '${npm_conclusion}'; want skipped"
          fi
        fi
      fi
    fi
  fi

  if check_assets "$repo" "$tag"; then
    check_install "$ASSET_URL"
  else
    bad install "no asset to install: the assets check failed"
  fi
}

# Mode 4's asset check. Sets ASSET_URL when the release carries exactly one file.
check_assets() {
  local repo="$1"
  local tag="$2"
  local err out count draft failed name state size

  ASSET_URL=""
  err="$TMP/find-release.err"
  if ! out="$(bash "$FIND_RELEASE" "$repo" "$tag" 2>"$err")"; then
    bad assets "find-release.sh failed: $(oneline <"$err")"
    return 1
  fi
  count="$(jq 'length' <<<"$out" 2>/dev/null || echo invalid)"
  if [ "$count" != "1" ]; then
    bad assets "find-release.sh returned '${count}' for ${tag}"
    return 1
  fi
  draft="$(jq -r '.[0].draft' <<<"$out")"
  failed="$(jq -r '.[0].assets | length' <<<"$out")"
  name="$(jq -r '.[0].assets[0].name // ""' <<<"$out")"
  state="$(jq -r '.[0].assets[0].state // ""' <<<"$out")"
  size="$(jq -r '.[0].assets[0].size // 0' <<<"$out")"
  if [ "$draft" != "false" ]; then
    bad assets "the release for ${tag} is a draft"
    return 1
  fi
  if [ "$failed" != "1" ]; then
    bad assets "the release carries ${failed} assets; want exactly one"
    return 1
  fi
  if [ "$name" != "${tag}.tgz" ]; then
    bad assets "the one asset is named '${name}'; want '${tag}.tgz'"
    return 1
  fi
  if [ "$state" != "uploaded" ]; then
    bad assets "the asset is in state '${state}'; want 'uploaded'"
    return 1
  fi
  case "$size" in
    '' | *[!0-9]*)
      bad assets "the asset size is '${size}'"
      return 1
      ;;
  esac
  if [ "$size" -le 0 ]; then
    bad assets "the asset is ${size} bytes"
    return 1
  fi
  ASSET_URL="$(jq -r '.[0].assets[0].browser_download_url // ""' <<<"$out")"
  [ -n "$ASSET_URL" ] || ASSET_URL="https://github.com/${repo}/releases/download/${tag}/${tag}.tgz"
  ok assets "one published release carries '${name}', ${size} bytes, state '${state}'"
  return 0
}

# Mode 4's install check: a new empty project with an empty Bun cache.
check_install() {
  local url="$1"
  local dir log
  dir="$(mktemp -d)"
  log="$TMP/install.log"
  printf '{"name":"consumer","private":true}' >"$dir/package.json"
  if ! (cd "$dir" && BUN_INSTALL_CACHE_DIR="$dir/bun-cache" bun add "$url") >"$log" 2>&1; then
    bad install "bun add ${url} failed: $(tail -3 "$log" | oneline)"
    rm -rf "$dir"
    return 1
  fi
  if ! (cd "$dir" && BUN_INSTALL_CACHE_DIR="$dir/bun-cache" bun install --frozen-lockfile) >>"$log" 2>&1; then
    bad install "bun install --frozen-lockfile failed: $(tail -3 "$log" | oneline)"
    rm -rf "$dir"
    return 1
  fi
  if ! grep -q 'sha512-' "$dir/bun.lock" 2>/dev/null; then
    bad install "bun.lock has no sha512- integrity after bun add ${url}"
    rm -rf "$dir"
    return 1
  fi
  ok install "bun add ${url} and bun install --frozen-lockfile exited 0 with a sha512- integrity"
  rm -rf "$dir"
  return 0
}

mode="${1:-}"
case "$mode" in
  tests)
    cat >"$TMP/stdin.log"
    check_tests_log "$TMP/stdin.log"
    ;;
  job)
    [ "$#" -ge 3 ] || usage
    check_job "$2" "$3" ${4+"${@:4}"}
    ;;
  ci)
    [ "$#" -eq 4 ] || usage
    check_ci "$2" "$3" "$4"
    ;;
  release)
    [ "$#" -eq 4 ] || usage
    check_release "$2" "$3" "$4"
    ;;
  workflows)
    [ "$#" -eq 1 ] || usage
    check_workflows
    ;;
  *)
    usage
    ;;
esac

if [ "$FAILED" -eq 0 ]; then
  exit 0
fi
exit 1
