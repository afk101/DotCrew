#!/bin/bash
set -euo pipefail
stage="准备构建目录"
trap 'printf "✗ %s失败（退出码 %s）。\n" "$stage" "$?" >&2' ERR
cd "$(dirname "$0")"
app="${1:-$HOME/Applications/DotCrew.app}"
bin="$app/Contents/MacOS"
resources="$app/Contents/Resources"
mkdir -p "$bin" "$resources"
stage="查找 Node.js（node）"
node="$(command -v node)"
stage="查找 GitHub CLI（gh）"
gh="$(command -v gh)"
codex="$(command -v codex || true)"

stage="编译菜单栏应用"
printf '[1/4] 正在编译 DotCrew 和 Chrome 连接程序…\n'
xcrun swiftc -parse-as-library -warnings-as-errors dot-approval/{Config,Target}.swift dot-menu/*.swift -o "$bin/DotCrew"
stage="编译 Chrome 连接程序"
xcrun swiftc -warnings-as-errors dot-menu/{MenuConfig,ChromeLink,DailyLog}.swift dot-menu/bridge/main.swift -o "$bin/DotLink"

stage="注册 Chrome 连接程序"
printf '[2/4] 正在打包界面、脚本、AUTOMATION.md 和 polling.md…\n'
node dot-menu/register.mjs "$app"
stage="打包应用资源"
cp dot-menu/Info.plist "$app/Contents/"
cp ../AUTOMATION.md ../polling.md "$resources/"
cp dot-menu/{index.html,guide.js,dispatch.js,guide.css,preferences.js,preferences.css,strategy.js,strategy.css,ghost-config.js,usage.js,usage.css,tickets.js,tickets.css,attention.js,attention.css,fleet.js,fleet.css,clients.js,clients.css,client-account.mjs,GhostTemplate.svg} \
    ../.agents/skills/call-dot-subagent/scripts/{config,github,cache,sync,dot,settings,insights,thread,origin,ssh-setup,ssh-rpc}.mjs \
    ../.agents/skills/call-dot-subagent/scripts/desktop-session "$resources/"
printf '%s:%s:%s:/usr/bin:/bin:/usr/sbin:/sbin' "$(dirname "$node")" "$(dirname "$gh")" "$(dirname "${codex:-/usr/bin/codex}")" > "$resources/path"
printf '[3/4] 正在签名并校验应用…\n'
stage="应用签名"
codesign --force --sign - "$app" 2>&1 | sed '/: replacing existing signature$/d' >&2
stage="签名校验"
codesign --verify --deep --strict "$app"
printf '✓ 构建成功，签名校验通过。\n  应用位置  %s\n' "$app"

stage="启动 DotCrew"
printf '[4/4] 正在启动 DotCrew…\n'
open "$app"
# open 返回时，macOS 可能还没启动进程，也可能只激活了旧版。
for ((i=0; i<10; i++)); do
    if /usr/sbin/lsof -n -P -a -c DotCrew -d txt -t "$bin/DotCrew" >/dev/null 2>&1; then
        printf '✓ 新版已启动。点击菜单栏的小幽灵即可查看。\n'
        exit 0
    fi
    sleep 0.2
done
printf '⚠ 已构建，尚未确认新版启动。若旧版仍在运行，请先退出，再打开 %s。\n' "$app" >&2
