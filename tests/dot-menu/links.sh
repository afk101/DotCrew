#!/bin/bash
set -euo pipefail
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
