#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
sed "s|FileManager.default.homeDirectoryForCurrentUser|URL(fileURLWithPath: \"$dir\")|g" scripts/dot-menu/MenuConfig.swift > "$dir/MenuConfig.swift"
sed "s|FileManager.default.homeDirectoryForCurrentUser|URL(fileURLWithPath: \"$dir\")|g" scripts/dot-approval/Config.swift > "$dir/Config.swift"
xcrun swiftc -warnings-as-errors -parse-as-library "$dir/MenuConfig.swift" "$dir/Config.swift" scripts/dot-approval/Target.swift scripts/dot-menu/{Desktop,Browser,ChromeLink,Snapshot,StatusItemPlacement}.swift tests/dot-menu/SnapshotTest.swift -o "$dir/test"
"$dir/test"
