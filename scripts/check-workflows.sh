#!/usr/bin/env bash
# Check the ten workflow rules for ci.yml and release.yml, and print what each
# rule read.
#
#   scripts/check-workflows.sh [<dir>]
#
# Reads ci.yml and release.yml from <dir> (by default the repository's
# .github/workflows) with yq -o=json, judges them with jq, and changes nothing.
# Prints one line per rule: "ok <rule>: <what it read>" or "FAIL <rule>: <what
# it read>". Runs all ten rules even after one fails, exits 0 only when no line
# is FAIL, and makes every rule FAIL if either file cannot be read.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  echo "usage: $(basename "$0") [<dir>]" >&2
  exit 2
}

if [ "$#" -gt 1 ]; then
  usage
fi

if [ "$#" -eq 1 ]; then
  [ -n "$1" ] || usage
  DIR="$1"
else
  DIR="${SCRIPT_DIR}/../.github/workflows"
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

RULES=(
  ci-triggers
  ci-layout
  ci-steps
  ci-commands
  release-triggers
  release-layout
  release-checks-job
  release-job
  release-steps
  permissions
)

oneline() { tr '\n\r\t' '   ' | sed -e 's/  */ /g' -e 's/^ //' -e 's/ $//'; }

fail_all() {
  local reason
  reason="$(oneline <<<"$1")"
  local rule
  for rule in "${RULES[@]}"; do
    printf 'FAIL %s: %s\n' "$rule" "$reason"
  done
  exit 1
}

LOAD_ERROR=""
load_workflow() {
  local path="$1"
  local out="$2"
  local raw="$TMP/raw.json"
  local err="$TMP/load.err"
  local docs msg

  if [ ! -f "$path" ] || [ ! -r "$path" ]; then
    LOAD_ERROR="cannot read ${path}"
    return 1
  fi
  if ! yq -o=json '.' "$path" >"$raw" 2>"$err"; then
    msg="$(oneline <"$err")"
    [ -n "$msg" ] || msg="yq exited non-zero"
    LOAD_ERROR="cannot parse ${path}: ${msg}"
    return 1
  fi
  if ! docs="$(jq -s 'length' "$raw" 2>"$err")"; then
    msg="$(oneline <"$err")"
    [ -n "$msg" ] || msg="invalid JSON from yq"
    LOAD_ERROR="cannot parse ${path}: ${msg}"
    return 1
  fi
  if [ "$docs" != "1" ]; then
    LOAD_ERROR="cannot read ${path}: expected 1 YAML document, found ${docs}"
    return 1
  fi
  cp "$raw" "$out"
  return 0
}

LOAD_ERRORS=()
if ! load_workflow "${DIR}/ci.yml" "$TMP/ci.json"; then
  LOAD_ERRORS+=("$LOAD_ERROR")
fi
if ! load_workflow "${DIR}/release.yml" "$TMP/release.json"; then
  LOAD_ERRORS+=("$LOAD_ERROR")
fi

if [ "${#LOAD_ERRORS[@]}" -gt 0 ]; then
  reason="$(printf '%s; ' "${LOAD_ERRORS[@]}")"
  fail_all "${reason%; }"
fi

cat <<'JQ' >"$TMP/rules.jq"
def is_obj: type == "object";
def is_arr: type == "array";
def is_str: type == "string";
def obj_keys: if is_obj then keys | sort else null end;
def get_field($k): if is_obj and has($k) then .[$k] else null end;
def trim: gsub("\\A[[:space:]]+|[[:space:]]+\\z"; "");
def sanitize: gsub("[\\r\\n\\t]+"; " ") | gsub("  +"; " ") | trim;
def has_uses_prefix($step; $prefix):
  ($step | get_field("uses")) as $u |
  ($u | is_str) and ($u | startswith($prefix)) and (($u | length) > ($prefix | length));

def check_ci_triggers($ci):
  ($ci | get_field("on")) as $on |
  (
    ($on | is_obj)
    and (($on | keys | sort) == ["pull_request", "push", "workflow_call"])
    and (($on.push == null) or ($on.push == {}))
    and (($on.pull_request == null) or ($on.pull_request == {}))
    and (($on.workflow_call == null) or ($on.workflow_call == {}))
  ) as $pass |
  {
    rule: "ci-triggers",
    ok: $pass,
    detail: ("on=" + ($on | tojson))
  };

