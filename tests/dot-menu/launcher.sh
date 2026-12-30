#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export HOME="$(mktemp -d)"
trap 'rm -rf "$HOME"' EXIT
chrome="$HOME/Library/Application Support/Google/Chrome"
web="$HOME/Library/Application Support/call-dot-subagent/web"
mkdir -p "$web" "$chrome/Default" "$chrome/Profile 1"
sed -e 's|/usr/bin/open|echo open|g' -e 's|/usr/bin/pgrep|false|g' scripts/dot-approval/StartChrome.sh > "$HOME/start"
run() { /bin/bash "$HOME/start" "$chrome/Default"; }
echo '{"managed":false,"links":[]}' > "$web/links.json"
[[ "$(run)" == "open -g -j "*--profile-directory=Default ]]
settings="$HOME/.config/call-dot-subagent/links.json"
mkdir -p "$(dirname "$settings")"
echo '{"managed":true,"links":[{"profile":"Default","token":"A"},{"profile":"Profile 1","token":"B"},{"profile":"Missing","token":"C"}]}' > "$settings"
both="$(run)"
[[ "$both" == "open -n -g -j "*Default$'\n'*" --no-startup-window --profile-directory=Profile 1" ]]
touch "$chrome/SingletonLock" "$web/A.json"
[[ "$(run)" == "$(echo "$both" | tail -1)" ]]
touch "$web/B.json"
[[ -z "$(run)" ]]
touch -t 202001010000 "$web/A.json" "$web/B.json"
[[ "$(run)" == "$both" ]]
touch "$web/A.checking"
[[ "$(run)" == "$(echo "$both" | tail -1)" ]]
touch -t 202001010000 "$web/A.checking"
[[ "$(run)" == "$both" ]]
echo '{"managed":true,"links":[]}' > "$settings"
[[ -z "$(run)" ]]
echo '单号兼容、双号恢复、跳过活跃及已删资料、解除关联均通过'
