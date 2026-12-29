#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
xcrun swiftc -parse-as-library -warnings-as-errors scripts/dot-menu/Setup.swift tests/dot-menu/SetupTest.swift -o "$dir/test"
"$dir/test" "$PWD"