def check_ci_layout($ci):
  ($ci | obj_keys) as $top_keys |
  ($ci | get_field("jobs")) as $jobs |
  ($jobs | obj_keys) as $job_keys |
  ($jobs | get_field("checks")) as $checks |
  ($checks | obj_keys) as $checks_keys |
  ($checks | get_field("name")) as $job_name |
  ($checks | get_field("runs-on")) as $runs_on |
  (
    ($top_keys == ["concurrency", "jobs", "name", "on", "permissions"])
    and ($job_keys == ["checks"])
    and ($checks_keys == ["name", "runs-on", "steps", "timeout-minutes"])
    and ($job_name == "install, lint, type check, test")
    and ($runs_on == "ubuntu-24.04")
  ) as $pass |
  {
    rule: "ci-layout",
    ok: $pass,
    detail: (
      "top=" + ($top_keys | tojson)
      + " jobs=" + ($job_keys | tojson)
      + " checks=" + ($checks_keys | tojson)
      + " name=" + ($job_name | tojson)
      + " runs-on=" + ($runs_on | tojson)
    )
  };

def check_ci_steps($ci):
  [
    "Check out the repository",
    "Install Bun 1.4.2",
    "Restore the Bun install cache",
    "Install Lua 5.1 so generated Lua is compiled, not skipped",
    "Install the locked dependencies",
    "Lint",
    "Type check",
    "Test"
  ] as $expected_names |
  ($ci | get_field("jobs") | get_field("checks") | get_field("steps")) as $steps |
  if ($steps | is_arr) and ($steps | all(is_obj)) then
    ($steps | map(get_field("name"))) as $names |
    ([
      $steps[] |
      . as $s |
      (["if", "continue-on-error", "shell"][] | . as $k | select($s | has($k)) | ((($s.name // "<unnamed>") | tostring) + "." + $k))
    ]) as $forbidden |
    ($steps[0] // null) as $checkout |
    ($steps[1] // null) as $bun |
    ($steps[2] // null) as $cache |
    ($checkout | get_field("with")) as $checkout_with |
    ($bun | get_field("with")) as $bun_with |
    (
      ($names == $expected_names)
      and (($forbidden | length) == 0)
      and has_uses_prefix($checkout; "actions/checkout@")
      and ($checkout_with | is_obj)
      and ($checkout_with | has("persist-credentials"))
      and ($checkout_with["persist-credentials"] == false)
      and has_uses_prefix($bun; "oven-sh/setup-bun@")
      and ($bun_with | is_obj)
      and ($bun_with["bun-version"] == "1.4.2")
      and has_uses_prefix($cache; "actions/cache@")
    ) as $pass |
    {
      rule: "ci-steps",
      ok: $pass,
      detail: (
        "names=" + ($names | tojson)
        + " forbidden=" + ($forbidden | tojson)
        + " checkout=" + (($checkout | get_field("uses")) | tojson)
        + "(persist-credentials=" + (($checkout_with | get_field("persist-credentials")) | tojson) + ")"
        + " bun=" + (($bun | get_field("uses")) | tojson)
        + "(bun-version=" + (($bun_with | get_field("bun-version")) | tojson) + ")"
        + " cache=" + (($cache | get_field("uses")) | tojson)
      )
    }
  else
    {
      rule: "ci-steps",
      ok: false,
      detail: ("steps=" + ($steps | tojson))
    }
  end;

def check_ci_commands($ci):
  [
    {name: "Install the locked dependencies", cmd: "bun install --frozen-lockfile"},
    {name: "Lint", cmd: "bun run lint"},
    {name: "Type check", cmd: "bun run typecheck"},
    {name: "Test", cmd: "bun test"}
  ] as $required |
  ($ci | get_field("jobs") | get_field("checks") | get_field("steps")) as $steps |
  if ($steps | is_arr) then
    ($required | map(
      . as $r |
      ([$steps[] | select(is_obj and get_field("name") == $r.name)]) as $matches |
      if ($matches | length) != 1 then
        {ok: false, desc: ($r.name + " count=" + (($matches | length) | tostring))}
      else
        ($matches[0] | keys | sort) as $k |
        ($matches[0] | get_field("run")) as $raw_run |
        (if ($raw_run | is_str) then ($raw_run | trim) else null end) as $trimmed |
        if ($k == ["name", "run"]) and ($trimmed == $r.cmd) then
          {ok: true, desc: ($r.name + "=" + ($trimmed | tojson))}
        else
          {ok: false, desc: ($r.name + " keys=" + ($k | tojson) + " run=" + ($raw_run | tojson))}
        end
      end
    )) as $results |
    {
      rule: "ci-commands",
      ok: ($results | all(.ok)),
      detail: ($results | map(.desc) | join("; "))
    }
  else
    {
      rule: "ci-commands",
      ok: false,
      detail: ("steps=" + ($steps | tojson))
    }
  end;

def check_release_triggers($rel):
  ($rel | get_field("on")) as $on |
  ($on | get_field("push")) as $push |
  ($push | get_field("tags")) as $tags |
  (
    ($on | is_obj)
    and (($on | keys | sort) == ["push"])
    and ($push | is_obj)
    and (($push | keys | sort) == ["tags"])
    and ($tags == ["action-network-client-generator-v*"])
  ) as $pass |
  {
    rule: "release-triggers",
    ok: $pass,
    detail: ("on=" + ($on | tojson))
  };

def check_release_layout($rel):
  ($rel | obj_keys) as $top_keys |
  ($rel | get_field("jobs")) as $jobs |
  ($jobs | obj_keys) as $job_keys |
  (
    ($top_keys == ["concurrency", "jobs", "name", "on", "permissions"])
    and ($job_keys == ["checks", "release"])
  ) as $pass |
  {
    rule: "release-layout",
    ok: $pass,
    detail: ("top=" + ($top_keys | tojson) + " jobs=" + ($job_keys | tojson))
  };

def check_release_checks_job($rel):
  ($rel | get_field("jobs") | get_field("checks")) as $checks |
  ($checks | obj_keys) as $keys |
  ($checks | get_field("name")) as $name |
  ($checks | get_field("uses")) as $uses |
  (
    ($keys == ["name", "permissions", "uses"])
    and ($name == "same checks as ci")
    and ($uses == "./.github/workflows/ci.yml")
  ) as $pass |
  {
    rule: "release-checks-job",
    ok: $pass,
    detail: ("keys=" + ($keys | tojson) + " name=" + ($name | tojson) + " uses=" + ($uses | tojson))
  };

def check_release_job($rel):
  ($rel | get_field("jobs") | get_field("release")) as $job |
  ($job | obj_keys) as $keys |
  ($job | get_field("name")) as $name |
  ($job | get_field("needs")) as $needs |
  ($job | get_field("runs-on")) as $runs_on |
  (
    ($keys == ["name", "needs", "permissions", "runs-on", "steps", "timeout-minutes"])
    and ($name == "GitHub Release")
    and ($needs == "checks" or $needs == ["checks"])
    and ($runs_on == "ubuntu-24.04")
  ) as $pass |
  {
    rule: "release-job",
    ok: $pass,
    detail: (
      "keys=" + ($keys | tojson)
      + " name=" + ($name | tojson)
      + " needs=" + ($needs | tojson)
      + " runs-on=" + ($runs_on | tojson)
    )
  };

def check_release_steps($rel):
  [
    "Check out the tagged commit",
    "Install Bun 1.4.2",
    "Refuse a tag that does not name the package version",
    "Stage the MIT notice and pack the package",
    "Write the release notes",
    "Note whether the repository holds an npm token",
    "Attach the packed package to the GitHub Release",
    "Verify the release is public with exactly the packed asset",
    "Publish to npm (only when the repository holds an npm token)"
  ] as $expected_names |
  "Publish to npm (only when the repository holds an npm token)" as $npm_name |
  "Note whether the repository holds an npm token" as $token_name |
  ($rel | get_field("jobs") | get_field("release") | get_field("steps")) as $steps |
  if ($steps | is_arr) and ($steps | all(is_obj)) then
    ($steps | map(get_field("name"))) as $names |
    ([
      $steps[] |
      . as $s |
      (["continue-on-error", "shell"][] | . as $k | select($s | has($k)) | ((($s.name // "<unnamed>") | tostring) + "." + $k))
    ]) as $forbidden |
    ([$steps[] | select(has("if")) | {name: get_field("name"), cond: get_field("if")}]) as $if_steps |
    ([$steps[] | select(get_field("id") == "npm-token") | get_field("name")]) as $npm_id_steps |
    ($steps[0] // null) as $checkout |
    ($steps[1] // null) as $bun |
    ($checkout | get_field("with")) as $checkout_with |
    ($bun | get_field("with")) as $bun_with |
    (
      ($names == $expected_names)
      and (($forbidden | length) == 0)
      and ($if_steps == [{name: $npm_name, cond: "steps.npm-token.outputs.present == 'true'"}])
      and ($npm_id_steps == [$token_name])
      and has_uses_prefix($checkout; "actions/checkout@")
      and ($checkout_with | is_obj)
      and ($checkout_with | has("persist-credentials"))
      and ($checkout_with["persist-credentials"] == false)
      and has_uses_prefix($bun; "oven-sh/setup-bun@")
      and ($bun_with | is_obj)
      and ($bun_with["bun-version"] == "1.4.2")
    ) as $pass |
    {
      rule: "release-steps",
      ok: $pass,
      detail: (
        "names=" + ($names | tojson)
        + " forbidden=" + ($forbidden | tojson)
        + " if=" + ($if_steps | tojson)
        + " npm-token-id=" + ($npm_id_steps | tojson)
        + " checkout=" + (($checkout | get_field("uses")) | tojson)
        + "(persist-credentials=" + (($checkout_with | get_field("persist-credentials")) | tojson) + ")"
        + " bun=" + (($bun | get_field("uses")) | tojson)
        + "(bun-version=" + (($bun_with | get_field("bun-version")) | tojson) + ")"
      )
    }
  else
    {
      rule: "release-steps",
      ok: false,
      detail: ("steps=" + ($steps | tojson))
    }
  end;

def check_permissions($ci; $rel):
  ($ci | get_field("permissions")) as $ci_top |
  ($rel | get_field("permissions")) as $rel_top |
  ($rel | get_field("jobs") | get_field("checks") | get_field("permissions")) as $rel_checks |
  ($rel | get_field("jobs") | get_field("release") | get_field("permissions")) as $rel_release |
  (
    ($ci_top == {"contents": "read"})
    and ($rel_top == {"contents": "read"})
    and ($rel_checks == {"contents": "read"})
    and ($rel_release == {"contents": "write"})
  ) as $pass |
  {
    rule: "permissions",
    ok: $pass,
    detail: (
      "ci.permissions=" + ($ci_top | tojson)
      + " release.permissions=" + ($rel_top | tojson)
      + " release.jobs.checks.permissions=" + ($rel_checks | tojson)
      + " release.jobs.release.permissions=" + ($rel_release | tojson)
    )
  };

($ci_docs[0]) as $ci |
($rel_docs[0]) as $rel |
[
  check_ci_triggers($ci),
  check_ci_layout($ci),
  check_ci_steps($ci),
  check_ci_commands($ci),
  check_release_triggers($rel),
  check_release_layout($rel),
  check_release_checks_job($rel),
  check_release_job($rel),
  check_release_steps($rel),
  check_permissions($ci; $rel)
][] |
"\(if .ok then "ok" else "FAIL" end) \(.rule): \(.detail | sanitize)"
JQ

if ! out="$(jq -r -n --slurpfile ci_docs "$TMP/ci.json" --slurpfile rel_docs "$TMP/release.json" -f "$TMP/rules.jq" 2>"$TMP/jq.err")"; then
  msg="$(oneline <"$TMP/jq.err")"
  [ -n "$msg" ] || msg="jq exited non-zero"
  fail_all "jq failed: ${msg}"
fi

printf '%s\n' "$out"

ok_count="$(printf '%s\n' "$out" | grep -c '^ok ' || true)"
line_count="$(printf '%s\n' "$out" | wc -l | tr -d ' ')"
if [ "$ok_count" -eq 10 ] && [ "$line_count" -eq 10 ]; then
  exit 0
fi
exit 1
