#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
sed "s|FileManager.default.homeDirectoryForCurrentUser|URL(fileURLWithPath: \"$dir\")|g" scripts/dot-menu/MenuConfig.swift > "$dir/MenuConfig.swift"
xcrun swiftc -warnings-as-errors -parse-as-library "$dir/MenuConfig.swift" scripts/dot-menu/{Browser,ChromeLink,Snapshot,StatusItemPlacement}.swift tests/dot-menu/SnapshotTest.swift -o "$dir/test"
"$dir/test"
