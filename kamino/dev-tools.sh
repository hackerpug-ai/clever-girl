#!/usr/bin/env bash
# Coding agents and their shared tooling for the Kamino dev box. Every part is safe to rerun.
#   usage: bash kamino/dev-tools.sh secrets|github|agents|plugins|brain|sync|hooks|agy_mcp|pool
# Credentials come from the Doppler config that DOPPLER_TOKEN (or this box's saved token) can read.
set -euo pipefail
umask 022
bin="$HOME/.local/bin"
export PATH="$bin:$PATH"
home_one="$HOME/Projects/home-one"
brain="$HOME/Projects/brain"
python=/usr/bin/python3 # brain's packages are installed for this one
if [ -r "$HOME/.kamino/env" ]; then set -a; . "$HOME/.kamino/env"; set +a; fi
fetch() { curl --proto '=https' --tlsv1.2 --retry 3 -fsSL "$1"; }

# Keys the agents' MCP servers and model providers read. GITHUB_PAT stays out: only gh fetches it.
secrets() {
  # A new box gets DOPPLER_TOKEN from Kamino. Save it so gh works in shells that do not load the environment.
  if [ -n "${DOPPLER_TOKEN:-}" ]; then printf %s "$DOPPLER_TOKEN" | doppler configure set token --scope "$HOME" --silent > /dev/null; fi
  doppler secrets download --scope "$HOME" --no-file --format json | "$python" -c '
import json, os, shlex, sys
from pathlib import Path
names = ["AGENT_CONTENT_MCP_TOKEN", "CONTEXT7_API_KEY", "EXA_API_KEY", "JINA_API_KEY", "OPENROUTER_API_KEY"]
values = json.load(sys.stdin)
missing = [n for n in names if not values.get(n)]
if missing: sys.exit("missing in Doppler: " + ", ".join(missing))
path = Path.home() / ".kamino/env"
lines = path.read_text().splitlines() if path.exists() else []
keep = [l for l in lines if not l.startswith(tuple(f"export {n}=" for n in names))]
tmp = path.with_name("env.new")
tmp.touch(mode=0o600)
tmp.write_text("\n".join(keep + [f"export {n}={shlex.quote(values[n])}" for n in names]) + "\n")
os.replace(tmp, path)
print("secrets:", ", ".join(names))'
}

# gh and git act as the account that owns GITHUB_PAT. Kamino's app-token gh stays as gh-kamino.
github() {
  local real
  real="$(cat "$HOME/.config/kamino/gh-real")"
  [ -e "$bin/gh-kamino" ] || cp "$bin/gh" "$bin/gh-kamino"
  printf '%s\n' '#!/bin/sh' "GH_TOKEN=\"\$($bin/doppler secrets get GITHUB_PAT --plain --scope \"\$HOME\")\" || exit 1" \
    'export GH_TOKEN' "exec \"$real\" \"\$@\"" > "$bin/gh.new"
  chmod 755 "$bin/gh.new"
  mv -f "$bin/gh.new" "$bin/gh"
  git config --global --unset-all credential.https://github.com.helper || true
  git config --global --add credential.https://github.com.helper ''
  git config --global --add credential.https://github.com.helper "!$bin/gh auth git-credential"
  gh api user --jq '"github: signed in as " + .login'
}

agents() {
  command -v claude >/dev/null || fetch https://claude.ai/install.sh | bash
  command -v codex >/dev/null || fetch https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=true sh
  command -v agy >/dev/null || fetch https://antigravity.google/cli/install.sh | bash
  if ! command -v opencode >/dev/null; then
    fetch https://opencode.ai/v2/install | bash -s -- --no-modify-path
    ln -sf "$HOME/.opencode/bin/opencode" "$bin/opencode"
  fi
  command -v pi >/dev/null || npm install --global --prefix "$HOME/.local" --ignore-scripts --silent @earendil-works/pi-coding-agent
  command -v mcp-remote >/dev/null || npm install --global --prefix "$HOME/.local" --ignore-scripts --silent mcp-remote@0.20.0
  command -v rtk >/dev/null || fetch https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh
  mkdir -p "$HOME/.pi/agent/extensions" # brain finds Pi by this folder
  local tool
  for tool in claude codex opencode agy pi rtk; do printf '%s: ' "$tool"; "$tool" --version | head -1; done
}

