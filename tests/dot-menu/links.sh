#!/bin/bash
set -euo pipefail
unset DOTCREW_EXTENSION_DIR
cd "$(dirname "$0")/../.."
test_home="$(mktemp -d)"
trap 'rm -rf "$test_home"' EXIT
sed "s|FileManager.default.homeDirectoryForCurrentUser|URL(fileURLWithPath: \"$test_home\")|g" scripts/dot-menu/MenuConfig.swift > "$test_home/MenuConfig.swift"
bin="$test_home/Fixture.app/Contents/MacOS"
mkdir -p "$bin" "$bin/../Resources"
old="$test_home/Library/Application Support/call-dot-subagent/web/links.json"
new="$test_home/.config/call-dot-subagent/links.json"
mkdir -p "$(dirname "$old")"
echo '{"managed":false,"links":[]}' > "$old"
cp "$old" "$test_home/backup.json"
HOME="$test_home" node scripts/dot-menu/register.mjs "$test_home/Fixture.app"
[[ -L "$old" ]]
cmp "$new" "$test_home/backup.json"
HOME="$test_home" node scripts/dot-menu/register.mjs "$test_home/Fixture.app"
xcrun swiftc -warnings-as-errors -parse-as-library "$test_home/MenuConfig.swift" scripts/dot-menu/{Browser,ChromeLink,DailyLog}.swift tests/dot-menu/Links.swift -o "$bin/test"
"$bin/test" "$test_home"
cmp "$old" "$new"

# 已安装的插件来自旧目录。重建应用应保留扩展 ID，备份并更新文件，不动其他内容。
legacy="$test_home/old/dot-approval-web"
mkdir -p "$legacy"
cp scripts/dot-approval-web/manifest.json "$legacy/"
printf 'old-command' > "$legacy/command.js"
printf 'untouched' > "$legacy/local.txt"
info="$bin/../Resources/extension.json"
printf '{"directory":"%s"}' "$legacy" > "$info"
HOME="$test_home" node scripts/dot-menu/register.mjs "$test_home/Fixture.app"
cmp "$legacy/command.js" scripts/dot-approval-web/command.js
cmp "$legacy/watcher.js" scripts/dot-approval-web/watcher.js
[[ "$(cat "$legacy/local.txt")" == untouched ]]
[[ "$(cat "$test_home/Library/Application Support/call-dot-subagent/backups/"*/command.js)" == old-command ]]
[[ "$(plutil -extract directory raw -o - "$info")" == "$(cd "$legacy" && pwd -P)" ]]
[[ "$(plutil -extract version raw -o - "$info")" == "$(plutil -extract version raw -o - "$legacy/manifest.json")" ]]
cp "$info" "$test_home/installed.json"
HOME="$test_home" node scripts/dot-menu/register.mjs "$test_home/Fixture.app"
cmp "$info" "$test_home/installed.json"