plugins() {
  local item
  for item in anthropics/claude-plugins-official honeycombio/agent-skill paper-design/agent-plugins \
    hackerpug-ai/pixel-perfect DietrichGebert/ponytail snarktank/ralph warpdotdev/claude-code-warp; do
    claude plugin marketplace add "$item"
  done
  for item in context7 feature-dev figma frontend-design github gopls-lsp linear playground plugin-dev ralph-loop \
    superpowers swift-lsp vercel; do
    claude plugin install "$item@claude-plugins-official"
  done
  for item in honeycomb@honeycomb-plugins paper-desktop@paper pixel-perfect@pixel-perfect ponytail@ponytail \
    ralph-skills@ralph-marketplace sentry@anthropic-plugin-directory warp@claude-code-warp; do
    claude plugin install "$item"
  done
  for item in @tintinweb/pi-tasks taskplane @pi-archimedes/core pi-xai-oauth @tintinweb/pi-subagents pi-mcp-adapter \
    pi-plan pi-workflow-engine pi-subagents @estebanforge/pi-glm-tweaks pi-goal-x @dietrichgebert/ponytail \
    @machine-made/pi-effort pi-mcp-extension @juicesharp/rpiv-ask-user-question; do
    pi install "npm:$item"
  done
}

# Full home-one checkout (brain lives inside it), its Python packages, hc and the kb settings.
brain() {
  local key pair
  for key in credential.helper credential.https://github.com.helper credential.https://github.com.usehttppath; do
    git -C "$home_one" config --local --unset-all "$key" || true
  done
  git -C "$home_one" sparse-checkout disable
  git -C "$home_one" pull --quiet --ff-only
  "$python" -m pip install --quiet --user --break-system-packages -r "$brain/requirements.txt"
  ln -sfn "$HOME/.local/state/kamino/mount-guest/hc" "$bin/hc" # the copy Kamino keeps at the core's version
  mkdir -p "$HOME/.config/kb"
  for pair in kb-config.json:kb-config.global.json MODEL-CHOICES.md:kb-model-choices.md; do
    ln -sfn "$home_one/.spec/${pair#*:}" "$HOME/.config/kb/${pair%%:*}"
  done
}

# Publishes brain to the agents and keeps it current. Runs after Kamino has installed skillshare.
sync() {
  local cfg="$HOME/.config/skillshare/config.yaml" units="$HOME/.config/systemd/user" dest="$HOME/.local/share/brain-main-sync"
  if ! grep -q '^mcp:' "$cfg"; then
    "$python" - "$brain/mcp.yaml" >> "$cfg" <<'PY'
import sys, yaml
wanted = ["agent-content", "context7", "exa", "jina"]
servers = yaml.safe_load(open(sys.argv[1]))["servers"]
# Antigravity is left out: it cannot read a token from the environment.
print(yaml.safe_dump({"mcp": {"servers": {n: {"transport": "streamable-http", **servers[n],
    "targets": ["claude", "codex", "opencode", "pi"]} for n in wanted}}}, sort_keys=False), end="")
PY
  fi
  skillshare sync --quiet
  skillshare sync agents --quiet
  skillshare sync mcp --no-tui
  # brain's own installer for this job supports only launchd. Its run.sh is portable, so systemd runs it here.
  mkdir -p "$units" "$dest"
  install -m 755 "$brain/scripts/main-sync/run.sh" "$brain/scripts/main-sync/decide.sh" "$dest/"
  cat > "$units/brain-main-sync.service" <<'UNIT'
[Unit]
Description=Fast-forward home-one to GitHub's main and publish brain to the agents

[Service]
Type=oneshot
Nice=10
Environment=BRAIN_SUBDIR=lib/brain PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash %h/.local/share/brain-main-sync/run.sh --repo %h/Projects/home-one
ExecStartPost=%h/.local/bin/skillshare sync agents --quiet
# 10 means the checkout is in use, so nothing was moved.
SuccessExitStatus=10
UNIT
  cat > "$units/brain-main-sync.timer" <<'UNIT'
[Unit]
Description=Sync brain every 5 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
  sudo -n loginctl enable-linger "$(id -un)"
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  systemctl --user daemon-reload
  systemctl --user enable --now brain-main-sync.timer
  systemctl --user start brain-main-sync.service
  agy_mcp
  hooks
}

# Brain's full hook set, the same installer the laptop uses. Kamino's own hook step wires only part of it.
hooks() {
  "$python" "$brain/tools/guards/sync-device-hooks.py" --apply --trust --no-disk-hygiene --rtk-bin "$bin/rtk"
  # Kamino's step already added its own copies of some hooks. Keep brain's managed one, which sets a timeout.
  "$python" - <<'PY'
import json, os, re
from pathlib import Path
home = Path.home()
def save(path, data):
    tmp = path.with_name(path.name + ".new")
    tmp.touch(mode=0o600)
    tmp.write_text(json.dumps(data, indent=2) + "\n")
    os.replace(tmp, path)
def script(hook):
    found = re.findall(r"[\w-]+\.(?:py|sh)\b", hook.get("command", ""))
    return found[-1] if found else None
for path in (home / ".claude/settings.json", home / ".codex/hooks.json"):
    data = json.loads(path.read_text())
    for groups in data["hooks"].values():
        managed = {script(h) for g in groups for h in g["hooks"] if "timeout" in h} - {None}
        for group in groups:
            group["hooks"] = [h for h in group["hooks"] if "timeout" in h or script(h) not in managed]
        groups[:] = [g for g in groups if g["hooks"]]
    save(path, data)
path = home / ".gemini/config/hooks.json"
data = json.loads(path.read_text())
if {"auto-snapshot", "subagent-gates", "sync-on-edit"} <= data.keys() and data.pop("kamino-hooks", None):
    save(path, data)
PY
  bash "$HOME/.local/state/kamino/agent-policy" final # Codex trusts hooks by position, so refresh that
}

# Antigravity cannot read a token from the environment, so each server runs through mcp-remote, which can.
# The file holds variable names, never values.
agy_mcp() {
  printf '%s\n' '#!/usr/bin/env bash' 'set -a; . "$HOME/.kamino/env"; set +a' 'exec "$HOME/.local/bin/mcp-remote" "$@"' > "$bin/mcp-env-remote"
  chmod 755 "$bin/mcp-env-remote"
  "$python" - "$brain/mcp.yaml" "$bin/mcp-env-remote" <<'PY'
import json, os, sys, yaml
from pathlib import Path
servers = yaml.safe_load(open(sys.argv[1]))["servers"]
path = Path.home() / ".gemini/config/mcp_config.json"
text = path.read_text() if path.exists() else ""
config = json.loads(text) if text.strip() else {}
for name in ["agent-content", "context7", "exa", "jina"]:
    server = servers[name]
    headers = {k: "${%s}" % v["fromEnv"] for k, v in server.get("headers", {}).items()}
    if "bearerToken" in server:
        headers["Authorization"] = "Bearer ${%s}" % server["bearerToken"]["fromEnv"]
    args = [server["url"], "--transport", "http-only"]
    for key, value in headers.items():
        args += ["--header", f"{key}:{value}"]
    config.setdefault("mcpServers", {})[name] = {"command": sys.argv[2], "args": args}
tmp = path.with_name("mcp_config.json.new")
tmp.touch(mode=0o600)
tmp.write_text(json.dumps(config, indent=2) + "\n")
os.replace(tmp, path)
PY
}

# Claude and Codex use the shared accounts on home-one. Needs Tailscale, which a person approves once per box.
pool() {
  command -v tailscale > /dev/null || fetch https://tailscale.com/install.sh | sh
  if ! "$python" "$brain/tools/inference-pool/pool.py" on; then
    echo 'inference pool: off. Run "sudo tailscale up", approve the link, then rerun: bash kamino/dev-tools.sh pool'
    return
  fi
  # Claude Code will not start without a sign-in or a token. The pool replaces whatever is sent, so this is only a
  # placeholder. After "pool.py off", delete it from settings.json and sign in with "claude auth login".
  local settings="$HOME/.claude/settings.json"
  jq '.env.ANTHROPIC_AUTH_TOKEN = "inference-pool"' "$settings" > "$settings.new"
  chmod 600 "$settings.new"
  mv -f "$settings.new" "$settings"
}

case "${1:-}" in
  secrets | github | agents | plugins | brain | sync | hooks | agy_mcp | pool) "$1" ;;
  *) sed -n '2,4p' "$0" >&2; exit 2 ;;
esac
